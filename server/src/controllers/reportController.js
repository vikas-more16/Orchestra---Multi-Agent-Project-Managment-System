import { buildReport } from '../ai/engine/metrics.js'
import { llmConfigured } from '../ai/llm.js'
import { getMemory } from '../ai/memory/projectMemory.js'
import { isWritingReport, requestStatusReport } from '../ai/orchestrator/statusReports.js'
import { AgentRun } from '../models/AgentRun.js'
import { Sprint } from '../models/Sprint.js'
import { StatusReport } from '../models/StatusReport.js'
import { WorkItem } from '../models/WorkItem.js'
import { HttpError } from '../utils/HttpError.js'
import { assertAllowed } from '../billing/service.js'

const TASK_FIELDS = 'key title status estimateHours sprint dueDate plannedStart plannedEnd createdAt updatedAt completedAt assignment.state requiredRole blockedBy'

const publicReport = ({ _id, project, run, __v, ...report }) => ({ id: _id, ...report })

/** Reports tab: progress, burndown, velocity and the Reporting Agent's status reports. */
export async function getReports(req, res) {
  const project = req.project._id
  const [tasks, sprints, memory, reports, lastRun] = await Promise.all([
    WorkItem.find({ project, type: 'task' }).select(TASK_FIELDS).lean(),
    Sprint.find({ project }).sort({ number: 1 }).lean(),
    getMemory(project),
    StatusReport.find({ project }).sort({ createdAt: -1 }).limit(20).lean(),
    AgentRun.findOne({ project, action: 'status_report' }).sort({ createdAt: -1 }).select('status error').lean(),
  ])
  res.json({
    ...buildReport({ tasks, sprints, memory }),
    statusReports: reports.map(publicReport),
    writer: {
      configured: llmConfigured,
      writing: isWritingReport(project) || lastRun?.status === 'running',
      // The latest attempt failed (a later success would be the latest run instead).
      error: lastRun?.status === 'failed' ? lastRun.error : null,
    },
  })
}

export async function createStatusReport(req, res) {
  await assertAllowed(req.user, 'statusReports')
  await assertAllowed(req.user, 'ai')
  if (!(await WorkItem.exists({ project: req.project._id, type: 'task' }))) {
    throw new HttpError(422, 'There is nothing to report yet. Run the Planning Agent first.')
  }
  requestStatusReport(req.project._id)
  res.status(202).json({ message: 'The Reporting Agent is writing the report' })
}
