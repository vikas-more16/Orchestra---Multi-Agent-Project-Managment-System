import { FEATURES, PLANS, TRIAL_DAYS } from '../config/plans.js'

/**
 * Subscription rules, with no database: the status of a subscription at a given time, the monthly
 * window AI runs are counted in, and whether an account may do something. Unit-tested.
 */

const DAY = 86_400_000
export const ACTIVE_STATUSES = new Set(['trialing', 'active', 'canceling'])
const NO_LIMITS = { projects: 0, members: 0, aiRuns: 0 }
const fmt = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/**
 * The key one free trial is tied to. Gmail ignores dots and anything after "+", so
 * j.doe+x@gmail.com and jdoe@googlemail.com are the same inbox; other providers only drop "+tags".
 */
export function emailKey(email) {
  const [local = '', domain = ''] = String(email ?? '').trim().toLowerCase().split('@')
  const host = domain === 'googlemail.com' ? 'gmail.com' : domain
  let name = local.split('+')[0]
  if (host === 'gmail.com') name = name.replaceAll('.', '')
  return `${name}@${host}`
}

export const trialEnd = (start) => new Date(start.getTime() + TRIAL_DAYS * DAY)

/** `n` months or years after `date`. The 31st becomes the last day of a shorter month, as in billing. */
export function addInterval(date, interval, n = 1) {
  const d = new Date(date)
  const day = d.getDate()
  d.setDate(1)
  if (interval === 'year') d.setFullYear(d.getFullYear() + n)
  else d.setMonth(d.getMonth() + n)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  d.setDate(Math.min(day, last))
  return d
}

/** The period of `interval` that contains `now`, counted from `anchor`. */
export function periodAt(anchor, interval, now) {
  const a = new Date(anchor)
  let k = interval === 'year' ? now.getFullYear() - a.getFullYear() : (now.getFullYear() - a.getFullYear()) * 12 + now.getMonth() - a.getMonth()
  k = Math.max(0, k)
  while (k > 0 && addInterval(a, interval, k) > now) k -= 1
  while (addInterval(a, interval, k + 1) <= now) k += 1
  return { index: k, start: addInterval(a, interval, k), end: addInterval(a, interval, k + 1) }
}

/**
 * What a stored subscription means at `now`. Paid plans renew by themselves unless cancelled; the
 * periods that passed since the stored one are returned as `renewals`, so the caller can record them.
 */
export function resolveSubscription(sub, now = new Date()) {
  if (!sub?.plan || !PLANS[sub.plan]) return { plan: null, status: 'none', renewals: [] }
  const base = { plan: sub.plan, interval: sub.interval ?? null, startedAt: sub.startedAt, cancelAtPeriodEnd: Boolean(sub.cancelAtPeriodEnd), renewals: [] }
  const end = new Date(sub.currentPeriodEnd)

  if (sub.plan === 'trial') {
    return { ...base, interval: null, periodStart: sub.currentPeriodStart, periodEnd: end, status: now < end ? 'trialing' : 'expired' }
  }
  if (now < end) {
    return { ...base, periodStart: sub.currentPeriodStart, periodEnd: end, status: sub.cancelAtPeriodEnd ? 'canceling' : 'active' }
  }
  if (sub.cancelAtPeriodEnd) return { ...base, periodStart: sub.currentPeriodStart, periodEnd: end, status: 'expired' }

  const stored = periodAt(sub.startedAt, sub.interval, new Date(end.getTime() - 1))
  const current = periodAt(sub.startedAt, sub.interval, now)
  const renewals = []
  for (let k = stored.index + 1; k <= current.index && renewals.length < 60; k += 1) {
    renewals.push({ start: addInterval(sub.startedAt, sub.interval, k), end: addInterval(sub.startedAt, sub.interval, k + 1) })
  }
  return { ...base, periodStart: current.start, periodEnd: current.end, status: 'active', renewals }
}

/** The monthly window AI runs are counted in: from the day the plan started, every month. */
export function usageWindow(resolved, now = new Date()) {
  if (!ACTIVE_STATUSES.has(resolved.status)) return null
  const { start, end } = periodAt(resolved.startedAt ?? resolved.periodStart, 'month', now)
  return { start, end }
}

export function entitlements(resolved) {
  const active = ACTIVE_STATUSES.has(resolved.status)
  const plan = resolved.plan ? PLANS[resolved.plan] : null
  return {
    active,
    limits: active ? plan.limits : NO_LIMITS,
    features: new Set(active ? plan.features : []),
  }
}

/** Days left in a trial or period, rounded up; 0 once it has ended. */
export const daysLeft = (end, now = new Date()) => (end ? Math.max(0, Math.ceil((new Date(end) - now) / DAY)) : 0)

const PAUSED = 'AI agents, new projects and invitations are paused'

/**
 * Why an account may not do `what` ('project', 'member', 'ai' or a gated feature), or null if it may.
 * `usage` is { projects, members, aiRuns } now; `window` is the current AI window.
 */
export function blockReason({ resolved, usage, window, what }) {
  const { active, limits, features } = entitlements(resolved)
  if (!active) {
    if (resolved.status === 'expired' && resolved.plan === 'trial') return `Your free trial has ended, so ${PAUSED}. Choose a plan on the Billing page to continue.`
    if (resolved.status === 'expired') return `Your ${PLANS[resolved.plan].name} plan has ended, so ${PAUSED}. Choose a plan on the Billing page to continue.`
    return `Choose a plan on the Billing page to use AI agents, create projects and invite people.`
  }
  const name = resolved.plan === 'trial' ? 'free trial' : `${PLANS[resolved.plan].name} plan`
  const over = (limit, used) => limit !== null && used >= limit
  if (what === 'project' && over(limits.projects, usage.projects)) {
    return `Your ${name} includes ${limits.projects} project${limits.projects === 1 ? '' : 's'}. Upgrade on the Billing page to add more.`
  }
  if (what === 'member' && over(limits.members, usage.members)) {
    return `Your ${name} includes ${limits.members} team members. Upgrade on the Billing page to invite more.`
  }
  if (what === 'ai' && over(limits.aiRuns, usage.aiRuns)) {
    return `You have used all ${limits.aiRuns} AI runs in your ${name} this month. They renew on ${fmt(window.end)}, or upgrade on the Billing page.`
  }
  if (FEATURES[what]?.gated && !features.has(what)) {
    return `${FEATURES[what].label.split(':')[0]} is part of the Pro plan. Upgrade on the Billing page to use it.`
  }
  return null
}
