import { Router } from 'express'
import {
  getAiState, listAudit, loadOwnedProject, postApproval, postClarification, sendPrompt, startPlanning, updateSettings,
} from '../controllers/aiController.js'
import { createRequest, disableLink, enableLink, listRequests } from '../controllers/formController.js'
import { createMeeting, deleteMeeting, listMeetings, updateMeeting } from '../controllers/meetingController.js'
import { createStatusReport, getReports } from '../controllers/reportController.js'
import { getMembers } from '../controllers/membersController.js'
import { getWorkItem, listWorkItems, patchStatus } from '../controllers/workItemController.js'
import {
  createTaskBranch, getDevelopment, linkRepo, syncNow, unlinkRepo, updateDevSettings,
} from '../controllers/developmentController.js'
import { requireAuth } from '../middleware/auth.js'

// Mounted at /api/projects/:id
const router = Router({ mergeParams: true })
router.use(requireAuth, loadOwnedProject)

router.get('/ai', getAiState)
router.post('/ai/plan', startPlanning)
router.post('/ai/prompt', sendPrompt)
router.post('/ai/clarifications/:index', postClarification)
router.post('/ai/approvals/:actionId', postApproval)
router.put('/ai/settings', updateSettings)
router.get('/ai/audit', listAudit)

router.get('/work-items', listWorkItems)
router.get('/work-items/:key', getWorkItem)
router.patch('/work-items/:key/status', patchStatus)
router.post('/work-items/:key/branch', createTaskBranch)

// Development tab: GitHub repositories, branches, commits and pull requests linked to tasks.
router.get('/development', getDevelopment)
router.post('/development/repos', linkRepo)
router.delete('/development/repos/:repoId', unlinkRepo)
router.post('/development/sync', syncNow)
router.put('/development/settings', updateDevSettings)

router.get('/forms', listRequests)
router.post('/forms', createRequest)
router.post('/forms/link', enableLink)
router.delete('/forms/link', disableLink)

router.get('/meetings', listMeetings)
router.post('/meetings', createMeeting)
router.put('/meetings/:noteId', updateMeeting)
router.delete('/meetings/:noteId', deleteMeeting)

// Reports tab: burndown, velocity and the Reporting Agent's status reports.
router.get('/reports', getReports)
router.post('/reports/status', createStatusReport)

// Members tab: workload, tasks and delivery of each person on the project.
router.get('/members', getMembers)

export default router
