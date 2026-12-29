import mongoose from 'mongoose'

export const REQUEST_TYPES = ['change', 'bug', 'question']
export const REQUEST_PRIORITIES = ['Low', 'Medium', 'High', 'Critical']

/**
 * A request from a client or stakeholder: sent through the project's public request link, or logged
 * by the manager. Change requests and bug reports become requirements (FRM-<number>) that the
 * Planning Agent plans; questions get an AI-drafted reply.
 */
const formRequestSchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    number: { type: Number, required: true }, // shown as #12; its requirement is FRM-12
    type: { type: String, enum: REQUEST_TYPES, required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    area: { type: String, trim: true, maxlength: 120 }, // selected project feature/module/area
    categories: { type: [String], default: [] }, // quick-select checkboxes for change/bug
    environment: { type: String, trim: true, maxlength: 80 }, // bug reports: browser/device/environment
    description: { type: String, trim: true, maxlength: 4000 },
    reason: { type: String, trim: true, maxlength: 2000 }, // change requests: why it is needed
    steps: { type: String, trim: true, maxlength: 4000 }, // bug reports: steps to reproduce
    priority: { type: String, enum: REQUEST_PRIORITIES, default: 'Medium' },
    neededBy: Date,
    requester: {
      name: { type: String, trim: true, maxlength: 80 },
      email: { type: String, trim: true, lowercase: true, maxlength: 120 },
    },
    source: { type: String, enum: ['client_link', 'manager'], required: true },
    requirementIds: { type: [String], default: [] },
    // Stored outcome only. "Planning", "waiting for approval" and "accepted" are worked out from the
    // plan whenever the inbox is listed, so they can never drift out of date.
    status: { type: String, enum: ['open', 'answered', 'rejected', 'failed'], default: 'open' },
    answer: { type: String, maxlength: 6000 },
    error: String,
    decidedAt: Date,
  },
  { timestamps: true },
)

formRequestSchema.index({ project: 1, number: 1 }, { unique: true })

export const FormRequest = mongoose.model('FormRequest', formRequestSchema)
