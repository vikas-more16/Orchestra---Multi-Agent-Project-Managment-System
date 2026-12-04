import { Check } from 'lucide-react'
import { addedFeatures, limitText, money } from '../lib/billing'

/** Monthly or yearly prices. Yearly costs ten months, which the label says. */
export function IntervalToggle({ value, onChange }) {
  return (
    <div className="pl-interval" role="radiogroup" aria-label="Billing period">
      {[['month', 'Monthly'], ['year', 'Yearly']].map(([id, label]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? 'active' : ''} onClick={() => onChange(id)}>
          {label}{id === 'year' && <span className="pl-save">2 months free</span>}
        </button>
      ))}
    </div>
  )
}

function Price({ plan, interval }) {
  if (!plan.price) return <div className="pl-price"><strong>Custom</strong><span>pricing for your organisation</span></div>
  const amount = plan.price[interval]
  return (
    <div className="pl-price">
      <strong>{money(amount)}</strong>
      <span>{interval === 'year' ? `a year · ${money(Math.round((amount / 12) * 100) / 100)} a month` : 'a month'}</span>
    </div>
  )
}

/**
 * The plans as cards: price, limits, and what each adds to the one before. `action(plan)` returns the
 * card's button as { label, onClick | href | to, disabled, primary }, so the pricing and Billing pages
 * can each decide what choosing a plan does.
 */
export function PlanCards({ plans, interval, action, renderLink }) {
  return (
    <div className="pl-cards">
      {plans.map((plan, i) => {
        const button = action(plan)
        const added = addedFeatures(plans, i)
        const className = `pl-button${button.primary ? ' primary' : ''}`
        return (
          <article key={plan.id} className={`pl-card${plan.popular ? ' popular' : ''}`} aria-labelledby={`pl-${plan.id}`}>
            {plan.popular && <span className="pl-badge">Most popular</span>}
            <h3 id={`pl-${plan.id}`}>{plan.name}</h3>
            <p className="pl-tagline">{plan.tagline}</p>
            <Price plan={plan} interval={interval} />
            {button.to || button.href
              ? renderLink({ ...button, className })
              : <button type="button" className={className} disabled={button.disabled} onClick={button.onClick}>{button.label}</button>}
            <ul className="pl-limits">
              <li>{limitText(plan.limits.projects, 'projects')}</li>
              <li>{limitText(plan.limits.members, 'team members')}</li>
              <li>{plan.limits.aiRuns === null ? 'Custom AI runs' : `${plan.limits.aiRuns.toLocaleString()} AI runs a month`}</li>
            </ul>
            <p className="pl-includes">{i === 0 ? 'Includes:' : `Everything in ${plans[i - 1].name}, plus:`}</p>
            <ul className="pl-features">
              {[...added.map((f) => f.label), ...plan.extras].map((label) => <li key={label}><Check size={14} aria-hidden="true" />{label}</li>)}
              {added.length === 0 && plan.extras.length === 0 && <li className="pl-more">Higher limits</li>}
            </ul>
          </article>
        )
      })}
    </div>
  )
}

/** Every plan side by side: limits, features and support. */
export function PlanTable({ plans, features }) {
  const cell = (plan, id) => (plan.features.some((f) => f.id === id)
    ? <span className="pl-yes"><Check size={15} aria-label="Included" /></span>
    : <span className="pl-no" aria-label="Not included">—</span>)
  const rows = [
    ['Price, monthly', (p) => (p.price ? (p.trial ? `Free for 30 days` : money(p.price.month)) : 'Custom')],
    ['Price, yearly', (p) => (p.price ? (p.trial ? '—' : money(p.price.year)) : 'Custom')],
    ['Projects', (p) => (p.limits.projects === null ? 'Unlimited' : p.limits.projects)],
    ['Team members', (p) => (p.limits.members === null ? 'Unlimited' : p.limits.members)],
    ['AI runs a month', (p) => (p.limits.aiRuns === null ? 'Custom' : p.limits.aiRuns.toLocaleString())],
    ...features.map((f) => [f.label, (p) => cell(p, f.id)]),
    ['Support', (p) => p.support],
  ]
  return (
    <div className="pl-table-wrap">
      <table className="pl-table">
        <caption className="pl-sr">Plans compared</caption>
        <thead>
          <tr><th scope="col">Plan</th>{plans.map((p) => <th key={p.id} scope="col" className={p.popular ? 'popular' : ''}>{p.name}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><th scope="row">{label}</th>{plans.map((p) => <td key={p.id} className={p.popular ? 'popular' : ''}>{value(p)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
