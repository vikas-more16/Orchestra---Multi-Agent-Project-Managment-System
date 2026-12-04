import {
  Bot, CalendarDays, ChartGantt, ChartLine, ClipboardList, CodeXml, Columns3, FileText, Globe, Rows3, Users,
} from 'lucide-react'

/** Every view a project can show. Keep the ids in sync with PROJECT_TABS on the server. */
export const PROJECT_TABS = [
  { id: 'summary', label: 'Summary', Icon: Globe, description: 'Project overview, BRD, team and agent status.' },
  { id: 'ai', label: 'AI Orchestrator', Icon: Bot, description: 'Talk to the Orchestrator, review approvals, agent runs, memory and the audit trail.' },
  { id: 'backlog', label: 'Backlog', Icon: Rows3, description: 'Plan sprints and prioritise upcoming work.' },
  { id: 'board', label: 'Board', Icon: Columns3, description: 'Track tasks across To Do, In Progress, In Review and Done.' },
  { id: 'development', label: 'Development', Icon: CodeXml, description: 'Branches, commits and pull requests linked to tasks.' },
  { id: 'timeline', label: 'Timeline', Icon: ChartGantt, description: 'Epics and milestones on a Gantt-style roadmap.' },
  { id: 'docs', label: 'Docs', Icon: FileText, description: 'Project plan, requirements spec and meeting notes.' },
  { id: 'forms', label: 'Forms', Icon: ClipboardList, description: 'Collect requests from stakeholders as tasks.' },
  { id: 'calendar', label: 'Calendar', Icon: CalendarDays, description: 'Due dates, sprints and releases by date.' },
  { id: 'reports', label: 'Reports', Icon: ChartLine, description: 'Burndown, velocity and agent-generated status reports.' },
  { id: 'members', label: 'Members', Icon: Users, description: 'Who is on the project, their workload, and how their work is going.' },
]

export const TAB_BY_ID = Object.fromEntries(PROJECT_TABS.map((t) => [t.id, t]))
