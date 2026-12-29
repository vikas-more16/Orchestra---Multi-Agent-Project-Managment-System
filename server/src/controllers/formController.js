import crypto from 'node:crypto'
import { AgentRun } from '../models/AgentRun.js'
import { FormRequest, REQUEST_PRIORITIES, REQUEST_TYPES } from '../models/FormRequest.js'
import { PendingAction } from '../models/PendingAction.js'
import { Project } from '../models/Project.js'
import { ProjectMemory } from '../models/ProjectMemory.js'
import { WorkItem } from '../models/WorkItem.js'
import { estimateImpact, proposalRefs } from '../ai/engine/impact.js'
import { llmConfigured } from '../ai/llm.js'
import { loadContext } from '../ai/memory/projectMemory.js'
import { submitRequest } from '../ai/orchestrator/intake.js'
import { policyFor } from '../ai/orchestrator/policy.js'
import { HttpError } from '../utils/HttpError.js'
import { assertAllowed, projectAllows } from '../billing/service.js'

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const textList = (v, maxItems = 10, maxLen = 80) =>
  (Array.isArray(v) ? [...new Set(v.map((x) => text(x, maxLen)).filter(Boolean))].slice(0, maxItems) : [])

/** Safe, non-sensitive list of project features/areas for the request form dropdown. */
async function projectAreaOptions(projectId) {
  const [memory, items] = await Promise.all([
    ProjectMemory.findOne({ project: projectId }).select('brd.requirements.area brd.workflows').lean(),
    WorkItem.find({ project: projectId, type: { $in: ['epic', 'story'] } })
      .sort({ type: 1, number: 1 })
      .limit(40)
      .select('key title type')
      .lean(),
  ])
  const seen = new Set()
  const out = []
  const add = (label) => {
    const clean = text(label, 120)
    if (!clean || seen.has(clean.toLowerCase())) return
    seen.add(clean.toLowerCase())
    out.push(clean)
  }
  for (const item of items) add(`${item.key}: ${item.title}`)
  for (const req of memory?.brd?.requirements ?? []) add(req.area)
  for (const wf of memory?.brd?.workflows ?? []) add(wf)
  return out.slice(0, 50)
}

/** Validates a submitted form. Throws a 422 with per-field messages the form can show. */
function readRequest(body = {}, { requireName }) {
  const fields = {}
  const type = REQUEST_TYPES.includes(body.type) ? body.type : null
  if (!type) fields.type = 'Choose what kind of request this is'
  const title = text(body.title, 200)
  if (title.length < 3) fields.title = 'Give the request a short title'
  const area = type ? text(body.area, 120) : ''
  const categories = type ? textList(body.categories) : []
  const environment = type === 'bug' ? text(body.environment, 80) : ''
  const description = text(body.description, 4000)
  if (type && type !== 'question' && !description && !categories.length) {
    fields.description = type === 'bug'
      ? 'Describe what happened or select an option above'
      : 'Describe what should change or select an option above'
  }
  let neededBy
  if (type === 'change' && body.neededBy) {
    neededBy = new Date(body.neededBy)
    if (Number.isNaN(neededBy.getTime())) fields.neededBy = 'Use a valid date'
  }
  const name = text(body.name, 80)
  if (requireName && !name) fields.name = 'Tell the team who is sending this'
  const email = text(body.email, 120).toLowerCase()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Enter a valid email address'
  if (Object.keys(fields).length) throw new HttpError(422, Object.values(fields)[0], fields)
  return {
    type, title, area, categories, environment, description,
    reason: type === 'change' ? text(body.reason, 2000) : '',
    steps: type === 'bug' ? text(body.steps, 4000) : '',
    priority: REQUEST_PRIORITIES.includes(body.priority) ? body.priority : 'Medium',
    neededBy,
    requester: { name, email },
  }
}

const publicRequest = (r) => ({ number: r.number, type: r.type, title: r.title })

// ---------------- Manager: inbox, logging requests, the client link ----------------

/** The inbox, with each request's live status worked out from the plan, approvals and agent runs. */
export async function listRequests(req, res) {
  const project = req.project
  const [requests, context, proposals, activeRuns, areas] = await Promise.all([
    FormRequest.find({ project: project._id }).sort({ number: -1 }).limit(200).lean(),
    loadContext(project._id),
    PendingAction.find({ project: project._id, action: 'apply_plan' }).sort({ createdAt: -1 }).limit(50).lean(),
    AgentRun.find({ project: project._id, status: { $in: ['queued', 'running'] } }).select('action').lean(),
    projectAreaOptions(project._id),
  ])
  const { memory, items, eligibleTeam } = context
  const planningActive = activeRuns.some((r) => r.action === 'plan_project') || memory.planning.status === 'running'

  // Requirement id -> the tasks that deliver it.
  const delivered = new Map()
  for (const item of items) {
    if (item.type !== 'task') continue
    for (const ref of item.brdRefs ?? []) {
      if (!delivered.has(ref)) delivered.set(ref, [])
      delivered.get(ref).push(item)
    }
  }
  const covering = proposals.map((p) => ({ p, refs: proposalRefs(p.payload?.proposal) }))
  const findProposal = (status, ids) => covering.find(({ p, refs }) => p.status === status && ids.some((i) => refs.has(i)))
  const numberOfRequirement = new Map(requests.flatMap((r) => r.requirementIds.map((i) => [i, r.number])))

  const options = {
    startDate: memory.info.startDate ?? project.createdAt,
    deadline: memory.info.deadline,
    sprintLengthDays: memory.planning.sprintLengthDays,
    canReassign: () => policyFor(memory, 'reassign_critical_task') === 'auto',
  }
  const impacts = new Map()
  const impactOf = (p) => {
    const key = String(p._id)
    if (!impacts.has(key)) {
      try {
        impacts.set(key, estimateImpact({ items, team: eligibleTeam, options, proposal: p.payload.proposal }))
      } catch (err) {
        console.error('[forms] impact estimate failed:', err.message)
        impacts.set(key, null)
      }
    }
    return impacts.get(key)
  }

  function live(r) {
    if (r.type === 'question') {
      if (r.status === 'answered') return { status: 'answered' }
      if (r.status === 'failed') return { status: 'failed', note: r.error }
      return { status: 'new', note: llmConfigured ? 'The Orchestrator is drafting a reply.' : 'No AI is configured on the server to draft a reply.' }
    }
    if (r.status === 'rejected') return { status: 'rejected' }
    const ids = r.requirementIds
    const tasks = ids.flatMap((i) => delivered.get(i) ?? []).sort((a, b) => a.number - b.number)
    if (tasks.length) {
      const open = tasks.filter((t) => t.status !== 'done')
      const ends = (open.length ? open : tasks).map((t) => t.plannedEnd).filter(Boolean).map((d) => new Date(d).getTime())
      return {
        status: 'accepted',
        planned: { keys: [...new Set(tasks.map((t) => t.key))], done: tasks.length - open.length, finish: ends.length ? new Date(Math.max(...ends)) : null },
      }
    }
    const pending = findProposal('pending', ids)
    if (pending) {
      const { p, refs } = pending
      return {
        status: 'awaiting_approval',
        approval: {
          id: p._id,
          title: p.title,
          epics: p.payload.proposal.epics.map((e) => ({ name: e.name, stories: e.stories.length, tasks: e.stories.reduce((n, s) => n + s.tasks.length, 0) })),
          impact: impactOf(p),
          otherRequests: [...refs].filter((ref) => !ids.includes(ref) && numberOfRequirement.has(ref)).map((ref) => numberOfRequirement.get(ref)),
        },
      }
    }
    if (findProposal('approved', ids)) return { status: 'accepted', planned: { keys: [], done: 0, finish: null }, note: 'Adding the approved work to the backlog…' }
    if (findProposal('rejected', ids)) return { status: 'rejected' }
    if (r.status === 'failed') return { status: 'failed', note: r.error }
    if (!ids.length) return { status: 'new', note: 'Waiting for the Orchestrator to pick it up.' }
    if (planningActive) return { status: 'planning', note: 'The Planning Agent is turning this into tasks and estimates.' }
    if (memory.planning.status === 'awaiting_clarification') return { status: 'planning', note: 'Planning is paused: the Planning Agent has questions for you in AI Orchestrator.' }
    if (memory.planning.status === 'failed') return { status: 'failed', note: 'The last planning run failed. Plan again to include this request.', canPlan: true }
    return { status: 'new', note: 'Not planned yet. Plan it to see the tasks and the deadline impact.', canPlan: llmConfigured }
  }

  res.json({
    aiConfigured: llmConfigured,
    busy: activeRuns.length > 0,
    areas,
    link: { enabled: Boolean(project.intake?.enabled && project.intake?.token), token: project.intake?.enabled ? project.intake.token : null },
    requests: requests.map((r) => ({
      id: r._id, number: r.number, type: r.type, title: r.title, area: r.area, categories: r.categories ?? [], environment: r.environment,
      description: r.description, reason: r.reason, steps: r.steps,
      priority: r.priority, neededBy: r.neededBy, requester: r.requester ?? {}, source: r.source, createdAt: r.createdAt,
      requirementIds: r.requirementIds, answer: r.answer, decidedAt: r.decidedAt,
      ...live(r),
    })),
  })
}

export async function createRequest(req, res) {
  const fields = readRequest(req.body, { requireName: false })
  const request = await submitRequest(req.project._id, fields, 'manager')
  res.status(201).json({ request: publicRequest(request) })
}

/** Turns the client link on (creating it if needed); { rotate: true } replaces it with a new one. */
export async function enableLink(req, res) {
  await assertAllowed(req.user, 'clientPortal')
  const project = req.project
  if (!project.intake?.token || req.body?.rotate) project.set('intake.token', crypto.randomBytes(18).toString('base64url'))
  project.set('intake.enabled', true)
  await project.save()
  res.json({ link: { enabled: true, token: project.intake.token } })
}

export async function disableLink(req, res) {
  req.project.set('intake.enabled', false)
  await req.project.save()
  res.json({ link: { enabled: false, token: null } })
}

// ---------------- Public: the client request page ----------------

async function findByToken(token) {
  if (typeof token !== 'string' || token.length < 16) throw new HttpError(404, 'This request link is not valid')
  const project = await Project.findOne({ 'intake.token': token, 'intake.enabled': true }).select('name key')
  // A link stays off while the owner's plan does not include the portal (for example after the trial).
  if (!project || !(await projectAllows(project._id, 'clientPortal')).ok) {
    throw new HttpError(404, 'This request link is not active. Ask the team for a new one.')
  }
  return project
}

export async function getIntake(req, res) {
  const project = await findByToken(req.params.token)
  const areas = await projectAreaOptions(project._id)
  res.json({ project: { name: project.name, key: project.key }, areas })
}

export async function postIntake(req, res) {
  const project = await findByToken(req.params.token)
  const fields = readRequest(req.body, { requireName: true })
  const request = await submitRequest(project._id, fields, 'client_link')
  res.status(201).json({ request: publicRequest(request) })
}
