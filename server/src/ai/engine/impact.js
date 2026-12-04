import { daysBetween } from './calendar.js'
import { schedule } from './scheduler.js'

/**
 * Change impact: what a planning proposal would do to the schedule if it were approved now.
 * Pure functions over plain objects, like the rest of the engine, so they are easy to test.
 */

/** Every requirement id a planning proposal covers (epic and story references). */
export function proposalRefs(proposal) {
  const refs = new Set()
  for (const epic of proposal?.epics ?? []) {
    for (const r of epic.brdRefs ?? []) refs.add(r)
    for (const story of epic.stories ?? []) for (const r of story.brdRefs ?? []) refs.add(r)
  }
  return refs
}

/**
 * Turns a proposal into plain work items the scheduler understands, with temporary ids, resolving
 * dependencies the same way applyProposal() does when the plan is written for real.
 */
export function proposalItems(proposal, existingItems) {
  let n = 0
  const nextId = () => `proposed-${++n}`
  const existingEpics = existingItems.filter((i) => i.type === 'epic')
  const epicByKey = new Map(existingEpics.map((e) => [e.key, e._id]))
  const epicIds = new Map((proposal?.epics ?? []).map((e) => [e.ref, nextId()]))
  const items = []

  ;(proposal?.epics ?? []).forEach((epic, ei) => {
    const epicId = epicIds.get(epic.ref)
    items.push({
      _id: epicId, type: 'epic', status: 'todo', order: existingEpics.length + ei, priority: epic.priority ?? 'Medium',
      dependsOn: (epic.dependsOn ?? []).map((r) => epicIds.get(r) ?? epicByKey.get(r)).filter(Boolean),
    })
    // Task references are scoped to their epic.
    const taskIds = new Map()
    for (const story of epic.stories ?? []) for (const task of story.tasks ?? []) taskIds.set(task.ref, nextId())
    ;(epic.stories ?? []).forEach((story, si) => {
      const storyId = nextId()
      items.push({ _id: storyId, type: 'story', status: 'todo', parent: epicId, epic: epicId, order: si, dependsOn: [] })
      ;(story.tasks ?? []).forEach((task, ti) => {
        items.push({
          _id: taskIds.get(task.ref), type: 'task', status: 'todo', parent: storyId, epic: epicId, order: ti,
          priority: task.priority ?? 'Medium', requiredRole: task.requiredRole, skills: task.skills ?? [],
          estimateHours: Number(task.estimateHours) || 0, assignee: null, blockedBy: [],
          dependsOn: (task.dependsOn ?? []).map((r) => taskIds.get(r)).filter(Boolean),
        })
      })
    })
  })
  return items
}

/**
 * Schedules the project with and without the proposal, using the same engine and team as reconcile().
 * @returns {{ epics, tasks, hours, finishBefore, finishAfter, delayDays, deadline, lateDays, lateDaysBefore, newVacantRoles }}
 */
export function estimateImpact({ items, team, options, proposal }) {
  const extra = proposalItems(proposal, items)
  const before = schedule(items, team, options)
  const after = schedule([...items, ...extra], team, options)
  const tasks = extra.filter((i) => i.type === 'task')
  const finishBefore = before.estimatedCompletion
  const finishAfter = after.estimatedCompletion
  return {
    epics: proposal?.epics?.length ?? 0,
    tasks: tasks.length,
    hours: Math.round(tasks.reduce((sum, t) => sum + t.estimateHours, 0)),
    finishBefore,
    finishAfter,
    delayDays: finishBefore && finishAfter ? Math.max(0, daysBetween(finishBefore, finishAfter)) : null,
    deadline: options.deadline ?? null,
    lateDays: after.risk?.differenceDays ?? 0,
    lateDaysBefore: before.risk?.differenceDays ?? 0,
    newVacantRoles: after.vacantRoles.filter((r) => !before.vacantRoles.includes(r)),
  }
}
