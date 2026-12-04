import { nextWorkingDay, startOfDay } from './calendar.js'
import { dayKey, doneAt, taskWeight } from './metrics.js'
import { remainingHours } from './scheduler.js'

/**
 * Member insights for the Members tab: who works on what, how loaded each person is, and how their
 * work is going. Pure (no database) and deterministic, like the other engines.
 *
 * Workload looks two weeks ahead and spans every project the person is on, since capacity is shared:
 * the remaining hours of each open task are spread over its planned working days, and what falls inside
 * the window is compared with the person's capacity for it.
 *
 * Delivery is judged on pace, not on due dates: the Orchestrator reschedules open tasks every hour, so a
 * due date moves with the plan and says little about the person. Pace compares the weekday time from
 * starting a task to finishing it with the days its estimate needs at the person's daily capacity.
 */

export const WINDOW_DAYS = 14 // calendar days of workload lookahead
export const MIN_SAMPLES = 3 // finished tasks needed before pace says anything
// A task started and finished within this long was moved across the board afterwards, not worked on.
const BOOKKEEPING_MS = 15 * 60 * 1000

const addDays = (d, n) => { const x = startOfDay(d); x.setDate(x.getDate() + n); return x }
const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6
const round1 = (n) => Math.round(n * 10) / 10
const round2 = (n) => Math.round(n * 100) / 100
const sum = (values) => values.reduce((n, v) => n + v, 0)
const same = (a, b) => String(a) === String(b)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Working days from `a` to `b`, both included; 0 when `b` is before `a`. */
export function workingDays(a, b) {
  let n = 0
  const last = startOfDay(b)
  for (let d = startOfDay(a); d <= last; d = addDays(d, 1)) if (!isWeekend(d)) n++
  return n
}

/**
 * Weekday time between two moments, in days: overnight counts, weekends do not. A task started on Tuesday
 * afternoon and finished on Wednesday morning took under a day, not two.
 */
export function elapsedWorkingDays(from, to) {
  const a = new Date(from)
  const b = new Date(to)
  let ms = 0
  for (let d = startOfDay(a); d < b; d = addDays(d, 1)) {
    if (isWeekend(d)) continue
    ms += Math.max(0, Math.min(b, addDays(d, 1)) - Math.max(a, d))
  }
  return ms / 86_400_000
}

/** Remaining hours of an open task that fall between `from` and `to`, spread over its planned working days. */
export function hoursInWindow(task, from, to) {
  const hours = remainingHours(task)
  if (!task.plannedStart || !task.plannedEnd) return hours // assigned but not scheduled: count it as work for now
  const end = startOfDay(task.plannedEnd)
  if (end < from) return hours // should have finished already, so all of it is still ahead
  const start = startOfDay(task.plannedStart) < from ? from : startOfDay(task.plannedStart)
  if (start > to) return 0
  const span = workingDays(start, end)
  if (!span) return 0
  return (hours * workingDays(start, end < to ? end : to)) / span
}

const dailyCapacity = (member) => (member.capacityHoursPerWeek ?? 30) / 5
const plannedDays = (task, member) => task.estimateHours / dailyCapacity(member)

function brief(t) {
  return {
    key: t.key,
    title: t.title,
    status: t.status,
    estimateHours: t.estimateHours ?? 0,
    plannedStart: t.plannedStart ? dayKey(t.plannedStart) : null,
    plannedEnd: t.plannedEnd ? dayKey(t.plannedEnd) : null,
    startedAt: t.startedAt ? dayKey(t.startedAt) : null,
    completedAt: t.status === 'done' ? dayKey(doneAt(t)) : null,
    requiredRole: t.requiredRole ?? null,
  }
}

function loadState(member, percent) {
  if (member.status !== 'active') return 'not_joined'
  if (member.availability === 'unavailable') return 'unavailable'
  if (percent > 100) return 'overloaded'
  if (percent >= 70) return 'busy'
  if (percent >= 25) return 'available'
  return 'free'
}

/**
 * How a person's work is going. Strong: finishes within the estimates. Steady: up to 1.5 times them.
 * Needs support: slower than that, or a task has been in progress for more than twice its estimate (and
 * at least three working days). Pace needs MIN_SAMPLES finished tasks with a recorded start.
 */
export function assessDelivery(member, own, now) {
  const today = startOfDay(now)
  const done = own.filter((t) => t.status === 'done')
  const samples = done
    .filter((t) => t.startedAt && t.estimateHours > 0 && doneAt(t) - new Date(t.startedAt) >= BOOKKEEPING_MS)
    .map((t) => ({ actual: elapsedWorkingDays(t.startedAt, doneAt(t)), planned: plannedDays(t, member) }))
  const pace = samples.length >= MIN_SAMPLES ? round2(sum(samples.map((s) => s.actual)) / sum(samples.map((s) => s.planned))) : null
  const stuck = own
    .filter((t) => t.status === 'in_progress' && t.startedAt && t.estimateHours > 0)
    .map((t) => ({ ...brief(t), days: round1(elapsedWorkingDays(t.startedAt, now)), planned: round1(plannedDays(t, member)) }))
    .filter((t) => t.days >= 3 && t.days > 2 * t.planned)
  const recent = done.filter((t) => doneAt(t) >= addDays(today, -(WINDOW_DAYS - 1)))

  const reasons = []
  for (const t of stuck.slice(0, 2)) {
    reasons.push(`${t.key} has been in progress for ${plural(t.days, 'working day')}; its estimate needs ${plural(t.planned, 'day')}.`)
  }
  if (pace !== null) {
    reasons.push(pace <= 1
      ? `Finishes tasks within their estimates (${pace}× the estimated time over ${plural(samples.length, 'task')}).`
      : `Takes about ${pace}× the estimated time from start to done (${plural(samples.length, 'task')}).`)
  } else {
    reasons.push(`${plural(samples.length, 'finished task')} with a recorded start so far; pace is judged from ${MIN_SAMPLES}.`)
  }

  let label
  if (stuck.length || (pace !== null && pace > 1.5)) label = 'needs_support'
  else if (pace === null) label = 'not_enough_data'
  else label = pace <= 1 ? 'strong' : 'steady'
  return {
    label,
    pace,
    samples: samples.length,
    stuck,
    finishedRecently: { tasks: recent.length, hours: round1(sum(recent.map(taskWeight))) },
    reasons,
  }
}

const byDate = (field) => (a, b) => String(a[field] ?? '9999').localeCompare(String(b[field] ?? '9999'))

/**
 * Everything the Members tab shows. `tasks` are this project's tasks; `otherTasks` are open tasks assigned
 * to the same people in the manager's other projects, and `projects` names those projects.
 */
export function buildMembersReport({ members, tasks, otherTasks = [], projects = [], now = new Date() }) {
  const today = startOfDay(now)
  const windowEnd = addDays(today, WINDOW_DAYS - 1)
  const windowWorkingDays = workingDays(today, windowEnd)
  const projectName = new Map(projects.map((p) => [String(p._id), p]))
  const doneHoursTotal = sum(tasks.filter((t) => t.status === 'done').map(taskWeight))

  const rows = members.map((m) => {
    const own = tasks.filter((t) => same(t.assignee, m._id))
    const open = own.filter((t) => t.status !== 'done')
    const done = own.filter((t) => t.status === 'done')
    const elsewhere = otherTasks.filter((t) => same(t.assignee, m._id))
    const count = (status) => own.filter((t) => t.status === status).length

    const capacity = round1(dailyCapacity(m) * windowWorkingDays)
    const here = round1(sum(open.map((t) => hoursInWindow(t, today, windowEnd))))
    const there = round1(sum(elsewhere.map((t) => hoursInWindow(t, today, windowEnd))))
    const booked = round1(here + there)
    const percent = capacity ? Math.round((booked / capacity) * 100) : 0
    // The working day after their last planned task ends. Work that is late or unscheduled counts as today's.
    const ends = [...open, ...elsewhere].map((t) => Math.max(t.plannedEnd ? startOfDay(t.plannedEnd).getTime() : 0, today.getTime()))
    const freeFrom = ends.length ? nextWorkingDay(addDays(new Date(Math.max(...ends)), 1)) : nextWorkingDay(today)

    const groups = new Map()
    for (const t of elsewhere) {
      const key = String(t.project)
      if (!groups.has(key)) groups.set(key, { id: key, key: projectName.get(key)?.key ?? '', name: projectName.get(key)?.name ?? 'Another project', tasks: 0, hours: 0 })
      const g = groups.get(key)
      g.tasks += 1
      g.hours = round1(g.hours + remainingHours(t))
    }

    const doneHours = round1(sum(done.map(taskWeight)))
    const upNext = open.filter((t) => t.status === 'todo').map(brief).sort(byDate('plannedStart'))
    return {
      id: String(m._id),
      name: m.name,
      email: m.email,
      role: m.role,
      status: m.status,
      availability: m.availability ?? 'available',
      capacityHoursPerWeek: m.capacityHoursPerWeek ?? 30,
      skills: m.skills ?? [],
      tasks: { assigned: own.length, open: open.length, todo: count('todo'), in_progress: count('in_progress'), in_review: count('in_review'), done: done.length },
      hours: { open: round1(sum(open.map(remainingHours))), done: doneHours },
      share: doneHoursTotal ? Math.round((doneHours / doneHoursTotal) * 100) : 0,
      load: { capacity, booked, here, elsewhere: there, percent, state: loadState(m, percent), freeFrom: dayKey(freeFrom) },
      delivery: m.status === 'active' ? assessDelivery(m, own, now) : { label: 'not_enough_data', pace: null, samples: 0, stuck: [], finishedRecently: { tasks: 0, hours: 0 }, reasons: ['Has not joined the project yet.'] },
      current: open.filter((t) => t.status !== 'todo').map(brief).sort(byDate('plannedEnd')),
      upNext: upNext.slice(0, 8),
      upNextCount: upNext.length,
      recentDone: done.sort((a, b) => doneAt(b) - doneAt(a)).slice(0, 8).map(brief),
      otherProjects: [...groups.values()],
    }
  })

  // Tasks by the role they need, with the people who hold it.
  const roleNames = [...new Set([...members.map((m) => m.role), ...tasks.map((t) => t.requiredRole).filter(Boolean)])]
  const roles = roleNames.map((role) => {
    const people = rows.filter((r) => r.role === role)
    const working = people.filter((r) => !['not_joined', 'unavailable'].includes(r.load.state))
    const roleTasks = tasks.filter((t) => t.requiredRole === role)
    const open = roleTasks.filter((t) => t.status !== 'done')
    const unassigned = open.filter((t) => t.assignment?.state === 'pending')
    const capacity = sum(working.map((r) => r.load.capacity))
    return {
      role,
      people: people.map((r) => ({ id: r.id, name: r.name, state: r.load.state })),
      working: working.length,
      open: open.length,
      openHours: round1(sum(open.map(remainingHours))),
      done: roleTasks.length - open.length,
      unassigned: unassigned.length,
      unassignedHours: round1(sum(unassigned.map(remainingHours))),
      load: capacity ? Math.round((sum(working.map((r) => r.load.booked)) / capacity) * 100) : null,
    }
  }).sort((a, b) => b.open - a.open || b.done - a.done || a.role.localeCompare(b.role))

  const unassigned = tasks.filter((t) => t.status !== 'done' && t.assignment?.state === 'pending').map(brief).sort(byDate('plannedStart'))
  const names = (state) => rows.filter((r) => r.load.state === state).map((r) => r.name)
  const top = [...rows].filter((r) => r.hours.done > 0).sort((a, b) => b.hours.done - a.hours.done)[0]
  return {
    generatedAt: now,
    window: { start: dayKey(today), end: dayKey(windowEnd), workingDays: windowWorkingDays },
    members: rows,
    roles,
    unassigned,
    summary: {
      total: rows.length,
      active: rows.filter((r) => r.status === 'active').length,
      invited: rows.filter((r) => r.status !== 'active').length,
      free: names('free'),
      overloaded: names('overloaded'),
      needsSupport: rows.filter((r) => r.delivery.label === 'needs_support').map((r) => r.name),
      unassigned: unassigned.length,
      topContributor: top ? { name: top.name, hours: top.hours.done, share: top.share } : null,
    },
  }
}
