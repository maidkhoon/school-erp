import 'dotenv/config'
import express from 'express'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import auth from './routes/auth.js'
import academic from './routes/academic.js'
import attendance from './routes/attendance.js'
import fees from './routes/fees.js'
import exams from './routes/exams.js'
import { parentAdmin, parentView, notices } from './routes/portal.js'
import exportData from './routes/export.js'
import { publicRouter, platformRouter } from './routes/platform.js'
import billing from './routes/billing.js'
import chat from './routes/chat.js'
import progress from './routes/progress.js'
import { admissions, timetable, library, transport, payroll } from './routes/operations.js'
import certificates, { publicCertVerify } from './routes/certificates.js'
import ptm from './routes/ptm.js'
import expenses from './routes/expenses.js'
import syllabus from './routes/syllabus.js'
import homework from './routes/homework.js'
import { publicIntegrations, biometricAdmin } from './routes/integrations.js'
import { pool } from './db.js'
import { logError } from './errors.js'

const app = express()
app.disable('x-powered-by')
// Behind nginx/Caddy/a cloud proxy set TRUST_PROXY=1 so req.ip (rate limits, audit log) is the real client
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY)
// Razorpay Checkout needs its script, an iframe and a telemetry call (https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/)
const csp = helmet.contentSecurityPolicy.getDefaultDirectives()
app.use(helmet({ contentSecurityPolicy: { directives: { ...csp, 'script-src': ["'self'", 'https://checkout.razorpay.com'], 'frame-src': ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'], 'connect-src': ["'self'", 'https://lumberjack.razorpay.com'] } } }))
// Generous blanket limit per IP; login/signup have their own stricter throttle in auth.js.
// ponytail: in-memory per process, move to Redis if you run several server instances
app.use('/api', rateLimit({ windowMs: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN) || 600, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests, slow down' } }))
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = buf } })) // raw bytes are needed to check Razorpay webhook signatures

// Order matters: the school routers below require a school login for everything that reaches them
// Point an uptime monitor (UptimeRobot, Better Stack...) here: 200 only when the database answers too
app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true }) } catch { res.status(503).json({ ok: false }) }
})
app.use('/api/auth', auth)
app.use('/api/public', publicRouter)
app.use('/api/verify', publicCertVerify)
app.use('/api/integrations', publicIntegrations)
app.use('/api/platform', platformRouter)
app.use('/api/billing', billing)
app.use('/api/fees', fees)
app.use('/api/exams', exams)
app.use('/api/parents', parentAdmin)
app.use('/api/parent', parentView)
app.use('/api/notices', notices)
app.use('/api/chat', chat)
app.use('/api/progress', progress)
app.use('/api/admissions', admissions)
app.use('/api/timetable', timetable)
app.use('/api/library', library)
app.use('/api/transport', transport)
app.use('/api/payroll', payroll)
app.use('/api/certificates', certificates)
app.use('/api/ptm', ptm)
app.use('/api/expenses', expenses)
app.use('/api/syllabus', syllabus)
app.use('/api/homework', homework)
app.use('/api/biometric', biometricAdmin)
app.use('/api/export', exportData)
app.use('/api', academic)
app.use('/api', attendance)

// Serve the built React app in production
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist')
if (fs.existsSync(dist)) {
  app.use(express.static(dist))
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')))
}

app.use(async (err, req, res, next) => {
  if (res.headersSent) return next(err)
  if (err.status && err.status < 500) return res.status(err.status).json({ error: 'Bad request' }) // e.g. malformed JSON: the caller's mistake, not ours
  console.error(err)
  await logError('server', err, { path: `${req.method} ${req.originalUrl.split('?')[0]}`, userId: req.user?.id, schoolId: req.user?.school_id })
  res.status(500).json({ error: 'Server error' })
})
process.on('unhandledRejection', (e) => logError('process', e))
process.on('uncaughtException', async (e) => { console.error(e); await logError('process', e); process.exit(1) }) // state is unknown after this: exit and let the process manager restart

const port = process.env.PORT || 4000
app.listen(port, () => console.log(`Attendance API on http://localhost:${port}`))
