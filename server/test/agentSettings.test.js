import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getAgent, agentProfiles } from '../src/ai/agents/registry.js'
import { AGENT_ACTIONS, describeChanges, parseChanges, projectSettings } from '../src/ai/agentSettings.js'
import { critiquePlan } from '../src/ai/orchestrator/critique.js'
import { settingFor } from '../src/ai/orchestrator/policy.js'

const project = { _id: 'p1', key: 'SHOP', name: 'Shop', github: { autoTransition: false, repos: [{ repoId: 1 }] } }

test('a project without saved settings shows the defaults', () => {
  const s = projectSettings({ _id: 'p2', key: 'CRM', name: 'CRM' }, null)
  assert.deepEqual(s.approvals, { create_work_items: 'auto', change_scope: 'approval', assign_task: 'auto', send_notifications: 'auto', reassign_critical_task: 'approval', change_deadline: 'approval' })
  assert.deepEqual(s.settings, { plan_review: true, plan_revision: true })
  assert.deepEqual([s.autoTransition, s.repos], [true, 0])
})

test('saved settings override the defaults', () => {
  const s = projectSettings(project, { approvals: { assign_task: 'approval' }, agentSettings: { plan_revision: false } })
  assert.equal(s.approvals.assign_task, 'approval')
  assert.deepEqual(s.settings, { plan_review: true, plan_revision: false })
  assert.deepEqual([s.autoTransition, s.repos], [false, 1])
})

test('the page only offers approval switches an agent actually checks', () => {
  const offered = AGENT_ACTIONS.map((a) => a.action)
  assert.ok(!offered.includes('update_status'))
  assert.ok(!offered.includes('remove_work_item'))
  assert.ok(AGENT_ACTIONS.every((a) => ['planning', 'orchestrator'].includes(a.agent)))
})

test('changes are validated and described for the audit trail', () => {
  const changes = parseChanges({ approvals: { change_scope: 'auto' }, settings: { plan_review: false }, autoTransition: true })
  assert.equal(describeChanges(changes), 'Re-plan after a BRD change or new requirement: Automatic; Review every plan before it reaches the backlog: off; Move tasks on the board from branches, commits and pull requests: on')
  for (const bad of [
    {},
    { approvals: { update_status: 'auto' } },
    { approvals: { change_scope: 'sometimes' } },
    { settings: { plan_review: 'no' } },
    { settings: { telepathy: true } },
    { autoTransition: 'yes' },
  ]) assert.throws(() => parseChanges(bad), (err) => err.status === 422, JSON.stringify(bad))
})

test('fixing problems needs the review to be on', () => {
  assert.equal(settingFor({}, 'plan_review'), true)
  assert.equal(settingFor({}, 'plan_revision'), true)
  assert.equal(settingFor({ agentSettings: { plan_review: false } }, 'plan_revision'), false)
  assert.equal(settingFor({ agentSettings: { plan_revision: false } }, 'plan_revision'), false)
  assert.equal(settingFor({}, 'unknown'), false)
})

test('with revisions off the Critic Agent only reviews', async () => {
  let revised = 0
  const task = { ref: 'T1', title: 'Build it', description: '', requiredRole: 'Backend Developer', skills: [], estimateHours: 80, priority: 'Medium', acceptanceCriteria: ['ok'], dependsOn: [], subtasks: [] }
  const proposal = { epics: [{ ref: 'E1', name: 'Core', brdRefs: [], dependsOn: [], stories: [{ ref: 'S1', title: 'S', brdRefs: [], tasks: [task] }] }] }
  const { review } = await critiquePlan({ proposal, maxRevisions: 0, review: async () => ({ summary: '', issues: [] }), revise: async () => { revised += 1; return [] } })
  assert.equal(revised, 0)
  assert.deepEqual([review.found.total, review.remaining.total, review.revised], [1, 1, []])
})

test('every agent says what it does, with which model, and when it runs', () => {
  for (const a of agentProfiles()) {
    assert.ok(a.uses.length, `${a.name} lists its skills`)
    assert.ok(a.triggers.length, `${a.name} lists its triggers`)
    for (const u of a.uses) {
      assert.ok(['planner', 'fast'].includes(u.tier) && u.reasoning && u.label, `${a.name}.${u.skill}`)
      assert.equal(typeof getAgent(a.name).skills[u.skill], 'function', `${a.name}.${u.skill} is a real skill`)
    }
  }
})
