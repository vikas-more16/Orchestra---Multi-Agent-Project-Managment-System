import { FormRequest } from '../../models/FormRequest.js'
import { PendingAction } from '../../models/PendingAction.js'
import { audit } from '../audit.js'
import { proposalRefs } from '../engine/impact.js'
import { getMemory } from '../memory/projectMemory.js'
import { enqueue } from './runs.js'

/** Requirement ids already in a plan that waits for the manager, so planning does not propose them twice. */
export async function requirementsAwaitingApproval(projectId) {
  const pending = await PendingAction.find({ project: projectId, action: 'apply_plan', status: 'pending' }).select('payload').lean()
  const ids = new Set()
  for (const p of pending) for (const r of proposalRefs(p.payload?.proposal)) ids.add(r)
  return ids
}

/**
 * The manager rejected a plan: the client requests it would have delivered are declined, and their
 * requirements leave Project Memory so the Planning Agent does not propose them again.
 * Runs in the background through the project queue; never throws.
 */
export function declineRequestsInProposal(projectId, proposal) {
  const formIds = [...proposalRefs(proposal)].filter((r) => r.startsWith('FRM-'))
  if (!formIds.length) return Promise.resolve()
  return enqueue(projectId, null, async () => {
    const memory = await getMemory(projectId)
    const before = memory.brd.requirements.length
    memory.brd.requirements = memory.brd.requirements.filter((r) => !(r.source === 'form' && formIds.includes(r.id)))
    if (memory.brd.requirements.length !== before) {
      memory.decisions.push({ at: new Date(), by: 'manager', text: `Declined client request requirement(s): ${formIds.join(', ')}` })
      await memory.save()
    }
    const res = await FormRequest.updateMany(
      { project: projectId, requirementIds: { $in: formIds }, status: 'open' },
      { $set: { status: 'rejected', decidedAt: new Date() } },
    )
    if (res.modifiedCount) {
      await audit(projectId, {
        agent: 'orchestrator', action: 'decline_requests', decision: `Declined ${res.modifiedCount} client request(s)`,
        reason: 'The manager rejected the plan that would deliver them.', newState: { requirements: formIds },
      })
    }
  }).catch((err) => console.error(`[orchestrator] could not decline requests for project ${projectId}:`, err))
}
