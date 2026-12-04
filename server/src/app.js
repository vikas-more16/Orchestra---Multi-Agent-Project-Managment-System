import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { env } from './config/env.js'
import authRoutes from './routes/auth.js'
import teamRoutes from './routes/team.js'
import projectRoutes from './routes/projects.js'
import inviteRoutes from './routes/invites.js'
import aiRoutes from './routes/ai.js'
import agentsRoutes from './routes/agents.js'
import billingRoutes from './routes/billing.js'
import githubRoutes from './routes/github.js'
import { receiveWebhook } from './controllers/githubController.js'
import intakeRoutes from './routes/intake.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'

export const app = express()

app.set('trust proxy', 1)
app.use(helmet())
app.use(cors({ origin: env.clientOrigins, credentials: true }))
// Before express.json(): GitHub's signature is computed over the exact bytes it sent.
app.post('/api/github/webhook', express.raw({ type: 'application/json', limit: '5mb' }), receiveWebhook)
app.use(express.json({ limit: '100kb' }))
app.use(cookieParser())

// Opening the API's own address in a browser shows this instead of a 404.
app.get('/', (_req, res) => res.json({ name: 'Orchestra API', status: 'ok', health: '/api/health', app: env.clientUrl }))
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }))
app.use('/api/auth', authRoutes)
app.use('/api/team', teamRoutes)
app.use('/api/projects', projectRoutes)
app.use('/api/projects/:id', aiRoutes)
app.use('/api/agents', agentsRoutes)
app.use('/api/billing', billingRoutes)
app.use('/api/github', githubRoutes)
app.use('/api/invites', inviteRoutes)
app.use('/api/intake', intakeRoutes)

app.use(notFound)
app.use(errorHandler)
