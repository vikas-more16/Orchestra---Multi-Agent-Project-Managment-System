import { Send } from 'lucide-react'
import { useState } from 'react'
import { REQUEST_PRIORITIES, REQUEST_TYPES } from '../lib/requests'

const EMPTY = { title: '', description: '', reason: '', steps: '', priority: 'Medium', neededBy: '' }

const COPY = {
  change: {
    title: 'What do you need?', titleHint: 'e.g. Let customers pay with UPI',
    description: 'Describe the change', descriptionHint: 'What should it do, and for whom?', priority: 'Priority',
  },
  bug: {
    title: 'What is broken?', titleHint: 'e.g. The checkout button does nothing',
    description: 'What happened?', descriptionHint: 'What did you expect, and what happened instead?', priority: 'How serious is it?',
  },
  question: {
    title: 'Your question', titleHint: 'e.g. When will the booking module be ready?',
    description: 'Details (optional)', descriptionHint: 'Anything that helps the team answer',
  },
}

function validate(type, v, requireName) {
  const errors = {}
  if (v.title.trim().length < 3) errors.title = 'Give the request a short title'
  if (type !== 'question' && !v.description.trim()) errors.description = type === 'bug' ? 'Describe what happened' : 'Describe what should change'
  if (requireName && !v.name.trim()) errors.name = 'Tell the team who is sending this'
  if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) errors.email = 'Enter a valid email address'
  return errors
}

/** The request form used on the public client page and in the project's Forms tab. */
export function RequestForm({ onSubmit, askRequester = false, requireRequester = false, submitLabel = 'Send request', idPrefix = 'rq' }) {
  const [type, setType] = useState('change')
  const [values, setValues] = useState({ ...EMPTY, name: '', email: '' })
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const copy = COPY[type]
  const id = (key) => `${idPrefix}-${key}`
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }))
  const cls = (key) => `text-input${errors[key] ? ' has-error' : ''}`

  async function submit(e) {
    e.preventDefault()
    const problems = validate(type, values, requireRequester)
    setErrors(problems)
    setFormError('')
    if (Object.keys(problems).length) return
    setBusy(true)
    try {
      await onSubmit({ type, ...values })
      setValues((v) => ({ ...EMPTY, name: v.name, email: v.email })) // keep who is sending
    } catch (err) {
      setErrors(err.fields ?? {})
      setFormError(err.message)
    }
    setBusy(false)
  }

  const field = (key, label, input) => (
    <div className="field">
      <label htmlFor={id(key)}>{label}</label>
      {input}
      {errors[key] && <p className="field-error">{errors[key]}</p>}
    </div>
  )

  return (
    <form className="request-form" onSubmit={submit} noValidate>
      <div className="request-types" role="radiogroup" aria-label="Type of request">
        {REQUEST_TYPES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={type === t.id} className={`request-type${type === t.id ? ' active' : ''}`}
            onClick={() => { setType(t.id); setErrors({}) }}>
            <span className="request-type-icon"><t.Icon size={17} /></span>
            <span><strong>{t.label}</strong><small>{t.hint}</small></span>
          </button>
        ))}
      </div>
      {formError && <div className="form-alert" role="alert">{formError}</div>}

      {field('title', copy.title,
        <input id={id('title')} className={cls('title')} value={values.title} onChange={set('title')} maxLength={200} placeholder={copy.titleHint} />)}
      {field('description', copy.description,
        <textarea id={id('description')} rows={4} className={cls('description')} value={values.description} onChange={set('description')} maxLength={4000} placeholder={copy.descriptionHint} />)}
      {type === 'change' && field('reason', 'Why is it needed? (optional)',
        <textarea id={id('reason')} rows={2} className={cls('reason')} value={values.reason} onChange={set('reason')} maxLength={2000} placeholder="The business reason helps the team prioritise" />)}
      {type === 'bug' && field('steps', 'Steps to reproduce (optional)',
        <textarea id={id('steps')} rows={3} className={cls('steps')} value={values.steps} onChange={set('steps')} maxLength={4000} placeholder={'1. Open the checkout page\n2. Click Pay\n3. Nothing happens'} />)}
      {type !== 'question' && (
        <div className="request-row">
          {field('priority', copy.priority,
            <select id={id('priority')} className="text-input" value={values.priority} onChange={set('priority')}>
              {REQUEST_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>)}
          {type === 'change' && field('neededBy', 'Needed by (optional)',
            <input id={id('neededBy')} type="date" className={cls('neededBy')} value={values.neededBy} onChange={set('neededBy')} />)}
        </div>
      )}
      {askRequester && (
        <div className="request-row">
          {field('name', requireRequester ? 'Your name' : 'Requested by (optional)',
            <input id={id('name')} className={cls('name')} value={values.name} onChange={set('name')} maxLength={80} autoComplete="name" placeholder={requireRequester ? '' : 'Client name'} />)}
          {field('email', 'Email (optional)',
            <input id={id('email')} type="email" className={cls('email')} value={values.email} onChange={set('email')} maxLength={120} autoComplete="email" />)}
        </div>
      )}
      <button type="submit" className="btn-primary request-submit" disabled={busy}>
        <Send size={15} /> {busy ? 'Sending…' : submitLabel}
      </button>
    </form>
  )
}
