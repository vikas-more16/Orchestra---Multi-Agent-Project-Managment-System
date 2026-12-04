import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planDigest } from '../src/ai/agents/criticAgent.js'
import { critiquePlan } from '../src/ai/orchestrator/critique.js'

// The Critic Agent and the Planning Agent are replaced by plain functions: no LLM is called.
const task = (ref, extra = {}) => ({
  ref, title: `Build ${ref}`, description: 'Do it', requiredRole: 'Backend Developer', skills: [], estimateHours: 8,
  priority: 'Medium', acceptanceCriteria: ['It works'], dependsOn: [], subtasks: [], ...extra,
})
const story = (ref, brdRefs, tasks) => ({ ref, title: `Story ${ref}`, brdRefs, acceptanceCriteria: [], tasks })
const epic = (ref, brdRefs, stories) => ({ ref, name: `Epic ${ref}`, priority: 'High', brdRefs, dependsOn: [], stories })
const requirements = [{ id: 'FR-1' }, { id: 'FR-2' }]
const plan = () => ({
  epics: [
    epic('E1', ['FR-1'], [story('S1', ['FR-1'], [task('T1'), task('T2')])]),
    epic('E2', ['FR-2'], [story('S1', ['FR-2'], [task('T1', { title: 'Payments API' })])]),
  ],
})
const issue = (extra) => ({ epicRef: 'E1', target: 'T2', severity: 'high', category: 'dependency', problem: 'T2 needs T1 first.', suggestion: 'Make T2 depend on T1.', ...extra })

test('a clean plan is reviewed once and left as it is', async () => {
  const calls = { review: 0, revise: 0 }
  const input = plan()
  const { proposal, review } = await critiquePlan({
    proposal: input, requirements,
    review: async () => { calls.review += 1; return { summary: 'Looks complete.', issues: [] } },
    revise: async () => { calls.revise += 1; return [] },
  })
  assert.deepEqual(calls, { review: 1, revise: 0 })
  assert.deepEqual(proposal, input)
  assert.deepEqual([review.summary, review.found.total, review.remaining.total, review.revised], ['Looks complete.', 0, 0, []])
})

test('only epics with real problems go back to the Planning Agent, then the plan is checked again', async () => {
  const reviews = [
    { summary: 'Two problems.', issues: [issue(), issue({ epicRef: 'E2', target: 'T1', severity: 'low', category: 'estimate', problem: 'Could be smaller.' })] },
    { summary: 'Fixed.', issues: [] },
  ]
  const seen = []
  const steps = []
  const { proposal, review } = await critiquePlan({
    proposal: plan(), requirements,
    step: async (m) => steps.push(m),
    review: async () => reviews.shift(),
    revise: async (e, issues) => {
      seen.push([e.ref, issues.map((i) => i.target)])
      return [story('S1', ['FR-1'], [task('T1'), task('T2', { dependsOn: ['T1'] })])]
    },
  })
  // The low-severity note on E2 is shown, not sent back.
  assert.deepEqual(seen, [['E1', ['T2']]])
  assert.deepEqual(proposal.epics[0].stories[0].tasks[1].dependsOn, ['T1'])
  assert.equal(proposal.epics[1].stories[0].tasks[0].title, 'Payments API')
  assert.deepEqual(review.found, { total: 2, high: 1 })
  assert.deepEqual(review.revised.map((e) => [e.ref, e.issues]), [['E1', 1]])
  assert.deepEqual([review.summary, review.remaining.total], ['Fixed.', 0])
  assert.deepEqual(steps, ['Critic Agent reviewing the plan', 'Revising epic 1 of 1: Epic E1', 'Critic Agent checking the revised plan'])
})

test('a requirement no epic covers is added to the epic the critic places it in', async () => {
  const reqs = [...requirements, { id: 'FR-3' }]
  let revisedEpic
  const { proposal, review } = await critiquePlan({
    proposal: plan(), requirements: reqs,
    review: async (_plan, ruleIssues) => (ruleIssues.some((i) => i.code === 'uncovered_requirement')
      ? { summary: '', issues: [issue({ epicRef: 'E2', target: 'FR-3', category: 'coverage', problem: 'FR-3 is not planned.' })] }
      : { summary: 'Covered now.', issues: [] }),
    revise: async (e) => {
      revisedEpic = e
      return [...e.stories, story('S2', ['FR-3'], [task('T5')])]
    },
  })
  assert.deepEqual(revisedEpic.brdRefs, ['FR-2', 'FR-3'])
  assert.deepEqual(proposal.epics[1].brdRefs, ['FR-2', 'FR-3'])
  // The critic's placement was merged into the rule issue, not listed twice.
  assert.deepEqual(review.found, { total: 1, high: 1 })
  assert.deepEqual(review.revised[0].added, ['FR-3'])
  assert.deepEqual(review.remaining.total, 0)
})

test('when the critic fails, the rule checks still run and the plan goes on', async () => {
  let reviewCalls = 0
  const input = plan()
  input.epics[0].stories[0].tasks[0].estimateHours = 70
  const { proposal, review } = await critiquePlan({
    proposal: input, requirements,
    review: async () => { reviewCalls += 1; throw new Error('LLM call failed') },
    revise: async (e) => [story('S1', ['FR-1'], [task('T1', { title: 'Part one' }), task('T1b', { title: 'Part two' }), task('T2')])],
  })
  // Not called again after the failure; the oversized task was still split.
  assert.equal(reviewCalls, 1)
  assert.equal(proposal.epics[0].stories[0].tasks.length, 3)
  assert.equal(review.criticError, 'LLM call failed')
  assert.equal(review.summary, '')
  assert.deepEqual([review.found.total, review.remaining.total], [1, 0])
})

test('a revision that fails, comes back empty or drops requirements keeps the original epic', async () => {
  const twoIssues = { summary: '', issues: [issue(), issue({ epicRef: 'E2', target: 'T1' })] }
  for (const [revise, reason] of [
    [async () => { throw new Error('timeout') }, 'timeout'],
    [async () => [], 'The revision came back empty.'],
    [async () => [story('S1', [], [task('T1')])], 'The revision dropped requirements the epic delivered.'],
  ]) {
    const input = plan()
    const { proposal, review } = await critiquePlan({ proposal: input, requirements, review: async () => twoIssues, revise })
    assert.deepEqual(proposal, input)
    assert.deepEqual(review.kept.map((e) => [e.ref, e.reason]), [['E1', reason], ['E2', reason]])
    assert.deepEqual(review.revised, [])
    // Nothing changed, so the plan was not reviewed again: what remains is what was found.
    assert.equal(review.remaining.total, 2)
  }
})

test('issues are validated: unknown epics become plan-wide notes and bad values get defaults', async () => {
  const { review } = await critiquePlan({
    proposal: plan(), requirements,
    review: async () => ({
      summary: 'x',
      issues: [
        { epicRef: 'E9', target: '', severity: 'urgent', category: 'vibes', problem: '  Missing   monitoring. ', suggestion: 'Add it.' },
        { epicRef: 'E1', target: 'T1', severity: 'low', category: 'other', problem: '', suggestion: '' },
      ],
    }),
    revise: async () => { throw new Error('should not be called') },
  })
  assert.deepEqual(review.issues.map((i) => [i.epicRef, i.severity, i.category, i.problem]), [['', 'medium', 'other', 'Missing monitoring.']])
  assert.deepEqual(review.kept, [])
})

test('epics without a unique ref get one before the review', async () => {
  const input = plan()
  input.epics[1].ref = 'E1'
  let refs
  await critiquePlan({ proposal: input, requirements, review: async (p) => { refs = p.epics.map((e) => e.ref); return { summary: '', issues: [] } }, revise: async () => [] })
  assert.deepEqual(refs, ['E1', "E1'"])
})

test('the critic reads every task with its role, estimate, order and criteria', () => {
  const digest = planDigest({ epics: [epic('E1', ['FR-1'], [story('S1', ['FR-1'], [task('T1'), task('T2', { dependsOn: ['T1'], acceptanceCriteria: [] })])])] })
  assert.match(digest, /Epic E1 "Epic E1" \[High\] requirements: FR-1/)
  assert.match(digest, /T1 \[Backend Developer, 8 h\] Build T1\. Do it Criteria: It works/)
  assert.match(digest, /T2 \[Backend Developer, 8 h; after T1\] .* No acceptance criteria\./)
})
