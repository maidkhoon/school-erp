import { Router } from 'express'
import crypto from 'node:crypto'
import { q, inSchool, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex')
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y) }

// ---- Public hardware webhook (/api/integrations/biometric/punch) ----
// Authenticated via X-Device-Key header + deviceCode; locked into the device's school_id via inSchool().
export const publicIntegrations = Router()

publicIntegrations.post('/biometric/punch', async (req, res) => {
  const apiKey = req.get('x-device-key') || req.body?.apiKey || ''
  const { deviceCode, tag, timestamp } = req.body || {}
  if (!apiKey || !deviceCode || !tag) return res.status(400).json({ error: 'deviceCode, tag, and X-Device-Key are required' })

  const dev = (await q('SELECT id, school_id, key_hash, active FROM biometric_devices WHERE device_code=$1', [String(deviceCode).trim()])).rows[0]
  if (!dev || !dev.active || !same(sha(apiKey), dev.key_hash)) {
    return res.status(401).json({ error: 'Invalid or disabled device credentials' })
  }

  const date = timestamp && /^\d{4}-\d{2}-\d{2}/.test(String(timestamp)) ? String(timestamp).slice(0, 10) : todayIST()
  const cleanTag = String(tag).trim()

  await inSchool(dev.school_id, async () => {
    await q('UPDATE biometric_devices SET last_seen_at=now() WHERE id=$1', [dev.id])

    const stu = (await q(
      'SELECT id, name FROM students WHERE school_id=$1 AND active AND (rfid_tag=$2 OR admission_no=$2) LIMIT 1',
      [dev.school_id, cleanTag],
    )).rows[0]
    if (stu) {
      await q(
        `INSERT INTO attendance (student_id, date, status, source) VALUES ($1,$2,'P','biometric')
         ON CONFLICT (student_id, date) DO UPDATE SET status='P', source='biometric', marked_at=now()`,
        [stu.id, date],
      )
      return res.json({ ok: true, kind: 'student', id: stu.id, name: stu.name, date })
    }

    const stf = (await q(
      'SELECT id, name FROM staff WHERE school_id=$1 AND active AND rfid_tag=$2 LIMIT 1',
      [dev.school_id, cleanTag],
    )).rows[0]
    if (stf) {
      await q(
        `INSERT INTO staff_attendance (staff_id, date, status, source) VALUES ($1,$2,'P','biometric')
         ON CONFLICT (staff_id, date) DO UPDATE SET status='P', source='biometric'`,
        [stf.id, date],
      )
      return res.json({ ok: true, kind: 'staff', id: stf.id, name: stf.name, date })
    }

    return res.status(404).json({ error: 'No active student or staff matched this tag' })
  })
})

// ---- School Admin: manage biometric devices (/api/biometric) ----
export const biometricAdmin = Router()
biometricAdmin.use(requireAuth, requireSchool, requireRole('admin'))

biometricAdmin.get('/devices', async (req, res) => {
  const { rows } = await q('SELECT id, name, device_code, active, last_seen_at, created_at FROM biometric_devices WHERE school_id=$1 ORDER BY id DESC', [req.user.school_id])
  res.json(rows)
})

biometricAdmin.post('/devices', async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80)
  const code = String(req.body?.deviceCode || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  if (!name || code.length < 3) return res.status(400).json({ error: 'Device name and code (3+ chars) required' })
  const rawKey = `bio_${crypto.randomBytes(18).toString('hex')}`
  try {
    const { rows } = await q(
      'INSERT INTO biometric_devices (school_id, name, device_code, key_hash) VALUES ($1,$2,$3,$4) RETURNING id, name, device_code, active, created_at',
      [req.user.school_id, name, code, sha(rawKey)],
    )
    res.status(201).json({ ...rows[0], apiKey: rawKey })
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Device code already exists' })
    throw e
  }
})

biometricAdmin.delete('/devices/:id', async (req, res) => {
  const out = await q('DELETE FROM biometric_devices WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Device not found' })
  res.json({ ok: true })
})
