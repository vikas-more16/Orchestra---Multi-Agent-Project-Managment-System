import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'
import { github, oauthConfigured } from '../github/client.js'
import { scheduleSync } from '../github/sync.js'
import { Project } from '../models/Project.js'
import { User } from '../models/User.js'
import { HttpError } from '../utils/HttpError.js'
import { decryptSecret, encryptSecret, verifyWebhookSignature } from '../utils/secrets.js'
import { COOKIE_NAME, verifyToken } from '../utils/token.js'

/** What the browser may know about a connection: never the token. */
export function publicConnection(user) {
  const g = user?.github
  if (!g?.login) return null
  return { login: g.login, name: g.name, avatarUrl: g.avatarUrl, via: g.via, scopes: g.scopes ?? [], connectedAt: g.connectedAt }
}

async function saveConnection(userId, token, via) {
  const { user: gh, scopes } = await github.me(token)
  const user = await User.findByIdAndUpdate(userId, {
    $set: {
      github: {
        id: gh.id, login: gh.login, name: gh.name ?? gh.login, avatarUrl: gh.avatar_url, via,
        // Fine-grained tokens report no scopes; their permissions are checked when used.
        scopes, token: encryptSecret(token), connectedAt: new Date(),
      },
    },
  }, { new: true })
  return user
}

/** Only same-site paths, so the OAuth round trip cannot be turned into an open redirect. */
function safeReturnTo(value) {
  const path = String(value ?? '')
  return /^\/(?!\/)[A-Za-z0-9/_\-.?=&%]*$/.test(path) ? path : '/projects'
}

function backToClient(res, returnTo, params) {
  const url = new URL(returnTo, env.clientUrl)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  res.redirect(url.toString())
}

export async function getStatus(req, res) {
  res.json({
    oauth: oauthConfigured,
    webhooks: Boolean(env.github.webhookUrl),
    connection: publicConnection(req.user),
  })
}

/** Step 1 of the OAuth web flow: send the browser to GitHub with a signed, short-lived state. */
export async function startOAuth(req, res) {
  const returnTo = safeReturnTo(req.query.returnTo)
  if (!oauthConfigured) return backToClient(res, returnTo, { github: 'error', message: 'GitHub OAuth is not configured on the server.' })
  const state = jwt.sign({ sub: String(req.user._id), rt: returnTo, n: crypto.randomBytes(8).toString('hex'), p: 'github' }, env.jwtSecret, { expiresIn: '10m' })
  res.redirect(github.authorizeUrl(state))
}

/**
 * Step 2: GitHub sends the browser back with a code. The state must be ours, fresh, and issued to the
 * same signed-in user (so nobody can attach their GitHub account to someone else's session).
 */
export async function oauthCallback(req, res) {
  let state
  try {
    state = jwt.verify(String(req.query.state ?? ''), env.jwtSecret)
    if (state.p !== 'github') throw new Error('wrong state')
  } catch {
    return backToClient(res, '/projects', { github: 'error', message: 'The GitHub sign-in link expired. Please try again.' })
  }
  const returnTo = safeReturnTo(state.rt)
  if (req.query.error) {
    return backToClient(res, returnTo, { github: 'error', message: req.query.error === 'access_denied' ? 'GitHub access was not granted.' : String(req.query.error_description ?? req.query.error) })
  }

  let sessionUserId
  try {
    sessionUserId = verifyToken(req.cookies?.[COOKIE_NAME]).sub
  } catch {
    return backToClient(res, '/login', {})
  }
  if (sessionUserId !== state.sub) return backToClient(res, returnTo, { github: 'error', message: 'Signed in as a different user. Please try again.' })

  try {
    const token = await github.exchangeCode(String(req.query.code ?? ''))
    await saveConnection(sessionUserId, token, 'oauth')
    backToClient(res, returnTo, { github: 'connected' })
  } catch (err) {
    backToClient(res, returnTo, { github: 'error', message: err.message })
  }
}

/** Alternative to OAuth: a personal access token (classic with "repo", or fine-grained). */
export async function connectWithToken(req, res) {
  const token = String(req.body.token ?? '').trim()
  if (!/^(gh[pousr]_[A-Za-z0-9_]{20,255}|github_pat_[A-Za-z0-9_]{20,255}|[a-f0-9]{40})$/.test(token)) {
    throw new HttpError(422, 'That does not look like a GitHub token', { token: 'Paste a token that starts with ghp_ or github_pat_' })
  }
  try {
    const user = await saveConnection(req.user._id, token, 'token')
    res.json({ connection: publicConnection(user) })
  } catch (err) {
    if (err.githubStatus === 401) throw new HttpError(422, 'GitHub rejected this token', { token: 'GitHub rejected this token. Check that it is not expired.' })
    throw err
  }
}

export async function disconnect(req, res) {
  const user = await User.findById(req.user._id).select('+github.token')
  const token = user?.github?.token && decryptSecret(user.github.token)
  if (token) {
    // Webhooks need the token to be removed, so clean them up while it still works.
    const projects = await Project.find({ owner: user._id, 'github.repos.webhookId': { $exists: true, $ne: null } })
    for (const p of projects) {
      for (const r of p.github.repos) {
        if (!r.webhookId) continue
        await github.deleteWebhook(token, r.fullName, r.webhookId).catch(() => {})
        r.webhookId = undefined
      }
      await p.save()
    }
    if (user.github.via === 'oauth') await github.revokeGrant(token)
  }
  await User.updateOne({ _id: req.user._id }, { $unset: { github: 1 } })
  res.json({ message: 'GitHub disconnected' })
}

export async function listRepos(req, res) {
  const user = await User.findById(req.user._id).select('+github.token')
  const token = user?.github?.token && decryptSecret(user.github.token)
  if (!token) throw new HttpError(400, 'Connect a GitHub account first.')
  const repos = await github.listRepos(token)
  res.json({
    repos: repos.map((r) => ({
      id: r.id, fullName: r.full_name, description: r.description, private: r.private, defaultBranch: r.default_branch,
      htmlUrl: r.html_url, updatedAt: r.pushed_at ?? r.updated_at, ownerAvatar: r.owner?.avatar_url,
      canPush: Boolean(r.permissions?.push), isAdmin: Boolean(r.permissions?.admin),
    })),
  })
}

/**
 * Webhook receiver. The body arrives raw so the signature can be checked byte for byte. Deliveries
 * only trigger a (debounced) sync of every project linked to the repository: the sync is the single
 * place that reads GitHub, links activity to tasks and moves them.
 */
export async function receiveWebhook(req, res) {
  if (!verifyWebhookSignature(req.body, req.get('x-hub-signature-256'))) return res.status(401).json({ message: 'Bad signature' })
  const event = req.get('x-github-event')
  if (event === 'ping') return res.json({ message: 'pong' })
  let payload
  try {
    payload = JSON.parse(req.body.toString('utf8'))
  } catch {
    return res.status(400).json({ message: 'Invalid JSON' })
  }
  const repoId = payload.repository?.id
  if (!repoId) return res.status(202).json({ message: 'Ignored' })
  const projects = await Project.find({ 'github.repos.repoId': repoId }).select('_id').lean()
  for (const p of projects) scheduleSync(p._id)
  res.status(202).json({ message: `Queued sync for ${projects.length} project(s)` })
}
