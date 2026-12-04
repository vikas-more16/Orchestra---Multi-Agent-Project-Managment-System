import { Bot, CircleAlert, Clock, CreditCard, FolderKanban, House, Plus, Users, X } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Logo } from './Logo'
import { useAuth } from '../context/AuthContext'
import { BillingProvider, useBilling } from '../context/BillingContext'
import { ProjectsProvider, useProjects } from '../context/ProjectsContext'
import { initials } from '../lib/format'
import '../styles/dashboard.css'

const NAV = [
  { to: '/dashboard', label: 'For you', Icon: House },
  { to: '/projects', label: 'Projects', Icon: FolderKanban },
  { to: '/team', label: 'Team', Icon: Users },
  { to: '/agents', label: 'Agents', Icon: Bot },
  { to: '/billing', label: 'Billing', Icon: CreditCard },
]

/** Small coloured square with the project key, like Jira's space avatar. */
export function ProjectAvatar({ project, size = 20 }) {
  const hue = [...project.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return (
    <span className="project-avatar" style={{ width: size, height: size, background: `hsl(${hue} 45% 42%)`, fontSize: size * 0.42 }}
      aria-hidden="true">
      {project.key.slice(0, 2)}
    </span>
  )
}

function Sidebar() {
  const { projects, loading } = useProjects()
  const navigate = useNavigate()

  return (
    <nav className="app-side" aria-label="Main">
      {NAV.map(({ to, label, Icon }) => to
        ? <NavLink key={label} to={to} end><Icon size={17} strokeWidth={1.8} />{label}</NavLink>
        : <span key={label} className="app-side-soon"><Icon size={17} strokeWidth={1.8} />{label}<small>soon</small></span>)}

      <div className="side-section">
        <span>PROJECTS</span>
        <button type="button" className="side-add" onClick={() => navigate('/projects?new=1')} aria-label="Create project" title="Create project">
          <Plus size={15} />
        </button>
      </div>
      {loading ? (
        <><span className="side-skeleton" /><span className="side-skeleton" /></>
      ) : projects.length === 0 ? (
        <p className="side-empty">No projects yet</p>
      ) : (
        <div className="side-projects">
          {projects.map((p) => (
            <NavLink key={p.id} to={`/projects/${p.id}`} title={p.name}>
              <ProjectAvatar project={p} />
              <span className="side-project-name">{p.name}</span>
            </NavLink>
          ))}
        </div>
      )}
    </nav>
  )
}

/**
 * The plan in one line at the top of every page: trial days left, a plan that has ended, or the
 * message the server sent when it refused something the plan does not include.
 */
function PlanBanner() {
  const { billing, notice, clearNotice } = useBilling()
  const { pathname } = useLocation()
  if (notice) {
    return (
      <div className="plan-banner plan-banner-warning" role="alert">
        <CircleAlert size={16} aria-hidden="true" />
        <span>{notice}</span>
        {pathname !== '/billing' && <Link to="/billing" onClick={clearNotice}>View plans</Link>}
        <button type="button" onClick={clearNotice} aria-label="Dismiss"><X size={15} /></button>
      </div>
    )
  }
  const sub = billing?.subscription
  if (!sub || pathname === '/billing') return null
  if (sub.status === 'trialing') {
    return (
      <div className="plan-banner plan-banner-info">
        <Clock size={16} aria-hidden="true" />
        <span>Free trial: {sub.daysLeft} day{sub.daysLeft === 1 ? '' : 's'} left of everything in Pro.</span>
        <Link to="/billing">Choose a plan</Link>
      </div>
    )
  }
  if (sub.status === 'expired' || sub.status === 'none') {
    return (
      <div className="plan-banner plan-banner-warning" role="status">
        <CircleAlert size={16} aria-hidden="true" />
        <span>{sub.status === 'expired' && sub.plan === 'trial' ? 'Your free trial has ended.' : sub.status === 'expired' ? `Your ${sub.planName} plan has ended.` : 'You have no plan yet.'} Your projects are safe; AI agents, new projects and invitations are paused.</span>
        <Link to="/billing">Choose a plan</Link>
      </div>
    )
  }
  return null
}

export default function AppLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  async function handleLogout() {
    await logout()
    navigate('/', { replace: true })
  }

  return (
    <ProjectsProvider>
      <BillingProvider>
      <div className="app-shell">
        <header className="app-top">
          <Logo to="/dashboard" className="logo-light" />
          <div className="app-user">
            {user.avatar
              ? <img src={user.avatar} alt="" referrerPolicy="no-referrer" />
              : <span className="app-avatar">{initials(user.name)}</span>}
            <span className="app-user-name">{user.name}</span>
            <button type="button" onClick={handleLogout}>Sign out</button>
          </div>
        </header>
        <Sidebar />
        <main className="app-main">
          <PlanBanner />
          <Outlet />
        </main>
      </div>
      </BillingProvider>
    </ProjectsProvider>
  )
}
