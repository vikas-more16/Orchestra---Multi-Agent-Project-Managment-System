import { Router } from 'express'
import { getAgents, updateAgentSettings } from '../controllers/agentsController.js'
import { requireAuth } from '../middleware/auth.js'

// Mounted at /api/agents: every agent, its configuration and activity, and its settings per project.
const router = Router()
router.use(requireAuth)

router.get('/', getAgents)
router.put('/settings', updateAgentSettings)

export default router
