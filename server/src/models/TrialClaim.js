import mongoose from 'mongoose'

/**
 * One free trial per email. The claim outlives the account, so deleting an account and signing up
 * again, or adding dots or a "+tag" to a Gmail address, does not give a second trial.
 */
const trialClaimSchema = new mongoose.Schema(
  {
    emailKey: { type: String, required: true, unique: true }, // normalised email, see billing/subscription.js
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    startedAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
  },
  { versionKey: false },
)

export const TrialClaim = mongoose.model('TrialClaim', trialClaimSchema)
