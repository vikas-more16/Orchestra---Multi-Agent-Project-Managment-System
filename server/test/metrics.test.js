import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessHealth, buildReport, burndown, progress, sprintStats } from '../src/ai/engine/metrics.js'

// Local dates, so the tests read the same in every time zone. October 2026: the 5th is a Monday.
const day = (d, h = 12) => new Date(2026, 9, d, h)
const before = day(1)
const task = (key, extra = {}) => ({
  key, title: `Task ${key}`, status: 'todo', estimateHours: 10, createdAt: before, blockedBy: [], assignment: { state: 'assigned' }, ...extra,
})
const done = (key, on, extra = {}) => task(key, { status: 'done', completedAt: on, ...extra })

test('progress counts estimated hours, overdue, unassigned and the last 7 days', () => {
  const tasks = [
    done('A', day(6), { estimateHours: 30 }),
    done('B', day(1)),
    task('C', { status: 'in_progress', dueDate: day(8) }),
    task('D', { assignment: { state: 'pending' }, requiredRole: 'QA Engineer', estimateHours: 0 }),
  ]
  const p = progress(tasks, day(9))
  assert.deepEqual(p.hours, { total: 51, done: 40 }) // D has no estimate and counts as one hour
  assert.equal(p.percent, 78)
  assert.deepEqual(p.tasks, { total: 4, todo: 1, in_progress: 1, in_review: 0, done: 2 })
  assert.deepEqual(p.overdue.map((t) => t.key), ['C'])
  assert.deepEqual(p.unassigned.map((t) => t.key), ['D'])
  assert.deepEqual(p.completedLast7Days.items.map((t) => t.key), ['A']) // B was done 8 days before
})

test('burndown tracks remaining hours per day, rises when work is added, and stops at today', () => {
  const tasks = [
    done('A', day(6, 10)),
    done('B', day(8, 16)),
    task('C', { estimateHours: 20 }),
    task('D', { estimateHours: 5, createdAt: day(7, 9) }), // added mid-sprint
  ]
  const b = burndown(tasks, { start: day(5, 0), end: day(16, 0), now: day(9, 15) })
  assert.equal(b.committed, 40)
  assert.equal(b.startRemaining, 40)
  assert.deepEqual(b.days.slice(0, 5).map((d) => d.remaining), [40, 30, 35, 25, 25])
  assert.equal(b.days[2].scope, 45)
  assert.deepEqual(b.days.slice(5).map((d) => d.remaining), Array(7).fill(null))
  assert.deepEqual([b.remaining, b.scope, b.idealToday], [25, 45, 20])
})

test('the ideal line falls on working days only and reaches zero on the last day', () => {
  const b = burndown([task('A', { estimateHours: 40 })], { start: day(5, 0), end: day(16, 0), now: day(1) })
  assert.deepEqual(b.days.map((d) => d.ideal), [36, 32, 28, 24, 20, 20, 20, 16, 12, 8, 4, 0])
  assert.deepEqual(b.days.map((d) => d.weekend), [false, false, false, false, false, true, true, false, false, false, false, false])
  assert.equal(b.startRemaining, null) // the range has not started yet
  assert.ok(b.days.every((d) => d.remaining === null))
})

test('velocity counts only the work finished by the end of the sprint', () => {
  const sprints = [
    { _id: 's2', number: 2, name: 'Sprint 2', startDate: day(19, 0), endDate: day(30, 0) },
    { _id: 's1', number: 1, name: 'Sprint 1', startDate: day(5, 0), endDate: day(16, 0) },
  ]
  const tasks = [
    done('A', day(9), { sprint: 's1' }),
    done('B', day(16, 23), { sprint: 's1', estimateHours: 5 }),
    done('C', day(20), { sprint: 's1' }), // finished after the sprint
    task('D', { sprint: 's2' }),
  ]
  const rows = sprintStats(tasks, sprints, day(21))
  assert.deepEqual(rows.map((s) => [s.name, s.phase, s.committed, s.completed, s.tasksDone]), [
    ['Sprint 1', 'finished', 25, 15, 2],
    ['Sprint 2', 'active', 10, 0, 0],
  ])
})

test('health is decided from lateness, overdue work and vacant tasks', () => {
  const p = (extra = {}) => ({ overdue: [], unassigned: [], ...extra })
  const s = (lateDays, deadline = '2026-11-01') => ({ lateDays, deadline })
  assert.equal(assessHealth({ progress: p(), schedule: s(10) }).health, 'off_track')
  assert.equal(assessHealth({ progress: p(), schedule: s(3) }).health, 'at_risk')
  assert.equal(assessHealth({ progress: p({ overdue: [{}] }), schedule: s(0) }).health, 'at_risk')
  assert.equal(assessHealth({ progress: p({ unassigned: [{}, {}] }), schedule: s(0) }).reasons[0], '2 open tasks have nobody to do them.')
  const ok = assessHealth({ progress: p(), schedule: s(0) })
  assert.deepEqual([ok.health, ok.reasons.length], ['on_track', 1])
})

test('the report defaults to the running sprint and includes the whole project', () => {
  const sprints = [{ _id: 's1', number: 1, name: 'Sprint 1', startDate: day(5, 0), endDate: day(16, 0) }]
  const tasks = [done('A', day(6), { sprint: 's1', plannedEnd: day(7) }), task('B', { sprint: 's1', plannedEnd: day(14) })]
  const memory = { info: { deadline: day(30, 0) }, planning: { scheduleRisk: null } }
  const report = buildReport({ tasks, sprints, memory, now: day(9) })
  assert.equal(report.defaultBurndown, 's1')
  assert.deepEqual(report.burndowns.map((b) => b.id), ['project', 's1'])
  const whole = report.burndowns[0]
  assert.deepEqual([whole.start, whole.end, whole.idealEnd], ['2026-10-01', '2026-10-30', '2026-10-30'])
  assert.equal(report.schedule.forecast, '2026-10-14')
  assert.equal(report.health.health, 'on_track')
})
