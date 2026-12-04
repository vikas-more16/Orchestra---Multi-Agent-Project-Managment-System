import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, Flag, Inbox, Users, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { TaskDrawer } from '../../components/TaskDrawer'
import { useWorkItems } from '../../hooks/useWorkItems'
import { api } from '../../lib/api'
import {
  addDays, addMonths, buildIcs, dayKey, daysBetween, downloadFile, isWeekend, monthGrid, monthStart, startOfDay,
} from '../../lib/calendar'
import { KIND as MEETING_KIND, openActions } from '../../lib/meetings'
import { STATUS_LABEL, fmtDate } from '../../lib/workItems'
import '../../styles/calendar.css'

/**
 * Calendar tab: what is due on each day. Task due dates and sprints come from the scheduling engine,
 * meetings from the Docs tab and "needed by" dates from client requests. Nothing here calls the LLM.
 */

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const LAYERS = [
  { id: 'tasks', label: 'Tasks' },
  { id: 'sprints', label: 'Sprints' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'requests', label: 'Client requests' },
]
const MAX_CHIPS = 3
const KIND_ORDER = { meeting: 0, request: 1, task: 2 }
const STATUS_ORDER = { todo: 1, in_progress: 2, in_review: 3, done: 4 }
const REQUEST_STATUS = {
  new: 'new', planning: 'AI is planning', awaiting_approval: 'needs your approval', accepted: 'accepted', answered: 'answered', failed: 'needs attention',
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const longDay = (d) => d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

function eventOrder(a, b) {
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || Number(Boolean(b.overdue)) - Number(Boolean(a.overdue))
    || Number(Boolean(b.blocked)) - Number(Boolean(a.blocked))
    || (STATUS_ORDER[a.status] ?? 0) - (STATUS_ORDER[b.status] ?? 0)
    || (a.number ?? 0) - (b.number ?? 0)
}

/** Turns work items, sprints, Project Memory, meeting notes and client requests into calendar entries. */
function buildModel({ data, extras, today, member }) {
  const names = new Map(data.members.map((m) => [String(m.id), m.name]))
  const allTasks = data.items.filter((i) => i.type === 'task' && (i.dueDate || i.plannedEnd))
  const soon = addDays(today, 7)

  const tasks = allTasks
    .filter((t) => member === 'all' || (member === 'unassigned' ? !t.assignee : String(t.assignee) === member))
    .map((t) => {
      const date = startOfDay(t.dueDate ?? t.plannedEnd)
      const done = t.status === 'done'
      return {
        id: `task-${t._id}`, kind: 'task', date, key: t.key, number: t.number, title: t.title, status: t.status,
        overdue: !done && date < today,
        waiting: !done && t.blockedBy?.length > 0,
        // Waiting on other tasks is normal in a plan; it is a warning only once the due date is close.
        blocked: !done && t.blockedBy?.length > 0 && date <= soon,
        who: names.get(String(t.assignee)) ?? (t.requiredRole ? `Needs a ${t.requiredRole}` : 'Unassigned'),
      }
    })

  const meetings = (extras.notes ?? []).map((n) => ({
    id: `meeting-${n.id}`, kind: 'meeting', date: startOfDay(n.date), title: n.title, noteId: n.id,
    label: MEETING_KIND[n.kind]?.label ?? 'Meeting', open: openActions(n), notes: n.notes,
  }))

  const requests = (extras.requests ?? [])
    .filter((r) => r.neededBy && r.status !== 'rejected')
    .map((r) => ({ id: `request-${r.id}`, kind: 'request', date: startOfDay(r.neededBy), title: r.title, number: r.number, status: r.status }))

  const sprints = [...data.sprints].sort((a, b) => a.number - b.number).map((s, i) => ({
    id: s._id, name: s.name, goal: s.goal, start: startOfDay(s.startDate), end: startOfDay(s.endDate), tone: i % 3,
  }))

  const info = extras.memory?.info ?? {}
  const deadline = info.deadline ? startOfDay(info.deadline) : null
  const dueTimes = allTasks.map((t) => startOfDay(t.dueDate ?? t.plannedEnd).getTime())
  const finish = dueTimes.length ? new Date(Math.max(...dueTimes)) : null
  const late = deadline && finish && finish > deadline ? daysBetween(deadline, finish) : 0
  const milestones = [
    info.startDate && { kind: 'start', date: startOfDay(info.startDate), label: 'Project start' },
    deadline && { kind: 'deadline', date: deadline, label: 'Deadline' },
    finish && { kind: late ? 'late' : 'finish', date: finish, label: late ? 'Late finish' : 'Plan finish' },
  ].filter(Boolean)

  return { tasks, meetings, requests, sprints, milestones, deadline, finish, late, totalTasks: allTasks.length }
}

// ---------------- Pieces ----------------

function Chip({ e, onOpen }) {
  const click = (ev) => { ev.stopPropagation(); onOpen(e) }
  if (e.kind === 'meeting') {
    return (
      <button type="button" className="cal-chip chip-meeting" onClick={click} title={`${e.label}: ${e.title}`}>
        <Users size={11} /><span className="cal-chip-text">{e.title}</span>
      </button>
    )
  }
  if (e.kind === 'request') {
    return (
      <button type="button" className="cal-chip chip-request" onClick={click} title={`Client request #${e.number}, needed by this day: ${e.title}`}>
        <Inbox size={11} /><span className="cal-chip-text">#{e.number} {e.title}</span>
      </button>
    )
  }
  const state = [STATUS_LABEL[e.status], e.overdue && 'overdue', e.blocked && 'blocked', e.who].filter(Boolean).join(' · ')
  return (
    <button type="button" className={`cal-chip chip-${e.status}${e.overdue ? ' chip-overdue' : ''}`} onClick={click} title={`${e.key} ${e.title}\n${state}`}>
      {e.blocked && <span className="cal-chip-warn" aria-label="Blocked">⚠️</span>}
      <span className="cal-chip-text"><b>{e.key}</b> {e.title}</span>
    </button>
  )
}

function MilestoneFlag({ m }) {
  return <span className={`cal-flag flag-${m.kind}`}><Flag size={10} /> {m.label}</span>
}

function AgendaItem({ e, onOpen }) {
  let sub
  if (e.kind === 'task') sub = [STATUS_LABEL[e.status], e.who, e.overdue && `was due ${fmtDate(e.date)}`, e.waiting && 'waiting on other tasks']
  else if (e.kind === 'meeting') sub = [e.label, e.open > 0 && plural(e.open, 'open action item')]
  else sub = [`Client request · ${REQUEST_STATUS[e.status] ?? e.status}`, 'needed by this day']
  return (
    <button type="button" className={`cal-item${e.overdue ? ' overdue' : ''}`} onClick={() => onOpen(e)}>
      <span className={`cal-dot dot-${e.kind === 'task' ? e.status : e.kind}${e.overdue ? ' dot-overdue' : ''}`} />
      <span className="cal-item-main">
        <strong>
          {e.kind === 'task' && <span className="cal-item-key">{e.key}</span>}
          {e.kind === 'request' && <span className="cal-item-key">#{e.number}</span>}
          {e.blocked && '⚠️ '}{e.title}
        </strong>
        <small>{sub.filter(Boolean).join(' · ')}</small>
      </span>
    </button>
  )
}

// ---------------- Page ----------------

export default function ProjectCalendar({ project }) {
  const { data, error, reload } = useWorkItems(project.id)
  const [extras, setExtras] = useState(null)
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [today] = useState(() => startOfDay(new Date()))
  const [month, setMonth] = useState(() => monthStart(new Date()))
  const [selected, setSelected] = useState(null) // a Date, or null for "this week"
  const [member, setMember] = useState('all')
  const [layers, setLayers] = useState({ tasks: true, sprints: true, meetings: true, requests: true })
  const [notice, setNotice] = useState('')
  const openKey = params.get('task')

  useEffect(() => {
    let cancelled = false
    // Milestones, meetings and client requests are extras: the calendar still works if one fails to load.
    const get = (path, pick) => api(path).then(pick, () => null)
    Promise.all([
      get(`/projects/${project.id}/ai`, (s) => s.memory),
      get(`/projects/${project.id}/meetings`, (r) => r.notes),
      get(`/projects/${project.id}/forms`, (r) => r.requests),
    ]).then(([memory, notes, requests]) => { if (!cancelled) setExtras({ memory, notes, requests }) })
    return () => { cancelled = true }
  }, [project.id])

  if (error) return <div className="form-alert" role="alert">{error}</div>
  if (!data || !extras) return <div className="panel-state"><span className="spinner" /> Loading calendar…</div>

  const model = buildModel({ data, extras, today, member })
  const visible = [
    ...(layers.tasks ? model.tasks : []),
    ...(layers.meetings ? model.meetings : []),
    ...(layers.requests ? model.requests : []),
  ]
  const byDay = new Map()
  for (const e of visible) {
    const k = dayKey(e.date)
    if (!byDay.has(k)) byDay.set(k, [])
    byDay.get(k).push(e)
  }
  for (const list of byDay.values()) list.sort(eventOrder)
  const flags = new Map()
  for (const m of model.milestones) flags.set(dayKey(m.date), [...(flags.get(dayKey(m.date)) ?? []), m])

  const sprintOn = (day) => model.sprints.find((s) => day >= s.start && day <= s.end)
  const isOverrun = (day) => model.late > 0 && day > model.deadline && day <= model.finish
  const todayKey = dayKey(today)
  const selectedKey = selected ? dayKey(selected) : null
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const overdue = layers.tasks ? model.tasks.filter((t) => t.overdue).sort((a, b) => a.date - b.date) : []
  const dueSoon = model.tasks.filter((t) => t.status !== 'done' && t.date >= today && t.date <= weekDays[6]).length
  const done = model.tasks.filter((t) => t.status === 'done').length

  function open(e) {
    if (e.kind === 'task') setParams((p) => { p.set('task', e.key); return p })
    else if (e.kind === 'meeting') navigate(`/projects/${project.id}/docs?note=${e.noteId}`)
    else navigate(`/projects/${project.id}/forms`)
  }
  const closeTask = () => setParams((p) => { p.delete('task'); return p })
  const goTo = (date) => { setMonth(monthStart(date)); setSelected(startOfDay(date)) }

  function exportIcs() {
    const lines = (...parts) => parts.filter(Boolean).join('\n')
    const footer = `Orchestra project: ${project.name}`
    const events = [
      ...model.milestones.map((m) => ({ uid: `${m.kind}-${project.id}`, start: m.date, title: `${m.label} · ${project.name}`, description: footer })),
      ...(layers.sprints ? model.sprints.map((s) => ({ uid: `sprint-${s.id}`, start: s.start, end: s.end, title: s.name, description: lines(s.goal, footer) })) : []),
      ...(layers.tasks ? model.tasks.map((t) => ({
        uid: t.id, start: t.date, title: `${t.key} ${t.title}${t.status === 'done' ? ' ✓' : ''}`,
        description: lines(`Status: ${STATUS_LABEL[t.status]}`, `Owner: ${t.who}`, footer),
      })) : []),
      ...(layers.meetings ? model.meetings.map((m) => ({ uid: m.id, start: m.date, title: `${m.label}: ${m.title}`, description: lines(m.notes?.slice(0, 800), footer) })) : []),
      ...(layers.requests ? model.requests.map((r) => ({ uid: r.id, start: r.date, title: `Client request #${r.number} needed: ${r.title}`, description: footer })) : []),
    ]
    const file = `${project.key}-calendar.ics`
    downloadFile(file, buildIcs({ calendarName: `${project.name} · Orchestra`, events }), 'text/calendar;charset=utf-8')
    setNotice(`Downloaded ${file} with ${plural(events.length, 'event')}. In Google Calendar, open Settings → Import & export → Import and choose the file.`)
  }

  const dayLabel = (d) => {
    const diff = daysBetween(today, d)
    if (diff === 0) return 'Today'
    if (diff === 1) return 'Tomorrow'
    return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })
  }
  const upcoming = weekDays.map((d) => ({ d, list: byDay.get(dayKey(d)) ?? [], marks: flags.get(dayKey(d)) ?? [] })).filter((g) => g.list.length || g.marks.length)
  const selectedList = selectedKey ? byDay.get(selectedKey) ?? [] : []
  const selectedMarks = selectedKey ? flags.get(selectedKey) ?? [] : []
  const selectedSprint = selected && layers.sprints ? sprintOn(selected) : null

  return (
    <div className="calendar-page">
      <div className="cal-toolbar">
        <div className="cal-nav">
          <button type="button" className="btn-secondary cal-icon-btn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={16} /></button>
          <button type="button" className="btn-secondary" onClick={() => { setMonth(monthStart(today)); setSelected(null) }}>Today</button>
          <button type="button" className="btn-secondary cal-icon-btn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={16} /></button>
          <h2 className="cal-title">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        </div>
        <div className="cal-controls">
          <select className="text-input cal-member" value={member} onChange={(e) => setMember(e.target.value)} aria-label="Show tasks for">
            <option value="all">Everyone’s tasks</option>
            {data.members.map((m) => <option key={m.id} value={String(m.id)}>{m.name}’s tasks</option>)}
            <option value="unassigned">Unassigned tasks</option>
          </select>
          <div className="cal-layers" role="group" aria-label="Show on the calendar">
            {LAYERS.map((l) => (
              <button key={l.id} type="button" aria-pressed={layers[l.id]} className={`cal-layer layer-${l.id}${layers[l.id] ? ' on' : ''}`}
                onClick={() => setLayers({ ...layers, [l.id]: !layers[l.id] })}>
                <span className="cal-layer-dot" />{l.label}
              </button>
            ))}
          </div>
          <button type="button" className="btn-primary cal-export" onClick={exportIcs}
            title="Downloads an .ics file you can import into Google Calendar, Outlook or Apple Calendar">
            <CalendarPlus size={15} /> Add to Google Calendar
          </button>
        </div>
      </div>

      {notice && (
        <div className="cal-notice" role="status">
          <CalendarPlus size={15} /><span>{notice}</span>
          <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setNotice('')}><X size={15} /></button>
        </div>
      )}

      {model.late > 0 && (
        <div className="banner banner-risk cal-banner">
          <AlertTriangle size={18} />
          <div>
            <strong>The plan finishes {plural(model.late, 'day')} after the deadline</strong>
            <span>
              Deadline {fmtDate(model.deadline, { dateStyle: 'long' })} · last task due {fmtDate(model.finish, { dateStyle: 'long' })}.
              Days shaded red are work scheduled after the deadline.
            </span>
          </div>
          <div className="cal-banner-actions">
            <button type="button" className="btn-secondary" onClick={() => goTo(model.deadline)}>Show deadline</button>
            <button type="button" className="btn-secondary" onClick={() => goTo(model.finish)}>Show finish</button>
          </div>
        </div>
      )}
      {model.totalTasks === 0 && (
        <div className="banner banner-vacant">
          <AlertTriangle size={16} />
          <div>
            <strong>No tasks are scheduled yet</strong>
            <span>Plan the project in <Link to={`/projects/${project.id}/ai`}>AI Orchestrator</Link> and every task’s due date appears here.</span>
          </div>
        </div>
      )}

      <div className="calendar">
        <div className="cal-main">
          <div className="cal-grid">
            {WEEKDAYS.map((d) => <div key={d} className="cal-weekday">{d}</div>)}
            {monthGrid(month).flat().map((day, i) => {
              const k = dayKey(day)
              const events = byDay.get(k) ?? []
              const sprint = layers.sprints ? sprintOn(day) : null
              const classes = [
                'cal-day',
                day.getMonth() !== month.getMonth() && 'out',
                isWeekend(day) && 'weekend',
                k === todayKey && 'today',
                k === selectedKey && 'selected',
                isOverrun(day) && 'overrun',
              ].filter(Boolean).join(' ')
              return (
                <div key={k} className={classes} onClick={() => setSelected(day)}>
                  <div className="cal-day-head">
                    <button type="button" className="cal-date" aria-label={longDay(day)}
                      onClick={(ev) => { ev.stopPropagation(); setSelected(day) }}>{day.getDate()}</button>
                  </div>
                  {layers.sprints && (sprint ? (
                    <div className={`cal-sprint sp-${sprint.tone}${k === dayKey(sprint.start) ? ' first' : ''}${k === dayKey(sprint.end) ? ' last' : ''}`}
                      title={`${sprint.name}: ${fmtDate(sprint.start)} – ${fmtDate(sprint.end)}${sprint.goal ? `\n${sprint.goal}` : ''}`}>
                      {(k === dayKey(sprint.start) || i % 7 === 0) && sprint.name}
                    </div>
                  ) : <div className="cal-sprint none" />)}
                  {(flags.get(k) ?? []).map((m) => <MilestoneFlag key={m.kind} m={m} />)}
                  {events.slice(0, MAX_CHIPS).map((e) => <Chip key={e.id} e={e} onOpen={open} />)}
                  {events.length > MAX_CHIPS && (
                    <button type="button" className="cal-more" onClick={(ev) => { ev.stopPropagation(); setSelected(day) }}>
                      +{events.length - MAX_CHIPS} more
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <div className="cal-legend" aria-label="Legend">
            <span><i className="lg lg-todo" />To do</span>
            <span><i className="lg lg-in_progress" />In progress</span>
            <span><i className="lg lg-in_review" />In review</span>
            <span><i className="lg lg-done" />Done</span>
            <span><i className="lg lg-overdue" />Overdue</span>
            <span><i className="lg lg-meeting" />Meeting</span>
            <span><i className="lg lg-request" />Client request</span>
            <span><i className="lg lg-overrun" />After the deadline</span>
            <span>⚠️ Blocked and due within 7 days</span>
          </div>
        </div>

        <aside className="cal-side">
          <div className="cal-stats">
            <div className={overdue.length ? 'bad' : ''}><strong>{overdue.length}</strong><span>Overdue</span></div>
            <div><strong>{dueSoon}</strong><span>Next 7 days</span></div>
            <div><strong>{done}/{model.tasks.length}</strong><span>Done</span></div>
          </div>

          {selected ? (
            <section className="card cal-agenda">
              <div className="card-head">
                <h2>{longDay(selected)}</h2>
                <button type="button" className="link-button" onClick={() => setSelected(null)}>This week</button>
              </div>
              {selectedSprint && <p className="cal-agenda-sprint"><span className={`cal-sprint-dot sp-${selectedSprint.tone}`} /> {selectedSprint.name}{selectedSprint.goal ? `: ${selectedSprint.goal}` : ''}</p>}
              {isOverrun(selected) && <p className="cal-agenda-late">This day is after the project deadline.</p>}
              {selectedMarks.map((m) => <MilestoneFlag key={m.kind} m={m} />)}
              {selectedList.map((e) => <AgendaItem key={e.id} e={e} onOpen={open} />)}
              {selectedList.length === 0 && selectedMarks.length === 0 && <p className="card-text">Nothing is due on this day.</p>}
            </section>
          ) : (
            <section className="card cal-agenda">
              <h2>This week</h2>
              {overdue.length > 0 && (
                <div className="cal-group cal-group-bad">
                  <h3>Overdue</h3>
                  {overdue.slice(0, 6).map((e) => <AgendaItem key={e.id} e={e} onOpen={open} />)}
                  {overdue.length > 6 && <p className="cal-group-more">+{overdue.length - 6} more overdue</p>}
                </div>
              )}
              {upcoming.map(({ d, list, marks }) => (
                <div className="cal-group" key={dayKey(d)}>
                  <h3>{dayLabel(d)}</h3>
                  {marks.map((m) => <MilestoneFlag key={m.kind} m={m} />)}
                  {list.map((e) => <AgendaItem key={e.id} e={e} onOpen={open} />)}
                </div>
              ))}
              {upcoming.length === 0 && overdue.length === 0 && <p className="card-text">Nothing is due in the next 7 days.</p>}
            </section>
          )}
        </aside>
      </div>

      {openKey && (
        <TaskDrawer projectId={project.id} itemKey={openKey} onClose={closeTask}
          onOpen={(k) => setParams((p) => { p.set('task', k); return p })} onChanged={reload} />
      )}
    </div>
  )
}
