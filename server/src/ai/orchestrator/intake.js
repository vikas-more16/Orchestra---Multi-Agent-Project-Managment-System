import { FormRequest } from '../../models/FormRequest.js'
import { Project } from '../../models/Project.js'
import { projectAllows } from '../../billing/service.js'
import { getAgent } from '../agents/registry.js'
import { audit } from '../audit.js'
import { llmConfigured } from '../llm.js'
import { getMemory, loadContext } from '../memory/projectMemory.js'
import { requestPlanning, stateFacts } from './index.js'
import { enqueue, startRun } from './runs.js'

/**
 * Client requests: change requests and bug reports become requirements the Planning Agent plans
 * (and the manager approves); questions get a reply drafted by the Orchestrator.
 */

const TYPE_LABEL = { change: 'Change request', bug: 'Bug report', question: 'Question' }

function requirementText(r) {
  const parts = r.type === 'bug'
    ? [
        `Fix a reported bug: ${r.title}.`,
        r.area && `Affected area/feature: ${r.area}.`,
        r.categories?.length && `Symptoms: ${r.categories.join(', ')}.`,
        r.environment && `Environment: ${r.environment}.`,
        r.description,
        r.steps && `Steps to reproduce: ${r.steps}`,
        `Severity: ${r.priority}.`,
      ]
    : [
        `Client change request: ${r.title}.`,
        r.area && `Affected area/feature: ${r.area}.`,
        r.categories?.length && `Change type: ${r.categories.join(', ')}.`,
        r.description,
        r.reason && `Why it is needed: ${r.reason}`,
        `Requested priority: ${r.priority}.`,
        r.neededBy && `Needed by ${r.neededBy.toISOString().slice(0, 10)}.`,
      ]
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 1500)
}

/** Stores a validated request and hands it to the Orchestrator in the background. */
export async function submitRequest(projectId, fields, source) {
  const project = await Project.findByIdAndUpdate(projectId, { $inc: { formSeq: 1 } }, { returnDocument: 'after' })
  const request = await FormRequest.create({ ...fields, project: projectId, number: project.formSeq, source })
  await audit(projectId, {
    agent: source === 'client_link' ? 'client' : 'manager', action: 'submit_request',
    entityType: 'FormRequest', entityId: request._id,
    decision: `Request #${request.number} (${TYPE_LABEL[request.type]}): ${request.title}`,
    reason: source === 'client_link'
      ? `Sent by ${request.requester?.name || 'a client'} through the client request link.`
      : 'Logged by the manager.',
  })
  processRequest(projectId, request._id)
  return request
}

/** Runs in the project queue so it never races the agents writing to Project Memory. Never throws. */
function processRequest(projectId, requestId) {
  enqueue(projectId, null, async () => {
    const request = await FormRequest.findById(requestId)
    if (!request) return
    const runCtx = await startRun(projectId, { agent: 'orchestrator', action: 'intake_request', trigger: 'FORM_SUBMITTED' })
    try {
      if (request.type === 'question') {
        if (!llmConfigured) {
          await runCtx.finish('succeeded', `Request #${request.number} stored; no AI is configured to draft a reply.`)
          return
        }
        const plan = await projectAllows(projectId, 'ai')
        if (!plan.ok) {
          await runCtx.finish('succeeded', `Request #${request.number} stored; no AI reply was drafted. ${plan.message}`)
          return
        }
        await runCtx.step(`Drafting a reply to request #${request.number}`)
        const context = await loadContext(projectId)
        const asked = [
          request.title,
          request.area && `Area/feature: ${request.area}.`,
          request.categories?.length && `Topic: ${request.categories.join(', ')}.`,
          request.description,
        ].filter(Boolean).join(' ')
        const text = `A client${request.requester?.name ? ` (${request.requester.name})` : ''} asked through the project's request form: "${asked}". `
          + 'Write a short, friendly reply the manager can send to the client. Use only the project facts, do not name internal team members, and say so if the facts do not answer the question.'
        request.answer = await getAgent('orchestrator').skills.answerQuestion(runCtx, { text, context, facts: stateFacts(context) })
        request.status = 'answered'
        await request.save()
        await runCtx.finish('succeeded', `Drafted a reply to request #${request.number}.`)
        return
      }

      await runCtx.step(`Adding request #${request.number} to the requirements`)
      const id = `FRM-${request.number}`
      const memory = await getMemory(projectId)
      if (!memory.brd.requirements.some((r) => r.id === id)) {
        memory.brd.requirements.push({
          id, type: 'functional', text: requirementText(request), area: request.area || (request.type === 'bug' ? 'Bug fixes' : 'Client change requests'),
          acceptanceCriteria: request.type === 'bug' ? ['The reported problem no longer happens when following the steps to reproduce.'] : [],
          source: 'form',
        })
        memory.decisions.push({ at: new Date(), by: request.requester?.name || 'client', text: `Client request #${request.number} added as ${id}: ${request.title}` })
        await memory.save()
      }
      request.requirementIds = [id]
      await request.save()
      await audit(projectId, {
        agent: 'orchestrator', action: 'add_requirements', run: runCtx.run._id, inputContext: request.title,
        decision: `Stored request #${request.number} as requirement ${id}`,
        reason: 'A client request is planned like any other requirement, and the manager approves the result.',
        entityType: 'ProjectMemory', entityId: memory._id, newState: { requirements: [id] },
      })
      await runCtx.finish('succeeded', `Request #${request.number} is now requirement ${id}.${llmConfigured ? ' The Planning Agent will plan it.' : ''}`)
      // Queued behind this job: the Planning Agent picks up every requirement the backlog does not cover yet.
      if (llmConfigured) requestPlanning(projectId, 'FORM_SUBMITTED')
    } catch (err) {
      console.error(`[orchestrator] request #${request.number} failed for project ${projectId}:`, err)
      await runCtx.fail(err)
      request.status = 'failed'
      request.error = err.message
      await request.save()
    }
  }).catch((err) => console.error(`[orchestrator] could not process request ${requestId}:`, err))
}
