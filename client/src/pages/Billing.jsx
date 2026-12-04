import { CircleAlert, CircleCheck, Clock, Info } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ConfirmModal, Modal } from '../components/Modal'
import { IntervalToggle, PlanCards } from '../components/PlanCards'
import { useBilling } from '../context/BillingContext'
import { api } from '../lib/api'
import { SALES_EMAIL, STATUS, cents, fmtDate, limitText, money } from '../lib/billing'
import '../styles/billing.css'

const TONE_ICON = { good: CircleCheck, info: Clock, warning: CircleAlert, critical: CircleAlert }

function StatusBadge({ status, daysLeft }) {
  const s = STATUS[status] ?? STATUS.none
  const Icon = TONE_ICON[s.tone]
  return (
    <span className={`bl-badge bl-${s.tone}`}>
      <Icon size={13} aria-hidden="true" />{s.label}{status === 'trialing' && ` · ${daysLeft} day${daysLeft === 1 ? '' : 's'} left`}
    </span>
  )
}

function CurrentPlan({ billing, onCancel, onResume, busy }) {
  const { subscription: sub, trial, plans } = billing
  const plan = plans.find((p) => p.id === sub.plan)
  let detail
  if (sub.status === 'trialing') detail = `Everything in Pro until ${fmtDate(sub.periodEnd)}. Choose a plan before then to keep AI agents running.`
  else if (sub.status === 'active') detail = `Renews on ${fmtDate(sub.periodEnd)} for ${money(plan.price[sub.interval])} a ${sub.interval}.`
  else if (sub.status === 'canceling') detail = `Cancelled. It stays active until ${fmtDate(sub.periodEnd)}, then AI agents, new projects and invitations pause.`
  else if (sub.status === 'expired') detail = `${sub.plan === 'trial' ? 'Your free trial' : `Your ${sub.planName} plan`} ended on ${fmtDate(sub.periodEnd)}. Your projects are still here; AI agents, new projects and invitations are paused until you choose a plan.`
  else detail = trial.used && !trial.ownAccount
    ? 'This email address has already used its free trial on another account. Choose a plan to use AI agents, create projects and invite people.'
    : 'Choose a plan to use AI agents, create projects and invite people.'

  return (
    <section className="bl-card bl-current" aria-labelledby="bl-current">
      <div className="bl-current-head">
        <div>
          <span className="bl-eyebrow">Current plan</span>
          <h2 id="bl-current">{sub.planName ?? 'No plan'}{sub.interval && <small> · billed {sub.interval === 'year' ? 'yearly' : 'monthly'}</small>}</h2>
        </div>
        <StatusBadge status={sub.status} daysLeft={sub.daysLeft} />
      </div>
      <p className="bl-detail">{detail}</p>
      {sub.status === 'active' && <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>Cancel plan</button>}
      {sub.status === 'canceling' && <button type="button" className="btn-primary" onClick={onResume} disabled={busy}>Keep my plan</button>}
    </section>
  )
}

function Meter({ label, used, limit, note }) {
  const unlimited = limit === null
  const ratio = unlimited || !limit ? 0 : used / limit
  const tone = ratio >= 1 ? 'critical' : ratio >= 0.8 ? 'warning' : 'ok'
  return (
    <div className="bl-meter">
      <div className="bl-meter-head">
        <span>{label}</span>
        <strong>{used.toLocaleString()}<small> / {unlimited ? 'unlimited' : limit.toLocaleString()}</small></strong>
      </div>
      <span className="bl-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={unlimited ? used : limit} aria-valuenow={used}>
        <i className={`bl-fill bl-fill-${tone}`} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </span>
      <small className={`bl-meter-note${tone === 'ok' ? '' : ` bl-text-${tone}`}`}>
        {tone === 'critical' ? 'Limit reached. ' : tone === 'warning' ? 'Nearly at the limit. ' : ''}{note}
      </small>
    </div>
  )
}

function Usage({ billing }) {
  const { usage, limits, usageWindow, subscription } = billing
  if (!subscription.plan) return null
  return (
    <section className="bl-card" aria-labelledby="bl-usage">
      <h2 id="bl-usage">Usage</h2>
      <div className="bl-meters">
        <Meter label="Projects" used={usage.projects} limit={limits.projects} note="Projects you own." />
        <Meter label="Team members" used={usage.members} limit={limits.members} note="Invited and active people, across all projects." />
        <Meter label="AI runs this month" used={usage.aiRuns} limit={limits.aiRuns}
          note={usageWindow ? `Since ${fmtDate(usageWindow.start)}; resets on ${fmtDate(usageWindow.end)}.` : 'Counted again once a plan is active.'} />
      </div>
    </section>
  )
}

function Invoices({ invoices }) {
  if (!invoices.length) return null
  const REASON = { new: '', change: ' · plan change', renewal: ' · renewal' }
  return (
    <section className="bl-card" aria-labelledby="bl-history">
      <h2 id="bl-history">Billing history</h2>
      <div className="bl-table-wrap">
        <table className="bl-table">
          <thead><tr><th scope="col">Date</th><th scope="col">Invoice</th><th scope="col">Description</th><th scope="col">Period</th><th scope="col" className="num">Amount</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={i.id}>
                <td>{fmtDate(i.createdAt)}</td>
                <td className="mono">{i.number}</td>
                <td>{i.plan} · {i.interval === 'year' ? 'yearly' : 'monthly'}{REASON[i.reason]}</td>
                <td>{fmtDate(i.periodStart)} – {fmtDate(i.periodEnd)}</td>
                <td className="num">{cents(i.amount)}</td>
                <td>{i.provider === 'demo' ? 'Paid (demo, not charged)' : i.status === 'paid' ? 'Paid' : 'Void'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default function Billing() {
  const { billing, setBilling } = useBilling()
  const [period, setPeriod] = useState(null)
  const [choosing, setChoosing] = useState(null) // plan being confirmed
  const [cancelling, setCancelling] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  if (!billing) return <div className="panel-state"><span className="spinner" /> Loading billing…</div>

  const sub = billing.subscription
  const interval = period ?? sub.interval ?? 'month'
  const paid = billing.plans.filter((p) => !p.trial)

  async function send(path, body, success) {
    setBusy(true)
    setError('')
    setDone('')
    try {
      setBilling(await api(path, { method: 'POST', body }))
      setDone(success)
      return true
    } catch (err) {
      setError(err.message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const isCurrent = (plan) => sub.plan === plan.id && sub.interval === interval && ['active', 'canceling'].includes(sub.status)
  const action = (plan) => {
    if (plan.contact) return { label: 'Contact sales', href: `mailto:${SALES_EMAIL}?subject=Orchestra%20Enterprise` }
    if (isCurrent(plan)) return { label: 'Current plan', disabled: true }
    const upgrade = !sub.active || sub.plan === 'trial'
    return { label: upgrade ? `Choose ${plan.name}` : `Switch to ${plan.name}`, onClick: () => setChoosing(plan), primary: plan.popular }
  }
  const renderLink = ({ label, href, className }) => <a className={className} href={href}>{label}</a>
  // A plan the account has outgrown cannot be started; the server refuses it too.
  const outgrown = (plan) => [
    plan.limits.projects !== null && billing.usage.projects > plan.limits.projects
      && `You have ${billing.usage.projects} projects and ${plan.name} includes ${plan.limits.projects}. Delete some projects first.`,
    plan.limits.members !== null && billing.usage.members > plan.limits.members
      && `You have ${billing.usage.members} team members and ${plan.name} includes ${plan.limits.members}. Remove some first.`,
  ].filter(Boolean)
  const blockers = choosing ? outgrown(choosing) : []

  return (
    <div className="billing-page">
      <h1 className="page-title">Billing</h1>
      <p className="app-lead">Your plan, what you have used this month, and your invoices.</p>
      {billing.mode === 'demo' && (
        <p className="bl-demo"><Info size={15} aria-hidden="true" />Demo mode: choosing a plan activates it right away, and no card is charged.</p>
      )}
      {error && <div className="form-alert" role="alert">{error}</div>}
      {done && <p className="bl-done" role="status"><CircleCheck size={15} aria-hidden="true" />{done}</p>}

      <div className="bl-top">
        <CurrentPlan billing={billing} busy={busy} onCancel={() => setCancelling(true)} onResume={() => send('/billing/resume', undefined, 'Your plan will renew as usual.')} />
        <Usage billing={billing} />
      </div>

      <section className="bl-plans" aria-labelledby="bl-plans">
        <div className="bl-plans-head">
          <h2 id="bl-plans">{sub.active && sub.plan !== 'trial' ? 'Change plan' : 'Choose a plan'}</h2>
          <IntervalToggle value={interval} onChange={setPeriod} />
        </div>
        <PlanCards plans={paid} interval={interval} action={action} renderLink={renderLink} />
        <p className="bl-note">A new plan starts today and replaces the current one; there is no refund for the rest of the old period in demo mode. <Link to="/pricing">Compare every plan</Link></p>
      </section>

      <Invoices invoices={billing.invoices} />

      {choosing && (
        <Modal title={`Start ${choosing.name}`} onClose={() => setChoosing(null)} width={460}>
          <dl className="bl-summary">
            <div><dt>Plan</dt><dd>{choosing.name}, billed {interval === 'year' ? 'yearly' : 'monthly'}</dd></div>
            <div><dt>Price</dt><dd>{money(choosing.price[interval])} a {interval}</dd></div>
            <div><dt>Includes</dt><dd>{limitText(choosing.limits.projects, 'projects')}, {limitText(choosing.limits.members, 'team members').toLowerCase()}, {choosing.limits.aiRuns.toLocaleString()} AI runs a month</dd></div>
            <div><dt>Starts</dt><dd>Today, and renews every {interval} until you cancel</dd></div>
          </dl>
          {blockers.map((b) => <p key={b} className="bl-blocker" role="alert"><CircleAlert size={15} aria-hidden="true" />{b}</p>)}
          {billing.mode === 'demo' && <p className="bl-modal-note">Demo mode: no card is needed and nothing is charged.</p>}
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={() => setChoosing(null)}>Cancel</button>
            <button type="button" className="btn-primary" disabled={busy || blockers.length > 0}
              onClick={async () => { if (await send('/billing/checkout', { plan: choosing.id, interval }, `You are on ${choosing.name} now.`)) setChoosing(null) }}>
              {busy ? 'Starting…' : `Start ${choosing.name}`}
            </button>
          </div>
        </Modal>
      )}
      {cancelling && (
        <ConfirmModal title={`Cancel ${sub.planName}?`} confirmLabel="Cancel plan" danger busy={busy}
          message={`Your plan stays active until ${fmtDate(sub.periodEnd)}. After that your projects stay, and AI agents, new projects and invitations pause until you choose a plan again.`}
          onClose={() => setCancelling(false)}
          onConfirm={async () => { if (await send('/billing/cancel', undefined, `Cancelled. ${sub.planName} stays active until ${fmtDate(sub.periodEnd)}.`)) setCancelling(false) }} />
      )}
    </div>
  )
}
