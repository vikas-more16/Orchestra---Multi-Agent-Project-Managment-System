import { env } from '../config/env.js'
import { audit } from '../ai/audit.js'
import { updateStatus } from '../ai/orchestrator/index.js'
import { github, oauthConfigured } from '../github/client.js'
import { branchNameFor, findTaskKeys, isValidBranchName } from '../github/keys.js'
import { isSyncing, scheduleSync, syncIfStale, syncProject, tokenFor } from '../github/sync.js'
import { DevActivity } from '../models/DevActivity.js'
import { Project } from '../models/Project.js'
import { WorkItem } from '../models/WorkItem.js'
import { HttpError } from '../utils/HttpError.js'
import { webhookSecret } from '../utils/secrets.js'
import { publicConnection } from './githubController.js'
import { assertAllowed } from '../billing/service.js'

const MAX_REPOS = 10

export const publicRepo = (r) => ({
  repoId: r.repoId, fullName: r.fullName, defaultBranch: r.defaultBranch, private: r.private, htmlUrl: r.htmlUrl,
  linkedAt: r.linkedAt, lastSyncedAt: r.lastSyncedAt, syncError: r.syncError, webhook: Boolean(r.webhookId),
})

export const publicActivity = (d) => ({
  id: d._id, kind: d.kind, repo: d.repo, repoId: d.repoId, ref: d.ref, title: d.title, url: d.url, author: d.author, keys: d.keys,
  state: d.state, headRef: d.headRef, baseRef: d.baseRef, sha: d.sha, aheadBy: d.aheadBy, behindBy: d.behindBy,
  lastCommitAt: d.lastCommitAt, branches: d.branches, createdAt: d.createdAtRemote, updatedAt: d.updatedAtRemote,
  mergedAt: d.mergedAt, closedAt: d.closedAt,
})

/** Everything the Development tab shows. Starts a background sync when the data is getting old. */
export async function getDevelopment(req, res) {
  const project = req.project
  const connection = publicConnection(req.user)
  const repos = project.github?.repos ?? []
  const q = { project: project._id }
  const [branches, pulls, commits] = repos.length ? await Promise.all([
    DevActivity.find({ ...q, kind: 'branch' }).sort({ updatedAtRemote: -1 }).limit(300).lean(),
    DevActivity.find({ ...q, kind: 'pull_request' }).sort({ updatedAtRemote: -1 }).limit(200).lean(),
    DevActivity.find({ ...q, kind: 'commit' }).sort({ updatedAtRemote: -1 }).limit(300).lean(),
  ]) : [[], [], []]
  if (connection && repos.length) syncIfStale(project)

  res.json({
    oauth: oauthConfigured,
    webhooks: Boolean(env.github.webhookUrl),
    connection,
    repos: repos.map(publicRepo),
    autoTransition: project.github?.autoTransition ?? true,
    syncing: isSyncing(project._id),
    activity: { branches: branches.map(publicActivity), pulls: pulls.map(publicActivity), commits: commits.map(publicActivity) },
  })
}

export async function linkRepo(req, res) {
  await assertAllowed(req.user, 'github')
  const project = req.project
  const fullName = String(req.body.fullName ?? '').trim()
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) throw new HttpError(422, 'Choose a repository')
  if ((project.github?.repos.length ?? 0) >= MAX_REPOS) throw new HttpError(422, `A project can link up to ${MAX_REPOS} repositories`)

  const token = await tokenFor(req.user._id)
  const meta = await github.getRepo(token, fullName)
  if (project.github.repos.some((r) => r.repoId === meta.id)) throw new HttpError(409, `${meta.full_name} is already linked to this project`)

  let webhookId
  let warning
  if (env.github.webhookUrl) {
    try {
      webhookId = (await github.createWebhook(token, meta.full_name, { url: env.github.webhookUrl, secret: webhookSecret })).id
    } catch (err) {
      warning = `Live updates are off for this repository (${err.message}). Orchestra will check it every few minutes instead.`
    }
  }

  project.github.repos.push({
    repoId: meta.id, fullName: meta.full_name, defaultBranch: meta.default_branch, private: meta.private, htmlUrl: meta.html_url, webhookId,
  })
  await project.save()
  await audit(project._id, {
    agent: 'manager', action: 'link_repository', entityType: 'Project', entityId: project._id,
    decision: `Linked GitHub repository ${meta.full_name}`, reason: 'Branches, commits and pull requests that mention a task key will appear on that task.',
  })
  scheduleSync(project._id, 0)
  res.status(201).json({ repo: publicRepo(project.github.repos.at(-1)), warning })
}

export async function unlinkRepo(req, res) {
  const project = req.project
  const repoId = Number(req.params.repoId)
  const repo = project.github?.repos.find((r) => r.repoId === repoId)
  if (!repo) throw new HttpError(404, 'This repository is not linked to the project')

  if (repo.webhookId) {
    try {
      await github.deleteWebhook(await tokenFor(req.user._id), repo.fullName, repo.webhookId)
    } catch {
      // The webhook may already be gone, or GitHub was disconnected: deliveries for unlinked repos are ignored anyway.
    }
  }
  await Project.updateOne({ _id: project._id }, { $pull: { 'github.repos': { repoId } } })
  await DevActivity.deleteMany({ project: project._id, repoId })
  await audit(project._id, {
    agent: 'manager', action: 'unlink_repository', entityType: 'Project', entityId: project._id,
    decision: `Unlinked GitHub repository ${repo.fullName}`, reason: 'Its branches, commits and pull requests were removed from the project.',
  })
  res.json({ message: 'Repository unlinked' })
}

export async function syncNow(req, res) {
  if (!req.project.github?.repos.length) throw new HttpError(400, 'Link a repository first')
  const result = await syncProject(req.project._id)
  res.json(result)
}

export async function updateDevSettings(req, res) {
  if (typeof req.body.autoTransition !== 'boolean') throw new HttpError(422, 'autoTransition must be true or false')
  await Project.updateOne({ _id: req.project._id }, { $set: { 'github.autoTransition': req.body.autoTransition } })
  res.json({ autoTransition: req.body.autoTransition })
}

/** Creates a branch for a task on GitHub, from the default branch, named after the task key. */
export async function createTaskBranch(req, res) {
  const project = req.project
  const item = await WorkItem.findOne({ project: project._id, key: req.params.key }).select('key title type status')
  if (!item) throw new HttpError(404, 'Work item not found')
  const repo = project.github?.repos.find((r) => r.repoId === Number(req.body.repoId)) ?? (project.github?.repos.length === 1 ? project.github.repos[0] : null)
  if (!repo) throw new HttpError(422, 'Choose a linked repository')

  const name = String(req.body.name ?? '').trim() || branchNameFor(item.key, item.title)
  if (!isValidBranchName(name)) throw new HttpError(422, 'That is not a valid branch name', { name: 'Use letters, digits, "-", "_", "." and "/"' })
  if (!findTaskKeys(project.key, name).includes(item.key)) {
    throw new HttpError(422, `Include ${item.key} in the branch name so it links to this task`, { name: `Include ${item.key}` })
  }

  const token = await tokenFor(req.user._id)
  const from = await github.getBranch(token, repo.fullName, repo.defaultBranch)
  let ref
  try {
    ref = await github.createBranch(token, repo.fullName, name, from.commit.sha)
  } catch (err) {
    if (err.githubStatus === 422) throw new HttpError(409, `A branch named ${name} already exists in ${repo.fullName}`)
    if (err.githubStatus === 404) throw new HttpError(403, `Your GitHub account cannot create branches in ${repo.fullName}`)
    throw err
  }

  const url = `${repo.htmlUrl}/tree/${name.split('/').map(encodeURIComponent).join('/')}`
  // Recorded now so the drawer shows it at once; the next sync fills in the rest.
  await DevActivity.updateOne(
    { project: project._id, repoId: repo.repoId, kind: 'branch', ref: name },
    {
      $set: {
        repo: repo.fullName, title: name, url, state: 'active', sha: ref.object.sha, keys: [item.key], aheadBy: 0, behindBy: 0,
        author: { login: req.user.github?.login, name: req.user.github?.name ?? req.user.name, avatarUrl: req.user.github?.avatarUrl },
        lastCommitAt: new Date(), updatedAtRemote: new Date(), lastSeenAt: new Date(),
      },
    },
    { upsert: true },
  )
  await audit(project._id, {
    agent: 'github', action: 'git_branch', entityType: 'WorkItem', entityId: item._id, entityKey: item.key,
    decision: `Branch ${name} created in ${repo.fullName}`, reason: `Created from ${repo.defaultBranch} in Orchestra by ${req.user.name}.`,
  })

  let moved = null
  if (project.github.autoTransition && item.status === 'todo' && (item.type === 'task' || item.type === 'subtask')) {
    try {
      await updateStatus(project._id, item.key, { status: 'in_progress', agent: 'github', reason: `Branch ${name} created` })
      moved = 'in_progress'
    } catch {
      // Blocked tasks keep their status; the branch is still useful for preparation.
    }
  }
  res.status(201).json({ branch: { name, url, repo: repo.fullName }, moved, checkout: `git fetch origin && git checkout ${name}` })
}
