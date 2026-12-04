import { env } from '../config/env.js'
import { HttpError } from '../utils/HttpError.js'

const API = 'https://api.github.com'

/** A GitHub API failure, with the HTTP status GitHub answered (401 means the token no longer works). */
export class GitHubError extends HttpError {
  constructor(status, message) {
    super([401, 404, 422, 429].includes(status) ? status : 502, message)
    this.githubStatus = status
  }
}

async function request(token, path, { method = 'GET', body, allow404 = false } = {}) {
  const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Orchestra-Project-Manager',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  if (allow404 && res.status === 404) return { data: null, res }
  if (res.status === 204) return { data: null, res }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = data?.message ?? res.statusText
    if (res.status === 401) throw new GitHubError(401, 'GitHub rejected the access token. Reconnect GitHub.')
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = new Date(Number(res.headers.get('x-ratelimit-reset')) * 1000)
      throw new GitHubError(429, `GitHub API rate limit reached. Try again after ${reset.toLocaleTimeString()}.`)
    }
    if (res.status === 404) throw new GitHubError(404, 'Not found on GitHub, or the token cannot access it.')
    const errors = data?.errors?.map((e) => e.message ?? e.code).filter(Boolean).join('; ')
    throw new GitHubError(res.status, `GitHub: ${detail}${errors ? ` (${errors})` : ''}`)
  }
  return { data, res }
}

/** Follows GitHub's Link header up to `maxPages` pages. `stop(page)` can end early (e.g. items older than a date). */
async function paginate(token, path, { maxPages = 3, stop } = {}) {
  const all = []
  let url = `${path}${path.includes('?') ? '&' : '?'}per_page=100`
  for (let page = 0; url && page < maxPages; page++) {
    const { data, res } = await request(token, url)
    all.push(...data)
    if (stop?.(data)) break
    url = res.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1]
  }
  return all
}

const enc = encodeURIComponent
const repoPath = (fullName) => `/repos/${fullName.split('/').map(enc).join('/')}`

export const github = {
  /** The authenticated account and the OAuth scopes the token carries. */
  async me(token) {
    const { data, res } = await request(token, '/user')
    return { user: data, scopes: (res.headers.get('x-oauth-scopes') ?? '').split(',').map((s) => s.trim()).filter(Boolean) }
  },

  listRepos: (token) => paginate(token, '/user/repos?sort=updated&affiliation=owner,collaborator,organization_member', { maxPages: 3 }),
  getRepo: async (token, fullName) => (await request(token, repoPath(fullName))).data,
  listBranches: (token, fullName) => paginate(token, `${repoPath(fullName)}/branches`, { maxPages: 5 }),

  /** Recent commits of one branch, newest first. */
  listCommits: (token, fullName, { sha, since, maxPages = 2 }) => paginate(
    token, `${repoPath(fullName)}/commits?sha=${enc(sha)}${since ? `&since=${since.toISOString()}` : ''}`, { maxPages },
  ),

  /** Commits on `head` that are not on `base`, plus how far ahead/behind it is. Null if either ref is gone. */
  compare: async (token, fullName, base, head) => (
    await request(token, `${repoPath(fullName)}/compare/${enc(base)}...${enc(head)}?per_page=100`, { allow404: true })
  ).data,

  /** Pull requests, most recently updated first. Stops once a page is older than `since`. */
  listPulls: (token, fullName, { since } = {}) => paginate(token, `${repoPath(fullName)}/pulls?state=all&sort=updated&direction=desc`, {
    maxPages: since ? 3 : 2,
    stop: (page) => since && page.length > 0 && new Date(page.at(-1).updated_at) < since,
  }),

  async createBranch(token, fullName, name, fromSha) {
    const { data } = await request(token, `${repoPath(fullName)}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${name}`, sha: fromSha } })
    return data
  },

  async getBranch(token, fullName, name) {
    return (await request(token, `${repoPath(fullName)}/branches/${enc(name)}`)).data
  },

  async createWebhook(token, fullName, { url, secret }) {
    const { data } = await request(token, `${repoPath(fullName)}/hooks`, {
      method: 'POST',
      body: { name: 'web', active: true, events: ['push', 'pull_request', 'create', 'delete'], config: { url, secret, content_type: 'json', insecure_ssl: '0' } },
    })
    return data
  },

  deleteWebhook: (token, fullName, hookId) => request(token, `${repoPath(fullName)}/hooks/${hookId}`, { method: 'DELETE', allow404: true }),

  // ---------- OAuth web flow ----------

  authorizeUrl(state) {
    const params = new URLSearchParams({
      client_id: env.github.clientId,
      redirect_uri: env.github.callbackUrl,
      // repo: read private repositories, create branches and webhooks. read:user: profile for display.
      scope: 'repo read:user',
      state,
      allow_signup: 'true',
    })
    return `https://github.com/login/oauth/authorize?${params}`
  },

  async exchangeCode(code) {
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: env.github.clientId, client_secret: env.github.clientSecret, code, redirect_uri: env.github.callbackUrl }),
      signal: AbortSignal.timeout(15_000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.access_token) throw new HttpError(400, data.error_description || 'GitHub did not return an access token')
    return data.access_token
  },

  /** Revokes the OAuth grant so Orchestra disappears from the user's authorized apps. Best effort. */
  async revokeGrant(token) {
    if (!env.github.clientId || !env.github.clientSecret) return
    const basic = Buffer.from(`${env.github.clientId}:${env.github.clientSecret}`).toString('base64')
    await fetch(`${API}/applications/${env.github.clientId}/grant`, {
      method: 'DELETE',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Basic ${basic}`, 'Content-Type': 'application/json', 'User-Agent': 'Orchestra-Project-Manager' },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {})
  },
}

export const oauthConfigured = Boolean(env.github.clientId && env.github.clientSecret)
