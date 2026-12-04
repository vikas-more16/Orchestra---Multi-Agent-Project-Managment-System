import { env } from '../config/env.js'
import { audit } from '../ai/audit.js'
import { updateStatus } from '../ai/orchestrator/index.js'
import { DevActivity } from '../models/DevActivity.js'
import { Project } from '../models/Project.js'
import { User } from '../models/User.js'
import { WorkItem } from '../models/WorkItem.js'
import { HttpError } from '../utils/HttpError.js'
import { decryptSecret } from '../utils/secrets.js'
import { github } from './client.js'
import { commitTitle, findTaskKeys } from './keys.js'

/**
 * Mirrors the linked repositories of a project into DevActivity: every branch, recent commits on the
 * default branch and on task branches, and recent pull requests. Runs on demand, on a timer and after
 * webhook deliveries. Changes seen since the previous sync can move tasks forward on the board.
 */

const DAY = 86_400_000
const FIRST_SYNC_DAYS = 90 // how much commit history the first sync pulls in
const MAX_COMPARES = 60 // task branches compared against the default branch per repository and sync
const STATUS_RANK = { todo: 0, in_progress: 1, in_review: 2, done: 3 }

/** The decrypted GitHub token of a user, or a 400 telling them to connect GitHub. */
export async function tokenFor(userId) {
  const user = await User.findById(userId).select('+github.token')
  const token = user?.github?.token && decryptSecret(user.github.token)
  if (!token) throw new HttpError(400, 'Connect a GitHub account first.')
  return token
}

const person = (ghUser, gitUser) => ({
  login: ghUser?.login ?? null,
  name: gitUser?.name ?? ghUser?.login ?? null,
  avatarUrl: ghUser?.avatar_url ?? null,
})

const pullState = (pr) => (pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : pr.draft ? 'draft' : 'open')
const treeUrl = (repoUrl, branch) => `${repoUrl}/tree/${branch.split('/').map(encodeURIComponent).join('/')}`
const union = (...lists) => [...new Set(lists.flat().filter(Boolean))]

async function syncRepo(project, repo, token, events) {
  const firstSync = !repo.lastSyncedAt
  // Overlap the previous sync a little so nothing pushed during it is missed.
  const since = firstSync ? new Date(Date.now() - FIRST_SYNC_DAYS * DAY) : new Date(new Date(repo.lastSyncedAt).getTime() - 10 * 60_000)

  const meta = await github.getRepo(token, repo.fullName)
  const fullName = meta.full_name
  const defaultBranch = meta.default_branch
  const base = { project: project._id, repoId: meta.id, repo: fullName }

  const [branches, pulls, existingDocs] = await Promise.all([
    github.listBranches(token, fullName),
    github.listPulls(token, fullName, { since: firstSync ? undefined : since }),
    DevActivity.find({ project: project._id, repoId: meta.id }).select('kind ref state keys sha baseSha aheadBy behindBy lastCommitAt branches author').lean(),
  ])
  const existing = new Map(existingDocs.map((d) => [`${d.kind}:${d.ref}`, d]))
  const defaultHead = branches.find((b) => b.name === defaultBranch)?.commit.sha
  const now = new Date()
  const branchDocs = new Map()
  const commitDocs = new Map()

  const addCommit = (c, branch, extraKeys = []) => {
    const prev = commitDocs.get(c.sha) ?? existing.get(`commit:${c.sha}`)
    commitDocs.set(c.sha, {
      ref: c.sha,
      sha: c.sha,
      title: commitTitle(c.commit.message),
      url: c.html_url,
      author: person(c.author, c.commit.author),
      // A commit stays linked to the task branch it was made on, even after a merge without the key.
      keys: union(prev?.keys ?? [], findTaskKeys(project.key, c.commit.message), extraKeys),
      branches: union(prev?.branches ?? [], [branch]),
      createdAtRemote: c.commit.author?.date,
      updatedAtRemote: c.commit.committer?.date ?? c.commit.author?.date,
    })
  }

  // Branches. Task branches are compared with the default branch for ahead/behind and their own commits.
  let compares = 0
  for (const b of branches) {
    const keys = findTaskKeys(project.key, b.name)
    const prev = existing.get(`branch:${b.name}`)
    const doc = {
      ref: b.name, title: b.name, url: treeUrl(meta.html_url, b.name), state: 'active', sha: b.commit.sha, keys,
      aheadBy: prev?.aheadBy, behindBy: prev?.behindBy, baseSha: prev?.baseSha, lastCommitAt: prev?.lastCommitAt, author: prev?.author,
    }
    const unchanged = prev && prev.sha === b.commit.sha && prev.baseSha === defaultHead
    if (keys.length && b.name !== defaultBranch && !unchanged && compares < MAX_COMPARES) {
      compares++
      const cmp = await github.compare(token, fullName, defaultBranch, b.name)
      if (cmp) {
        Object.assign(doc, { aheadBy: cmp.ahead_by, behindBy: cmp.behind_by, baseSha: defaultHead })
        const own = cmp.commits ?? []
        if (own.length) {
          doc.lastCommitAt = own.at(-1).commit.committer?.date
          doc.author = person(own[0].author, own[0].commit.author) // who started the branch
        }
        for (const c of own) addCommit(c, b.name, keys)
      }
    }
    doc.updatedAtRemote = doc.lastCommitAt
    branchDocs.set(b.name, doc)
    if (!prev && keys.length && !firstSync) events.push({ keys, target: 'in_progress', what: `Branch ${b.name} created in ${fullName}`, kind: 'branch' })
  }

  // Recent commits on the default branch.
  const recent = await github.listCommits(token, fullName, { sha: defaultBranch, since, maxPages: firstSync ? 3 : 2 })
  for (const c of recent) addCommit(c, defaultBranch)
  if (recent[0]) {
    const doc = branchDocs.get(defaultBranch)
    if (doc) doc.lastCommitAt = doc.updatedAtRemote = recent[0].commit.committer?.date
  }
  if (!firstSync) {
    for (const c of commitDocs.values()) {
      if (c.keys.length && !existing.has(`commit:${c.sha}`)) events.push({ keys: c.keys, target: 'in_progress', what: c.title, kind: 'commit' })
    }
  }

  // Pull requests.
  const pullDocs = pulls.map((pr) => {
    const state = pullState(pr)
    const keys = findTaskKeys(project.key, pr.title, pr.head?.ref)
    const prev = existing.get(`pull_request:${pr.number}`)
    if (keys.length && !firstSync) {
      const label = `Pull request #${pr.number} in ${fullName}`
      if (state === 'open' && prev?.state !== 'open') events.push({ keys, target: 'in_review', what: `${label} opened: ${pr.title}`, kind: 'pr_opened' })
      else if (state === 'draft' && !prev) events.push({ keys, target: 'in_progress', what: `Draft ${label.toLowerCase()} opened: ${pr.title}`, kind: 'pr_draft' })
      else if (state === 'merged' && prev?.state !== 'merged') events.push({ keys, what: `${label} merged into ${pr.base.ref}`, kind: 'pr_merged' })
    }
    return {
      ref: String(pr.number), title: pr.title.slice(0, 300), url: pr.html_url, state, keys, author: person(pr.user),
      headRef: pr.head?.ref, baseRef: pr.base?.ref, sha: pr.head?.sha,
      createdAtRemote: pr.created_at, updatedAtRemote: pr.updated_at, mergedAt: pr.merged_at, closedAt: pr.closed_at,
    }
  })

  const ops = []
  const upsert = (kind, doc) => ops.push({
    updateOne: {
      filter: { project: base.project, repoId: base.repoId, kind, ref: doc.ref },
      update: { $set: { ...base, kind, ...doc, lastSeenAt: now } },
      upsert: true,
    },
  })
  for (const d of branchDocs.values()) upsert('branch', d)
  for (const d of commitDocs.values()) upsert('commit', d)
  for (const d of pullDocs) upsert('pull_request', d)
  if (ops.length) await DevActivity.bulkWrite(ops, { ordered: false })

  // Deleted branches disappear; commits and pull requests are kept as history.
  await DevActivity.deleteMany({ project: project._id, repoId: meta.id, kind: 'branch', ref: { $nin: [...branchDocs.keys()] } })
  if (fullName !== repo.fullName) {
    await DevActivity.updateMany({ project: project._id, repoId: meta.id }, { $set: { repo: fullName } })
  }

  return {
    meta: { fullName, defaultBranch, private: meta.private, htmlUrl: meta.html_url },
    counts: { branches: branchDocs.size, commits: commitDocs.size, pulls: pullDocs.length },
  }
}

/**
 * Turns what changed in git into task history and, if the project allows it, status moves:
 * a new branch, commit or draft pull request → In Progress; an opened pull request → In Review.
 * Done is never automatic: the manager confirms the acceptance criteria after the merge.
 */
async function applyEvents(project, events) {
  const allKeys = union(events.flatMap((e) => e.keys))
  const items = await WorkItem.find({ project: project._id, key: { $in: allKeys } }).select('key type status').lean()
  const byKey = new Map(items.map((i) => [i.key, i]))
  const moved = []

  const perKey = new Map()
  for (const e of events) {
    for (const key of e.keys) {
      if (!byKey.has(key)) continue
      if (!perKey.has(key)) perKey.set(key, [])
      perKey.get(key).push(e)
    }
  }

  for (const [key, list] of perKey) {
    const item = byKey.get(key)
    const commits = list.filter((e) => e.kind === 'commit')
    const notes = list.filter((e) => e.kind !== 'commit')
    for (const e of notes) {
      await audit(project._id, {
        agent: 'github', action: `git_${e.kind}`, entityType: 'WorkItem', entityId: item._id, entityKey: key, decision: e.what,
        reason: e.kind === 'pr_merged' ? 'Code is merged. Verify the acceptance criteria, then mark the task done.' : 'Linked by the task key.',
      })
    }
    if (commits.length) {
      await audit(project._id, {
        agent: 'github', action: 'git_commits', entityType: 'WorkItem', entityId: item._id, entityKey: key,
        decision: `${commits.length} new commit(s) pushed`, reason: commits.slice(0, 3).map((c) => c.what).join(' · '),
      })
    }

    if (!project.github?.autoTransition || (item.type !== 'task' && item.type !== 'subtask')) continue
    const best = list.filter((e) => e.target).sort((a, b) => STATUS_RANK[b.target] - STATUS_RANK[a.target])[0]
    if (!best || item.status === 'done' || STATUS_RANK[item.status] >= STATUS_RANK[best.target]) continue
    try {
      await updateStatus(project._id, key, { status: best.target, agent: 'github', reason: best.what })
      moved.push({ key, status: best.target })
    } catch (err) {
      await audit(project._id, {
        agent: 'github', action: 'git_status_skipped', entityType: 'WorkItem', entityId: item._id, entityKey: key,
        decision: `Did not move ${key} to ${best.target.replace('_', ' ')}`, reason: err.message,
      })
    }
  }
  return moved
}

async function runSync(projectId) {
  const project = await Project.findById(projectId).lean()
  const repos = project?.github?.repos ?? []
  if (!repos.length) return { repos: 0, branches: 0, commits: 0, pulls: 0, moved: [], errors: [] }

  let token
  try {
    token = await tokenFor(project.owner)
  } catch (err) {
    await Project.updateOne({ _id: project._id }, { $set: { 'github.repos.$[].syncError': err.message } })
    throw err
  }

  const result = { repos: repos.length, branches: 0, commits: 0, pulls: 0, moved: [], errors: [] }
  const events = []
  for (const repo of repos) {
    const at = { _id: project._id, 'github.repos.repoId': repo.repoId }
    try {
      const { meta, counts } = await syncRepo(project, repo, token, events)
      result.branches += counts.branches
      result.commits += counts.commits
      result.pulls += counts.pulls
      await Project.updateOne(at, {
        $set: {
          'github.repos.$.lastSyncedAt': new Date(), 'github.repos.$.syncError': null, 'github.repos.$.fullName': meta.fullName,
          'github.repos.$.defaultBranch': meta.defaultBranch, 'github.repos.$.private': meta.private, 'github.repos.$.htmlUrl': meta.htmlUrl,
        },
      })
    } catch (err) {
      if (!err.githubStatus) console.error(`[github] sync of ${repo.fullName} failed:`, err)
      result.errors.push(`${repo.fullName}: ${err.message}`)
      await Project.updateOne(at, { $set: { 'github.repos.$.syncError': err.message } })
      if (err.githubStatus === 401) break // the token is dead; the other repositories would fail the same way
    }
  }
  if (events.length) result.moved = await applyEvents(project, events)
  return result
}

const running = new Map() // projectId -> Promise of the sync in progress
const timers = new Map() // projectId -> debounce timer for webhook-triggered syncs
// projectId -> when a sync last started. A failed sync leaves lastSyncedAt old, so staleness alone
// would retry on every page load (and every poll while "syncing"): this throttles automatic retries.
const lastAttempt = new Map()

/** Syncs every linked repository of a project. Concurrent calls share the run in progress. */
export function syncProject(projectId) {
  const id = String(projectId)
  if (running.has(id)) return running.get(id)
  lastAttempt.set(id, Date.now())
  const promise = runSync(id).finally(() => running.delete(id))
  running.set(id, promise)
  return promise
}

/** True while a sync runs or is about to start. */
export const isSyncing = (projectId) => running.has(String(projectId)) || timers.has(String(projectId))

/** Background sync, collapsing bursts (a push of 10 commits sends several webhooks) into one run. */
export function scheduleSync(projectId, delayMs = 3000) {
  const id = String(projectId)
  clearTimeout(timers.get(id))
  const timer = setTimeout(() => {
    timers.delete(id)
    const after = running.get(id) ?? Promise.resolve()
    after.catch(() => {}).then(() => syncProject(id)).catch((err) => console.error(`[github] sync of project ${id} failed:`, err.message))
  }, delayMs)
  timer.unref()
  timers.set(id, timer)
}

/**
 * Starts a background sync when the newest data is older than `maxAgeMs`, at most once per `maxAgeMs`
 * (so a repository that keeps failing is retried calmly). Returns whether a sync was started.
 */
export function syncIfStale(project, maxAgeMs = 60_000) {
  const id = String(project._id)
  if (isSyncing(id) || Date.now() - (lastAttempt.get(id) ?? 0) < maxAgeMs) return false
  const repos = project.github?.repos ?? []
  const stale = repos.some((r) => !r.lastSyncedAt || Date.now() - new Date(r.lastSyncedAt).getTime() > maxAgeMs)
  if (!stale) return false
  lastAttempt.set(id, Date.now())
  scheduleSync(id, 0)
  return true
}

/** Polls linked repositories for projects that cannot receive webhooks (e.g. a server on localhost). */
export function startGitHubPoller(minutes = env.github.syncMinutes) {
  if (!minutes) return null
  const tick = async () => {
    try {
      const projects = await Project.find({ 'github.repos.0': { $exists: true } }).select('github').lean()
      for (const p of projects) syncIfStale(p, (minutes * 60_000) / 2)
    } catch (err) {
      console.error('[github] poll failed:', err.message)
    }
  }
  const timer = setInterval(tick, minutes * 60_000)
  timer.unref()
  return timer
}
