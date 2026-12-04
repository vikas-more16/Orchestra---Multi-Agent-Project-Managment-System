import { StatusReport } from '../../models/StatusReport.js'
import { HttpError } from '../../utils/HttpError.js'
import { getAgent } from '../agents/registry.js'
import { audit } from '../audit.js'
import { buildReport, reportFacts } from '../engine/metrics.js'
import { llmConfigured } from '../llm.js'
import { loadContext } from '../memory/projectMemory.js'
import { stateFacts } from './index.js'
import { enqueue, startRun } from './runs.js'

/**
 * Status reports for the Reports tab. The Reporting Agent writes them in the project queue, like every
 * other agent job, so the run shows in AI Orchestrator and the result lands in the audit trail.
 */

const HEALTH_LABEL = { on_track: 'on track', at_risk: 'at risk', off_track: 'off track' }

// Projects with a report queued or being written. A queued job has no AgentRun yet, so the run alone
// cannot tell the Reports tab that one is on its way.
const pending = new Set()
export const isWritingReport = (projectId) => pending.has(String(projectId))

/** Queues a status report. Asking again while one is on its way does nothing. */
export function requestStatusReport(projectId) {
  if (!llmConfigured) throw new HttpError(503, 'AI agents are not configured on the server (LLM_API_KEY is missing).')
  const key = String(projectId)
  if (pending.has(key)) return
  pending.add(key)
  enqueue(projectId, 'status_report', () => writeReport(projectId))
    .catch((err) => console.error(`[reporting] could not write a status report for project ${projectId}:`, err))
    .finally(() => pending.delete(key))
}

async function writeReport(projectId) {
  const runCtx = await startRun(projectId, { agent: 'reporting', action: 'status_report', trigger: 'USER_REQUEST' })
  try {
    await runCtx.step('Measuring progress, velocity and the schedule')
    const context = await loadContext(projectId)
    const tasks = context.items.filter((i) => i.type === 'task')
    const report = buildReport({ tasks, sprints: context.sprints, memory: context.memory })

    await runCtx.step('Writing the status report')
    const written = await getAgent('reporting').skills.writeStatusReport(runCtx, {
      context, facts: stateFacts(context), metrics: reportFacts(report), health: report.health,
    })
    const { progress: p, schedule } = report
    const doc = await StatusReport.create({
      project: projectId,
      run: runCtx.run._id,
      health: report.health.health,
      healthReasons: report.health.reasons,
      ...written,
      metrics: {
        percent: p.percent, hoursDone: p.hours.done, hoursTotal: p.hours.total, tasksDone: p.tasks.done, tasksTotal: p.tasks.total,
        overdue: p.overdue.length, unassigned: p.unassigned.length, finishedLast7Days: p.completedLast7Days.tasks,
        velocity: report.velocity, deadline: schedule.deadline, forecast: schedule.forecast, lateDays: schedule.lateDays,
      },
    })
    await audit(projectId, {
      agent: 'reporting', action: 'write_status_report', run: runCtx.run._id,
      entityType: 'StatusReport', entityId: doc._id,
      decision: `Status report: ${doc.headline}`,
      reason: `The project is ${HEALTH_LABEL[doc.health]}. ${doc.healthReasons.join(' ')}`,
    })
    await runCtx.finish('succeeded', `Wrote a status report: the project is ${HEALTH_LABEL[doc.health]}.`)
  } catch (err) {
    console.error(`[reporting] status report failed for project ${projectId}:`, err)
    await runCtx.fail(err)
    await audit(projectId, { agent: 'reporting', action: 'status_report_failed', run: runCtx.run._id, decision: 'Run failed', reason: err.message })
  }
}
