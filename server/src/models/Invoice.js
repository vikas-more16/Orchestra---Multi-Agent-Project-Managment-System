import mongoose from 'mongoose'

/** A charge for a plan period. In demo mode nothing is charged, and each invoice says so. */
const invoiceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    number: { type: String, required: true, unique: true },
    plan: { type: String, required: true },
    interval: { type: String, enum: ['month', 'year'], required: true },
    amount: { type: Number, required: true }, // in cents
    currency: { type: String, default: 'usd' },
    status: { type: String, enum: ['paid', 'void'], default: 'paid' },
    provider: { type: String, default: 'demo' },
    reason: { type: String, enum: ['new', 'change', 'renewal'], default: 'new' },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false },
)

export const Invoice = mongoose.model('Invoice', invoiceSchema)
