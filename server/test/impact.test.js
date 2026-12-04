import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateImpact, proposalItems, proposalRefs } from '../src/ai/engine/impact.js'

let seq = 0
const item = (type, extra = {}) => ({
  _id: `id${++seq}`, key: `T-${seq}`, type, status: 'todo', dependsOn: [], blockedBy: [], priority: 'Medium',
  estimateHours: 12, order: seq, skills: [], ...extra,
})

function backlog() {
  seq = 0
  const epic = item('epic', { title: 'Auth' })
  const story = item('story', { parent: epic._id, epic: epic._id })
  const api = item('task', { parent: story._id, epic: epic._id, requiredRole: 'Backend Developer', brdRefs: ['FR-1'] })
  const ui = item('task', { parent: story._id, epic: epic._id, requiredRole: 'Backend Developer', dependsOn: [api._id], brdRefs: ['FR-1'] })
  return [epic, story, api, ui]
}

// One extra epic with two dependent tasks, shaped like the Planning Agent's output.
const proposal = {
  epics: [{
    ref: 'E1', name: 'UPI payments', brdRefs: ['FRM-3'], priority: 'High', dependsOn: ['T-1'],
    stories: [{
      title: 'Pay with UPI', brdRefs: ['FRM-3'], tasks: [
        { ref: 'T1.1', title: 'UPI gateway API', requiredRole: 'Backend Developer', estimateHours: 18, priority: 'High', skills: [], dependsOn: [] },
        { ref: 'T1.2', title: 'UPI checkout UI', requiredRole: 'Backend Developer', estimateHours: 12, priority: 'High', skills: [], dependsOn: ['T1.1'] },
      ],
    }],
  }],
}

const team = [{ _id: 'm1', name: 'Asha', role: 'Backend Developer', skills: [], capacityHoursPerWeek: 30 }]
const monday = new Date('2026-10-05')

test('collects the requirement ids a proposal covers', () => {
  assert.deepEqual([...proposalRefs(proposal)], ['FRM-3'])
  assert.equal(proposalRefs(null).size, 0)
})

test('resolves task and epic dependencies like applyProposal does', () => {
  const items = backlog()
  const extra = proposalItems(proposal, items)
  const [epic, , gateway, checkout] = extra
  assert.deepEqual(epic.dependsOn, [items[0]._id], 'epic dependency on an existing epic key')
  assert.deepEqual(checkout.dependsOn, [gateway._id], 'task dependency inside the epic')
  assert.equal(extra.filter((i) => i.type === 'task').length, 2)
})

test('extra work with the same team pushes the finish date out', () => {
  const impact = estimateImpact({ items: backlog(), team, options: { startDate: monday, today: monday }, proposal })
  assert.equal(impact.tasks, 2)
  assert.equal(impact.hours, 30)
  assert.ok(impact.finishAfter > impact.finishBefore)
  assert.ok(impact.delayDays > 0)
})

test('reports when the change would break the deadline', () => {
  const items = backlog()
  const options = { startDate: monday, today: monday }
  const onTime = estimateImpact({ items, team, options: { ...options, deadline: new Date('2026-12-31') }, proposal })
  assert.equal(onTime.lateDays, 0)
  const tight = estimateImpact({ items, team, options: { ...options, deadline: new Date('2026-10-08') }, proposal })
  assert.ok(tight.lateDays > tight.lateDaysBefore)
})

test('flags a role the team does not have', () => {
  const qa = structuredClone(proposal)
  qa.epics[0].stories[0].tasks[1].requiredRole = 'QA Engineer'
  const impact = estimateImpact({ items: backlog(), team, options: { startDate: monday, today: monday }, proposal: qa })
  assert.deepEqual(impact.newVacantRoles, ['QA Engineer'])
})
