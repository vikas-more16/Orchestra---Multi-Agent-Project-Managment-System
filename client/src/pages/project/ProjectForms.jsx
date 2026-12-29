import {
  AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Inbox, Link2, Power, RefreshCw, Sparkles, XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RequestForm } from '../../components/RequestForm'
import { api } from '../../lib/api'
import { REQUEST_TYPE } from '../../lib/requests'
import { fmtDate } from '../../lib/workItems'
import '../../styles/forms.css'

/**
 * Forms tab: the client request inbox. Change requests and bug reports are planned by the AI, and
 * the manager sees the estimate and the deadline impact before approving. Questions get a drafted reply.
 */

const STATUS = {
  new: { label: 'New', tone: 'neutral' },
  planning: { label: 'AI is planning', tone: 'gold' },
  awaiting_approval: { label: 'Needs your approval', tone: 'gold' },
  accepted: { label: 'Accepted', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  answered: { label: 'Reply drafted', tone: 'blue' },
  failed: { label: 'Needs attention', tone: 'red' },
}
const FILTERS = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'open', label: 'Open', match: (r) => ['new', 'planning', 'awaiting_approval', 'failed'].includes(r.status) },
  { id: 'accepted', label: 'Accepted', match: (r) => r.status === 'accepted' },
  { id: 'rejected', label: 'Rejected', match: (r) => r.status === 'rejected' },
  { id: 'questions', label: 'Questions', match: (r) => r.type === 'question' },
]

const medium = (d) => fmtDate(d, { dateStyle: 'medium' })
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
function ago(d) {
  const s = Math.round((Date.now() - new Date(d)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return medium(d)
}

function LinkCard({ project, link, onChange }) {
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const url = link.token ? `${window.location.origin}/request/${link.token}` : ''

  async function call(method, body) {
    setBusy(true)
    setError('')
    try {
      await api(`/projects/${project.id}/forms/link`, { method, body })
      onChange()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('Copying failed. Select the link and copy it instead.')
    }
  }

  return (
    <section className="card forms-link">
      <div className="card-head">
        <h2><Link2 size={16} /> Client request link</h2>
        {link.enabled && <span className="status status-active">Live</span>}
      </div>
      <p className="card-text">
        Share this link with your client. They can send change requests, bug reports and questions without an account,
        and every request lands in this inbox.
      </p>
      {link.enabled ? (
        <>
          <div className="forms-link-row">
            <input className="text-input" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Client request link" />
            <button type="button" className="btn-primary" onClick={copy}>{copied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy</>}</button>
          </div>
          <div className="forms-link-actions">
            <a className="link-button" href={url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Open</a>
            <button type="button" className="link-button" onClick={() => call('POST', { rotate: true })} disabled={busy}><RefreshCw size={13} /> New link</button>
            <button type="button" className="link-button danger" onClick={() => call('DELETE')} disabled={busy}><Power size={13} /> Turn off</button>
          </div>
        </>
      ) : (
        <button type="button" className="btn-primary" onClick={() => call('POST')} disabled={busy}><Link2 size={15} /> Create client link</button>
      )}
      {error && <div className="form-alert">{error}</div>}
    </section>
  )
}

function ApprovalBox({ approval, busy, onDecide }) {
  const { impact } = approval
  return (
    <div className="request-ai request-approval">
      <p className="request-ai-title"><Sparkles size={14} /> The Planning Agent’s estimate</p>
      {impact && (
        <>
          <div className="impact-stats">
            <div><strong>{impact.tasks}</strong><span>new {impact.tasks === 1 ? 'task' : 'tasks'}</span></div>
            <div><strong>{impact.hours} h</strong><span>of effort</span></div>
            <div className={impact.delayDays > 0 ? 'bad' : 'good'}>
              <strong>{impact.delayDays > 0 ? `+${count(impact.delayDays, 'day')}` : 'No delay'}</strong><span>to the finish date</span>
            </div>
          </div>
          <p className="impact-line">
            Finish date {impact.finishBefore && <>{medium(impact.finishBefore)} → </>}<b>{medium(impact.finishAfter)}</b>.{' '}
            {impact.deadline && (impact.lateDays > 0
              ? <span className="bad">That is {count(impact.lateDays, 'day')} after the deadline of {medium(impact.deadline)}.</span>
              : <span className="good">Still before the deadline of {medium(impact.deadline)}.</span>)}
          </p>
          {impact.newVacantRoles?.length > 0 && <p className="impact-line bad">Needs a role nobody on the team has: {impact.newVacantRoles.join(', ')}.</p>}
        </>
      )}
      <ul className="impact-epics">
        {approval.epics.map((e) => <li key={e.name}><b>{e.name}</b> · {count(e.stories, 'story', 'stories')}, {count(e.tasks, 'task')}</li>)}
      </ul>
      {approval.otherRequests.length > 0 && (
        <p className="impact-note">This plan also covers request {approval.otherRequests.map((n) => `#${n}`).join(', ')}. Approving or rejecting applies to all of them.</p>
      )}
      <div className="request-actions">
        <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => onDecide('reject')}>{busy === 'reject' ? 'Rejecting…' : 'Reject'}</button>
        <button type="button" className="btn-primary" disabled={!!busy} onClick={() => onDecide('approve')}>{busy === 'approve' ? 'Approving…' : 'Approve change'}</button>
      </div>
    </div>
  )
}

function RequestCard({ request: r, project, working, onChange }) {
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const type = REQUEST_TYPE[r.type]
  const status = STATUS[r.status] ?? STATUS.new
  const long = (r.description?.length ?? 0) > 220 || Boolean(r.reason) || Boolean(r.steps)

  async function run(kind, request) {
    setBusy(kind)
    setError('')
    try {
      await request()
      onChange()
    } catch (err) {
      setError(err.message)
    }
    setBusy(null)
  }
  const decide = (decision) => run(decision, () => api(`/projects/${project.id}/ai/approvals/${r.approval.id}`, { method: 'POST', body: { decision } }))
  const planNow = () => run('plan', () => api(`/projects/${project.id}/ai/plan`, { method: 'POST' }))
  async function copyReply() {
    try {
      await navigator.clipboard.writeText(r.answer)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('Copying failed. Select the reply and copy it instead.')
    }
  }

  return (
    <article className={`request-card request-${r.status}`}>
      <header className="request-head">
        <span className={`request-badge request-badge-${r.type}`}><type.Icon size={13} /> {type.short}</span>
        <span className="request-number">#{r.number}</span>
        <h3>{r.title}</h3>
        <span className={`request-status tone-${status.tone}`}>{status.label}</span>
      </header>
      <p className="request-meta">
        <span>{r.requester?.name || (r.source === 'manager' ? 'Logged by you' : 'A client')}</span>
        {r.requester?.email && <a href={`mailto:${r.requester.email}`}>{r.requester.email}</a>}
        <span>{r.source === 'client_link' ? 'via client link' : 'logged in Orchestra'}</span>
        <span>{ago(r.createdAt)}</span>
        {r.type !== 'question' && <span>{r.priority} priority</span>}
        {r.environment && <span>{r.environment}</span>}
        {r.neededBy && <span>needed by {medium(r.neededBy)}</span>}
        {r.requirementIds?.[0] && <span className="request-req" title="Requirement in Project Memory">{r.requirementIds[0]}</span>}
      </p>
      {(r.area || r.categories?.length > 0) && (
        <div className="request-tags">
          {r.area && <span className="request-tag request-tag-area">{r.area}</span>}
          {r.categories?.map((c) => <span key={c} className="request-tag">{c}</span>)}
        </div>
      )}
      {r.description && <p className={`request-desc${expanded ? ' expanded' : ''}`}>{r.description}</p>}
      {expanded && r.reason && <p className="request-extra"><b>Why:</b> {r.reason}</p>}
      {expanded && r.steps && <p className="request-extra"><b>Steps to reproduce:</b> {r.steps}</p>}
      {long && <button type="button" className="link-button request-more" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show more'}</button>}

      {r.status === 'awaiting_approval' && <ApprovalBox approval={r.approval} busy={busy} onDecide={decide} />}
      {r.status === 'planning' && <div className="request-ai"><span className="spinner spinner-sm" /><span>{r.note}</span></div>}
      {r.status === 'new' && (
        <div className="request-ai muted">
          {working && <span className="spinner spinner-sm" />}
          <span>{r.note}</span>
          {r.canPlan && <button type="button" className="link-button" onClick={planNow} disabled={!!busy}>{busy === 'plan' ? 'Starting…' : 'Plan it now'}</button>}
        </div>
      )}
      {r.status === 'failed' && (
        <div className="request-ai bad">
          <AlertTriangle size={15} /><span>{r.note || 'Something went wrong while processing this request.'}</span>
          {r.canPlan && <button type="button" className="link-button" onClick={planNow} disabled={!!busy}>{busy === 'plan' ? 'Starting…' : 'Plan again'}</button>}
        </div>
      )}
      {r.status === 'accepted' && (
        <div className="request-ai good">
          <CheckCircle2 size={15} />
          {r.planned?.keys.length ? (
            <span>
              Planned as{' '}
              {r.planned.keys.slice(0, 6).map((k) => <Link key={k} className="key-badge request-key" to={`/projects/${project.id}/board?task=${k}`}>{k}</Link>)}
              {r.planned.keys.length > 6 && ` +${r.planned.keys.length - 6} more`}
              {r.planned.finish && <> · scheduled to finish by <b>{medium(r.planned.finish)}</b></>}
              {r.planned.done > 0 && ` · ${r.planned.done} done`}
            </span>
          ) : <span>{r.note}</span>}
        </div>
      )}
      {r.status === 'rejected' && (
        <div className="request-ai muted">
          <XCircle size={15} /><span>Rejected{r.decidedAt ? ` on ${medium(r.decidedAt)}` : ''}. It was removed from the project requirements.</span>
        </div>
      )}
      {r.status === 'answered' && (
        <div className="request-ai request-answer">
          <p className="request-ai-title"><Sparkles size={14} /> Reply drafted by the Orchestrator</p>
          <p className="request-answer-text">{r.answer}</p>
          <div className="request-answer-actions">
            <button type="button" className="link-button" onClick={copyReply}>{copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy reply</>}</button>
            {r.requester?.email && (
              <a className="link-button" href={`mailto:${r.requester.email}?subject=${encodeURIComponent(`Re: ${r.title}`)}&body=${encodeURIComponent(r.answer)}`}>Reply by email</a>
            )}
          </div>
        </div>
      )}
      {error && <div className="form-alert request-error" role="alert">{error}</div>}
    </article>
  )
}

export default function ProjectForms({ project }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [filter, setFilter] = useState('all')
  const [notice, setNotice] = useState('')
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    let cancelled = false
    api(`/projects/${project.id}/forms`)
      .then((d) => { if (!cancelled) { setData(d); setError('') } })
      .catch((err) => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [project.id, tick])

  // Poll quickly while agents work on requests, slowly otherwise.
  useEffect(() => {
    if (!data && !error) return undefined
    const timer = setTimeout(refresh, data?.busy ? 2500 : 15000)
    return () => clearTimeout(timer)
  }, [data, error, refresh])

  async function logRequest(values) {
    const { request } = await api(`/projects/${project.id}/forms`, { method: 'POST', body: values })
    setNotice(`Request #${request.number} logged. The Orchestrator is on it.`)
    refresh()
  }

  if (!data && error) return <div className="form-alert" role="alert">{error}</div>
  if (!data) return <div className="panel-state"><span className="spinner" /> Loading requests…</div>

  const visible = data.requests.filter(FILTERS.find((f) => f.id === filter).match)
  const toApprove = data.requests.filter((r) => r.status === 'awaiting_approval').length

  return (
    <div className="forms-page">
      <div className="forms-main">
        <div className="forms-toolbar">
          <div className="segmented" role="tablist" aria-label="Filter requests">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>
                {f.label}<span className="forms-count">{data.requests.filter(f.match).length}</span>
              </button>
            ))}
          </div>
          {data.busy && <span className="forms-busy"><span className="spinner spinner-sm" /> Agents are working…</span>}
        </div>
        {toApprove > 0 && (
          <div className="banner banner-vacant">
            <AlertTriangle size={16} />
            <div>
              <strong>{count(toApprove, 'request')} {toApprove === 1 ? 'needs' : 'need'} your approval</strong>
              <span>Check the AI’s estimate and the deadline impact, then approve or reject. Nothing changes in the plan until you do.</span>
            </div>
          </div>
        )}
        {!data.aiConfigured && <div className="form-alert">No AI is configured on the server, so requests are stored but not planned.</div>}
        {visible.length === 0 ? (
          <div className="forms-empty">
            <span className="tab-placeholder-icon"><Inbox size={26} strokeWidth={1.6} /></span>
            <h3>{data.requests.length ? 'Nothing here' : 'No requests yet'}</h3>
            <p>
              {data.requests.length
                ? 'No requests match this filter.'
                : 'Share the client request link or log a request yourself. The AI turns each change into tasks and shows the deadline impact before you approve it.'}
            </p>
          </div>
        ) : visible.map((r) => <RequestCard key={r.id} request={r} project={project} working={data.busy} onChange={refresh} />)}
      </div>

      <aside className="forms-side">
        <LinkCard project={project} link={data.link} onChange={refresh} />
        <section className="card">
          <h2>Log a request</h2>
          <p className="card-text">Got a request by phone, email or in a meeting? Log it here and the AI handles it exactly like one sent through the link.</p>
          {notice && <div className="forms-notice" role="status"><CheckCircle2 size={15} /> {notice}</div>}
          <RequestForm onSubmit={logRequest} areas={data.areas ?? []} askRequester submitLabel="Log request" idPrefix="log" />
        </section>
      </aside>
    </div>
  )
}
