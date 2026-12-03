import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { q, pool, audit } from '../db.js'
import { requireAuth, requireSuper, throttle, recordFail } from '../auth.js'
import { addPayment } from './billing.js'
import { cleanEmail } from './auth.js'
import { logError } from '../errors.js'
import rateLimit from 'express-rate-limit'

// ---- public: a school signs itself up (30-day trial) ----
export const publicRouter = Router()
const RESERVED = ['admin', 'www', 'api', 'app', 'platform', 'support', 'demo', 'test']
const TRIAL_DAYS = 30

publicRouter.get('/plans', async (_req, res) => {
  const { rows } = await q('SELECT id, name, max_students, price_monthly FROM plans ORDER BY max_students NULLS LAST')
  res.json(rows)
})

publicRouter.post('/signup', async (req, res) => {
  if (process.env.ALLOW_SIGNUP === 'false') return res.status(403).json({ error: 'Signup is closed. Contact support.' })
  const key = `signup|${req.ip}`
  if (throttle(key)) return res.status(429).json({ error: 'Too many signups from this network. Try later.' })
  recordFail(key) // counts every attempt, not only failures

  const { schoolName = '', slug = '', adminName = '', username = '', password = '', email = '' } = req.body || {}
  const mail = email ? cleanEmail(email) : null
  if (email && !mail) return res.status(400).json({ error: 'That email address does not look right' })
  const code = String(slug).trim().toLowerCase()
  if (!schoolName.trim() || !adminName.trim() || !username.trim()) return res.status(400).json({ error: 'School name, your name and a username are required' })
  if (!/^[a-z0-9][a-z0-9-]{2,29}$/.test(code) || RESERVED.includes(code)) return res.status(400).json({ error: 'School code must be 3-30 letters, numbers or hyphens' })
  if (String(password).length < 8) return res.status(400).json({ error: 'Password must be 8+ characters' })

  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const s = await c.query(`INSERT INTO schools (slug, name, valid_until) VALUES ($1,$2, now() + make_interval(days => $3)) RETURNING id, valid_until`, [code, schoolName.trim(), TRIAL_DAYS])
    await c.query(`INSERT INTO users (school_id, name, username, password_hash, role, email) VALUES ($1,$2,$3,$4,'admin',$5)`, [s.rows[0].id, adminName.trim(), username.trim(), await bcrypt.hash(String(password), 10), mail])
    await c.query(`INSERT INTO audit_log (school_id, action, entity, entity_id, ip) VALUES ($1,'school.signup','school',$2,$3)`, [s.rows[0].id, String(s.rows[0].id), req.ip])
    await c.query('COMMIT')
    res.status(201).json({ ok: true, school: code, trialEnds: s.rows[0].valid_until })
  } catch (e) {
    await c.query('ROLLBACK')
    if (e.code === '23505') return res.status(409).json({ error: 'That school code is already taken' })
    throw e
  } finally {
    c.release()
  }
})

// Browsers report their JavaScript errors here (no login: the error may be on the login page itself).
// ponytail: 10 per minute per IP; identical errors only bump a counter, so spam stays small
publicRouter.post('/client-error', rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many reports' } }), async (req, res) => {
  const { message, stack, url } = req.body || {}
  if (!message || typeof message !== 'string') return res.status(400).json({ error: 'message required' })
  await logError('client', { message, stack: typeof stack === 'string' ? stack : null }, { path: typeof url === 'string' ? url.split(/[?#]/)[0] : null })
  res.status(204).end()
})

// ---- platform owner (super_admin) ----
export const platformRouter = Router()
platformRouter.use(requireAuth, requireSuper)

platformRouter.get('/schools', async (_req, res) => {
  const { rows } = await q(`
    SELECT s.id, s.slug, s.name, s.plan_id, s.status, s.valid_until, s.created_at,
           (SELECT count(*) FROM students st WHERE st.school_id=s.id AND st.active)::int AS students,
           (SELECT count(*) FROM users u WHERE u.school_id=s.id AND u.active)::int AS users
    FROM schools s ORDER BY s.created_at DESC`)
  res.json(rows)
})

// Platform owner creates a school + its first admin (works even when public signup is closed). days empty = no expiry.
platformRouter.post('/schools', async (req, res) => {
  const { schoolName = '', slug = '', adminName = '', username = '', password = '', email = '', planId = 'trial', days } = req.body || {}
  const mail = email ? cleanEmail(email) : null
  if (email && !mail) return res.status(400).json({ error: 'That email address does not look right' })
  const code = String(slug).trim().toLowerCase()
  if (!String(schoolName).trim() || !String(adminName).trim() || !String(username).trim()) return res.status(400).json({ error: 'School name, admin name and username are required' })
  if (!/^[a-z0-9][a-z0-9-]{2,29}$/.test(code) || RESERVED.includes(code)) return res.status(400).json({ error: 'School code must be 3-30 letters, numbers or hyphens' })
  if (String(password).length < 8) return res.status(400).json({ error: 'Password must be 8+ characters' })
  const d = days === '' || days == null ? null : Number(days)
  if (d !== null && !(Number.isInteger(d) && d >= 1 && d <= 3650)) return res.status(400).json({ error: 'Days must be a whole number, or empty for no expiry' })
  if (!(await q('SELECT 1 FROM plans WHERE id=$1', [planId])).rows.length) return res.status(400).json({ error: 'Unknown plan' })
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const sc = await c.query('INSERT INTO schools (slug, name, plan_id, valid_until) VALUES ($1,$2,$3, CASE WHEN $4::int IS NULL THEN NULL ELSE now() + make_interval(days => $4::int) END) RETURNING id', [code, String(schoolName).trim(), planId, d])
    await c.query("INSERT INTO users (school_id, name, username, password_hash, role, email) VALUES ($1,$2,$3,$4,'admin',$5)", [sc.rows[0].id, String(adminName).trim(), String(username).trim(), await bcrypt.hash(String(password), 10), mail])
    await c.query('COMMIT')
    audit(req, 'school.create', 'school', sc.rows[0].id, { slug: code, planId })
    res.status(201).json({ id: sc.rows[0].id, school: code })
  } catch (e) {
    await c.query('ROLLBACK')
    if (e.code === '23505') return res.status(409).json({ error: 'That school code is already taken' })
    throw e
  } finally { c.release() }
})

// When the last verified off-site backup finished (null = never recorded). The page warns when it is stale.
platformRouter.get('/backup', async (_req, res) => {
  const row = (await q('SELECT last_ok_at, size_bytes::float8 AS size_bytes, location FROM backup_status WHERE id=1')).rows[0]
  res.json(row || null)
})

// Errors seen by the server and by browsers: open ones first. A resolved error that happens again reopens itself.
platformRouter.get('/errors', async (_req, res) => {
  res.json((await q('SELECT id, source, message, stack, path, school_id, count, first_at, last_at, resolved_at FROM error_log ORDER BY (resolved_at IS NOT NULL), last_at DESC LIMIT 100')).rows)
})
platformRouter.post('/errors/:id/resolve', async (req, res) => {
  const out = await q('UPDATE error_log SET resolved_at = now() WHERE id=$1', [Number(req.params.id)])
  if (!out.rowCount) return res.status(404).json({ error: 'Error not found' })
  res.json({ ok: true })
})

// Plan prices (rupees per month, null = not set). Student limits stay in the table.
platformRouter.get('/plans', async (_req, res) => {
  res.json((await q('SELECT id, name, max_students, price_monthly FROM plans ORDER BY max_students NULLS LAST')).rows)
})
platformRouter.patch('/plans/:id', async (req, res) => {
  const p = req.body?.priceMonthly
  if (p !== null && !(Number.isInteger(p) && p >= 0)) return res.status(400).json({ error: 'Price must be a whole number of rupees, or null' })
  const out = await q('UPDATE plans SET price_monthly=$2 WHERE id=$1', [req.params.id, p])
  if (!out.rowCount) return res.status(404).json({ error: 'Plan not found' })
  audit(req, 'plan.price', 'plan', req.params.id, { priceMonthly: p })
  res.json({ ok: true })
})

// Record a subscription payment: extends access by N months (from the later of now and current expiry) and sets the plan
platformRouter.post('/schools/:id/payments', async (req, res) => {
  const id = Number(req.params.id)
  const { amount, months, planId, paidOn, note } = req.body || {}
  const amt = Math.round(Number(amount) * 100) / 100
  const m = Number(months)
  const date = paidOn || new Date().toISOString().slice(0, 10)
  if (!(amt > 0) || !Number.isInteger(m) || m < 1 || m > 60) return res.status(400).json({ error: 'Amount and whole months (1-60) are required' })
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Invalid date' })
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const p = await addPayment(c, { schoolId: id, amount: amt, months: m, planId, paidOn: date, note: note?.trim(), userId: req.user.id })
    if (!p) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'School not found' }) }
    if (p === 'plan') { await c.query('ROLLBACK'); return res.status(400).json({ error: 'Unknown plan' }) }
    await c.query('COMMIT')
    audit(req, 'school.payment', 'school', id, { amount: amt, months: m, plan: planId })
    res.status(201).json({ id: p.id, valid_until: p.valid_until })
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
})
platformRouter.get('/schools/:id/payments', async (req, res) => {
  res.json((await q('SELECT id, amount::float8 AS amount, months, plan_id, paid_on, note, valid_to FROM school_payments WHERE school_id=$1 ORDER BY paid_on DESC, id DESC', [Number(req.params.id)])).rows)
})

// Platform owner: list a school's admin logins, and reset one admin's password (signs them out everywhere, kills reset links)
platformRouter.get('/schools/:id/admins', async (req, res) => {
  res.json((await q("SELECT id, name, username, email, active FROM users WHERE school_id=$1 AND role='admin' ORDER BY id", [Number(req.params.id)])).rows)
})
platformRouter.post('/schools/:id/admins/:userId/password', async (req, res) => {
  const sid = Number(req.params.id), uid = Number(req.params.userId)
  const { password } = req.body || {}
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) return res.status(400).json({ error: 'Password must be 8+ characters' })
  const out = await q("UPDATE users SET password_hash=$3, pw_changed_at=now() WHERE id=$1 AND school_id=$2 AND role='admin'", [uid, sid, await bcrypt.hash(password, 10)])
  if (!out.rowCount) return res.status(404).json({ error: 'Admin not found in this school' })
  await q('DELETE FROM password_resets WHERE user_id=$1', [uid])
  audit(req, 'user.password_reset_by_owner', 'user', uid, { schoolId: sid })
  res.json({ ok: true })
})

// Change plan, suspend/activate, or set the paid-until date (null = no expiry)
platformRouter.patch('/schools/:id', async (req, res) => {
  const id = Number(req.params.id)
  const { planId, status, validUntil, extendDays } = req.body || {}
  if (status !== undefined && !['active', 'suspended'].includes(status)) return res.status(400).json({ error: 'Invalid status' })
  if (planId !== undefined && !(await q('SELECT 1 FROM plans WHERE id=$1', [planId])).rows.length) return res.status(400).json({ error: 'Unknown plan' })
  if (validUntil && Number.isNaN(Date.parse(validUntil))) return res.status(400).json({ error: 'Invalid date' })
  const { rows } = await q(
    `UPDATE schools SET
       plan_id = COALESCE($2, plan_id),
       status = COALESCE($3, status),
       valid_until = CASE WHEN $6::boolean THEN $4::timestamptz
                          WHEN $5::int IS NOT NULL THEN GREATEST(COALESCE(valid_until, now()), now()) + make_interval(days => $5::int)
                          ELSE valid_until END
     WHERE id=$1 RETURNING id, slug, plan_id, status, valid_until`,
    [id, planId ?? null, status ?? null, validUntil || null, extendDays == null ? null : Number(extendDays), validUntil !== undefined],
  )
  if (!rows[0]) return res.status(404).json({ error: 'School not found' })
  audit(req, 'school.update', 'school', id, { planId, status, validUntil, extendDays })
  res.json(rows[0])
})
