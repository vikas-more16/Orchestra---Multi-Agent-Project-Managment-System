import { Router } from 'express'
import { getBilling, getPlans, postCancel, postCheckout, postResume } from '../controllers/billingController.js'
import { requireAuth } from '../middleware/auth.js'

// Mounted at /api/billing. The plan list is public, for the pricing page.
const router = Router()
router.get('/plans', getPlans)

router.use(requireAuth)
router.get('/', getBilling)
router.post('/checkout', postCheckout)
router.post('/cancel', postCancel)
router.post('/resume', postResume)

export default router
