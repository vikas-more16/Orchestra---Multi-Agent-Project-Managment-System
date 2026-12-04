import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkPlan, dependencyCycles } from '../src/ai/engine/planCheck.js'

const task = (ref, extra = {}) => ({
  ref, title: `Build ${ref}`, description: '', requiredRole: 'Backend Developer', skills: [], estimateHours: 8,
  priority: 'Medium', acceptanceCriteria: ['It works'], dependsOn: [], subtasks: [], ...extra,
})
const story = (ref, brdRefs, tasks) => ({ ref, title: `Story ${ref}`, brdRefs, acceptanceCriteria: [], tasks })
const epic = (ref, brdRefs, stories) => ({ ref, name: `Epic ${ref}`, brdRefs, dependsOn: [], stories })
const codes = (issues) => issues.map((i) => i.code)

test('a sound plan has no rule issues', () => {
  const plan = { epics: [epic('E1', ['FR-1'], [story('S1', ['FR-1'], [task('T1'), task('T2', { dependsOn: ['T1'] })])])] }
  assert.deepEqual(checkPlan(plan, { requirements: [{ id: 'FR-1' }] }), [])
})

test('requirements nobody plans are found, at the plan and at the epic', () => {
  const plan = { epics: [epic('E1', ['FR-1', 'FR-2', 'NFR-1'], [story('S1', ['FR-1'], [task('T1')])])] }
  const issues = checkPlan(plan, { requirements: [{ id: 'FR-1' }, { id: 'FR-2' }, { id: 'FR-3' }] })
  assert.deepEqual(issues.map((i) => [i.code, i.target, i.epicRef]), [
    ['uncovered_requirement', 'FR-3', ''],
    ['requirement_without_story', 'FR-2', 'E1'],
  ])
  // NFR-1 is cited for context: no story has to deliver it.
  assert.ok(issues.every((i) => i.target !== 'NFR-1'))
})

test('empty epics and stories, missing criteria, oversized and duplicate tasks', () => {
  const plan = {
    epics: [
      epic('E1', [], [
        story('S1', [], [task('T1', { acceptanceCriteria: [] }), task('T2', { estimateHours: 60 })]),
        story('S2', [], []),
      ]),
      epic('E2', [], [story('S1', [], [task('T9', { title: 'build  t1!' })])]),
      epic('E3', [], []),
    ],
  }
  const issues = checkPlan(plan)
  assert.deepEqual(codes(issues), ['no_acceptance_criteria', 'oversized_task', 'empty_story', 'duplicate_task', 'empty_epic'])
  assert.match(issues.find((i) => i.code === 'duplicate_task').problem, /duplicates T1 in Epic E1/)
  assert.ok(issues.every((i) => i.source === 'rules' && i.severity && i.category))
})

test('tasks that wait on each other in a loop are found once', () => {
  const e = epic('E1', [], [story('S1', [], [
    task('T1', { dependsOn: ['T3'] }), task('T2', { dependsOn: ['T1'] }), task('T3', { dependsOn: ['T2'] }), task('T4', { dependsOn: ['T1'] }),
  ])])
  assert.deepEqual(dependencyCycles(e), [['T1', 'T3', 'T2']])
  const issues = checkPlan({ epics: [e] })
  assert.deepEqual(codes(issues), ['dependency_cycle'])
  assert.match(issues[0].problem, /T1 → T3 → T2 → T1/)
})
