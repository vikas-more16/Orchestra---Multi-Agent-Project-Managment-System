import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FEATURES, PAID_PLANS, PLANS, TRIAL_DAYS, publicPlans } from '../src/config/plans.js'
import {
  addInterval, blockReason, daysLeft, emailKey, entitlements, periodAt, resolveSubscription, trialEnd, usageWindow,
} from '../src/billing/subscription.js'

// Local dates, so the tests read the same in every time zone.
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h)
const usage = (extra = {}) => ({ projects: 0, members: 0, aiRuns: 0, ...extra })

test('one trial per inbox: Gmail dots, +tags and letter case do not make a new email', () => {
  assert.equal(emailKey(' J.Doe+promo@GMail.com '), 'jdoe@gmail.com')
  assert.equal(emailKey('jdoe@googlemail.com'), 'jdoe@gmail.com')
  // Other providers may treat dots as different people; only the +tag is dropped.
  assert.equal(emailKey('j.doe+x@company.com'), 'j.doe@company.com')
  assert.notEqual(emailKey('j.doe@company.com'), emailKey('jdoe@company.com'))
})

test('a month later is the same day, or the last day of a shorter month', () => {
  assert.deepEqual(addInterval(at(2026, 1, 31), 'month'), at(2026, 2, 28))
  assert.deepEqual(addInterval(at(2026, 1, 31), 'month', 2), at(2026, 3, 31))
  assert.deepEqual(addInterval(at(2028, 2, 29), 'year'), at(2029, 2, 28))
  const p = periodAt(at(2026, 1, 31), 'month', at(2026, 3, 15))
  assert.deepEqual([p.index, p.start, p.end], [1, at(2026, 2, 28), at(2026, 3, 31)])
})

test('the free trial lasts 30 days, then pauses the account', () => {
  const start = at(2026, 11, 1)
  const sub = { plan: 'trial', startedAt: start, currentPeriodStart: start, currentPeriodEnd: trialEnd(start) }
  assert.equal(TRIAL_DAYS, 30)
  const during = resolveSubscription(sub, at(2026, 11, 20))
  assert.equal(during.status, 'trialing')
  assert.equal(daysLeft(during.periodEnd, at(2026, 11, 20)), 11)
  const after = resolveSubscription(sub, at(2026, 12, 2))
  assert.equal(after.status, 'expired')
  assert.equal(entitlements(after).active, false)
  assert.equal(resolveSubscription(undefined).status, 'none')
  assert.equal(resolveSubscription({ trialCheckedAt: start }).status, 'none')
})

test('a paid plan renews itself, and a cancelled one ends with its period', () => {
  const sub = { plan: 'pro', interval: 'month', startedAt: at(2026, 1, 10), currentPeriodStart: at(2026, 1, 10), currentPeriodEnd: at(2026, 2, 10) }
  assert.equal(resolveSubscription(sub, at(2026, 2, 1)).status, 'active')
  const later = resolveSubscription(sub, at(2026, 4, 20))
  assert.equal(later.status, 'active')
  assert.deepEqual(later.renewals.map((r) => r.start), [at(2026, 2, 10), at(2026, 3, 10), at(2026, 4, 10)])
  assert.deepEqual([later.periodStart, later.periodEnd], [at(2026, 4, 10), at(2026, 5, 10)])

  const cancelled = { ...sub, cancelAtPeriodEnd: true }
  assert.equal(resolveSubscription(cancelled, at(2026, 2, 1)).status, 'canceling')
  assert.equal(resolveSubscription(cancelled, at(2026, 2, 11)).status, 'expired')
  assert.deepEqual(resolveSubscription(cancelled, at(2026, 2, 11)).renewals, [])
})

test('AI runs are counted per month, even on a yearly plan', () => {
  const resolved = resolveSubscription({ plan: 'business', interval: 'year', startedAt: at(2026, 3, 5), currentPeriodStart: at(2026, 3, 5), currentPeriodEnd: at(2027, 3, 5) }, at(2026, 8, 20))
  assert.deepEqual(usageWindow(resolved, at(2026, 8, 20)), { start: at(2026, 8, 5), end: at(2026, 9, 5) })
  assert.equal(usageWindow({ status: 'expired' }), null)
})

test('limits: projects, members and AI runs, with the plan named in the message', () => {
  const starter = resolveSubscription({ plan: 'starter', interval: 'month', startedAt: at(2026, 1, 5), currentPeriodStart: at(2026, 1, 5), currentPeriodEnd: at(2026, 2, 5) }, at(2026, 1, 20))
  const window = usageWindow(starter, at(2026, 1, 20))
  const reason = (what, u) => blockReason({ resolved: starter, usage: usage(u), window, what })
  assert.equal(reason('project', { projects: 2 }), null)
  assert.match(reason('project', { projects: 3 }), /Starter plan includes 3 projects/)
  assert.match(reason('member', { members: 5 }), /includes 5 team members/)
  assert.match(reason('ai', { aiRuns: 200 }), /used all 200 AI runs .* renew on Feb 5, 2026/)
  assert.equal(reason('ai', { aiRuns: 199 }), null)

  const business = resolveSubscription({ plan: 'business', interval: 'month', startedAt: at(2026, 1, 5), currentPeriodStart: at(2026, 1, 5), currentPeriodEnd: at(2026, 2, 5) }, at(2026, 1, 20))
  assert.equal(blockReason({ resolved: business, usage: usage({ projects: 500 }), window, what: 'project' }), null)
})

test('Pro features: Starter is refused them, the trial and Pro get them', () => {
  const now = at(2026, 1, 20)
  const of = (plan) => resolveSubscription({ plan, interval: 'month', startedAt: at(2026, 1, 5), currentPeriodStart: at(2026, 1, 5), currentPeriodEnd: at(2026, 2, 5) }, now)
  for (const feature of ['criticAgent', 'statusReports', 'github', 'clientPortal']) {
    assert.match(blockReason({ resolved: of('starter'), usage: usage(), what: feature }), /part of the Pro plan/, feature)
    assert.equal(blockReason({ resolved: of('pro'), usage: usage(), what: feature }), null, feature)
    assert.equal(blockReason({ resolved: of('trial'), usage: usage(), what: feature }), null, feature)
  }
  assert.match(blockReason({ resolved: of('starter'), usage: usage(), what: 'github' }), /^GitHub integration is part of the Pro plan/)
})

test('an ended trial or no plan pauses everything, and says why', () => {
  const ended = { plan: 'trial', status: 'expired' }
  for (const what of ['project', 'member', 'ai', 'github']) {
    assert.match(blockReason({ resolved: ended, usage: usage(), what }), /free trial has ended/)
  }
  assert.match(blockReason({ resolved: { plan: 'pro', status: 'expired' }, usage: usage(), what: 'ai' }), /Pro plan has ended/)
  assert.match(blockReason({ resolved: { plan: null, status: 'none' }, usage: usage(), what: 'ai' }), /^Choose a plan/)
})

test('the plan list: yearly is two months free, the trial is Pro, and gated features exist', () => {
  for (const id of PAID_PLANS) assert.equal(PLANS[id].price.year, PLANS[id].price.month * 10, id)
  assert.deepEqual(PLANS.trial.features, PLANS.pro.features)
  const plans = publicPlans()
  assert.deepEqual(plans.map((p) => p.id), ['trial', 'starter', 'pro', 'business', 'enterprise'])
  assert.ok(plans.find((p) => p.id === 'enterprise').contact)
  for (const p of plans) for (const f of p.features) assert.ok(FEATURES[f.id], f.id)
})

test('signing up claims the trial once per email; a parallel request by the same account keeps it', async () => {
  const { ensureTrial } = await import('../src/billing/service.js')
  const { TrialClaim } = await import('../src/models/TrialClaim.js')
  const claims = new Map()
  TrialClaim.create = async (doc) => {
    if (claims.has(doc.emailKey)) throw Object.assign(new Error('duplicate key'), { code: 11000 })
    claims.set(doc.emailKey, doc)
    return doc
  }
  TrialClaim.findOne = async ({ emailKey: key }) => claims.get(key) ?? null
  const account = (id, email) => ({ _id: id, email, subscription: undefined, saves: 0, async save() { this.saves += 1 } })
  const now = at(2026, 11, 1)

  const first = account('u1', 'asha@gmail.com')
  await ensureTrial(first, now)
  assert.equal(first.subscription.plan, 'trial')
  assert.deepEqual(first.subscription.currentPeriodEnd, trialEnd(now))

  // The same account in a parallel request: the claim is already its own.
  const parallel = account('u1', 'asha@gmail.com')
  await ensureTrial(parallel, now)
  assert.equal(parallel.subscription.plan, 'trial')

  // A new account with the same inbox gets no second trial.
  const again = account('u2', 'a.s.h.a+new@gmail.com')
  await ensureTrial(again, now)
  assert.equal(again.subscription.plan, undefined)
  assert.ok(again.subscription.trialCheckedAt)
  assert.equal(resolveSubscription(again.subscription, now).status, 'none')

  // Once checked, nothing more happens.
  await ensureTrial(again, now)
  assert.equal(again.saves, 1)
})
