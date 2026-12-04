import { CURRENCY, TRIAL_DAYS, publicPlans } from '../config/plans.js'
import { BILLING_MODE, billingState, checkout, setCancelAtPeriodEnd } from '../billing/service.js'

/** Public: the plans, for the pricing page. */
export function getPlans(_req, res) {
  res.json({ plans: publicPlans(), currency: CURRENCY, trialDays: TRIAL_DAYS, mode: BILLING_MODE })
}

export async function getBilling(req, res) {
  res.json(await billingState(req.user))
}

export async function postCheckout(req, res) {
  await checkout(req.user, { plan: req.body.plan, interval: req.body.interval })
  res.json(await billingState(req.user))
}

export async function postCancel(req, res) {
  await setCancelAtPeriodEnd(req.user, true)
  res.json(await billingState(req.user))
}

export async function postResume(req, res) {
  await setCancelAtPeriodEnd(req.user, false)
  res.json(await billingState(req.user))
}
