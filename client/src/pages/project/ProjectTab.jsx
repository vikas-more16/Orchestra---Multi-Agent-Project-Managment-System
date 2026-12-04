import { Navigate, useOutletContext, useParams } from 'react-router-dom'
import { TAB_BY_ID } from '../../lib/projectTabs'
import ProjectAI from './ProjectAI'
import ProjectBacklog from './ProjectBacklog'
import ProjectBoard from './ProjectBoard'
import ProjectDevelopment from './ProjectDevelopment'
import ProjectCalendar from './ProjectCalendar'
import ProjectDocs from './ProjectDocs'
import ProjectForms from './ProjectForms'
import ProjectMembers from './ProjectMembers'
import ProjectReports from './ProjectReports'
import ProjectSummary from './ProjectSummary'
import ProjectTimeline from './ProjectTimeline'

const VIEWS = {
  summary: ProjectSummary, ai: ProjectAI, board: ProjectBoard, backlog: ProjectBacklog,development: ProjectDevelopment, docs: ProjectDocs, timeline: ProjectTimeline,
  forms: ProjectForms, calendar: ProjectCalendar, reports: ProjectReports, members: ProjectMembers,
}

function TabPlaceholder({ tab }) {
  return (
    <div className="tab-placeholder">
      <span className="tab-placeholder-icon"><tab.Icon size={28} strokeWidth={1.6} /></span>
      <h2>{tab.label}</h2>
      <p>{tab.description}</p>
      <span className="soon-pill">Coming soon</span>
    </div>
  )
}

export default function ProjectTab() {
  const { tabId } = useParams()
  const context = useOutletContext()

  // A removed or unknown tab falls back to the first visible one.
  if (!context.project.tabs.includes(tabId)) return <Navigate to={`../${context.project.tabs[0]}`} replace />

  const View = VIEWS[tabId]
  return View ? <View {...context} /> : <TabPlaceholder tab={TAB_BY_ID[tabId]} />
}
