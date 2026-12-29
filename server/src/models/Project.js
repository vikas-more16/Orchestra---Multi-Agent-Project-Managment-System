import mongoose from 'mongoose'
import { PROJECT_MODEL_IDS, PROJECT_TABS } from '../config/constants.js'

const projectSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    key: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z][A-Z0-9]{1,9}$/ },
    description: { type: String, trim: true, maxlength: 500 },
    // Enforced in the controller so projects created before this field existed stay valid.
    model: { type: String, enum: PROJECT_MODEL_IDS },
    // Counter for work item keys (MBP-1, MBP-2, ...).
    workItemSeq: { type: Number, default: 0 },
    // Counter for client request numbers (#1, #2, ...).
    formSeq: { type: Number, default: 0 },
    // Public client request page at /request/<token>. The link only allows submitting requests.
    intake: {
      token: String,
      enabled: { type: Boolean, default: false },
    },
    // Ordered list of visible tabs; empty means "never customised", which shows every tab.
    tabs: { type: [{ type: String, enum: PROJECT_TABS }], default: undefined },
    brd: {
      fileId: mongoose.Schema.Types.ObjectId, // GridFS file in the "brd" bucket
      docType: { type: String, enum: ['brd', 'synopsis'], default: 'brd' },
      originalName: String,
      mimeType: String,
      size: Number,
      uploadedAt: Date,
    },
    // GitHub repositories linked on the Development tab.
    github: {
      repos: {
        type: [{
          repoId: { type: Number, required: true },
          fullName: { type: String, required: true },
          defaultBranch: { type: String, default: 'main' },
          private: Boolean,
          htmlUrl: String,
          linkedAt: { type: Date, default: Date.now },
          lastSyncedAt: Date,
          syncError: String,
          webhookId: Number,
        }],
        default: [],
      },
      // Move tasks forward from git activity: branch or commit → In Progress, pull request → In Review.
      autoTransition: { type: Boolean, default: true },
    },
  },
  { timestamps: true },
)

projectSchema.index({ 'github.repos.repoId': 1 })

projectSchema.index({ owner: 1, key: 1 }, { unique: true })
projectSchema.index({ 'intake.token': 1 }, { unique: true, sparse: true })

// Older projects can still have tabs saved that the app no longer has. A replaced tab takes its
// successor's place (Releases became Members); a removed one (Code, Deployments) is dropped. Either way
// the project stays valid on its next save and the client is never sent a tab it cannot show.
const RENAMED_TABS = { releases: 'members' }
const knownTabs = (tabs) => [...new Set((tabs ?? []).map((t) => RENAMED_TABS[t] ?? t))].filter((t) => PROJECT_TABS.includes(t))

projectSchema.pre('validate', function dropRemovedTabs() {
  if (this.tabs?.some((t) => !PROJECT_TABS.includes(t))) this.tabs = knownTabs(this.tabs)
})

projectSchema.methods.toPublic = function toPublic() {
  const tabs = knownTabs(this.tabs)
  return {
    id: this._id,
    name: this.name,
    key: this.key,
    description: this.description,
    model: this.model,
    tabs: tabs.length ? tabs : PROJECT_TABS,
    brd: this.brd?.fileId
      ? {
          name: this.brd.originalName,
          size: this.brd.size,
          mimeType: this.brd.mimeType,
          uploadedAt: this.brd.uploadedAt,
          docType: this.brd.docType || 'brd',
        }
      : null,
    createdAt: this.createdAt,
  }
}

export const Project = mongoose.model('Project', projectSchema)
