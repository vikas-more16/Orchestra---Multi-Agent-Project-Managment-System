/**
 * Rule-based checks on a proposed plan (epics → stories → tasks), run before the Critic Agent's review.
 * They catch the structural problems that need no judgment, so the LLM can spend its attention on the
 * ones that do. Pure and deterministic.
 *
 * Every issue has the same shape as the Critic Agent's: { source, code, severity, category, epicRef,
 * epicName, target, problem, suggestion }. `target` is a task ref, a requirement ID, or empty.
 */

// The Planning Agent is told to keep each task between 2 and 40 hours.
export const OVERSIZED_HOURS = 40
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Loops in the task dependencies of one epic, each as a list of task refs. */
export function dependencyCycles(epic) {
  const tasks = epic.stories.flatMap((s) => s.tasks)
  const deps = new Map(tasks.map((t) => [t.ref, (t.dependsOn ?? []).filter((d) => d !== t.ref)]))
  const state = new Map() // ref -> 'visiting' | 'done'
  const cycles = []
  const seen = new Set()
  const visit = (ref, path) => {
    if (state.get(ref) === 'done') return
    if (state.get(ref) === 'visiting') {
      const cycle = path.slice(path.indexOf(ref))
      const key = [...cycle].sort().join('|')
      if (!seen.has(key)) { seen.add(key); cycles.push(cycle) }
      return
    }
    state.set(ref, 'visiting')
    for (const d of deps.get(ref) ?? []) if (deps.has(d)) visit(d, [...path, ref])
    state.set(ref, 'done')
  }
  for (const t of tasks) visit(t.ref, [])
  return cycles
}

/**
 * `requirements` are the ones this plan is meant to deliver. Epics may also cite other requirements
 * (non-functional ones, for context); those need no story of their own.
 */
export function checkPlan(proposal, { requirements = [] } = {}) {
  const issues = []
  const planned = new Set(requirements.map((r) => r.id))
  const add = (issue) => issues.push({ source: 'rules', epicRef: '', epicName: '', target: '', ...issue })

  const covered = new Set(proposal.epics.flatMap((e) => e.brdRefs ?? []))
  for (const r of requirements) {
    if (!covered.has(r.id)) {
      add({
        code: 'uncovered_requirement', severity: 'high', category: 'coverage', target: r.id,
        problem: `${r.id} is not covered by any epic.`, suggestion: `Add ${r.id} to the epic it belongs to and plan the work for it.`,
      })
    }
  }

  const titles = new Map() // normalised task title -> first task with it
  for (const epic of proposal.epics) {
    const where = { epicRef: epic.ref, epicName: epic.name }
    if (!epic.stories.length) {
      add({ ...where, code: 'empty_epic', severity: 'high', category: 'missing_work', problem: `${epic.name} has no stories.`, suggestion: 'Break the epic down into stories and tasks.' })
      continue
    }
    const delivered = new Set(epic.stories.flatMap((s) => s.brdRefs ?? []))
    for (const id of epic.brdRefs ?? []) {
      if (planned.has(id) && !delivered.has(id)) {
        add({
          ...where, code: 'requirement_without_story', severity: 'high', category: 'coverage', target: id,
          problem: `${id} is listed for this epic, but no story delivers it.`, suggestion: `Add a story with the tasks that deliver ${id}.`,
        })
      }
    }
    for (const story of epic.stories) {
      if (!story.tasks.length) {
        add({ ...where, code: 'empty_story', severity: 'high', category: 'missing_work', problem: `Story "${story.title}" has no tasks.`, suggestion: 'Add the tasks needed to deliver the story.' })
      }
      for (const task of story.tasks) {
        const at = { ...where, target: task.ref }
        if (!task.acceptanceCriteria?.length) {
          add({ ...at, code: 'no_acceptance_criteria', severity: 'medium', category: 'acceptance', problem: `${task.ref} "${task.title}" has no acceptance criteria.`, suggestion: 'Add testable acceptance criteria.' })
        }
        if (task.estimateHours > OVERSIZED_HOURS) {
          add({
            ...at, code: 'oversized_task', severity: 'medium', category: 'estimate',
            problem: `${task.ref} "${task.title}" is estimated at ${task.estimateHours} h, too big to track.`, suggestion: `Split it into tasks of at most ${OVERSIZED_HOURS} h.`,
          })
        }
        const key = norm(task.title)
        const first = titles.get(key)
        if (first) {
          add({
            ...at, code: 'duplicate_task', severity: 'medium', category: 'duplicate',
            problem: `${task.ref} "${task.title}" duplicates ${first.ref} in ${first.epicName}.`, suggestion: 'Merge the two tasks, or make their scope distinct.',
          })
        } else titles.set(key, { ref: task.ref, epicName: epic.name })
      }
    }
    for (const cycle of dependencyCycles(epic)) {
      add({
        ...where, code: 'dependency_cycle', severity: 'high', category: 'dependency', target: cycle[0],
        problem: `Tasks ${[...cycle, cycle[0]].join(' → ')} depend on each other in a loop, so none of them can start.`,
        suggestion: 'Remove the dependency that is not real.',
      })
    }
  }
  return issues
}
