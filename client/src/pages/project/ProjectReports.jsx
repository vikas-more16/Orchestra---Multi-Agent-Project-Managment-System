import { ChartColumn, ChartLine, Check, CircleCheck, Copy, OctagonAlert, Sparkles, Table2, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { HEALTH, dayLabelFilter, fmtDay, fmtH, fmtRange, niceScale, parseDay, plural, reportAsText, todayKey } from '../../lib/reports'
import '../../styles/reports.css'

/**
 * Reports tab: progress, sprint burndown and velocity, and the Reporting Agent's status reports.
 * Every number comes from the server's deterministic metrics engine; the agent only writes the words.
 */

const HEALTH_ICON = { on_track: CircleCheck, at_risk: TriangleAlert, off_track: OctagonAlert }
const PLOT_H = 220
const PAD = { top: 18, right: 72, bottom: 30, left: 46 } // right: room for the velocity average label
const BURN_RIGHT = 20 // the burndown's end label moves inside the plot instead

/** Width of an element, kept up to date as the layout changes. */
function useWidth() {
  const [width, setWidth] = useState(0)
  const ref = useCallback((el) => {
    if (!el) return undefined
    setWidth(Math.floor(el.clientWidth)) // draw on the first frame; the observer follows later changes
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

function HealthBadge({ health, small }) {
  const Icon = HEALTH_ICON[health] ?? CircleCheck
  return (
    <span className={`rp-health rp-health-${health}${small ? ' is-small' : ''}`}>
      <Icon size={small ? 13 : 15} aria-hidden="true" /> {HEALTH[health]?.label ?? health}
    </span>
  )
}

function NoReports({ project }) {
  return (
    <div className="tab-placeholder">
      <span className="tab-placeholder-icon"><ChartLine size={28} strokeWidth={1.6} /></span>
      <h2>No reports yet</h2>
      <p>Reports measure the plan as the team works through it. Run the Planning Agent to create tasks and sprints, and burndown, velocity and status reports appear here.</p>
      <Link className="btn-primary rp-cta" to={`/projects/${project.id}/ai`}><Sparkles size={15} /> Open AI Orchestrator</Link>
    </div>
  )
}

// ---- Stat tiles ----

function Tiles({ data }) {
  const { progress: p, schedule: s, health } = data
  const late = s.lateDays > 0
  return (
    <div className="rp-tiles">
      <div className="rp-tile">
        <span className="rp-tile-label">Complete</span>
        <strong className="rp-tile-value">{p.percent}%</strong>
        <span className="rp-meter" role="img" aria-label={`${p.percent}% of estimated work done`}><i style={{ width: `${p.percent}%` }} /></span>
        <small>{fmtH(p.hours.done)} of {fmtH(p.hours.total)} estimated</small>
      </div>
      <div className="rp-tile">
        <span className="rp-tile-label">Tasks done</span>
        <strong className="rp-tile-value">{p.tasks.done} <span>of {p.tasks.total}</span></strong>
        <small>{p.tasks.in_progress} in progress · {p.tasks.in_review} in review</small>
      </div>
      <div className="rp-tile">
        <span className="rp-tile-label">Finished in the last 7 days</span>
        <strong className="rp-tile-value">{p.completedLast7Days.tasks} <span>{p.completedLast7Days.tasks === 1 ? 'task' : 'tasks'}</span></strong>
        <small>{fmtH(p.completedLast7Days.hours)} of estimated work</small>
      </div>
      <div className="rp-tile">
        <span className="rp-tile-label">Forecast finish</span>
        <strong className="rp-tile-value">{s.forecast ? fmtDay(s.forecast) : '—'}</strong>
        <small className={late ? 'is-bad' : ''}>
          {late ? `${plural(s.lateDays, 'day')} after the ${fmtDay(s.deadline)} deadline`
            : s.deadline ? `On time for the ${fmtDay(s.deadline)} deadline` : 'No deadline set'}
        </small>
      </div>
      <div className="rp-tile">
        <span className="rp-tile-label">Health</span>
        <HealthBadge health={health.health} />
        <small>{health.reasons[0]}</small>
      </div>
    </div>
  )
}

// ---- Shared chart pieces ----

function YAxis({ ticks, y, width, right = PAD.right }) {
  return (
    <g className="rp-axis">
      {ticks.map((t) => (
        <g key={t}>
          <line className={t === 0 ? 'rp-baseline' : 'rp-gridline'} x1={PAD.left} x2={width - right} y1={y(t)} y2={y(t)} />
          <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">{t}</text>
        </g>
      ))}
      <text className="rp-unit" x={PAD.left - 8} y={PAD.top - 8} textAnchor="end">h</text>
    </g>
  )
}

function Tooltip({ left, width, children }) {
  // Opens to the right of the pointer, or to the left near the right edge.
  const flip = left > width - 190
  return <div className="rp-tooltip" style={flip ? { right: width - left + 12 } : { left: left + 12 }} role="presentation">{children}</div>
}

function ViewToggle({ table, onChange, chartIcon: ChartIcon }) {
  return (
    <button type="button" className="link-button rp-toggle" onClick={() => onChange(!table)} aria-pressed={table}>
      {table ? <><ChartIcon size={14} /> Show chart</> : <><Table2 size={14} /> Show table</>}
    </button>
  )
}

// ---- Burndown ----

function BurndownChart({ burndown }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState(null) // index of the hovered day
  const { days } = burndown
  const n = days.length
  const plotW = Math.max(0, width - PAD.left - BURN_RIGHT)
  const colW = n ? plotW / n : 0
  const peak = Math.max(burndown.committed, burndown.startRemaining ?? 0, ...days.map((d) => Math.max(d.scope ?? 0, d.remaining ?? 0)))
  const { max, ticks } = niceScale(peak)
  const y = (v) => PAD.top + PLOT_H - (v / max) * PLOT_H
  const xAt = (k) => PAD.left + k * colW // boundary k: the start of the range (0) or the end of day k
  // The line passes through the start of the range and the end of every day.
  const points = [{ ideal: burndown.committed, remaining: burndown.startRemaining }, ...days]
  const actual = points.findIndex((p) => p.remaining === null)
  const lastActual = (actual === -1 ? points.length : actual) - 1
  const line = (key, upTo) => points.slice(0, upTo + 1).map((p, k) => `${k ? 'L' : 'M'}${xAt(k)},${y(p[key])}`).join(' ')
  const today = todayKey()
  const showLabel = dayLabelFilter(colW)

  const pick = (clientX, el) => {
    const box = el.getBoundingClientRect()
    setHover(Math.min(n - 1, Math.max(0, Math.floor((clientX - box.left - PAD.left) / colW))))
  }
  const onKey = (e) => {
    if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? -1) + 1))
    else if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n) - 1))
    else if (e.key === 'Escape') setHover(null)
    else return
    e.preventDefault()
  }

  const day = hover !== null ? days[hover] : null
  const summary = burndown.remaining === null
    ? `Burndown from ${fmtDay(burndown.start)} to ${fmtDay(burndown.end)}: ${fmtH(burndown.committed)} committed, not started yet.`
    : `Burndown from ${fmtDay(burndown.start)} to ${fmtDay(burndown.end)}: ${fmtH(burndown.remaining)} of ${fmtH(burndown.scope)} left; the ideal pace leaves ${fmtH(burndown.idealToday)}. Use the arrow keys to read each day.`

  return (
    <div className="rp-chart" ref={ref} tabIndex={0} aria-label={summary} onKeyDown={onKey}
      onFocus={() => setHover(lastActual > 0 ? lastActual - 1 : 0)} onBlur={() => setHover(null)}>
      {width > 0 && n > 0 && (
        <svg width={width} height={PAD.top + PLOT_H + PAD.bottom} aria-hidden="true">
          {days.map((d, i) => (d.weekend || d.date === today) && (
            <rect key={d.date} className={d.date === today ? 'rp-today' : 'rp-weekend'} x={xAt(i)} y={PAD.top} width={colW} height={PLOT_H} />
          ))}
          <YAxis ticks={ticks} y={y} width={width} right={BURN_RIGHT} />
          <g className="rp-axis">
            {days.map((d, i) => showLabel(parseDay(d.date), i) && (
              <text key={d.date} className={d.date === today ? 'is-today' : ''} x={xAt(i + 0.5)} y={PAD.top + PLOT_H + 18} textAnchor="middle">
                {d.date === today && colW * 7 < 36 ? 'Today' : fmtDay(d.date)}
              </text>
            ))}
          </g>
          <path className="rp-line rp-line-ideal" d={line('ideal', points.length - 1)} />
          {lastActual >= 0 && (
            <>
              <path className="rp-area" d={`${line('remaining', lastActual)} L${xAt(lastActual)},${y(0)} L${xAt(0)},${y(0)} Z`} />
              <path className="rp-line rp-line-remaining" d={line('remaining', lastActual)} />
              <circle className="rp-dot rp-dot-remaining" cx={xAt(lastActual)} cy={y(points[lastActual].remaining)} r={4} />
              {!day && (
                // Right of the dot, or left of it near the right edge. Hidden while the tooltip shows the values.
                <text className="rp-end-label" x={xAt(lastActual) + (xAt(lastActual) > width - BURN_RIGHT - 80 ? -8 : 8)} y={y(points[lastActual].remaining) - 9}
                  textAnchor={xAt(lastActual) > width - BURN_RIGHT - 80 ? 'end' : 'start'}>{fmtH(points[lastActual].remaining)} left</text>
              )}
            </>
          )}
          {day && (
            <g>
              <line className="rp-crosshair" x1={xAt(hover + 1)} x2={xAt(hover + 1)} y1={PAD.top} y2={PAD.top + PLOT_H} />
              <circle className="rp-dot rp-dot-ideal" cx={xAt(hover + 1)} cy={y(day.ideal)} r={4} />
              {day.remaining !== null && <circle className="rp-dot rp-dot-remaining" cx={xAt(hover + 1)} cy={y(day.remaining)} r={4} />}
            </g>
          )}
          <rect className="rp-hit" x={PAD.left} y={PAD.top} width={plotW} height={PLOT_H}
            onPointerMove={(e) => pick(e.clientX, e.currentTarget.ownerSVGElement)} onPointerLeave={() => setHover(null)} />
        </svg>
      )}
      {day && (
        <Tooltip left={xAt(hover + 1)} width={width}>
          <span className="rp-tip-title">End of {fmtDay(day.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          <span className="rp-tip-row"><i className="rp-key-line rp-key-remaining" /><b>{day.remaining === null ? 'Not yet' : fmtH(day.remaining)}</b> remaining</span>
          <span className="rp-tip-row"><i className="rp-key-line rp-key-ideal" /><b>{fmtH(day.ideal)}</b> ideal</span>
          {day.scope !== null && <span className="rp-tip-row"><i className="rp-key-none" /><b>{fmtH(day.scope)}</b> total scope</span>}
        </Tooltip>
      )}
    </div>
  )
}

function BurndownTable({ burndown }) {
  return (
    <div className="rp-table-wrap">
      <table className="rp-table">
        <thead><tr><th scope="col">Day</th><th scope="col">Remaining</th><th scope="col">Ideal</th><th scope="col">Total scope</th></tr></thead>
        <tbody>
          <tr><th scope="row">Start</th><td>{fmtH(burndown.startRemaining)}</td><td>{fmtH(burndown.committed)}</td><td>{fmtH(burndown.committed)}</td></tr>
          {burndown.days.map((d) => (
            <tr key={d.date}>
              <th scope="row">{fmtDay(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</th>
              <td>{fmtH(d.remaining)}</td><td>{fmtH(d.ideal)}</td><td>{fmtH(d.scope)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function burndownNote(b) {
  if (b.remaining === null) return `Starts ${fmtDay(b.start, { weekday: 'long', day: 'numeric', month: 'short' })} with ${fmtH(b.committed)} committed.`
  const parts = []
  const gap = Math.round((b.remaining - b.idealToday) * 10) / 10
  if (b.remaining === 0) parts.push('All work in this range is done.')
  else if (gap > 0) parts.push(`${fmtH(gap)} behind the ideal pace.`)
  else parts.push(gap < 0 ? `${fmtH(-gap)} ahead of the ideal pace.` : 'On the ideal pace.')
  if (b.scope > b.committed) parts.push(`Scope grew from ${fmtH(b.committed)} to ${fmtH(b.scope)}.`)
  return parts.join(' ')
}

function BurndownCard({ burndown }) {
  const [table, setTable] = useState(false)
  return (
    <section className="card rp-card" aria-labelledby="rp-burndown-title">
      <div className="rp-card-head">
        <div>
          <h2 id="rp-burndown-title">Burndown</h2>
          <p className="rp-sub">Estimated hours left · {burndown.label} · {fmtRange(burndown.start, burndown.end)}</p>
        </div>
        <ViewToggle table={table} onChange={setTable} chartIcon={ChartLine} />
      </div>
      <div className="rp-legend">
        <span><i className="rp-key-line rp-key-remaining" />Remaining</span>
        <span><i className="rp-key-line rp-key-ideal" />Ideal pace</span>
        <span><i className="rp-key-box rp-key-weekend" />Weekend</span>
      </div>
      {table ? <BurndownTable burndown={burndown} /> : <BurndownChart key={burndown.id} burndown={burndown} />}
      <p className="rp-note">{burndownNote(burndown)}</p>
    </section>
  )
}

// ---- Velocity ----

/** A column with a 4px rounded top and a square base. */
function columnPath(x, w, top, base) {
  const r = Math.min(4, w / 2, base - top)
  return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`
}

const PHASE_LABEL = { finished: 'Finished', active: 'In progress', planned: 'Planned' }

function VelocityChart({ sprints, average, selected, onSelect }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState(null)
  const n = sprints.length
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const band = n ? plotW / n : 0
  const barW = Math.max(4, Math.min(24, (band * 0.62 - 2) / 2))
  const { max, ticks } = niceScale(Math.max(average ?? 0, ...sprints.flatMap((s) => [s.committed, s.completed])))
  const y = (v) => PAD.top + PLOT_H - (v / max) * PLOT_H
  const base = y(0)
  const sprint = hover !== null ? sprints[hover] : null

  return (
    <div className="rp-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={PAD.top + PLOT_H + PAD.bottom}>
          {sprints.map((s, i) => (s.id === selected || hover === i) && (
            <rect key={`band-${s.id}`} className={s.id === selected ? 'rp-band-selected' : 'rp-band-hover'} x={PAD.left + i * band + 2} y={PAD.top} width={band - 4} height={PLOT_H} />
          ))}
          <YAxis ticks={ticks} y={y} width={width} />
          {sprints.map((s, i) => {
            const cx = PAD.left + (i + 0.5) * band
            return (
              <g key={s.id}>
                {s.committed > 0 && <path className="rp-col-committed" d={columnPath(cx - 1 - barW, barW, y(s.committed), base)} />}
                {s.completed > 0 && <path className="rp-col-completed" d={columnPath(cx + 1, barW, y(s.completed), base)} />}
                <text className={`rp-axis-label${s.id === selected ? ' is-selected' : ''}`} x={cx} y={PAD.top + PLOT_H + 18} textAnchor="middle">
                  {band >= 70 ? s.name : `S${s.number}`}
                </text>
              </g>
            )
          })}
          {average !== null && (
            <g>
              <line className="rp-average" x1={PAD.left} x2={width - PAD.right} y1={y(average)} y2={y(average)} />
              <text className="rp-end-label" x={width - PAD.right + 6} y={y(average)} dy="0.32em">Avg {fmtH(average)}</text>
            </g>
          )}
          {sprints.map((s, i) => (
            <rect key={`hit-${s.id}`} className="rp-hit rp-hit-bar" x={PAD.left + i * band} y={PAD.top} width={band} height={PLOT_H + PAD.bottom}
              tabIndex={0} role="button" aria-pressed={s.id === selected}
              aria-label={`${s.name}, ${PHASE_LABEL[s.phase].toLowerCase()}: ${fmtH(s.completed)} completed of ${fmtH(s.committed)} committed. Show its burndown.`}
              onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              onClick={() => onSelect(s.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(s.id) } }} />
          ))}
        </svg>
      )}
      {sprint && (
        <Tooltip left={PAD.left + (hover + 0.5) * band} width={width}>
          <span className="rp-tip-title">{sprint.name} · {PHASE_LABEL[sprint.phase]}</span>
          <span className="rp-tip-sub">{fmtRange(sprint.start, sprint.end)}</span>
          <span className="rp-tip-row"><i className="rp-key-box rp-key-completed" /><b>{fmtH(sprint.completed)}</b> completed ({sprint.tasksDone} of {plural(sprint.tasks, 'task')})</span>
          <span className="rp-tip-row"><i className="rp-key-box rp-key-committed" /><b>{fmtH(sprint.committed)}</b> committed</span>
        </Tooltip>
      )}
    </div>
  )
}

function VelocityCard({ sprints, average, selected, onSelect }) {
  const [table, setTable] = useState(false)
  const shown = sprints.filter((s) => s.phase !== 'planned')
  return (
    <section className="card rp-card" aria-labelledby="rp-velocity-title">
      <div className="rp-card-head">
        <div>
          <h2 id="rp-velocity-title">Velocity</h2>
          <p className="rp-sub">Estimated hours per sprint · {average !== null ? `average ${fmtH(average)} per finished sprint` : 'no finished sprint yet'}</p>
        </div>
        {shown.length > 0 && <ViewToggle table={table} onChange={setTable} chartIcon={ChartColumn} />}
      </div>
      {shown.length === 0 ? (
        <div className="rp-empty">
          {sprints.length ? `Velocity appears when ${sprints[0].name} starts on ${fmtDay(sprints[0].start, { weekday: 'long', day: 'numeric', month: 'short' })}.` : 'This project has no sprints, so there is no velocity to measure.'}
        </div>
      ) : (
        <>
          <div className="rp-legend">
            <span><i className="rp-key-box rp-key-committed" />Committed</span>
            <span><i className="rp-key-box rp-key-completed" />Completed by the sprint's end</span>
            {average !== null && <span><i className="rp-key-line rp-key-average" />Average</span>}
          </div>
          {table ? (
            <div className="rp-table-wrap">
              <table className="rp-table">
                <thead><tr><th scope="col">Sprint</th><th scope="col">Dates</th><th scope="col">Committed</th><th scope="col">Completed</th><th scope="col">Tasks done</th></tr></thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">{s.name}{s.phase === 'active' ? ' (in progress)' : ''}</th>
                      <td>{fmtRange(s.start, s.end)}</td><td>{fmtH(s.committed)}</td><td>{fmtH(s.completed)}</td><td>{s.tasksDone} of {s.tasks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <VelocityChart sprints={shown} average={average} selected={selected} onSelect={onSelect} />}
          <p className="rp-note">Select a sprint to see its burndown.</p>
        </>
      )}
    </section>
  )
}

// ---- Status reports ----

function ReportList({ title, items }) {
  return (
    <div className="rp-report-list">
      <h4>{title}</h4>
      {items.length ? <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p>Nothing to report.</p>}
    </div>
  )
}

function StatusReports({ project, data, posting, writeError, onWrite }) {
  const [selectedId, setSelectedId] = useState(null)
  const [copied, setCopied] = useState(false)
  const { statusReports: reports, writer } = data
  const shown = reports.find((r) => r.id === selectedId) ?? reports[0] ?? null
  const writing = posting || writer.writing
  const m = shown?.metrics

  const copy = () => {
    navigator.clipboard.writeText(reportAsText(shown, project.name)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  return (
    <section className="card rp-status" aria-labelledby="rp-status-title">
      <div className="rp-card-head">
        <div>
          <h2 id="rp-status-title">Status reports</h2>
          <p className="rp-sub">Written by the Reporting Agent from the numbers above. The health is measured, not guessed.</p>
        </div>
        <button type="button" className="btn-primary rp-write" onClick={onWrite} disabled={writing || !writer.configured}>
          {writing ? <><span className="spinner spinner-sm" /> Writing…</> : <><Sparkles size={15} /> Write status report</>}
        </button>
      </div>

      {!writer.configured && <p className="rp-hint">The Reporting Agent needs an AI model: set LLM_API_KEY on the server.</p>}
      {writing && <p className="rp-hint">The Reporting Agent is writing a report. You can follow it under Agent runs in AI Orchestrator.</p>}
      {(writeError || (!writing && writer.error)) && (
        <div className="form-alert" role="alert">{writeError || `The last report could not be written: ${writer.error}`}</div>
      )}

      {shown ? (
        <div className="rp-status-body">
          <article className="rp-report">
            <div className="rp-report-meta">
              <HealthBadge health={shown.health} />
              <span>{new Date(shown.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
              {navigator.clipboard && (
                <button type="button" className="link-button rp-copy" onClick={copy}>
                  {copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy as text</>}
                </button>
              )}
            </div>
            <h3>{shown.headline}</h3>
            <p className="rp-summary">{shown.summary}</p>
            <div className="rp-report-cols">
              <ReportList title="Highlights" items={shown.highlights} />
              <ReportList title="Risks" items={shown.risks} />
              <ReportList title="Next steps" items={shown.nextSteps} />
            </div>
            <div className="rp-report-foot">
              <span><b>Why {HEALTH[shown.health]?.label.toLowerCase()}:</b> {shown.healthReasons.join(' ')}</span>
              {m && (
                <span>
                  At the time: {m.percent}% complete · {m.tasksDone} of {plural(m.tasksTotal, 'task')} done
                  {m.forecast ? ` · forecast ${fmtDay(m.forecast)}${m.lateDays ? ` (${plural(m.lateDays, 'day')} late)` : ''}` : ''}
                </span>
              )}
            </div>
          </article>
          {reports.length > 1 && (
            <nav className="rp-history" aria-label="Earlier status reports">
              <h4>All reports</h4>
              <ul>
                {reports.map((r) => (
                  <li key={r.id}>
                    <button type="button" className={r.id === shown.id ? 'active' : ''} aria-current={r.id === shown.id ? 'true' : undefined} onClick={() => setSelectedId(r.id)}>
                      <HealthBadge health={r.health} small />
                      <span className="rp-history-date">{new Date(r.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                      <span className="rp-history-headline">{r.headline}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      ) : (
        !writing && <div className="rp-empty">No status report yet. Ask the Reporting Agent for one to share with your team or client.</div>
      )}
    </section>
  )
}

// ---- Page ----

export default function ProjectReports({ project }) {
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [tick, setTick] = useState(0)
  const [scope, setScope] = useState(null) // burndown range; null = the server's default
  const [posting, setPosting] = useState(false)
  const [writeError, setWriteError] = useState('')

  useEffect(() => {
    let cancelled = false
    api(`/projects/${project.id}/reports`)
      .then((res) => {
        if (cancelled) return
        setData(res)
        setLoadError('')
        setPosting(false)
      })
      .catch((err) => { if (!cancelled) setLoadError(err.message) })
    return () => { cancelled = true }
  }, [project.id, tick])

  // Poll quickly while the Reporting Agent writes, slowly otherwise so progress stays current.
  useEffect(() => {
    if (!data && !loadError) return undefined
    const timer = setTimeout(() => setTick((t) => t + 1), data?.writer.writing ? 2500 : 30000)
    return () => clearTimeout(timer)
  }, [data, loadError])

  const write = () => {
    setPosting(true)
    setWriteError('')
    api(`/projects/${project.id}/reports/status`, { method: 'POST' })
      .then(() => setTick((t) => t + 1))
      .catch((err) => { setPosting(false); setWriteError(err.message) })
  }

  if (!data && loadError) return <div className="form-alert" role="alert">{loadError}</div>
  if (!data) return <div className="panel-state"><span className="spinner" /> Loading reports…</div>
  if (!data.progress.tasks.total) return <NoReports project={project} />

  const burndown = data.burndowns.find((b) => b.id === scope) ?? data.burndowns.find((b) => b.id === data.defaultBurndown) ?? data.burndowns[0]
  const selectedSprint = burndown?.kind === 'sprint' ? burndown.id : null
  const sprintById = new Map(data.sprints.map((s) => [s.id, s]))

  return (
    <div className="reports">
      {loadError && <div className="form-alert" role="alert">Could not refresh the reports: {loadError}</div>}
      <Tiles data={data} />

      <div className="rp-toolbar">
        <label className="rp-scope">
          <span>Burndown for</span>
          <select value={burndown?.id ?? ''} onChange={(e) => setScope(e.target.value)}>
            {data.burndowns.map((b) => {
              const s = sprintById.get(b.id)
              return <option key={b.id} value={b.id}>{b.label}{s ? ` · ${fmtRange(s.start, s.end)}${s.phase === 'active' ? ' (running)' : ''}` : ''}</option>
            })}
          </select>
        </label>
        <span className="rp-updated">Updated {new Date(data.generatedAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}</span>
      </div>

      <div className="rp-grid">
        {burndown && <BurndownCard burndown={burndown} />}
        <VelocityCard sprints={data.sprints} average={data.velocity} selected={selectedSprint} onSelect={setScope} />
      </div>

      <StatusReports project={project} data={data} posting={posting} writeError={writeError} onWrite={write} />
    </div>
  )
}
