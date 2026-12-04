/** Formatting shared by the pricing and Billing pages. */

// Where "Contact sales" for Enterprise writes to. Replace with your real sales address.
export const SALES_EMAIL = 'sales@orchestra.app'

export const money = (dollars) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2, maximumFractionDigits: 2,
}).format(dollars)

export const cents = (amount) => money(amount / 100)

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '')

export const limitText = (n, unit) => (n === null ? `Unlimited ${unit}` : `${n.toLocaleString()} ${unit}`)

/** "Everything in Starter, plus:" — the features a plan adds to the one before it. */
export function addedFeatures(plans, index) {
  const before = index > 0 ? new Set(plans[index - 1].features.map((f) => f.id)) : new Set()
  return plans[index].features.filter((f) => !before.has(f.id))
}

export const STATUS = {
  trialing: { label: 'Free trial', tone: 'info' },
  active: { label: 'Active', tone: 'good' },
  canceling: { label: 'Cancelled, still active', tone: 'warning' },
  expired: { label: 'Ended', tone: 'critical' },
  none: { label: 'No plan', tone: 'critical' },
}
