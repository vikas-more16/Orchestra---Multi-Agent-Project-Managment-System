import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { IntervalToggle, PlanCards, PlanTable } from '../components/PlanCards'
import { Logo } from '../components/Logo'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'
import { SALES_EMAIL } from '../lib/billing'
import '../styles/landing.css'
import '../styles/billing.css'

/** Every feature any plan has, in the order the plans list them. */
const allFeatures = (plans) => [...new Map(plans.flatMap((p) => p.features).map((f) => [f.id, f])).values()]

export default function Pricing() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [period, setPeriod] = useState('month')

  useEffect(() => {
    api('/billing/plans').then(setData).catch((err) => setError(err.message))
  }, [])

  const trial = data?.plans.find((p) => p.trial)
  const paid = data?.plans.filter((p) => !p.trial) ?? []
  const action = (plan) => {
    if (plan.contact) return { label: 'Contact sales', href: `mailto:${SALES_EMAIL}?subject=Orchestra%20Enterprise` }
    if (user) return { label: `Choose ${plan.name}`, to: '/billing', primary: plan.popular }
    return { label: 'Start free trial', to: '/register', primary: plan.popular }
  }
  const renderLink = ({ label, to, href, className }) => (to ? <Link className={className} to={to}>{label}</Link> : <a className={className} href={href}>{label}</a>)

  return (
    <div className="landing pricing-page">
      <header className="nav">
        <div className="container nav-inner">
          <Logo className="logo-light" />
          <nav className="nav-links">
            <Link to="/">Home</Link>
            {user ? <Link className="btn btn-gold" to="/billing">Open billing</Link> : (
              <>
                <Link to="/login">Sign in</Link>
                <Link className="btn btn-gold" to="/register">Start free trial</Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="container pl-main">
        <p className="eyebrow">PRICING</p>
        <h1 className="pl-title">Plans for every team size</h1>
        <p className="pl-lead">
          Every account starts with a {data?.trialDays ?? 30}-day free trial of Pro. No card needed, one trial per email.
          Change or cancel your plan at any time.
        </p>

        {error && <div className="form-alert" role="alert">{error}</div>}
        {!data && !error && <p className="pl-loading"><span className="spinner" /> Loading plans…</p>}
        {data && (
          <>
            {trial && (
              <section className="pl-trial" aria-label="Free trial">
                <div>
                  <h2>{trial.name}: {data.trialDays} days of everything in Pro</h2>
                  <p>Up to {trial.limits.projects} projects, {trial.limits.members} team members and {trial.limits.aiRuns} AI runs. When it ends your projects stay, and AI agents, new projects and invitations pause until you choose a plan.</p>
                </div>
                {!user && <Link className="pl-button primary" to="/register">Start your free trial</Link>}
              </section>
            )}
            <div className="pl-toolbar"><IntervalToggle value={period} onChange={setPeriod} /></div>
            <PlanCards plans={paid} interval={period} action={action} renderLink={renderLink} />
            {data.mode === 'demo' && <p className="pl-demo">Payments are in demo mode: choosing a plan activates it right away, and no card is charged.</p>}

            <h2 className="pl-h2">Compare plans</h2>
            <PlanTable plans={data.plans} features={allFeatures(data.plans)} />

            <h2 className="pl-h2">Questions</h2>
            <dl className="pl-faq">
              <div><dt>How does the free trial work?</dt><dd>Every new account gets {data.trialDays} days of everything in Pro, within the trial's limits. You don't need a card. Each email address gets one trial, so a new account with the same email does not start another.</dd></div>
              <div><dt>What happens when the trial ends?</dt><dd>Your projects, tasks and reports stay, and you can still open and update them. AI agents, new projects and invitations pause until you choose a plan.</dd></div>
              <div><dt>What is an AI run?</dt><dd>One piece of AI work: planning a project, a message to the Orchestrator, a status report, or a drafted reply to a client. Runs reset every month on the day your plan started.</dd></div>
              <div><dt>Can I change or cancel my plan?</dt><dd>Yes, at any time on the Billing page. A new plan starts straight away. A cancelled plan stays active until the end of the period you paid for.</dd></div>
              <div><dt>Do yearly plans cost less?</dt><dd>Yes. A year costs the same as ten months, so two months are free.</dd></div>
              <div><dt>Do you offer Enterprise plans?</dt><dd>Yes: custom limits, your own LLM provider or a self-hosted model, and an agreement for onboarding and uptime. Write to <a href={`mailto:${SALES_EMAIL}`}>{SALES_EMAIL}</a>.</dd></div>
            </dl>
          </>
        )}
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <Logo className="logo-light" />
          <p>Prices in US dollars.</p>
        </div>
      </footer>
    </div>
  )
}
