/**
 * Plans and their limits: the one place to change prices, limits and what each plan includes.
 * The pricing page, the Billing page and every limit check read from here.
 *
 * A limit of null means unlimited. Prices are whole US dollars; a yearly price is charged once a year.
 */

export const CURRENCY = 'usd'
export const TRIAL_DAYS = 30
export const INTERVALS = ['month', 'year']

// What a plan can include. `gated` features are checked in code; the rest are in every plan.
export const FEATURES = {
  aiPlanning: { label: 'AI planning from your BRD: epics, stories, tasks and estimates' },
  orchestrator: { label: 'Orchestrator chat, approvals and audit trail' },
  scheduling: { label: 'Automatic scheduling, sprints and assignment' },
  views: { label: 'Backlog, board, timeline, calendar and docs' },
  reports: { label: 'Burndown, velocity and Members workload' },
  criticAgent: { label: 'Critic Agent reviews and fixes every plan', gated: true },
  statusReports: { label: 'AI status reports from the Reporting Agent', gated: true },
  github: { label: 'GitHub integration: branches, commits and pull requests on tasks', gated: true },
  clientPortal: { label: 'Client request portal', gated: true },
  prioritySupport: { label: 'Priority support' },
}

const CORE = ['aiPlanning', 'orchestrator', 'scheduling', 'views', 'reports']
const PRO = [...CORE, 'criticAgent', 'statusReports', 'github', 'clientPortal']

export const PLANS = {
  trial: {
    name: 'Free trial',
    tagline: `Everything in Pro for ${TRIAL_DAYS} days. One trial per email, no card needed.`,
    price: { month: 0, year: 0 },
    limits: { projects: 3, members: 10, aiRuns: 100 },
    features: PRO,
    support: 'Email support',
  },
  starter: {
    name: 'Starter',
    tagline: 'For one manager and a small team getting started with AI planning.',
    price: { month: 12, year: 120 },
    limits: { projects: 3, members: 5, aiRuns: 200 },
    features: CORE,
    support: 'Email support',
  },
  pro: {
    name: 'Pro',
    tagline: 'For growing teams that plan, review and ship several projects at once.',
    price: { month: 39, year: 390 },
    limits: { projects: 15, members: 25, aiRuns: 1500 },
    features: PRO,
    support: 'Email support',
    popular: true,
  },
  business: {
    name: 'Business',
    tagline: 'For organisations running many projects with larger teams.',
    price: { month: 99, year: 990 },
    limits: { projects: null, members: 100, aiRuns: 5000 },
    features: [...PRO, 'prioritySupport'],
    support: 'Priority support',
  },
  enterprise: {
    name: 'Enterprise',
    tagline: 'For companies that need custom limits, their own LLM and a contract.',
    price: null, // agreed with sales
    limits: { projects: null, members: null, aiRuns: null },
    features: [...PRO, 'prioritySupport'],
    extras: ['Custom limits and pricing', 'Your own LLM provider or a self-hosted model', 'Onboarding and an uptime agreement'],
    support: 'Dedicated support',
    contact: true,
  },
}

/** Plans a customer can buy on the Billing page. */
export const PAID_PLANS = ['starter', 'pro', 'business']

/** What the pricing and Billing pages show: every plan in order, with labels instead of keys. */
export function publicPlans() {
  return Object.entries(PLANS).map(([id, p]) => ({
    id,
    name: p.name,
    tagline: p.tagline,
    price: p.price,
    limits: p.limits,
    features: p.features.map((f) => ({ id: f, label: FEATURES[f].label })),
    extras: p.extras ?? [],
    support: p.support,
    popular: Boolean(p.popular),
    contact: Boolean(p.contact),
    trial: id === 'trial',
  }))
}
