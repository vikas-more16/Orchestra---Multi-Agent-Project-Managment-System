import { CalendarClock, CircleAlert, CircleCheck, FileText, GitBranch, ListTree, ShieldCheck, Sparkles, Workflow } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import '../styles/agents.css'

/**
 * Agents page: every agent and automation, what each one does and with which model, how active it has
 * been, and the settings that control it, for one project or all of them at once.
 */

const ICONS = { orchestrator: Workflow, planning: ListTree, critic: ShieldCheck, reporting: FileText, scheduler: CalendarClock, github: GitBranch }
const MODES = [{ id: 'auto', label: 'Automatic' }, { id: 'approval', label: 'Needs approval' }]
const ALL = 'all'
const number = (n) => Number(n ?? 0).toLocaleString()
const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`

function ago(d) {
  if (!d) return 'not yet'
  const s = Math.round((Date.now() - new Date(d)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  const days = Math.round(s / 86400)
  return days < 30 ? `${days} day${days === 1 ? '' : 's'} ago` : new Date(d).toLocaleDateString()
}

/** The one value the projects in scope share, or 'mixed'. */
function shared(projects, read) {
  if (!projects.length) return undefined
  const first = read(projects[0])
  return projects.every((p) => read(p) === first) ? first : 'mixed'
}

function Connection({ llm, agents, activityDays, projectCount }) {
  const totals = agents.reduce((t, a) => ({ runs: t.runs + (a.activity?.runs ?? 0), calls: t.calls + (a.activity?.llmCalls ?? 0), tokens: t.tokens + (a.activity?.tokens ?? 0) }), { runs: 0, calls: 0, tokens: 0 })
  const facts = [
    ['Provider', llm.provider],
    ['Planner model', llm.models.planner],
    ['Fast model', llm.models.fast],
    ['Rate limit', llm.tokensPerMinute > 0 ? `${number(llm.tokensPerMinute)} tokens a minute` : 'none'],
  ]
  return (<></>
    // <section className="ag-connection" aria-label="LLM connection">
    //   <div className="ag-connection-head">
    //     {llm.configured
    //       ? <span className="ag-status ag-good"><CircleCheck size={14} aria-hidden="true" />LLM connected</span>
    //       : <span className="ag-status ag-critical"><CircleAlert size={14} aria-hidden="true" />No LLM configured</span>}
    //     <span className="ag-muted">
    //       Last {activityDays} days across {plural(projectCount, 'project')}: {plural(totals.runs, 'agent run')}, {plural(totals.calls, 'LLM call')}, {number(totals.tokens)} tokens
    //     </span>
    //   </div>
    //   <dl className="ag-facts">
    //     {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    //   </dl>
    //   <p className="ag-note">
    //     {llm.configured ? 'The connection is set on the server' : 'Agents cannot plan, review or report until the server has an LLM'}: <code>LLM_BASE_URL</code>, <code>LLM_API_KEY</code>, <code>LLM_MODEL_PLANNER</code>, <code>LLM_MODEL_FAST</code> and <code>LLM_TPM_LIMIT</code> in <code>server/.env</code>. The planner model does the reasoning-heavy work; the fast model handles quick, frequent calls.
    //   </p>
    // </section>
  )
}

function ModeSwitch({ label, value, disabled, onChange }) {
  return (
    <div className="ag-modes" role="radiogroup" aria-label={label}>
      {MODES.map((m) => (
        <button key={m.id} type="button" role="radio" aria-checked={value === m.id} className={value === m.id ? 'active' : ''}
          disabled={disabled} onClick={() => value !== m.id && onChange(m.id)}>
          {m.label}
        </button>
      ))}
    </div>
  )
}

function Toggle({ label, value, disabled, onChange }) {
  const on = value === true
  return (
    <button type="button" role="switch" aria-checked={value === 'mixed' ? 'mixed' : on} aria-label={label} disabled={disabled}
      className={`ag-switch${on ? ' on' : ''}${value === 'mixed' ? ' mixed' : ''}`} onClick={() => onChange(!on)}>
      <span className="ag-switch-track"><span className="ag-switch-knob" /></span>
      <span className="ag-switch-text">{value === 'mixed' ? 'Mixed' : on ? 'On' : 'Off'}</span>
    </button>
  )
}

function Settings({ agent, scoped, saving, onSave }) {
  const rows = []
  for (const a of agent.actions) {
    const value = shared(scoped, (p) => p.approvals[a.action])
    rows.push(
      <li key={a.action}>
        <div className="ag-setting-label">
          <span>{a.label}</span>
          <small>{value === 'mixed' ? 'Differs between projects. ' : ''}Default: {MODES.find((m) => m.id === a.default).label.toLowerCase()}</small>
        </div>
        <ModeSwitch label={a.label} value={value} disabled={saving} onChange={(mode) => onSave({ approvals: { [a.action]: mode } })} />
      </li>,
    )
  }
  for (const s of agent.settings) {
    const read = s.key === 'autoTransition' ? (p) => p.autoTransition : (p) => p.settings[s.key]
    const value = shared(scoped, read)
    const parent = s.requires && agent.settings.find((x) => x.key === s.requires)
    const blocked = parent && shared(scoped, (p) => p.settings[parent.key]) === false
    const repos = s.key === 'autoTransition' ? scoped.filter((p) => p.repos > 0).length : null
    rows.push(
      <li key={s.key}>
        <div className="ag-setting-label">
          <span>{s.label}</span>
          <small>
            {value === 'mixed' && !blocked && 'Differs between projects. '}
            {blocked ? `Needs “${parent.label.toLowerCase()}” to be on.` : `Default: ${s.default ? 'on' : 'off'}.`}
            {repos !== null && ` ${repos === 0 ? 'No linked repositories yet: it applies once you link one on a project’s Development tab.' : `${plural(repos, 'project')} with a linked repository.`}`}
          </small>
        </div>
        <Toggle label={s.label} value={blocked ? false : value} disabled={saving || blocked}
          onChange={(on) => onSave(s.key === 'autoTransition' ? { autoTransition: on } : { settings: { [s.key]: on } })} />
      </li>,
    )
  }
  if (!rows.length) return <p className="ag-none">{agent.settingsNote ?? 'Nothing to set.'}</p>
  if (!scoped.length) return <p className="ag-none"><Link to="/projects">Create a project</Link> to change these settings.</p>
  return <ul className="ag-settings">{rows}</ul>
}

function Activity({ agent, days }) {
  const { activity, kind, runsWithin } = agent
  if (!activity) return <p className="ag-none">Its decisions are recorded under the Orchestrator, which runs it.</p>
  // Automations use no LLM, and an agent that works inside another's runs has no runs of its own.
  const own = kind === 'llm' && !runsWithin
  const stats = [
    own && ['Runs', number(activity.runs)],
    own && ['Failed', number(activity.failed)],
    ['Decisions', number(activity.decisions)],
    own && ['LLM calls', number(activity.llmCalls)],
    own && ['Tokens', number(activity.tokens)],
  ].filter(Boolean)
  return (
    <>
      <dl className="ag-stats" aria-label={`Activity in the last ${days} days`}>
        {stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className={label === 'Failed' && activity.failed ? 'ag-bad' : ''}>{value}</dd></div>)}
      </dl>
      <small className="ag-muted">
        Last active {ago(activity.lastActiveAt)}
        {runsWithin && '. It works inside the Planning Agent’s runs, so its LLM calls and tokens are counted there.'}
      </small>
    </>
  )
}

function AgentCard({ agent, scoped, saving, onSave, days }) {
  const Icon = ICONS[agent.name] ?? Sparkles
  return (
    <article className="ag-card" aria-labelledby={`ag-${agent.name}`}>
      <header className="ag-card-head">
        <span className={`ag-icon ag-icon-${agent.kind}`}><Icon size={18} aria-hidden="true" /></span>
        <div>
          <h3 id={`ag-${agent.name}`}>{agent.label}</h3>
          <span className="ag-kind">{agent.kind === 'llm' ? 'AI agent' : 'Automation · no LLM'}</span>
        </div>
      </header>
      <p className="ag-desc">{agent.description}</p>

      {agent.uses.length > 0 && (
        <div className="ag-block">
          <h4>What it does</h4>
          <ul className="ag-skills">
            {agent.uses.map((u) => (
              <li key={u.skill}>
                <span>{u.label}</span>
                <span className="ag-model" title={`${u.tier === 'planner' ? 'Planner' : 'Fast'} model, ${u.reasoning} reasoning effort`}>
                  {u.model} · {u.reasoning}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="ag-block">
        <h4>When it runs</h4>
        <ul className="ag-triggers">{agent.triggers.map((t) => <li key={t}>{t}</li>)}</ul>
      </div>
      <div className="ag-block">
        <h4>Last {days} days</h4>
        <Activity agent={agent} days={days} />
      </div>
      <div className="ag-block">
        <h4>Settings</h4>
        <Settings agent={agent} scoped={scoped} saving={saving} onSave={onSave} />
      </div>
    </article>
  )
}

export default function Agents() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [scope, setScope] = useState(ALL)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState(null) // { ok, text }

  useEffect(() => {
    let cancelled = false
    api('/agents')
      .then((d) => { if (!cancelled) setData(d) })
      .catch((err) => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [])

  const scoped = useMemo(() => (data ? data.projects.filter((p) => scope === ALL || p.id === scope) : []), [data, scope])

  async function save(change) {
    setSaving(true)
    setStatus(null)
    try {
      const res = await api('/agents/settings', { method: 'PUT', body: { projects: scoped.map((p) => p.id), ...change } })
      const next = new Map(res.projects.map((p) => [p.id, p]))
      setData((d) => ({ ...d, projects: d.projects.map((p) => next.get(p.id) ?? p) }))
      setStatus({ ok: true, text: `${res.message}.` })
    } catch (err) {
      setStatus({ ok: false, text: err.message })
    }
    setSaving(false)
  }

  if (error) return <div className="form-alert" role="alert">{error}</div>
  if (!data) return <div className="panel-state"><span className="spinner" /> Loading agents…</div>

  const llmAgents = data.agents.filter((a) => a.kind === 'llm')
  const automations = data.agents.filter((a) => a.kind !== 'llm')
  const card = (a) => <AgentCard key={a.name} agent={a} scoped={scoped} saving={saving} onSave={save} days={data.activityDays} />

  return (
    <div className="agents-page">
      <h1 className="page-title">Agents</h1>
      <p className="app-lead">
        The agents that plan, review, schedule and report on your projects: what each one does, which model it uses, when it runs, and what it may do without asking you.
      </p>

      <Connection llm={data.llm} agents={data.agents} activityDays={data.activityDays} projectCount={data.projects.length} />

      {data.projects.length > 0 && (
        <div className="ag-scope">
          <label htmlFor="ag-scope">Settings apply to</label>
          <select id="ag-scope" value={scope} onChange={(e) => { setScope(e.target.value); setStatus(null) }}>
            <option value={ALL}>All projects ({data.projects.length})</option>
            {data.projects.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
          </select>
          {saving && <span className="ag-muted"><span className="spinner spinner-sm" /> Saving…</span>}
          {status && <span className={status.ok ? 'ag-saved' : 'ag-bad'} role="status">{status.text}</span>}
          <span className="ag-scope-hint">
            {scope === ALL ? 'A change here is saved to every project.' : 'The same settings are on the project’s AI tab.'}
          </span>
        </div>
      )}

      <h2 className="ag-section">AI agents <span className="ag-count">{llmAgents.length}</span></h2>
      <div className="ag-grid">{llmAgents.map(card)}</div>

      <h2 className="ag-section">Automations <span className="ag-count">{automations.length}</span></h2>
      <p className="ag-section-lead">They act on your projects too, by fixed rules instead of an LLM.</p>
      <div className="ag-grid">{automations.map(card)}</div>
    </div>
  )
}
