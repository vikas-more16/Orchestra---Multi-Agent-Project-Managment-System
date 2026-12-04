import { AGENT_SETTINGS, AI_ACTIONS } from '../config/constants.js'
import { HttpError } from '../utils/HttpError.js'
import { policyFor } from './orchestrator/policy.js'

/** Per-project agent settings as the Agents page reads and changes them. Pure: no database. */

const MODE_LABEL = { auto: 'Automatic', approval: 'Needs approval' }

// The actions the page offers: only those an agent checks, so every switch on the page has an effect.
export const AGENT_ACTIONS = Object.entries(AI_ACTIONS).filter(([, a]) => a.agent).map(([action, a]) => ({ action, ...a }))
export const AUTO_TRANSITION_LABEL = 'Move tasks on the board from branches, commits and pull requests'

/** One project's settings as the page shows them. */
export function projectSettings(project, memory) {
  const m = memory ?? {}
  return {
    id: String(project._id),
    key: project.key,
    name: project.name,
    approvals: Object.fromEntries(AGENT_ACTIONS.map(({ action }) => [action, policyFor(m, action)])),
    settings: Object.fromEntries(Object.keys(AGENT_SETTINGS).map((key) => [key, m.agentSettings?.[key] ?? AGENT_SETTINGS[key].default])),
    autoTransition: project.github?.autoTransition ?? true,
    repos: project.github?.repos?.length ?? 0,
  }
}

/** Validates a settings change from the page. Throws an HttpError for anything it does not know. */
export function parseChanges(body = {}) {
  const changes = {}
  if (body.approvals !== undefined) {
    if (typeof body.approvals !== 'object' || body.approvals === null) throw new HttpError(422, 'approvals must be an object')
    for (const [action, mode] of Object.entries(body.approvals)) {
      if (!AGENT_ACTIONS.some((a) => a.action === action) || !MODE_LABEL[mode]) throw new HttpError(422, `Invalid approval setting: ${action}`)
    }
    changes.approvals = body.approvals
  }
  if (body.settings !== undefined) {
    if (typeof body.settings !== 'object' || body.settings === null) throw new HttpError(422, 'settings must be an object')
    for (const [key, value] of Object.entries(body.settings)) {
      if (!AGENT_SETTINGS[key] || typeof value !== 'boolean') throw new HttpError(422, `Invalid agent setting: ${key}`)
    }
    changes.settings = body.settings
  }
  if (body.autoTransition !== undefined) {
    if (typeof body.autoTransition !== 'boolean') throw new HttpError(422, 'autoTransition must be true or false')
    changes.autoTransition = body.autoTransition
  }
  if (!Object.keys(changes).length) throw new HttpError(422, 'Nothing to change')
  return changes
}

/** The change in words, for the audit trail. */
export function describeChanges({ approvals = {}, settings = {}, autoTransition }) {
  return [
    ...Object.entries(approvals).map(([action, mode]) => `${AI_ACTIONS[action].label}: ${MODE_LABEL[mode]}`),
    ...Object.entries(settings).map(([key, on]) => `${AGENT_SETTINGS[key].label}: ${on ? 'on' : 'off'}`),
    ...(autoTransition === undefined ? [] : [`${AUTO_TRANSITION_LABEL}: ${autoTransition ? 'on' : 'off'}`]),
  ].join('; ')
}
