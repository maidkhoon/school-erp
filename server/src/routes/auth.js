import { Router } from 'express'
import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import { q, audit } from '../db.js'
import { sendMail } from '../mail.js'
import { sendSms, normalizePhone } from '../sms.js'
import { signToken, requireAuth, requireAdmin, requireSchool, throttle, recordFail, clearFails } from '../auth.js'

const r = Router()
const SCHOOL_ROLES = ['admin', 'teacher', 'accountant'] // parent role arrives with the portal module

const publicUser = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, school: u.school_id ? { name: u.school_name, slug: u.school_slug, logo: u.logo ?? null, brandColor: u.brand_color ?? null, address: u.school_address ?? null, phone: u.school_phone ?? null } : null })

// school = school code (slug). Leave it empty for the platform owner login.
r.post('/login', async (req, res) => {
  const { school = '', username = '', password = '' } = req.body || {}
  const slug = String(school).trim().toLowerCase()
  const key = `${slug}|${String(username).toLowerCase()}|${req.ip}`
  if (throttle(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' })
  const { rows } = await q(
    `SELECT u.*, s.name AS school_name, s.slug AS school_slug, s.logo, s.brand_color, s.address AS school_address, s.phone AS school_phone FROM users u LEFT JOIN schools s ON s.id=u.school_id
     WHERE lower(u.username)=lower($1) AND (($2 = '' AND u.school_id IS NULL) OR s.slug = $2)`,
    [username, slug],
  )
  const u = rows[0]
  const ok = u && u.active && (await bcrypt.compare(String(password), u.password_hash))
  if (!ok) {
    recordFail(key)
    return res.status(401).json({ error: 'Wrong school code, username or password' })
  }
  clearFails(key)
  res.json({ token: signToken(u), user: publicUser(u) })
})

// ---- password reset by email. Same answer whether or not the account exists, so it cannot be used to find usernames. ----
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const cleanEmail = (v) => { const e = String(v ?? '').trim().toLowerCase(); return e.length <= 254 && EMAIL.test(e) ? e : null }

r.post('/forgot', async (req, res) => {
  const { school = '', username = '' } = req.body || {}
  const slug = String(school).trim().toLowerCase()
  const key = `forgot|${req.ip}`
  if (throttle(key)) return res.status(429).json({ error: 'Too many requests. Try again in 15 minutes.' })
  recordFail(key) // every request counts
  const reply = () => res.json({ ok: true, message: 'If that account has an email address on file, a reset link has been sent. It works for one hour.' })
  const { rows } = await q(
    `SELECT u.id, u.email, u.name FROM users u LEFT JOIN schools s ON s.id=u.school_id
     WHERE lower(u.username)=lower($1) AND (($2 = '' AND u.school_id IS NULL) OR s.slug = $2) AND u.active AND u.email IS NOT NULL`, [String(username), slug])
  const u = rows[0]
  if (!u) return reply()
  const token = crypto.randomBytes(32).toString('base64url')
  await q('DELETE FROM password_resets WHERE user_id=$1', [u.id])
  await q("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1,$2, now() + interval '1 hour')", [sha(token), u.id])
  const link = `${process.env.APP_URL || 'http://localhost:5173'}/reset?token=${token}`
  // not awaited: a slow mail server must not make "account exists" visible through response time
  sendMail({ to: u.email, subject: 'Reset your FTAS School ERP password', text: `Hello ${u.name},\n\nOpen this link to choose a new password (valid for one hour):\n${link}\n\nIf you did not ask for this, ignore this email; your password stays the same.` })
    .catch((e) => console.error('reset email failed:', e.message))
  reply()
})

r.post('/reset', async (req, res) => {
  const { token = '', password = '' } = req.body || {}
  if (String(password).length < 8) return res.status(400).json({ error: 'Password must be 8+ characters' })
  // one atomic claim: valid, unused and unexpired, so a link works exactly once
  const claim = await q('UPDATE password_resets SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING user_id', [sha(String(token))])
  if (!claim.rows[0]) return res.status(400).json({ error: 'This reset link is invalid or has expired. Ask for a new one.' })
  const uid = claim.rows[0].user_id
  await q('UPDATE users SET password_hash=$2, pw_changed_at=now() WHERE id=$1 AND active', [uid, await bcrypt.hash(String(password), 10)])
  await q("INSERT INTO audit_log (school_id,user_id,action,entity,entity_id,ip) SELECT school_id,id,'user.password_reset_email','user',id::text,$2 FROM users WHERE id=$1", [uid, req.ip])
  res.json({ ok: true })
})

// ---- Phone + OTP login ----
r.post('/otp/request', async (req, res) => {
  const { school = '', phone = '' } = req.body || {}
  const slug = String(school).trim().toLowerCase()
  const norm = normalizePhone(phone)
  if (!norm) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number' })
  const key = `otp|${norm}|${req.ip}`
  if (throttle(key)) return res.status(429).json({ error: 'Too many OTP requests. Try again in 15 minutes.' })
  recordFail(key)
  const { rows } = await q(
    `SELECT u.id, u.name, u.phone FROM users u LEFT JOIN schools s ON s.id=u.school_id
     WHERE u.phone=$1 AND (($2 = '' AND u.school_id IS NULL) OR s.slug = $2) AND u.active LIMIT 1`,
    [norm, slug],
  )
  const u = rows[0]
  if (u) {
    const code = String(crypto.randomInt(100000, 1000000))
    await q('DELETE FROM otp_codes WHERE user_id=$1 AND used_at IS NULL', [u.id])
    await q("INSERT INTO otp_codes (user_id, code_hash, expires_at) VALUES ($1,$2, now() + interval '10 minutes')", [u.id, sha(code)])
    await sendSms({ to: norm, type: 'otp', message: `Your FTAS School ERP login OTP is ${code}. Valid for 10 minutes.` }).catch((e) => console.error('OTP sms failed:', e.message))
    if (process.env.EXPOSE_DEV_OTP === 'true') return res.json({ ok: true, message: 'OTP sent if the mobile number is registered.', devCode: code })
  }
  res.json({ ok: true, message: 'If that mobile number is registered, a 6-digit OTP has been sent.' })
})

r.post('/otp/verify', async (req, res) => {
  const { school = '', phone = '', code = '' } = req.body || {}
  const slug = String(school).trim().toLowerCase()
  const norm = normalizePhone(phone)
  const cleanCode = String(code || '').trim()
  if (!norm || !/^\d{6}$/.test(cleanCode)) return res.status(400).json({ error: 'Enter your mobile number and 6-digit OTP' })
  const key = `otp_v|${norm}|${req.ip}`
  if (throttle(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' })
  const { rows } = await q(
    `SELECT u.*, s.name AS school_name, s.slug AS school_slug, s.logo, s.brand_color, s.address AS school_address, s.phone AS school_phone
     FROM users u LEFT JOIN schools s ON s.id=u.school_id
     WHERE u.phone=$1 AND (($2 = '' AND u.school_id IS NULL) OR s.slug = $2) AND u.active LIMIT 1`,
    [norm, slug],
  )
  const u = rows[0]
  if (!u) { recordFail(key); return res.status(401).json({ error: 'Invalid mobile number or OTP' }) }
  const otp = (await q('SELECT id, code_hash, attempts FROM otp_codes WHERE user_id=$1 AND used_at IS NULL AND expires_at>now() ORDER BY id DESC LIMIT 1', [u.id])).rows[0]
  if (!otp || otp.attempts >= 5 || otp.code_hash !== sha(cleanCode)) {
    if (otp) await q('UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1', [otp.id])
    recordFail(key)
    return res.status(401).json({ error: 'Invalid or expired OTP' })
  }
  await q('UPDATE otp_codes SET used_at=now() WHERE id=$1', [otp.id])
  clearFails(key)
  res.json({ token: signToken(u), user: publicUser(u) })
})

r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }))

r.post('/push-token', requireAuth, requireSchool, async (req, res) => {
  const token = String(req.body?.token || '').trim()
  const platform = req.body?.platform ? String(req.body.platform).trim().slice(0, 20) : null
  if (!token || token.length > 255) return res.status(400).json({ error: 'Valid push token required' })
  await q(
    `INSERT INTO user_push_tokens (school_id, user_id, expo_token, platform, updated_at)
     VALUES ($1,$2,$3,$4,now())
     ON CONFLICT (user_id, expo_token) DO UPDATE SET platform=EXCLUDED.platform, updated_at=now()`,
    [req.user.school_id, req.user.id, token, platform],
  )
  res.json({ ok: true })
})

r.delete('/push-token', requireAuth, requireSchool, async (req, res) => {
  const token = String(req.body?.token || '').trim()
  if (token) await q('DELETE FROM user_push_tokens WHERE user_id=$1 AND school_id=$2 AND expo_token=$3', [req.user.id, req.user.school_id, token])
  res.json({ ok: true })
})

// ---- user management (school admin; only users of the same school) ----
r.get('/users', requireAuth, requireSchool, requireAdmin, async (req, res) => {
  const { rows } = await q(`
    SELECT u.id, u.name, u.username, u.role, u.active, u.email, u.phone,
           COALESCE(array_agg(tc.class_id) FILTER (WHERE tc.class_id IS NOT NULL), '{}') AS class_ids
    FROM users u LEFT JOIN teacher_classes tc ON tc.user_id = u.id
    WHERE u.school_id=$1
    GROUP BY u.id ORDER BY u.role, u.name`, [req.user.school_id])
  res.json(rows)
})

// Assign classes, but only classes that belong to this school
async function setClasses(userId, schoolId, classIds) {
  await q('DELETE FROM teacher_classes WHERE user_id=$1', [userId])
  await q('INSERT INTO teacher_classes SELECT $1, id FROM classes WHERE school_id=$2 AND id = ANY($3::int[]) ON CONFLICT DO NOTHING', [userId, schoolId, classIds.map(Number)])
}

r.post('/users', requireAuth, requireSchool, requireAdmin, async (req, res) => {
  const { name, username, password, role = 'teacher', classIds = [], email, phone } = req.body || {}
  if (!name || !username || !password || String(password).length < 8) return res.status(400).json({ error: 'Name, username and a password of 8+ characters are required' })
  if (!SCHOOL_ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' })
  const mail = email ? cleanEmail(email) : null
  if (email && !mail) return res.status(400).json({ error: 'That email address does not look right' })
  const normPhone = phone ? normalizePhone(phone) : null
  if (phone && !normPhone) return res.status(400).json({ error: 'Phone number must be 10 digits' })
  try {
    const hash = await bcrypt.hash(String(password), 10)
    const { rows } = await q('INSERT INTO users (school_id, name, username, password_hash, role, email, phone) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [req.user.school_id, name.trim(), username.trim(), hash, role, mail, normPhone])
    if (classIds.length) await setClasses(rows[0].id, req.user.school_id, classIds)
    audit(req, 'user.create', 'user', rows[0].id, { username: username.trim(), role })
    res.status(201).json({ id: rows[0].id })
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Username already exists' })
    throw e
  }
})

r.put('/users/:id', requireAuth, requireSchool, requireAdmin, async (req, res) => {
  const id = Number(req.params.id)
  const { rows: found } = await q('SELECT id FROM users WHERE id=$1 AND school_id=$2', [id, req.user.school_id])
  if (!found[0]) return res.status(404).json({ error: 'User not found' })
  const { name, active, password, classIds, email, phone } = req.body || {}
  if (email !== undefined) {
    const mail = email ? cleanEmail(email) : null
    if (email && !mail) return res.status(400).json({ error: 'That email address does not look right' })
    await q('UPDATE users SET email=$1 WHERE id=$2', [mail, id])
  }
  if (phone !== undefined) {
    const normPhone = phone ? normalizePhone(phone) : null
    if (phone && !normPhone) return res.status(400).json({ error: 'Phone number must be 10 digits' })
    await q('UPDATE users SET phone=$1 WHERE id=$2', [normPhone, id])
  }
  if (name !== undefined) await q('UPDATE users SET name=$1 WHERE id=$2', [name, id])
  if (active !== undefined) {
    if (id === req.user.id && !active) return res.status(400).json({ error: 'You cannot disable your own account' })
    await q('UPDATE users SET active=$1 WHERE id=$2', [!!active, id])
    audit(req, active ? 'user.enable' : 'user.disable', 'user', id)
  }
  if (password) {
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be 8+ characters' })
    await q('UPDATE users SET password_hash=$1, pw_changed_at=now() WHERE id=$2', [await bcrypt.hash(String(password), 10), id])
    audit(req, 'user.password_reset', 'user', id)
  }
  if (Array.isArray(classIds)) await setClasses(id, req.user.school_id, classIds)
  res.json({ ok: true })
})

// ---- school branding (admin): logo, colour, address, phone. Only the fields sent are changed. ----
const chan = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => chan(parseInt(hex.slice(i, i + 2), 16) / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
r.put('/branding', requireAuth, requireSchool, requireAdmin, async (req, res) => {
  const { brandColor, address, phone, logo } = req.body || {}
  const sets = [], vals = []
  const set = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length}`) }
  if (brandColor !== undefined) {
    if (brandColor !== null && !/^#[0-9a-f]{6}$/i.test(brandColor)) return res.status(400).json({ error: 'Colour must look like #0f2742' })
    if (brandColor && lum(brandColor) > 0.3) return res.status(400).json({ error: 'Pick a darker colour so white text stays readable' })
    set('brand_color', brandColor)
  }
  if (address !== undefined) {
    if (address !== null && String(address).length > 200) return res.status(400).json({ error: 'Address is too long (max 200)' })
    set('address', address ? String(address).trim() : null)
  }
  if (phone !== undefined) {
    if (phone !== null && String(phone).length > 40) return res.status(400).json({ error: 'Phone is too long (max 40)' })
    set('phone', phone ? String(phone).trim() : null)
  }
  if (logo !== undefined) {
    if (logo !== null && (typeof logo !== 'string' || logo.length > 150000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo))) {
      return res.status(400).json({ error: 'Logo must be a PNG, JPEG or WebP image under about 100 KB' })
    }
    set('logo', logo)
  }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to change' })
  vals.push(req.user.school_id)
  await q(`UPDATE schools SET ${sets.join(', ')} WHERE id=$${vals.length}`, vals)
  audit(req, 'school.branding', 'school', req.user.school_id, { fields: sets.length })
  res.json({ ok: true })
})

export default r
