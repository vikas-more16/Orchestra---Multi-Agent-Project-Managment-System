import crypto from 'node:crypto'
import { PAID_PLANS, PLANS, publicPlans } from '../config/plans.js'
import { AgentRun } from '../models/AgentRun.js'
import { Invoice } from '../models/Invoice.js'
import { Project } from '../models/Project.js'
import { TeamMember } from '../models/TeamMember.js'
import { TrialClaim } from '../models/TrialClaim.js'
import { User } from '../models/User.js'
import { HttpError } from '../utils/HttpError.js'
import {
  addInterval, blockReason, daysLeft, emailKey, entitlements, resolveSubscription, trialEnd, usageWindow,
} from './subscription.js'

/**
 * Billing: the free trial, plan changes and the limit checks the rest of the server calls.
 * Payments run in demo mode: checkout activates the plan and records an invoice, and no card is charged.
 */

export const BILLING_MODE = 'demo'

/** A request the account's plan does not allow. 402 Payment Required, with a code the client can act on. */
export class PlanError extends HttpError {
  constructor(message) {
    super(402, message)
    this.code = 'plan_required'
  }
}

const invoiceNumber = () => `INV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`

/**
 * Starts the free trial the first time an account is seen, if its email has never had one.
 * Safe to call on every request: it does nothing once the check has run.
 */
export async function ensureTrial(user, now = new Date()) {
  if (user.subscription?.plan || user.subscription?.trialCheckedAt) return
  const key = emailKey(user.email)
  let claim
  try {
    claim = await TrialClaim.create({ emailKey: key, user: user._id, startedAt: now, endsAt: trialEnd(now) })
  } catch (err) {
    if (err.code !== 11000) throw err
    // Claimed already: by this account in a parallel request (then it is still ours), or by another one.
    claim = await TrialClaim.findOne({ emailKey: key })
    if (String(claim?.user) !== String(user._id)) claim = null
  }
  user.subscription = claim
    ? { plan: 'trial', provider: BILLING_MODE, startedAt: claim.startedAt, currentPeriodStart: claim.startedAt, currentPeriodEnd: claim.endsAt, trialCheckedAt: now }
    : { trialCheckedAt: now }
  await user.save()
}

/** The account's subscription now. Records the renewals of a paid plan that passed since it was last read. */
export async function loadSubscription(user, now = new Date()) {
  await ensureTrial(user, now)
  const resolved = resolveSubscription(user.subscription, now)
  if (resolved.renewals.length) {
    const plan = PLANS[resolved.plan]
    await Invoice.insertMany(resolved.renewals.map((r) => ({
      user: user._id, number: invoiceNumber(), plan: resolved.plan, interval: resolved.interval,
      amount: plan.price[resolved.interval] * 100, provider: user.subscription.provider ?? BILLING_MODE, reason: 'renewal',
      periodStart: r.start, periodEnd: r.end,
    })))
    user.subscription.currentPeriodStart = resolved.periodStart
    user.subscription.currentPeriodEnd = resolved.periodEnd
    await user.save()
  }
  return resolved
}

/** What the account uses now: projects, team members, and AI runs in the current monthly window. */
export async function usageFor(userId, window) {
  const projects = await Project.find({ owner: userId }).select('_id').lean()
  const ids = projects.map((p) => p._id)
  const [members, aiRuns] = await Promise.all([
    TeamMember.countDocuments({ owner: userId, status: { $ne: 'declined' } }),
    // A run counts once it has used the LLM: planning, a chat message, a status report or a portal reply.
    window ? AgentRun.countDocuments({ project: { $in: ids }, createdAt: { $gte: window.start }, 'llm.calls': { $gt: 0 } }) : 0,
  ])
  return { projects: ids.length, members, aiRuns }
}

async function check(user, what, now = new Date()) {
  const resolved = await loadSubscription(user, now)
  const window = usageWindow(resolved, now)
  const usage = await usageFor(user._id, window)
  return blockReason({ resolved, usage, window, what })
}

/** Throws a PlanError when the account's plan does not allow `what`. */
export async function assertAllowed(user, what) {
  const reason = await check(user, what)
  if (reason) throw new PlanError(reason)
}

/**
 * The same check for work that starts in the background (a BRD upload, a client request, a follow-up
 * from chat), where there is no signed-in user to answer: { ok, message }.
 */
export async function projectAllows(projectId, what) {
  const project = await Project.findById(projectId).select('owner').lean()
  const user = project && await User.findById(project.owner)
  if (!user) return { ok: false, message: 'The project owner no longer exists.' }
  const reason = await check(user, what)
  return { ok: !reason, message: reason }
}

/** Everything the Billing page shows. */
export async function billingState(user, now = new Date()) {
  const resolved = await loadSubscription(user, now)
  const window = usageWindow(resolved, now)
  const [usage, invoices, claim] = await Promise.all([
    usageFor(user._id, window),
    Invoice.find({ user: user._id }).sort({ createdAt: -1 }).limit(24).lean(),
    TrialClaim.findOne({ emailKey: emailKey(user.email) }).lean(),
  ])
  const { active, limits } = entitlements(resolved)
  return {
    mode: BILLING_MODE,
    plans: publicPlans(),
    subscription: {
      plan: resolved.plan,
      planName: resolved.plan ? PLANS[resolved.plan].name : null,
      status: resolved.status,
      active,
      interval: resolved.interval ?? null,
      periodStart: resolved.periodStart ?? null,
      periodEnd: resolved.periodEnd ?? null,
      cancelAtPeriodEnd: Boolean(resolved.cancelAtPeriodEnd),
      daysLeft: daysLeft(resolved.periodEnd, now),
    },
    // Whether this email has had its free trial, and whether that was on this account.
    trial: { used: Boolean(claim), ownAccount: claim ? String(claim.user) === String(user._id) : false, endsAt: claim?.endsAt ?? null },
    limits: resolved.plan ? PLANS[resolved.plan].limits : limits,
    usage,
    usageWindow: window,
    invoices: invoices.map((i) => ({
      id: i._id, number: i.number, plan: PLANS[i.plan]?.name ?? i.plan, interval: i.interval, amount: i.amount, currency: i.currency,
      status: i.status, provider: i.provider, reason: i.reason, periodStart: i.periodStart, periodEnd: i.periodEnd, createdAt: i.createdAt,
    })),
  }
}

/**
 * Demo checkout: switches the account to a paid plan from now, and records the invoice.
 * A plan the account has already outgrown (more projects or members than it allows) is refused.
 */
export async function checkout(user, { plan, interval }, now = new Date()) {
  if (!PAID_PLANS.includes(plan)) throw new HttpError(422, 'Choose a plan')
  if (!['month', 'year'].includes(interval)) throw new HttpError(422, 'Choose monthly or yearly billing')
  const resolved = await loadSubscription(user, now)
  if (resolved.plan === plan && resolved.interval === interval && resolved.status === 'active') {
    throw new HttpError(409, `You are already on the ${PLANS[plan].name} plan`)
  }
  const target = PLANS[plan]
  const usage = await usageFor(user._id, null)
  const tooMany = (limit, used) => limit !== null && used > limit
  if (tooMany(target.limits.projects, usage.projects)) {
    throw new HttpError(409, `${target.name} includes ${target.limits.projects} projects and you have ${usage.projects}. Delete some projects first, or choose a bigger plan.`)
  }
  if (tooMany(target.limits.members, usage.members)) {
    throw new HttpError(409, `${target.name} includes ${target.limits.members} team members and you have ${usage.members}. Remove some first, or choose a bigger plan.`)
  }

  const periodEnd = addInterval(now, interval)
  const isChange = ['active', 'canceling'].includes(resolved.status)
  await Invoice.create({
    user: user._id, number: invoiceNumber(), plan, interval, amount: target.price[interval] * 100,
    provider: BILLING_MODE, reason: isChange ? 'change' : 'new', periodStart: now, periodEnd,
  })
  user.subscription = {
    plan, interval, provider: BILLING_MODE, startedAt: now, currentPeriodStart: now, currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: false, trialCheckedAt: user.subscription?.trialCheckedAt ?? now,
  }
  await user.save()
}

/** Cancels at the end of the period (the plan stays until then), or undoes that. */
export async function setCancelAtPeriodEnd(user, cancel) {
  const resolved = await loadSubscription(user)
  if (!['active', 'canceling'].includes(resolved.status)) throw new HttpError(409, 'There is no paid plan to change')
  user.subscription.cancelAtPeriodEnd = cancel
  await user.save()
}
