/** Date and layout logic for the Timeline tab, kept apart from the UI so it is easy to test. */
export const DAY = 86_400_000

export const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
export const addDays = (d, n) => { const x = startOfDay(d); x.setDate(x.getDate() + n); return x }
/** Monday of the week that contains `d`. */
export const startOfWeek = (d) => addDays(d, -((startOfDay(d).getDay() + 6) % 7))

const time = (d) => (d ? new Date(d).getTime() : Infinity)

/** Earliest (pick = Math.min) or latest (pick = Math.max) of the given dates, ignoring empty ones. */
export function edgeDate(dates, pick) {
  const times = dates.filter(Boolean).map((d) => startOfDay(d).getTime())
  return times.length ? new Date(pick(...times)) : null
}

/**
 * Turns the work-items payload and Project Memory into what the Gantt draws: one group per epic
 * with its tasks in date order, the visible date range, and the deadline and forecast markers.
 * `from` is null when nothing is scheduled yet.
 */
export function buildTimeline(data, memory, now = new Date()) {
  const tasks = data.items.filter((i) => i.type === 'task')
  const epics = data.items.filter((i) => i.type === 'epic').sort((a, b) => a.order - b.order || a.number - b.number)
  const sprints = [...data.sprints].sort((a, b) => a.number - b.number)
  const byStart = (a, b) => time(a.plannedStart) - time(b.plannedStart) || a.number - b.number

  const tasksByEpic = new Map()
  for (const t of tasks) {
    const key = String(t.epic ?? '')
    if (!tasksByEpic.has(key)) tasksByEpic.set(key, [])
    tasksByEpic.get(key).push(t)
  }
  const groups = epics.map((epic) => ({ id: String(epic._id), epic, tasks: (tasksByEpic.get(String(epic._id)) ?? []).sort(byStart) }))
  const known = new Set(groups.map((g) => g.id))
  const orphans = tasks.filter((t) => !known.has(String(t.epic ?? ''))).sort(byStart)
  if (orphans.length) groups.push({ id: 'other', epic: null, tasks: orphans })

  for (const g of groups) {
    // Span every task, finished ones included, so the bar covers the whole epic.
    g.start = edgeDate(g.tasks.map((t) => t.plannedStart), Math.min) ?? edgeDate([g.epic?.plannedStart], Math.min)
    g.end = edgeDate(g.tasks.map((t) => t.plannedEnd), Math.max) ?? edgeDate([g.epic?.plannedEnd], Math.max)
    const weight = (t) => t.estimateHours || 1
    const all = g.tasks.reduce((n, t) => n + weight(t), 0)
    const done = g.tasks.reduce((n, t) => n + (t.status === 'done' ? weight(t) : 0), 0)
    g.pct = all ? Math.round((done / all) * 100) : 0
  }

  const { info, planning } = memory
  const risk = planning.scheduleRisk ?? null
  const deadline = info.deadline ? startOfDay(info.deadline) : null
  const scheduled = tasks.filter((t) => t.plannedStart && t.plannedEnd)
  const open = scheduled.filter((t) => t.status !== 'done')
  const forecast = risk?.estimatedCompletion
    ? startOfDay(risk.estimatedCompletion)
    : edgeDate((open.length ? open : scheduled).map((t) => t.plannedEnd), Math.max)
  const planStart = edgeDate([...scheduled.map((t) => t.plannedStart), ...sprints.map((s) => s.startDate), info.startDate], Math.min)
  const planEnd = edgeDate([...scheduled.map((t) => t.plannedEnd), ...sprints.map((s) => s.endDate), forecast], Math.max)

  const model = {
    groups, sprints, tasks, risk, deadline, forecast, planStart,
    today: startOfDay(now),
    memberById: new Map(data.members.map((m) => [String(m.id), m])),
    byId: new Map(data.items.map((i) => [String(i._id), i])),
    from: null,
  }
  if (!scheduled.length || !planStart || !planEnd) return model

  // Today and the deadline widen the range only when they are reasonably close to the plan;
  // a far-away deadline gets an arrow at the edge instead of squeezing the whole chart.
  const near = (d) => d >= addDays(planStart, -30) && d <= addDays(planEnd, 60)
  let from = planStart
  let to = planEnd
  for (const d of [model.today, deadline]) {
    if (d && near(d)) {
      if (d < from) from = d
      if (d > to) to = d
    }
  }
  model.from = startOfWeek(addDays(from, -1))
  model.to = addDays(startOfWeek(addDays(to, 2)), 6)
  model.days = Math.round((model.to - model.from) / DAY) + 1
  model.deadlineAway = deadline && !near(deadline) ? (deadline > planEnd ? 'after' : 'before') : null
  return model
}
