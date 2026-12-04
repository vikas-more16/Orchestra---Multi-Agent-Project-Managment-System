import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessDelivery, buildMembersReport, elapsedWorkingDays, hoursInWindow } from '../src/ai/engine/members.js'

// Local dates, so the tests read the same in every time zone. 5 October 2026 is a Monday.
const day = (m, d, h = 12) => new Date(2026, m - 1, d, h)
const now = day(10, 5)
const member = (id, extra = {}) => ({ _id: id, name: id, role: 'Backend Developer', status: 'active', availability: 'available', capacityHoursPerWeek: 30, ...extra })
let seq = 0
const task = (assignee, extra = {}) => ({
  key: `T-${++seq}`, title: `Task ${seq}`, status: 'todo', estimateHours: 6, assignee, requiredRole: 'Backend Developer',
  assignment: { state: assignee ? 'assigned' : 'pending' }, ...extra,
})

test('only the part of a task planned inside the window counts', () => {
  // 30 h over five working days (Thu 15 to Wed 21 October); two of them fall in the window.
  const t = task('asha', { estimateHours: 30, plannedStart: day(10, 15, 0), plannedEnd: day(10, 21, 0) })
  assert.equal(hoursInWindow(t, day(10, 5, 0), day(10, 18, 0)), 12)
  // Late work counts in full, and started work counts as partly done, as the scheduler books it.
  assert.equal(hoursInWindow(task('asha', { estimateHours: 10, plannedStart: day(9, 1, 0), plannedEnd: day(9, 2, 0) }), day(10, 5, 0), day(10, 18, 0)), 10)
  assert.equal(hoursInWindow(task('asha', { status: 'in_progress', estimateHours: 20 }), day(10, 5, 0), day(10, 18, 0)), 12)
})

test('workload spans every project and sorts people into free, busy and overloaded', () => {
  const members = [
    member('asha'),
    member('ravi'),
    member('kai', { capacityHoursPerWeek: 10 }),
    member('mira', { status: 'pending' }),
    member('lee', { availability: 'unavailable' }),
  ]
  const tasks = [
    task('asha', { estimateHours: 12, plannedStart: day(10, 5, 0), plannedEnd: day(10, 6, 0) }),
    task('asha', { status: 'in_progress', estimateHours: 20, startedAt: day(10, 1), plannedStart: day(10, 5, 0), plannedEnd: day(10, 9, 0) }),
    task('asha', { estimateHours: 30, plannedStart: day(10, 15, 0), plannedEnd: day(10, 21, 0) }),
    task('kai', { estimateHours: 30 }),
    task(null, { requiredRole: 'QA Engineer' }),
  ]
  const otherTasks = [task('asha', { project: 'p2', estimateHours: 24, plannedStart: day(10, 7, 0), plannedEnd: day(10, 9, 0) })]
  const report = buildMembersReport({ members, tasks, otherTasks, projects: [{ _id: 'p2', key: 'CRM', name: 'CRM rebuild' }], now })
  const by = Object.fromEntries(report.members.map((m) => [m.id, m]))

  assert.equal(report.window.workingDays, 10)
  assert.deepEqual(by.asha.load, { capacity: 60, booked: 60, here: 36, elsewhere: 24, percent: 100, state: 'busy', freeFrom: '2026-10-22' })
  assert.deepEqual(by.asha.otherProjects, [{ id: 'p2', key: 'CRM', name: 'CRM rebuild', tasks: 1, hours: 24 }])
  assert.deepEqual([by.ravi.load.state, by.ravi.load.freeFrom], ['free', '2026-10-05'])
  assert.deepEqual([by.kai.load.percent, by.kai.load.state], [150, 'overloaded'])
  assert.equal(by.mira.load.state, 'not_joined')
  assert.equal(by.lee.load.state, 'unavailable')
  assert.deepEqual(by.asha.tasks, { assigned: 3, open: 3, todo: 2, in_progress: 1, in_review: 0, done: 0 })
  assert.deepEqual(by.asha.upNext.map((t) => t.plannedStart), ['2026-10-05', '2026-10-15'])

  assert.deepEqual(report.summary.free, ['ravi'])
  assert.deepEqual(report.summary.overloaded, ['kai'])
  assert.equal(report.summary.unassigned, 1)
  const qa = report.roles.find((r) => r.role === 'QA Engineer')
  assert.deepEqual([qa.people.length, qa.unassigned, qa.load], [0, 1, null])
  const backend = report.roles.find((r) => r.role === 'Backend Developer')
  assert.deepEqual([backend.people.length, backend.working, backend.open], [5, 3, 4])
})

test('pace compares weekday time from start to done with what the estimate needs', () => {
  const asha = member('asha') // 6 h a day, so a 6 h task needs one day
  const done = (est, start, end) => task('asha', { status: 'done', estimateHours: est, startedAt: start, completedAt: end })
  // Monday 9:00 to Tuesday 15:00 is 1.25 days for each one-day task.
  const steady = assessDelivery(asha, [1, 2, 3].map(() => done(6, day(9, 28, 9), day(9, 29, 15))), now)
  assert.deepEqual([steady.label, steady.pace, steady.samples], ['steady', 1.25, 3])
  // A day each for two-day tasks.
  const strong = assessDelivery(asha, [1, 2, 3].map(() => done(12, day(9, 28, 9), day(9, 29, 9))), now)
  assert.deepEqual([strong.label, strong.pace], ['strong', 0.5])
  // Too few tasks to judge.
  assert.equal(assessDelivery(asha, [done(6, day(9, 28, 9), day(9, 29, 9))], now).label, 'not_enough_data')
})

test('pace skips weekends and tasks moved across the board after the fact', () => {
  // Friday noon to Monday noon is one working day.
  assert.equal(elapsedWorkingDays(day(10, 2, 12), day(10, 5, 12)), 1)
  // Overnight counts: Tuesday 15:00 to Wednesday 11:00 is under a day.
  assert.equal(Math.round(elapsedWorkingDays(day(9, 29, 15), day(9, 30, 11)) * 100) / 100, 0.83)
  const asha = member('asha')
  const instant = (i) => task('asha', { status: 'done', estimateHours: 6, startedAt: day(9, 28 + i, 10), completedAt: new Date(2026, 8, 28 + i, 10, 5) })
  const delivery = assessDelivery(asha, [0, 1, 2].map(instant), now)
  assert.deepEqual([delivery.label, delivery.samples], ['not_enough_data', 0])
})

test('a task in progress for more than twice its estimate asks for support', () => {
  const yash = member('yash')
  const own = [task('yash', { status: 'in_progress', estimateHours: 6, startedAt: day(9, 21) })]
  const delivery = assessDelivery(yash, own, now)
  assert.equal(delivery.label, 'needs_support')
  assert.deepEqual(delivery.stuck.map((t) => [t.days, t.planned]), [[10, 1]])
  assert.match(delivery.reasons[0], /in progress for 10 working days; its estimate needs 1 day/)
})
