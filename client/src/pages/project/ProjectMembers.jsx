import {
  ChevronDown, ChevronRight, CircleCheck, CircleSlash, Gauge, Hourglass, LifeBuoy, Mail, OctagonAlert, TrendingUp, UserPlus, Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { TaskDrawer } from '../../components/TaskDrawer'
import { api } from '../../lib/api'
import { initials } from '../../lib/format'
import { fmtDay, fmtH, fmtRange, plural } from '../../lib/reports'
import { STATUS_LABEL } from '../../lib/workItems'
import '../../styles/members.css'

/**
 * Members tab: who is on the project, what each person is doing and has next, how loaded they are across
 * all their projects, and how their work is going. Every number comes from the server's members engine.
 */

const LOAD = {
  free: { label: 'Free', tone: 'good', Icon: CircleCheck },
  available: { label: 'Has capacity', tone: 'neutral', Icon: Gauge },
  busy: { label: 'Busy', tone: 'neutral', Icon: Gauge },
  overloaded: { label: 'Overloaded', tone: 'critical', Icon: OctagonAlert },
  unavailable: { label: 'Unavailable', tone: 'muted', Icon: CircleSlash },
}
const INVITE = { pending: 'Invite pending', expired: 'Invite expired', declined: 'Declined' }
const DELIVERY = {
  strong: { label: 'Strong', tone: 'good', Icon: TrendingUp },
  steady: { label: 'Steady', tone: 'neutral', Icon: Gauge },
  needs_support: { label: 'Needs support', tone: 'warning', Icon: LifeBuoy },
  not_enough_data: { label: 'Not enough data yet', tone: 'muted', Icon: Hourglass },
}
const FILTERS = [
  { id: 'all', label: 'Everyone', match: () => true },
  { id: 'capacity', label: 'Can take work', match: (m) => ['free', 'available'].includes(m.load.state) },
  { id: 'overloaded', label: 'Overloaded', match: (m) => m.load.state === 'overloaded' },
  { id: 'support', label: 'Needs support', match: (m) => m.delivery.label === 'needs_support' },
]
const joined = (m) => m.load.state !== 'not_joined'
const SORTS = {
  load: { label: 'Workload', compare: (a, b) => joined(b) - joined(a) || b.load.percent - a.load.percent },
  done: { label: 'Work done', compare: (a, b) => b.hours.done - a.hours.done || b.tasks.done - a.tasks.done },
  pace: { label: 'Pace', compare: (a, b) => (a.delivery.pace ?? Infinity) - (b.delivery.pace ?? Infinity) },
  name: { label: 'Name', compare: (a, b) => a.name.localeCompare(b.name) },
}

function Badge({ tone, Icon, children, small }) {
  return <span className={`mb-badge mb-tone-${tone}${small ? ' is-small' : ''}`}>{Icon && <Icon size={small ? 12 : 13} aria-hidden="true" />}{children}</span>
}

function LoadBadge({ member, small }) {
  if (member.load.state === 'not_joined') return <Badge tone="muted" Icon={Mail} small={small}>{INVITE[member.status] ?? 'Not joined'}</Badge>
  const s = LOAD[member.load.state]
  return <Badge tone={s.tone} Icon={s.Icon} small={small}>{s.label}</Badge>
}

function DeliveryBadge({ delivery }) {
  const s = DELIVERY[delivery.label]
  return <Badge tone={s.tone} Icon={s.Icon}>{s.label}</Badge>
}

/** Booked hours against capacity, on a scale shared by every row so the bars compare. */
function LoadMeter({ load, scale }) {
  const pct = Math.min(load.percent, scale)
  return (
    <span className="mb-meter" role="img" aria-label={`${fmtH(load.booked)} booked of ${fmtH(load.capacity)} capacity, ${load.percent}%`}>
      <i className={load.state === 'overloaded' ? 'is-over' : ''} style={{ width: `${(pct / scale) * 100}%` }} />
      <b className="mb-capacity" style={{ left: `${(100 / scale) * 100}%` }} title="Capacity" />
    </span>
  )
}

function TaskLine({ task, onOpen, note }) {
  return (
    <li>
      <button type="button" className="mb-task" onClick={() => onOpen(task.key)} title={`${task.key} ${task.title}`}>
        <span className={`status-dot status-dot-${task.status}`} aria-hidden="true" />
        <span className="key-badge">{task.key}</span>
        <span className="mb-task-title">{task.title}</span>
        <span className="mb-task-note">{note}</span>
      </button>
    </li>
  )
}

function TaskColumn({ title, items, more = 0, empty, onOpen, note }) {
  return (
    <div className="mb-col">
      <h4>{title} <span className="count">{items.length + more}</span></h4>
      {items.length ? (
        <ul>
          {items.map((t) => <TaskLine key={t.key} task={t} onOpen={onOpen} note={note(t)} />)}
          {more > 0 && <li className="mb-more">and {more} more</li>}
        </ul>
      ) : <p className="mb-col-empty">{empty}</p>}
    </div>
  )
}

function MemberDetail({ member, onOpen }) {
  const d = member.delivery
  return (
    <div className="mb-detail" id={`mb-detail-${member.id}`}>
      <div className="mb-cols">
        <TaskColumn title="Working on" items={member.current} onOpen={onOpen} empty="Nothing in progress."
          note={(t) => (t.plannedEnd ? `due ${fmtDay(t.plannedEnd)}` : STATUS_LABEL[t.status])} />
        <TaskColumn title="Up next" items={member.upNext} more={member.upNextCount - member.upNext.length} onOpen={onOpen} empty="Nothing planned yet."
          note={(t) => (t.plannedStart ? `starts ${fmtDay(t.plannedStart)}` : 'not scheduled')} />
        <TaskColumn title="Done" items={member.recentDone} more={member.tasks.done - member.recentDone.length} onOpen={onOpen} empty="Nothing finished yet."
          note={(t) => (t.completedAt ? fmtDay(t.completedAt) : '')} />
      </div>
      <dl className="mb-facts">
        <div>
          <dt>Delivery</dt>
          <dd>
            {d.reasons.map((r) => <span key={r}>{r}</span>)}
            <span>Finished {plural(d.finishedRecently.tasks, 'task')} ({fmtH(d.finishedRecently.hours)}) in the last 14 days.</span>
          </dd>
        </div>
        <div>
          <dt>Workload</dt>
          <dd>
            <span>{fmtH(member.load.here)} in this project{member.load.elsewhere ? ` and ${fmtH(member.load.elsewhere)} in other projects` : ''} over the next two weeks, against {fmtH(member.load.capacity)} of capacity ({member.capacityHoursPerWeek} h a week).</span>
            {member.otherProjects.map((p) => (
              <span key={p.id}>{p.key && <span className="key-badge">{p.key}</span>} {p.name}: {plural(p.tasks, 'open task')}, {fmtH(p.hours)} left</span>
            ))}
          </dd>
        </div>
        {member.skills.length > 0 && (
          <div><dt>Skills</dt><dd><span className="mb-skills">{member.skills.map((s) => <span key={s}>{s}</span>)}</span></dd></div>
        )}
        <div><dt>Email</dt><dd><a href={`mailto:${member.email}`}>{member.email}</a></dd></div>
      </dl>
    </div>
  )
}

function MemberRow({ member, scale, open, onToggle, onOpenTask }) {
  const { load, tasks, hours, delivery } = member
  const active = load.state !== 'not_joined'
  return (
    <li className={`mb-row${open ? ' is-open' : ''}`}>
      <button type="button" className="mb-row-main" onClick={onToggle} aria-expanded={open} aria-controls={`mb-detail-${member.id}`}>
        <span className="mb-person">
          {open ? <ChevronDown size={16} className="mb-chevron" /> : <ChevronRight size={16} className="mb-chevron" />}
          <span className="avatar">{initials(member.name)}</span>
          <span className="mb-id">
            <strong>{member.name}</strong>
            <small>{member.role}</small>
          </span>
        </span>
        <span className="mb-load">
          {active && load.state !== 'unavailable' ? (
            <>
              <LoadMeter load={load} scale={scale} />
              <small><b>{load.percent}%</b> · {fmtH(load.booked)} of {fmtH(load.capacity)}{load.state !== 'free' ? ` · free from ${fmtDay(load.freeFrom)}` : ''}</small>
            </>
          ) : <small>{load.state === 'unavailable' ? 'Marked unavailable, so no new work is assigned.' : 'Gets work once they accept the invite.'}</small>}
          <LoadBadge member={member} small />
        </span>
        <span className="mb-tasks">
          <span>{tasks.in_progress + tasks.in_review} working on · {member.upNextCount} up next · {tasks.done} done</span>
          <small>{fmtH(hours.done)} finished{member.share ? ` · ${member.share}% of the project's done work` : ''}</small>
        </span>
        <span className="mb-delivery">
          <DeliveryBadge delivery={delivery} />
          <small>{delivery.pace !== null ? `${delivery.pace}× the estimated time` : delivery.reasons[0]}</small>
        </span>
      </button>
      {open && <MemberDetail member={member} onOpen={onOpenTask} />}
    </li>
  )
}

function Tile({ label, value, children, tone }) {
  return (
    <div className={`mb-tile${tone ? ` mb-tile-${tone}` : ''}`}>
      <span className="mb-tile-label">{label}</span>
      <strong className="mb-tile-value">{value}</strong>
      <small>{children}</small>
    </div>
  )
}

const listNames = (names, none) => (names.length ? (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')) : none)

function NoMembers() {
  return (
    <div className="tab-placeholder">
      <span className="tab-placeholder-icon"><Users size={28} strokeWidth={1.6} /></span>
      <h2>Nobody is on this project yet</h2>
      <p>Add people on the Team page and choose this project for them. The Orchestrator then assigns tasks by role, and their workload and progress appear here.</p>
      <Link className="btn-primary mb-cta" to="/team"><UserPlus size={15} /> Open Team</Link>
    </div>
  )
}

export default function ProjectMembers({ project }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('load')
  const [openIds, setOpenIds] = useState(() => new Set())
  const [params, setParams] = useSearchParams()
  const openKey = params.get('task')

  useEffect(() => {
    let cancelled = false
    api(`/projects/${project.id}/members`)
      .then((res) => { if (!cancelled) { setData(res); setError('') } })
      .catch((err) => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [project.id, tick])

  // Assignments change as the Orchestrator reschedules; refresh quietly once a minute.
  useEffect(() => {
    const timer = setTimeout(() => setTick((t) => t + 1), 60000)
    return () => clearTimeout(timer)
  }, [tick])

  if (!data && error) return <div className="form-alert" role="alert">{error}</div>
  if (!data) return <div className="panel-state"><span className="spinner" /> Loading members…</div>
  if (!data.members.length) return <NoMembers />

  const { summary: s } = data
  const rule = FILTERS.find((f) => f.id === filter)
  const shown = data.members.filter(rule.match).sort(SORTS[sort].compare)
  // One scale for every bar: at least 120% so the capacity mark has room, more when someone is further over.
  const scale = Math.min(200, Math.max(120, Math.ceil(Math.max(...data.members.map((m) => m.load.percent)) / 10) * 10))
  const toggle = (id) => setOpenIds((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const openTask = (key) => setParams((p) => { p.set('task', key); return p })
  const closeTask = () => setParams((p) => { p.delete('task'); return p })

  return (
    <div className="members-tab">
      {error && <div className="form-alert" role="alert">Could not refresh: {error}</div>}
      <div className="mb-tiles">
        <Tile label="People" value={s.active}>
          active{s.invited ? `, ${plural(s.invited, 'invite')} not accepted` : ''}
          {s.topContributor && <span className="mb-tile-line">Most work done: {s.topContributor.name} ({s.topContributor.share}%)</span>}
        </Tile>
        <Tile label="Free to take work" value={s.free.length} tone={s.free.length ? 'good' : ''}>{listNames(s.free, 'Nobody is free in the next two weeks')}</Tile>
        <Tile label="Overloaded" value={s.overloaded.length} tone={s.overloaded.length ? 'critical' : ''}>{listNames(s.overloaded, 'Nobody is booked past capacity')}</Tile>
        <Tile label="Needs support" value={s.needsSupport.length} tone={s.needsSupport.length ? 'warning' : ''}>{listNames(s.needsSupport, 'Nobody is stuck or far behind estimates')}</Tile>
        <Tile label="Tasks without an owner" value={s.unassigned} tone={s.unassigned ? 'warning' : ''}>
          {s.unassigned ? `Need ${[...new Set(data.unassigned.map((t) => t.requiredRole ?? 'someone'))].join(', ')}` : 'Every open task has someone'}
        </Tile>
      </div>

      <div className="mb-toolbar">
        <div className="mb-filters" role="group" aria-label="Show">
          {FILTERS.map((f) => {
            const n = data.members.filter(f.match).length
            return (
              <button key={f.id} type="button" className={filter === f.id ? 'active' : ''} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label} <span className="count">{n}</span>
              </button>
            )
          })}
        </div>
        <label className="mb-sort">
          <span>Sort by</span>
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            {Object.entries(SORTS).map(([id, o]) => <option key={id} value={id}>{o.label}</option>)}
          </select>
        </label>
        <Link className="link-button mb-manage" to="/team"><UserPlus size={14} /> Manage team</Link>
      </div>

      <section className="card mb-list-card" aria-label="Members">
        <div className="mb-head" aria-hidden="true">
          <span>Person</span>
          <span>Workload, {fmtRange(data.window.start, data.window.end)} · all projects</span>
          <span>Tasks in this project</span>
          <span>Delivery</span>
        </div>
        {shown.length ? (
          <ul className="mb-list">
            {shown.map((m) => (
              <MemberRow key={m.id} member={m} scale={scale} open={openIds.has(m.id)} onToggle={() => toggle(m.id)} onOpenTask={openTask} />
            ))}
          </ul>
        ) : <p className="mb-empty">Nobody matches “{rule.label}”.</p>}
        <p className="mb-note">
          Workload spreads each open task's remaining hours over its planned days and compares the next two weeks with each person's capacity; the mark on each bar is 100%.
          Delivery compares the weekday time from starting a task to finishing it with the time its estimate needs at the person's capacity, once they have finished three tasks.
        </p>
      </section>

      <div className="mb-grid">
        <section className="card mb-roles" aria-labelledby="mb-roles-title">
          <h2 id="mb-roles-title">By role</h2>
          <p className="mb-sub">Tasks grouped by the role they need, and the people who hold it.</p>
          <div className="mb-table-wrap">
            <table className="mb-table">
              <thead>
                <tr><th scope="col">Role</th><th scope="col">People</th><th scope="col">Open</th><th scope="col">Done</th><th scope="col">No owner</th><th scope="col">Load</th></tr>
              </thead>
              <tbody>
                {data.roles.map((r) => (
                  <tr key={r.role}>
                    <th scope="row">{r.role}</th>
                    <td className="mb-people">{r.people.length ? r.people.map((p) => p.name).join(', ') : <span className="mb-missing">Nobody</span>}</td>
                    <td>{r.open}{r.open ? <small> · {fmtH(r.openHours)}</small> : null}</td>
                    <td>{r.done}</td>
                    <td className={r.unassigned ? 'mb-missing' : ''}>{r.unassigned || '—'}</td>
                    <td>{r.load === null ? '—' : `${r.load}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card mb-unassigned" aria-labelledby="mb-unassigned-title">
          <h2 id="mb-unassigned-title">Without an owner <span className="count">{data.unassigned.length}</span></h2>
          {data.unassigned.length ? (
            <>
              <p className="mb-sub">Nobody on the project has the role these need. <Link to="/team">Invite someone</Link> with it, and the Orchestrator assigns them.</p>
              <ul className="mb-unassigned-list">
                {data.unassigned.slice(0, 12).map((t) => (
                  <TaskLine key={t.key} task={t} onOpen={openTask} note={`needs ${t.requiredRole ?? 'someone'}`} />
                ))}
                {data.unassigned.length > 12 && <li className="mb-more">and {data.unassigned.length - 12} more</li>}
              </ul>
            </>
          ) : <p className="mb-sub">Every open task has someone to do it.</p>}
        </section>
      </div>

      {openKey && (
        <TaskDrawer projectId={project.id} itemKey={openKey} onClose={closeTask} onOpen={openTask} onChanged={() => setTick((t) => t + 1)} />
      )}
    </div>
  )
}
