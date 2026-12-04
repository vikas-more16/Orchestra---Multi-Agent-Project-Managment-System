import mongoose from 'mongoose'

const { ObjectId } = mongoose.Schema.Types

export const DEV_KINDS = ['branch', 'commit', 'pull_request']

/**
 * One branch, commit or pull request from a repository linked to a project, mirrored from GitHub.
 * `keys` are the task keys it mentions. They are resolved to work items when read, so activity pushed
 * before the Planning Agent created a task links up as soon as the task exists.
 */
const devActivitySchema = new mongoose.Schema(
  {
    project: { type: ObjectId, ref: 'Project', required: true },
    repo: { type: String, required: true }, // "owner/name"
    repoId: { type: Number, required: true },
    kind: { type: String, enum: DEV_KINDS, required: true },
    ref: { type: String, required: true }, // branch name, commit sha or PR number
    title: { type: String, maxlength: 300 },
    url: String,
    author: { login: String, name: String, avatarUrl: String },
    keys: { type: [String], default: [] },
    // Pull request: open, draft, merged or closed. Branch: active.
    state: String,
    // Branch / pull request details.
    headRef: String,
    baseRef: String,
    sha: String,
    baseSha: String, // default-branch head when ahead/behind were computed (skips re-comparing)
    aheadBy: Number,
    behindBy: Number,
    lastCommitAt: Date,
    // Commit: the branches it was seen on.
    branches: { type: [String], default: [] },
    // Times on GitHub.
    createdAtRemote: Date,
    updatedAtRemote: Date,
    mergedAt: Date,
    closedAt: Date,
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
)

devActivitySchema.index({ project: 1, repoId: 1, kind: 1, ref: 1 }, { unique: true })
devActivitySchema.index({ project: 1, keys: 1 })
devActivitySchema.index({ project: 1, kind: 1, updatedAtRemote: -1 })

export const DevActivity = mongoose.model('DevActivity', devActivitySchema)
