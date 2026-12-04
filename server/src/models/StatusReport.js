import mongoose from 'mongoose'

const { ObjectId } = mongoose.Schema.Types

export const HEALTH = ['on_track', 'at_risk', 'off_track']

/**
 * A status report the Reporting Agent wrote for the Reports tab. The health and the metrics snapshot come
 * from the deterministic metrics engine; only the wording comes from the LLM.
 */
const statusReportSchema = new mongoose.Schema(
  {
    project: { type: ObjectId, ref: 'Project', required: true },
    health: { type: String, enum: HEALTH, required: true },
    healthReasons: { type: [String], default: [] },
    headline: { type: String, maxlength: 300 },
    summary: { type: String, maxlength: 2000 },
    highlights: { type: [String], default: [] },
    risks: { type: [String], default: [] },
    nextSteps: { type: [String], default: [] },
    // The numbers as they were when the report was written.
    metrics: {
      percent: Number,
      hoursDone: Number,
      hoursTotal: Number,
      tasksDone: Number,
      tasksTotal: Number,
      overdue: Number,
      unassigned: Number,
      finishedLast7Days: Number,
      velocity: Number,
      deadline: String,
      forecast: String,
      lateDays: Number,
    },
    run: { type: ObjectId, ref: 'AgentRun' },
  },
  { timestamps: true },
)

statusReportSchema.index({ project: 1, createdAt: -1 })

export const StatusReport = mongoose.model('StatusReport', statusReportSchema)
