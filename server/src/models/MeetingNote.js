import mongoose from 'mongoose'

export const MEETING_KINDS = ['standup', 'planning', 'client', 'review', 'note']

/**
 * Short notes the team keeps in the Docs tab: a meeting (stand-up, sprint planning, client call,
 * review) or a quick note. The latest notes are shared with the Orchestrator, so it can answer
 * questions such as "what did we agree with the client?".
 */
const meetingNoteSchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    kind: { type: String, enum: MEETING_KINDS, default: 'note' },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    date: { type: Date, required: true },
    attendees: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
    notes: { type: String, trim: true, maxlength: 5000, default: '' },
    decisions: { type: [{ type: String, trim: true, maxlength: 300 }], default: [] },
    actionItems: {
      type: [{
        _id: false,
        text: { type: String, required: true, trim: true, maxlength: 300 },
        owner: { type: String, trim: true, maxlength: 80 },
        done: { type: Boolean, default: false },
      }],
      default: [],
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
)

meetingNoteSchema.index({ project: 1, date: -1 })

export const MeetingNote = mongoose.model('MeetingNote', meetingNoteSchema)
