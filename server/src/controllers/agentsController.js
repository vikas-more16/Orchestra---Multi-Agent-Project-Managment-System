import mongoose from 'mongoose'
import { AGENT_SETTINGS } from '../config/constants.js'
import { env } from '../config/env.js'
import { AgentRun } from '../models/AgentRun.js'
import { AuditLog } from '../models/AuditLog.js'
import { Project } from '../models/Project.js'
import { ProjectMemory } from '../models/ProjectMemory.js'
import { agentProfiles } from '../ai/agents/registry.js'
import { AGENT_ACTIONS, AUTO_TRANSITION_LABEL, describeChanges, parseChanges, projectSettings } from '../ai/agentSettings.js'
import { audit } from '../ai/audit.js'
import { llmConfigured, llmModels, llmSettings } from '../ai/llm.js'
import { getMemory } from '../ai/memory/projectMemory.js'
import { HttpError } from '../utils/HttpError.js'

/**
 * Agents page: every agent and automation, what each one does and with which model, how active it has
 * been across the manager's projects, and the settings that control it, per project.
 */

export const ACTIVITY_DAYS = 30

/** Automations that are not LLM agents but act on projects too. */
function automations() {
  return [
    {
      name: 'scheduler', label: 'Scheduling engine', kind: 'automation',
      description: 'Places tasks in sprints, sets their dates and assigns people by role, skills and workload. It follows fixed rules instead of an LLM, so the same plan always gets the same schedule.',
      triggers: ['After a plan is written', 'When a task changes status or the team changes', 'Every hour'],
      recordedAs: 'orchestrator',
      settingsNote: 'Assigning, emailing and reassigning are set on the Orchestrator Agent, which runs it. Sprint length and dates are on each project’s AI tab.',
    },
    {
      name: 'github', label: 'GitHub sync', kind: 'automation',
      description: 'Links branches, commits and pull requests to the tasks whose keys they mention, and can move those tasks on the board. It never marks a task Done.',
      triggers: [
        env.github.webhookUrl ? 'When GitHub sends a push or pull request event' : `Every ${env.github.syncMinutes} minutes`,
        'When the Development tab is opened, or you press Sync now',
      ],
    },
  ]
}

async function activityByAgent(projectIds) {
  const since = new Date(Date.now() - ACTIVITY_DAYS * 86_400_000)
  const [runs, decisions] = await Promise.all([
    AgentRun.aggregate([
      { $match: { project: { $in: projectIds }, createdAt: { $gte: since } } },
      {
        $group: {
          _id: '$agent', runs: { $sum: 1 }, failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          llmCalls: { $sum: '$llm.calls' }, tokens: { $sum: '$llm.tokens' }, lastAt: { $max: '$createdAt' },
        },
      },
    ]),
    AuditLog.aggregate([
      { $match: { project: { $in: projectIds }, at: { $gte: since } } },
      { $group: { _id: '$agent', decisions: { $sum: 1 }, lastAt: { $max: '$at' } } },
    ]),
  ])
  const by = new Map()
  const entry = (name) => {
    if (!by.has(name)) by.set(name, { runs: 0, failed: 0, llmCalls: 0, tokens: 0, decisions: 0, lastActiveAt: null })
    return by.get(name)
  }
  const later = (a, b) => (!a || (b && b > a) ? b : a)
  for (const r of runs) Object.assign(entry(r._id), { runs: r.runs, failed: r.failed, llmCalls: r.llmCalls, tokens: r.tokens, lastActiveAt: later(entry(r._id).lastActiveAt, r.lastAt) })
  for (const d of decisions) Object.assign(entry(d._id), { decisions: d.decisions, lastActiveAt: later(entry(d._id).lastActiveAt, d.lastAt) })
  return by
}

export async function getAgents(req, res) {
  const projects = await Project.find({ owner: req.user._id }).sort({ createdAt: -1 }).select('name key github.autoTransition github.repos.repoId').lean()
  const ids = projects.map((p) => p._id)
  const [memories, activity] = await Promise.all([
    ProjectMemory.find({ project: { $in: ids } }).select('project approvals agentSettings').lean(),
    activityByAgent(ids),
  ])
  const memoryOf = new Map(memories.map((m) => [String(m.project), m]))
  const none = { runs: 0, failed: 0, llmCalls: 0, tokens: 0, decisions: 0, lastActiveAt: null }

  const agents = agentProfiles().map((a) => ({
    ...a,
    kind: 'llm',
    uses: a.uses.map(({ skill, label, tier, reasoning }) => ({ skill, label, tier, model: llmModels[tier], reasoning })),
    actions: AGENT_ACTIONS.filter((x) => x.agent === a.name).map(({ action, label, default: mode }) => ({ action, label, default: mode })),
    settings: Object.entries(AGENT_SETTINGS).filter(([, s]) => s.agent === a.name).map(([key, s]) => ({ key, label: s.label, default: s.default, requires: s.requires ?? null })),
    activity: activity.get(a.name) ?? none,
  }))
  const auto = automations().map((a) => ({
    ...a,
    uses: [],
    actions: [],
    settings: a.name === 'github' ? [{ key: 'autoTransition', label: AUTO_TRANSITION_LABEL, default: true, requires: null }] : [],
    // The scheduling engine's decisions are recorded under the Orchestrator, which runs it.
    activity: a.recordedAs ? null : activity.get(a.name) ?? none,
  }))

  res.json({
    llm: { configured: llmConfigured, ...llmSettings, models: llmModels },
    activityDays: ACTIVITY_DAYS,
    agents: [...agents, ...auto],
    projects: projects.map((p) => projectSettings(p, memoryOf.get(String(p._id)))),
  })
}

/** Applies one change to one or more of the manager's projects, as on each project's AI settings. */
export async function updateAgentSettings(req, res) {
  const ids = Array.isArray(req.body.projects) ? [...new Set(req.body.projects.map(String))] : []
  if (!ids.length || !ids.every((id) => mongoose.isValidObjectId(id))) throw new HttpError(422, 'Choose at least one project')
  const changes = parseChanges(req.body)
  const projects = await Project.find({ _id: { $in: ids }, owner: req.user._id }).select('name key github.autoTransition github.repos.repoId')
  if (projects.length !== ids.length) throw new HttpError(404, 'Project not found')

  const decision = `Changed agent settings: ${describeChanges(changes)}`
  const updated = []
  for (const project of projects) {
    const memory = await getMemory(project._id)
    const before = projectSettings(project, memory)
    if (changes.approvals) {
      memory.approvals = { ...memory.approvals, ...changes.approvals }
      memory.markModified('approvals')
    }
    if (changes.settings) {
      memory.agentSettings = { ...memory.agentSettings, ...changes.settings }
      memory.markModified('agentSettings')
    }
    await memory.save()
    if (changes.autoTransition !== undefined) {
      project.set('github.autoTransition', changes.autoTransition)
      await project.save()
    }
    const after = projectSettings(project, memory)
    await audit(project._id, {
      agent: 'manager', action: 'update_agent_settings', entityType: 'ProjectMemory', entityId: memory._id,
      decision, reason: 'Changed by the manager on the Agents page.',
      previousState: { approvals: before.approvals, settings: before.settings, autoTransition: before.autoTransition },
      newState: { approvals: after.approvals, settings: after.settings, autoTransition: after.autoTransition },
    })
    updated.push(after)
  }
  res.json({ projects: updated, message: `Saved for ${projects.length} project${projects.length === 1 ? '' : 's'}` })
}
