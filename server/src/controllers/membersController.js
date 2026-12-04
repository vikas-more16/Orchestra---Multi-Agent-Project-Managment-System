import { buildMembersReport } from '../ai/engine/members.js'
import { Project } from '../models/Project.js'
import { TeamMember } from '../models/TeamMember.js'
import { WorkItem } from '../models/WorkItem.js'

const TASK_FIELDS = 'project key title status estimateHours assignee assignment.state requiredRole plannedStart plannedEnd dueDate startedAt completedAt updatedAt'

/** Members tab: the people on the project, their workload across projects, and how their work is going. */
export async function getMembers(req, res) {
  const project = req.project._id
  const people = await TeamMember.find({ owner: req.user._id, projects: project })
    .select('name email role skills capacityHoursPerWeek availability status inviteExpiresAt')
    .sort({ name: 1 })
    .lean()
  const ids = people.map((m) => m._id)
  const [tasks, otherTasks] = await Promise.all([
    WorkItem.find({ project, type: 'task' }).select(TASK_FIELDS).lean(),
    // Capacity is shared, so their open work in the manager's other projects counts towards their load.
    ids.length
      ? WorkItem.find({ type: 'task', assignee: { $in: ids }, project: { $ne: project }, status: { $ne: 'done' } }).select(TASK_FIELDS).lean()
      : [],
  ])
  const projects = otherTasks.length
    ? await Project.find({ _id: { $in: [...new Set(otherTasks.map((t) => String(t.project)))] }, owner: req.user._id }).select('name key').lean()
    : []
  const now = new Date()
  const members = people.map((m) => ({ ...m, status: m.status === 'pending' && m.inviteExpiresAt < now ? 'expired' : m.status }))
  res.json(buildMembersReport({ members, tasks, otherTasks, projects, now }))
}
