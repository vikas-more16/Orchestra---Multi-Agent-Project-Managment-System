import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { getIntake, postIntake } from '../controllers/formController.js'

const router = Router()

// Public endpoints for the client request page: the secret token in the URL is the credential.
router.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }))

router.get('/:token', getIntake)
router.post('/:token', rateLimit({ windowMs: 15 * 60 * 1000, limit: 15, standardHeaders: 'draft-7', legacyHeaders: false }), postIntake)

export default router
