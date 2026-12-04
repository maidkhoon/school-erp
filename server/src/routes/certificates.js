import { Router } from 'express'
import crypto from 'node:crypto'
import { q, tx, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'

const PREFIX = { TC: 'TC', BONAFIDE: 'BON', CHARACTER: 'CHR' }

// ---- Public QR Verification (/api/verify/certificate/:qrHash) ----
// Runs outside requireSchool (on owner pool) and returns only safe verification fields.
export const publicCertVerify = Router()
publicCertVerify.get('/certificate/:qrHash', async (req, res) => {
  const hash = String(req.params.qrHash || '').trim()
  if (!/^[a-f0-9]{16,64}$/i.test(hash)) return res.status(404).json({ valid: false, error: 'Certificate not found' })
  const { rows } = await q(
    `SELECT c.type, c.serial_no, c.issued_on, c.payload_json,
            s.name AS student_name, s.admission_no, cl.name AS class_name, cl.section,
            sc.name AS school_name, sc.logo AS school_logo, sc.address AS school_address, sc.phone AS school_phone
     FROM certificates c
     JOIN students s ON s.id=c.student_id
     LEFT JOIN classes cl ON cl.id=s.class_id
     JOIN schools sc ON sc.id=c.school_id
     WHERE c.qr_hash=$1`,
    [hash],
  )
  if (!rows[0]) return res.status(404).json({ valid: false, error: 'Certificate not found' })
  res.json({ valid: true, ...rows[0] })
})

// ---- School-scoped Certificates & Batch ID Cards (/api/certificates) ----
const r = Router()
r.use(requireAuth, requireSchool, requireRole('admin', 'teacher'))
const admin = requireRole('admin')

r.get('/', async (req, res) => {
  const params = [req.user.school_id]
  let extra = ''
  if (req.query.studentId) { params.push(Number(req.query.studentId)); extra += ` AND c.student_id=$${params.length}` }
  if (req.query.type && PREFIX[req.query.type]) { params.push(req.query.type); extra += ` AND c.type=$${params.length}` }
  const { rows } = await q(
    `SELECT c.id, c.student_id, c.type, c.serial_no, c.issued_on, c.payload_json, c.qr_hash, c.created_at,
            s.name AS student_name, s.admission_no, cl.name AS class_name, cl.section
     FROM certificates c
     JOIN students s ON s.id=c.student_id
     LEFT JOIN classes cl ON cl.id=s.class_id
     WHERE c.school_id=$1${extra}
     ORDER BY c.id DESC LIMIT 200`,
    params,
  )
  res.json(rows)
})

r.post('/', admin, async (req, res) => {
  const { studentId, type, issuedOn, payload = {} } = req.body || {}
  if (!PREFIX[type]) return res.status(400).json({ error: 'Type must be TC, BONAFIDE, or CHARACTER' })
  const date = issuedOn && /^\d{4}-\d{2}-\d{2}$/.test(issuedOn) ? issuedOn : todayIST()
  const st = (await q(
    `SELECT s.*, c.name AS class_name, c.section FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=$1 AND s.school_id=$2`,
    [Number(studentId), req.user.school_id],
  )).rows[0]
  if (!st) return res.status(404).json({ error: 'Student not found' })

  const cleanPayload = {
    fatherOrGuardian: String(payload.fatherOrGuardian || st.guardian_name || '').trim().slice(0, 120),
    dob: String(payload.dob || st.dob || '').trim().slice(0, 20),
    reason: String(payload.reason || '').trim().slice(0, 200),
    conduct: String(payload.conduct || 'Good').trim().slice(0, 80),
    lastClass: String(payload.lastClass || [st.class_name, st.section].filter(Boolean).join(' ')).trim().slice(0, 60),
    remarks: String(payload.remarks || '').trim().slice(0, 250),
  }

  const c = await tx()
  try {
    const seq = (await c.query('UPDATE schools SET next_cert_no = next_cert_no + 1 WHERE id=$1 RETURNING next_cert_no - 1 AS n', [req.user.school_id])).rows[0].n
    const serial = `${PREFIX[type]}-${date.slice(0, 4)}-${String(seq).padStart(4, '0')}`
    const qrHash = crypto.randomBytes(16).toString('hex')
    const { rows } = await c.query(
      `INSERT INTO certificates (school_id, student_id, type, serial_no, issued_on, payload_json, qr_hash, issued_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING *`,
      [req.user.school_id, st.id, type, serial, date, JSON.stringify(cleanPayload), qrHash, req.user.id],
    )
    await c.query('COMMIT')
    audit(req, 'certificate.issue', 'certificate', rows[0].id, { type, serial, studentId: st.id })
    res.status(201).json(rows[0])
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
})

// Batch CR80/A4 ID card payload for students & staff
r.get('/id-cards', admin, async (req, res) => {
  const classId = req.query.classId ? Number(req.query.classId) : null
  const school = (await q('SELECT name, slug, logo, brand_color, address, phone FROM schools WHERE id=$1', [req.user.school_id])).rows[0]
  const params = [req.user.school_id]
  let where = 'WHERE s.school_id=$1 AND s.active'
  if (classId) { params.push(classId); where += ' AND s.class_id=$2' }
  const students = (await q(
    `SELECT s.id, s.admission_no, s.name, s.roll_no, s.guardian_name, s.guardian_phone, s.blood_group, s.dob, s.photo,
            c.name AS class_name, c.section
     FROM students s LEFT JOIN classes c ON c.id=s.class_id
     ${where} ORDER BY c.id, s.roll_no NULLS LAST, s.name`,
    params,
  )).rows
  const staff = (await q('SELECT id, name, designation, phone, blood_group, photo FROM staff WHERE school_id=$1 AND active ORDER BY name', [req.user.school_id])).rows
  res.json({ school, students, staff })
})

r.get('/:id', async (req, res) => {
  const { rows } = await q(
    `SELECT c.*, s.name AS student_name, s.admission_no, s.roll_no, s.guardian_name, s.dob, s.blood_group, s.photo,
            cl.name AS class_name, cl.section,
            sc.name AS school_name, sc.logo AS school_logo, sc.address AS school_address, sc.phone AS school_phone
     FROM certificates c
     JOIN students s ON s.id=c.student_id
     LEFT JOIN classes cl ON cl.id=s.class_id
     JOIN schools sc ON sc.id=c.school_id
     WHERE c.id=$1 AND c.school_id=$2`,
    [Number(req.params.id), req.user.school_id],
  )
  if (!rows[0]) return res.status(404).json({ error: 'Certificate not found' })
  res.json(rows[0])
})

export default r
