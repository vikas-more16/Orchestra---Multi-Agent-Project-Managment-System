import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import {
  connectWithToken, disconnect, getStatus, listRepos, oauthCallback, startOAuth,
} from '../controllers/githubController.js'
import { requireAuth } from '../middleware/auth.js'

// Mounted at /api/github. The webhook receiver is mounted in app.js because it needs the raw body.
const router = Router()

const tokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts, please try again in a few minutes' },
})

// GitHub redirects the browser here; it checks the session cookie itself and redirects instead of answering JSON.
router.get('/callback', oauthCallback)

router.use(requireAuth)
router.get('/status', getStatus)
router.get('/connect', startOAuth)
router.post('/token', tokenLimiter, connectWithToken)
router.delete('/connection', disconnect)
router.get('/repos', listRepos)

export default router
