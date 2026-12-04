import { startOfDay } from './calendar.js'

/**
 * Report metrics for the Reports tab and the Reporting Agent: progress, sprint velocity, burndown and
 * project health. Pure (no database), so the charts and the facts the agent writes from always agree.
 *
 * Work is measured in the estimated hours of tasks; a task without an estimate counts as one hour, as on
 * the Timeline. Days are the server's calendar days, like the scheduler's, and leave as "YYYY-MM-DD".
 */

const pad = (n) => String(n).padStart(2, '0')
/** "YYYY-MM-DD" of a date in the server's time zone (the scheduler stores local midnights). */
export const dayKey = (d) => {
  const x = new Date(d)
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`
}
const addDays = (d, n) => { const x = startOfDay(d); x.setDate(x.getDate() + n); return x }
const endOfDay = (d) => new Date(addDays(d, 1).getTime() - 1)
const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6
const round1 = (n) => Math.round(n * 10) / 10
const latest = (dates) => {
  const times = dates.filter(Boolean).map((d) => new Date(d).getTime())
  return times.length ? new Date(Math.max(...times)) : null
}
const earliest = (dates) => {
  const times = dates.filter(Boolean).map((d) => new Date(d).getTime())
  return times.length ? new Date(Math.min(...times)) : null
}

export const taskWeight = (t) => t.estimateHours || 1
const hours = (tasks) => round1(tasks.reduce((n, t) => n + taskWeight(t), 0))
/** When a task was finished, or null. Tasks finished before completedAt was recorded use their last update. */
export const doneAt = (t) => (t.status === 'done' ? new Date(t.completedAt ?? t.updatedAt ?? 0) : null)
const brief = (t) => ({
  key: t.key,
  title: t.title,
  dueDate: t.dueDate ? dayKey(t.dueDate) : null,
  completedAt: t.status === 'done' ? dayKey(doneAt(t)) : null,
  requiredRole: t.requiredRole ?? null,
})

/** Progress of the given tasks as of `now`. */
export function progress(tasks, now = new Date()) {
  const today = startOfDay(now)
  const weekStart = addDays(today, -6) // the last 7 days, today included
  const count = (status) => tasks.filter((t) => t.status === status).length
  const done = tasks.filter((t) => t.status === 'done')
  const open = tasks.filter((t) => t.status !== 'done')
  const recent = done.filter((t) => doneAt(t) >= weekStart).sort((a, b) => doneAt(b) - doneAt(a))
  const total = hours(tasks)
  const finished = hours(done)
  return {
    tasks: { total: tasks.length, todo: count('todo'), in_progress: count('in_progress'), in_review: count('in_review'), done: done.length },
    hours: { total, done: finished },
    percent: total ? Math.floor((finished / total) * 100) : 0,
    blocked: open.filter((t) => t.blockedBy?.length).length,
    overdue: open.filter((t) => t.dueDate && startOfDay(t.dueDate) < today).map(brief),
    unassigned: open.filter((t) => t.assignment?.state === 'pending').map(brief),
    completedLast7Days: { tasks: recent.length, hours: hours(recent), items: recent.slice(0, 15).map(brief) },
  }
}

/**
 * Remaining work for each day from `start` to `end`, both included. A day's value is what was left at the
 * end of that day (now, for today); later days have none. A task counts from the day it was created, so
 * work added mid-way shows as a rise. The ideal line falls from the work committed on the first day to
 * zero at `idealEnd`, on working days only, so it stays flat over weekends.
 */
export function burndown(tasks, { start, end, idealEnd = end, now = new Date() }) {
  const first = startOfDay(start)
  const last = startOfDay(end) < first ? first : startOfDay(end)
  const idealLast = startOfDay(idealEnd) < first ? first : startOfDay(idealEnd)
  const today = startOfDay(now)
  const inScope = (t, day) => startOfDay(t.createdAt ?? 0) <= day
  const scopeOn = (day) => tasks.filter((t) => inScope(t, day))
  const remainingAt = (day, at) => hours(scopeOn(day).filter((t) => !(doneAt(t) && doneAt(t) <= at)))

  let working = 0
  for (let d = first; d <= idealLast; d = addDays(d, 1)) if (!isWeekend(d)) working++
  // A range that falls entirely on a weekend burns down over its calendar days instead.
  const counts = (d) => (working ? !isWeekend(d) : true)
  const span = working || Math.round((idealLast - first) / 86_400_000) + 1

  const committed = hours(scopeOn(first))
  const days = []
  let elapsed = 0
  for (let d = first; d <= last; d = addDays(d, 1)) {
    if (d <= idealLast && counts(d)) elapsed++
    const future = d > today
    days.push({
      date: dayKey(d),
      weekend: isWeekend(d),
      ideal: round1(committed * Math.max(0, 1 - elapsed / span)),
      remaining: future ? null : remainingAt(d, d < today ? endOfDay(d) : now),
      scope: future ? null : hours(scopeOn(d)),
    })
  }
  const current = days.findLast((d) => d.remaining !== null)
  return {
    start: dayKey(first),
    end: dayKey(last),
    idealEnd: dayKey(idealLast),
    committed,
    // Left when the first day began: the committed work minus anything finished before it.
    startRemaining: first > now ? null : remainingAt(first, new Date(first.getTime() - 1)),
    scope: current?.scope ?? committed,
    remaining: current?.remaining ?? null,
    idealToday: current?.ideal ?? null,
    days,
  }
}

function phaseOf(sprint, now) {
  if (now > endOfDay(sprint.endDate)) return 'finished'
  if (now >= startOfDay(sprint.startDate)) return 'active'
  return 'planned'
}

/** Committed and completed hours per sprint. Completed means finished by the sprint's last day. */
export function sprintStats(tasks, sprints, now = new Date()) {
  return [...sprints].sort((a, b) => a.number - b.number).map((s) => {
    const own = tasks.filter((t) => String(t.sprint) === String(s._id))
    const close = endOfDay(s.endDate)
    const inTime = own.filter((t) => doneAt(t) && doneAt(t) <= close)
    return {
      id: String(s._id),
      number: s.number,
      name: s.name,
      goal: s.goal ?? '',
      start: dayKey(s.startDate),
      end: dayKey(s.endDate),
      phase: phaseOf(s, now),
      committed: hours(own),
      completed: hours(inTime),
      tasks: own.length,
      tasksDone: inTime.length,
    }
  })
}

/** Deadline, forecast finish and lateness, from Project Memory and the scheduled tasks. */
export function scheduleFacts(tasks, memory) {
  const risk = memory?.planning?.scheduleRisk ?? null
  const deadline = memory?.info?.deadline ?? risk?.deadline ?? null
  const open = tasks.filter((t) => t.status !== 'done')
  const forecast = risk?.estimatedCompletion ?? latest((open.length ? open : tasks).map((t) => t.plannedEnd))
  return {
    start: memory?.info?.startDate ? dayKey(memory.info.startDate) : null,
    deadline: deadline ? dayKey(deadline) : null,
    forecast: forecast ? dayKey(forecast) : null,
    lateDays: risk?.differenceDays > 0 ? risk.differenceDays : 0,
    reasons: risk?.reasons ?? [],
  }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * Project health, decided from the facts and never by the LLM: off track when the forecast finish is more
 * than a week after the deadline; at risk when it is late at all, or when tasks are overdue or have
 * nobody to do them.
 */
export function assessHealth({ progress: p, schedule }) {
  const reasons = []
  let health = 'on_track'
  const atRisk = () => { if (health === 'on_track') health = 'at_risk' }
  if (schedule.lateDays > 7) {
    health = 'off_track'
    reasons.push(`The forecast finish is ${plural(schedule.lateDays, 'day')} after the deadline.`)
  } else if (schedule.lateDays > 0) {
    atRisk()
    reasons.push(`The forecast finish is ${plural(schedule.lateDays, 'day')} after the deadline.`)
  }
  if (p.overdue.length) {
    atRisk()
    reasons.push(`${plural(p.overdue.length, 'task')} ${p.overdue.length === 1 ? 'is' : 'are'} past the due date.`)
  }
  if (p.unassigned.length) {
    atRisk()
    reasons.push(`${plural(p.unassigned.length, 'open task')} ${p.unassigned.length === 1 ? 'has' : 'have'} nobody to do ${p.unassigned.length === 1 ? 'it' : 'them'}.`)
  }
  if (!reasons.length) {
    reasons.push(schedule.deadline
      ? 'The forecast finish is on or before the deadline, nothing is overdue and every open task has an owner.'
      : 'Nothing is overdue and every open task has an owner. No deadline is set.')
  }
  return { health, reasons }
}

/** Everything the Reports tab draws. `tasks` are the project's work items of type task. */
export function buildReport({ tasks, sprints, memory, now = new Date() }) {
  const p = progress(tasks, now)
  const schedule = scheduleFacts(tasks, memory)
  const sprintRows = sprintStats(tasks, sprints, now)
  const finished = sprintRows.filter((s) => s.phase === 'finished')
  const velocity = finished.length ? round1(finished.reduce((n, s) => n + s.completed, 0) / finished.length) : null

  const burndowns = sprintRows.map((s) => {
    const sprint = sprints.find((x) => String(x._id) === s.id)
    const own = tasks.filter((t) => String(t.sprint) === s.id)
    return { id: s.id, label: s.name, kind: 'sprint', ...burndown(own, { start: sprint.startDate, end: sprint.endDate, now }) }
  })
  if (tasks.length) {
    // The whole project: from the day the first task was planned to the deadline, or the planned
    // finish when that is later, and at least to today.
    const start = earliest(tasks.map((t) => t.createdAt)) ?? now
    const deadline = memory?.info?.deadline ?? null
    const plannedFinish = latest([memory?.planning?.scheduleRisk?.estimatedCompletion, ...tasks.map((t) => t.plannedEnd)])
    const end = latest([deadline, plannedFinish, now])
    burndowns.unshift({ id: 'project', label: 'Whole project', kind: 'project', ...burndown(tasks, { start, end, idealEnd: deadline ?? plannedFinish ?? end, now }) })
  }

  const active = sprintRows.find((s) => s.phase === 'active')
  const lastFinished = finished.at(-1)
  return {
    generatedAt: now,
    progress: p,
    schedule,
    health: assessHealth({ progress: p, schedule }),
    sprints: sprintRows,
    velocity,
    burndowns,
    defaultBurndown: active?.id ?? lastFinished?.id ?? burndowns[0]?.id ?? null,
  }
}

/** The report as plain facts for the Reporting Agent's prompt. */
export function reportFacts(report) {
  const { progress: p, schedule: s, sprints } = report
  const list = (items, format) => items.slice(0, 12).map(format).join('; ') || 'none'
  const active = sprints.find((x) => x.phase === 'active')
  const activeBurn = active && report.burndowns.find((b) => b.id === active.id)
  const finished = sprints.filter((x) => x.phase === 'finished')
  return [
    `Progress: ${p.percent}% of estimated work done (${p.hours.done} of ${p.hours.total} h); ${p.tasks.done} of ${p.tasks.total} tasks done, ${p.tasks.in_progress} in progress, ${p.tasks.in_review} in review, ${p.tasks.todo} to do.`,
    `Finished in the last 7 days (${p.completedLast7Days.tasks} tasks, ${p.completedLast7Days.hours} h): ${list(p.completedLast7Days.items, (t) => `${t.key} "${t.title}" on ${t.completedAt}`)}.`,
    `Overdue (${p.overdue.length}): ${list(p.overdue, (t) => `${t.key} "${t.title}" was due ${t.dueDate}`)}.`,
    `Open tasks with nobody to do them (${p.unassigned.length}): ${list(p.unassigned, (t) => `${t.key} needs a ${t.requiredRole ?? 'team member'}`)}.`,
    `Schedule: deadline ${s.deadline ?? 'not set'}; forecast finish ${s.forecast ?? 'unknown'}${s.lateDays ? `, ${s.lateDays} days after the deadline` : ''}.`,
    activeBurn
      ? `Current sprint: ${active.name} (${active.start} to ${active.end}): ${activeBurn.remaining} of ${activeBurn.scope} h left today; the ideal pace would leave ${activeBurn.idealToday} h.`
      : 'No sprint is running today.',
    `Velocity (hours finished within each completed sprint): ${list(finished, (x) => `${x.name} ${x.completed} of ${x.committed} h`)}${report.velocity !== null ? `; average ${report.velocity} h per sprint` : ''}.`,
    `Health: ${report.health.health.replace('_', ' ')}. ${report.health.reasons.join(' ')}`,
  ].join('\n')
}
