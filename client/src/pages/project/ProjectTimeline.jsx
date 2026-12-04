import { AlertTriangle, CalendarDays, ChartGantt, ChevronDown, ChevronRight, Lock, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { TaskDrawer } from '../../components/TaskDrawer'
import { useWorkItems } from '../../hooks/useWorkItems'
import { api } from '../../lib/api'
import { initials } from '../../lib/format'
import { DAY, addDays, buildTimeline, startOfDay } from '../../lib/timeline'
import { STATUS_LABEL, fmtDate, fmtHours } from '../../lib/workItems'
import '../../styles/timeline.css'

/**
 * Timeline tab: a Gantt chart of the schedule the Orchestrator computed. Every date comes from the
 * deterministic scheduling engine (dependencies, team capacity, weekends), never from the LLM.
 */

const ROW_EPIC = 46
const ROW_TASK = 34
const MIN_DAY_W = 12
const MAX_DAY_W = 46
const OPEN_BY_DEFAULT = 30 // expand every epic when the plan has at most this many tasks

const short = (d) => fmtDate(d)
const medium = (d) => fmtDate(d, { dateStyle: 'medium' })
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function monthLabel(date, width) {
  if (width >= 120) return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  if (width >= 64) return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
  if (width >= 30) return date.toLocaleDateString(undefined, { month: 'short' })
  return ''
}

function NoTimeline({ project, planned }) {
  return (
    <div className="tab-placeholder">
      <span className="tab-placeholder-icon"><ChartGantt size={28} strokeWidth={1.6} /></span>
      <h2>{planned ? 'Scheduling the plan…' : 'No timeline yet'}</h2>
      <p>
        {planned
          ? 'The Orchestrator schedules every task right after planning. This view fills in automatically.'
          : 'Run the Planning Agent and the Orchestrator schedules every epic and task here, respecting dependencies, team capacity and weekends.'}
      </p>
      <Link className="btn-primary tl-cta" to={`/projects/${project.id}/ai`}><Sparkles size={15} /> Open AI Orchestrator</Link>
    </div>
  )
}

export default function ProjectTimeline({ project }) {
  const { data, error: itemsError, reload } = useWorkItems(project.id)
  const [ai, setAi] = useState(null)
  const [aiError, setAiError] = useState('')
  const [tick, setTick] = useState(0)
  const [expanded, setExpanded] = useState(null) // null until the user expands or collapses something
  const [width, setWidth] = useState(0)
  const [params, setParams] = useSearchParams()
  const scrollEl = useRef(null)
  const loaded = useRef(false)
  const openKey = params.get('task')

  // Deadline, forecast and risk live in the AI state. Every poll after the first also refreshes the
  // work items, so new dates appear as soon as the Orchestrator finishes rescheduling.
  useEffect(() => {
    let cancelled = false
    api(`/projects/${project.id}/ai`)
      .then((s) => {
        if (cancelled) return
        setAi(s)
        setAiError('')
        if (loaded.current) reload()
        loaded.current = true
      })
      .catch((err) => { if (!cancelled) setAiError(err.message) })
    return () => { cancelled = true }
  }, [project.id, tick, reload])

  // Poll quickly while an agent is working (for example right after the deadline changed), slowly otherwise.
  useEffect(() => {
    if (!ai && !aiError) return undefined
    const timer = setTimeout(() => setTick((t) => t + 1), ai?.busy ? 2000 : 20000)
    return () => clearTimeout(timer)
  }, [ai, aiError])

  // The chart fills the available width; long plans scroll sideways instead.
  const scrollRef = useCallback((el) => {
    scrollEl.current = el
    if (!el) return undefined
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(el)
    return () => { observer.disconnect(); scrollEl.current = null }
  }, [])

  const model = useMemo(() => (data && ai ? buildTimeline(data, ai.memory) : null), [data, ai])

  if (!data && itemsError) return <div className="form-alert" role="alert">{itemsError}</div>
  if (!ai && aiError) return <div className="form-alert" role="alert">{aiError}</div>
  if (!model) return <div className="panel-state"><span className="spinner" /> Loading the timeline…</div>
  if (!model.from) return <NoTimeline project={project} planned={model.tasks.length > 0} />

  // ---- Geometry ----
  const labelW = width > 0 && width < 760 ? 190 : 300
  const dayW = Math.min(MAX_DAY_W, Math.max(MIN_DAY_W, ((width || 1100) - labelW - 2) / model.days))
  const trackW = Math.ceil(model.days * dayW)
  const origin = model.from.getTime()
  const idx = (d) => Math.round((startOfDay(d).getTime() - origin) / DAY)
  const x = (d) => idx(d) * dayW
  const xEnd = (d) => (idx(d) + 1) * dayW // right edge of that day
  const inRange = (d) => Boolean(d) && d >= model.from && d <= model.to

  const calendar = []
  for (let d = model.from; d <= model.to; d = addDays(d, 1)) calendar.push(d)
  const months = []
  for (const d of calendar) {
    if (!months.length || d.getDate() === 1) months.push({ start: d, end: d })
    else months[months.length - 1].end = d
  }
  const mondays = calendar.filter((d) => d.getDay() === 1)

  const todayIdx = idx(model.today)
  const deadlineIdx = model.deadline ? idx(model.deadline) : Infinity
  const todayIn = inRange(model.today)
  const deadlineIn = inRange(model.deadline)
  const forecastIn = inRange(model.forecast)
  const lateZone = Boolean(model.risk) && deadlineIn && forecastIn && idx(model.forecast) > deadlineIdx

  /** The part of a bar that falls after the deadline, in px relative to the bar. */
  const lateSegment = (start, end) => {
    const first = Math.max(idx(start), deadlineIdx + 1)
    const last = idx(end)
    if (first > last) return null
    return { left: (first - idx(start)) * dayW, width: (last - first + 1) * dayW }
  }

  // ---- Expand / collapse and the task panel ----
  const defaultOpen = model.tasks.length <= OPEN_BY_DEFAULT
  const allIds = model.groups.map((g) => g.id)
  const isOpen = (id) => (expanded ? expanded.has(id) : defaultOpen)
  const toggle = (id) => setExpanded((prev) => {
    const next = new Set(prev ?? (defaultOpen ? allIds : []))
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const openTask = (key) => setParams((p) => { p.set('task', key); return p })
  const closeTask = () => setParams((p) => { p.delete('task'); return p })
  const jumpToToday = () => scrollEl.current?.scrollTo({ left: Math.max(0, x(model.today) - 160), behavior: 'smooth' })

  // ---- Rows ----
  const epicRow = (group, open) => {
    const has = group.start && group.end
    const left = has ? x(group.start) : 0
    const barW = has ? Math.max(dayW, xEnd(group.end) - left) : 0
    const late = has && group.pct < 100 ? lateSegment(group.start, group.end) : null
    const title = group.epic?.title ?? 'Other work'
    const tip = [
      title,
      `${short(group.start)} – ${short(group.end)} · ${plural(group.tasks.length, 'task')} · ${group.pct}% done`,
      late ? 'Finishes after the deadline' : null,
    ].filter(Boolean).join('\n')
    return (
      <div key={group.id} className="tl-row tl-row-epic" style={{ height: ROW_EPIC }}>
        <button type="button" className="tl-label tl-label-epic" style={{ width: labelW }} onClick={() => toggle(group.id)} aria-expanded={open} title={title}>
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          <span className="tl-label-text">
            <strong>{title}</strong>
            <small>{group.epic && <span className="tl-key">{group.epic.key}</span>} {plural(group.tasks.length, 'task')} · {group.pct}% done</small>
          </span>
        </button>
        <div className="tl-track" style={{ width: trackW }}>
          {has ? (
            <>
              <button type="button" className={`tl-bar tl-bar-epic${late ? ' is-late' : ''}`} style={{ left, width: barW }}
                onClick={() => toggle(group.id)} aria-expanded={open} title={tip} aria-label={tip.replaceAll('\n', '. ')}>
                <span className="tl-progress" style={{ width: `${group.pct}%` }} />
                {late && <span className="tl-late" style={late} />}
                {barW >= 48 && <span className="tl-bar-text">{group.pct}%</span>}
              </button>
              {group.epic && (
                <span className={`tl-milestone${late ? ' is-late' : ''}`} style={{ left: left + barW + 9 }}
                  title={`Milestone: ${title} ready · ${medium(group.end)}`} />
              )}
            </>
          ) : <span className="tl-unscheduled">Not scheduled yet</span>}
        </div>
      </div>
    )
  }

  const taskRow = (task) => {
    const member = model.memberById.get(String(task.assignee))
    const vacant = task.assignment?.state === 'pending' && task.status !== 'done'
    const blockers = task.status === 'done' ? [] : (task.blockedBy ?? []).map((b) => model.byId.get(String(b))?.key).filter(Boolean)
    const has = task.plannedStart && task.plannedEnd
    const left = has ? x(task.plannedStart) : 0
    const barW = has ? Math.max(dayW, xEnd(task.plannedEnd) - left) : 0
    const late = has && task.status !== 'done' ? lateSegment(task.plannedStart, task.plannedEnd) : null
    const tip = [
      `${task.key} · ${task.title}`,
      `${STATUS_LABEL[task.status] ?? task.status} · ${short(task.plannedStart)} – ${short(task.plannedEnd)}${task.estimateHours ? ` · ${fmtHours(task.estimateHours)}` : ''}`,
      vacant ? `Needs a ${task.requiredRole ?? 'team member'}` : member ? `Assigned to ${member.name}` : null,
      blockers.length ? `Waiting on ${blockers.join(', ')}` : null,
      late ? 'Finishes after the deadline' : null,
    ].filter(Boolean).join('\n')
    const classes = ['tl-bar', 'tl-bar-task', `tl-status-${task.status}`, vacant && 'is-vacant', blockers.length && 'is-blocked', late && 'is-late']
    return (
      <div key={task._id} className="tl-row tl-row-task" style={{ height: ROW_TASK }}>
        <button type="button" className="tl-label tl-label-task" style={{ width: labelW }} onClick={() => openTask(task.key)} title={`${task.key} ${task.title}`}>
          <span className={`status-dot status-dot-${task.status}`} aria-hidden="true" />
          <span className="tl-key">{task.key}</span>
          <span className="tl-task-title">{task.title}</span>
        </button>
        <div className="tl-track" style={{ width: trackW }}>
          {has ? (
            <>
              <button type="button" className={classes.filter(Boolean).join(' ')} style={{ left, width: barW }}
                onClick={() => openTask(task.key)} title={tip} aria-label={tip.replaceAll('\n', '. ')}>
                {late && <span className="tl-late" style={late} />}
                {member && !vacant && barW >= 24 && <span className="tl-initials">{initials(member.name)}</span>}
              </button>
              <span className="tl-note" style={{ left: left + barW + 8 }}>
                {member && !vacant && barW < 24 && <span>{initials(member.name)}</span>}
                {blockers.length > 0 && <span className="tl-note-blocked"><Lock size={11} /> waiting on {blockers.join(', ')}</span>}
                {vacant && <span className="tl-note-vacant">needs {task.requiredRole ?? 'an assignee'}</span>}
                {late && <span className="tl-note-late">after deadline</span>}
              </span>
            </>
          ) : <span className="tl-unscheduled">{task.status === 'done' ? 'Done' : 'Not scheduled yet'}</span>}
        </div>
      </div>
    )
  }

  const rows = []
  for (const group of model.groups) {
    const open = isOpen(group.id)
    rows.push(epicRow(group, open))
    if (open) for (const task of group.tasks) rows.push(taskRow(task))
  }

  return (
    <div className="timeline">
      <div className="tl-toolbar">
        <div className="tl-facts">
          <span><small>Start</small><b>{medium(model.planStart)}</b></span>
          <span><small>Deadline</small><b>{model.deadline ? medium(model.deadline) : 'Not set'}</b></span>
          <span className={model.risk ? 'bad' : model.deadline ? 'good' : ''}>
            <small>Forecast finish</small>
            <b>{medium(model.forecast)}{model.risk ? ` · ${plural(model.risk.differenceDays, 'day')} late` : model.deadline ? ' · on track' : ''}</b>
          </span>
          <span><small>Sprints</small><b>{model.sprints.length}</b></span>
        </div>
        <div className="tl-actions">
          {ai.busy && <span className="tl-busy"><span className="spinner spinner-sm" /> Updating the schedule…</span>}
          <button type="button" className="link-button" onClick={jumpToToday} disabled={!todayIn}><CalendarDays size={14} /> Today</button>
          <button type="button" className="link-button" onClick={() => setExpanded(new Set(allIds))}>Expand all</button>
          <button type="button" className="link-button" onClick={() => setExpanded(new Set())}>Collapse all</button>
        </div>
      </div>

      {model.risk && (
        <div className="banner banner-risk">
          <AlertTriangle size={18} />
          <div>
            <strong>Forecast finish {medium(model.risk.estimatedCompletion)} is {plural(model.risk.differenceDays, 'day')} after the deadline of {medium(model.risk.deadline)}.</strong>
            <span>
              Work drawn in red finishes after the deadline. {(model.risk.reasons ?? []).join(' ')}{' '}
              <Link to={`/projects/${project.id}/ai?section=settings`}>Change the schedule</Link>
            </span>
          </div>
        </div>
      )}

      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-head" style={{ width: labelW + trackW }}>
          <div className="tl-corner" style={{ width: labelW }}>Epics and tasks</div>
          <div className="tl-scale" style={{ width: trackW }}>
            <div className="tl-scale-row tl-months">
              {months.map((m) => {
                const left = x(m.start)
                const w = xEnd(m.end) - left
                return <span key={m.start.getTime()} style={{ left, width: w }}>{monthLabel(m.start, w)}</span>
              })}
            </div>
            <div className="tl-scale-row tl-days">
              {dayW >= 20
                ? calendar.map((d) => (
                  <span key={d.getTime()} className={`${d.getDay() % 6 === 0 ? 'is-weekend' : ''}${idx(d) === todayIdx ? ' is-today' : ''}`}
                    style={{ left: x(d), width: dayW }}>{d.getDate()}</span>
                ))
                : mondays.map((d) => <span key={d.getTime()} className="is-week" style={{ left: x(d), width: 7 * dayW }}>{short(d)}</span>)}
            </div>
            <div className="tl-scale-row tl-sprints">
              {model.sprints.map((s) => {
                const left = x(s.startDate)
                const w = xEnd(s.endDate) - left
                const tip = `${s.name}: ${medium(s.startDate)} – ${medium(s.endDate)} · ${Math.round(s.plannedHours ?? 0)} of ${Math.round(s.capacityHours ?? 0)} h planned${s.goal ? `\n${s.goal}` : ''}`
                return (
                  <span key={s._id} className={`tl-sprint tl-sprint-${s.number % 2}`} style={{ left: left + 1, width: Math.max(0, w - 2) }} title={tip}>
                    {w >= 72 ? `Sprint ${s.number}` : s.number}
                  </span>
                )
              })}
            </div>
            <div className="tl-scale-row tl-markers">
              {todayIn && <span className="tl-marker tl-marker-today" style={{ left: x(model.today) }}>Today</span>}
              {deadlineIn && <span className="tl-marker tl-marker-deadline" style={{ left: xEnd(model.deadline) }}><i className="tl-diamond" />Deadline · {short(model.deadline)}</span>}
              {lateZone && <span className="tl-marker tl-marker-late" style={{ left: xEnd(model.forecast) }}>+{plural(model.risk.differenceDays, 'day')} late</span>}
              {model.deadlineAway === 'after' && <span className="tl-marker tl-edge tl-edge-right">Deadline {medium(model.deadline)} →</span>}
              {model.deadlineAway === 'before' && <span className="tl-marker tl-edge tl-edge-left">← Deadline {medium(model.deadline)}</span>}
            </div>
          </div>
        </div>

        <div className="tl-body" style={{ width: labelW + trackW }}>
          <div className="tl-grid" style={{ left: labelW, width: trackW }} aria-hidden="true">
            {calendar.filter((d) => d.getDay() === 6).map((d) => <span key={`we${d.getTime()}`} className="tl-weekend" style={{ left: x(d), width: 2 * dayW }} />)}
            {mondays.map((d) => <span key={`wk${d.getTime()}`} className="tl-weekline" style={{ left: x(d) }} />)}
            {model.sprints.map((s) => <span key={`sp${s._id}`} className="tl-sprintline" style={{ left: x(s.startDate) }} />)}
            {lateZone && <span className="tl-latezone" style={{ left: xEnd(model.deadline), width: xEnd(model.forecast) - xEnd(model.deadline) }} />}
            {todayIn && <span className="tl-today" style={{ left: x(model.today) }} />}
            {deadlineIn && <span className="tl-deadline" style={{ left: xEnd(model.deadline) }} />}
            {forecastIn && <span className={`tl-forecast${lateZone ? ' is-late' : ''}`} style={{ left: xEnd(model.forecast) }} />}
          </div>
          {rows}
        </div>
      </div>

      <div className="tl-legend" aria-label="Legend">
        {['todo', 'in_progress', 'in_review', 'done'].map((s) => <span key={s}><i className={`tl-swatch tl-status-${s}`} />{STATUS_LABEL[s]}</span>)}
        <span><i className="tl-swatch tl-swatch-vacant" />Needs assignment</span>
        <span><Lock size={12} />Blocked</span>
        <span><i className="tl-swatch tl-swatch-late" />After the deadline</span>
        <span><i className="tl-swatch-diamond" />Epic milestone</span>
        <span><i className="tl-swatch-line tl-swatch-today" />Today</span>
        {model.deadline && <span><i className="tl-swatch-line tl-swatch-deadline" />Deadline</span>}
        <span><i className="tl-swatch-line tl-swatch-forecast" />Forecast finish</span>
      </div>

      {openKey && (
        <TaskDrawer projectId={project.id} itemKey={openKey} onClose={closeTask} onOpen={openTask} onChanged={() => setTick((t) => t + 1)} />
      )}
    </div>
  )
}
