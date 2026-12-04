import { Navigate, Route, Routes } from 'react-router-dom'
import { GuestRoute, ProtectedRoute } from './components/RouteGuards'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Register from './pages/Register'
import Dashboard from './pages/Dashboard'
import Team from './pages/Team'
import Agents from './pages/Agents'
import Billing from './pages/Billing'
import Pricing from './pages/Pricing'
import Projects from './pages/Projects'
import Invite from './pages/Invite'
import RequestPortal from './pages/RequestPortal'
import AppLayout from './components/AppLayout'
import ProjectLayout, { ProjectIndex } from './pages/project/ProjectLayout'
import ProjectTab from './pages/project/ProjectTab'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/pricing" element={<Pricing />} />
      <Route path="/invite/:token" element={<Invite />} />
      {/* Public client request page: the token in the link is the only credential. */}
      <Route path="/request/:token" element={<RequestPortal />} />
      <Route element={<GuestRoute />}>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<ProjectIndex />} />
            <Route path=":tabId" element={<ProjectTab />} />
          </Route>
          <Route path="/team" element={<Team />} />
          <Route path="/agents" element={<Agents />} />
          <Route path="/billing" element={<Billing />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
