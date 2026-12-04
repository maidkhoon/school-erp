import { Router } from 'express'
import { q, audit } from '../db.js'
import { requireAuth, requireAdmin, requireSchool, notParent, canAccessClass } from '../auth.js'

const r = Router()
r.use(requireAuth, requireSchool, notParent)

// Plan limit: returns the plan's max if the school cannot add another active student, else null
async function atStudentLimit(schoolId) {
  const { rows } = await q(
    `SELECT p.max_students, (SELECT count(*) FROM students WHERE school_id=$1 AND active)::int AS used
     FROM schools s JOIN plans p ON p.id=s.plan_id WHERE s.id=$1`, [schoolId])
  return rows[0].max_students !== null && rows[0].used >= rows[0].max_students ? rows[0].max_students : null
}
const limitMsg = (max) => `Your plan allows ${max} students. Contact support to upgrade.`

// A class id from the client must belong to this school (or be empty)
async function ownClass(schoolId, classId) {
  if (!classId) return true
  const { rows } = await q('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [classId, schoolId])
  return rows.length > 0
}

// ---- classes ----
r.get('/classes', async (req, res) => {
  const count = '(SELECT count(*) FROM students s WHERE s.class_id=c.id AND s.active)::int AS students'
  const { rows } = req.user.role === 'admin'
    ? await q(`SELECT c.*, ${count} FROM classes c WHERE c.school_id=$1 ORDER BY c.id`, [req.user.school_id])
    : await q(`SELECT c.*, ${count} FROM classes c JOIN teacher_classes t ON t.class_id=c.id WHERE t.user_id=$1 AND c.school_id=$2 ORDER BY c.id`, [req.user.id, req.user.school_id])
  res.json(rows)
})

r.post('/classes', requireAdmin, async (req, res) => {
  const { name, section = '' } = req.body || {}
  if (!name?.trim()) return res.status(400).json({ error: 'Class name required' })
  try {
    const { rows } = await q('INSERT INTO classes (school_id, name, section) VALUES ($1,$2,$3) RETURNING *', [req.user.school_id, name.trim(), section.trim()])
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'That class/section already exists' })
    throw e
  }
})

// ---- students ----
r.get('/students', async (req, res) => {
  const classId = req.query.classId ? Number(req.query.classId) : null
  if (req.user.role !== 'admin') {
    if (!classId || !(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  }
  const params = [req.user.school_id]
  let where = 'WHERE s.school_id=$1 AND s.active'
  if (classId) { params.push(classId); where += ` AND s.class_id=$${params.length}` }
  const { rows } = await q(
    `SELECT s.*, c.name AS class_name, c.section FROM students s LEFT JOIN classes c ON c.id=s.class_id ${where} ORDER BY c.id, s.roll_no NULLS LAST, s.name`,
    params,
  )
  res.json(rows)
})

const validPhoto = (p) => (p === null || p === undefined || p === '' ? null : (typeof p === 'string' && p.length <= 150000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(p) ? p : false))

const clean = (b) => ({
  admission_no: String(b.admission_no || '').trim(),
  name: String(b.name || '').trim(),
  class_id: b.class_id ? Number(b.class_id) : null,
  roll_no: b.roll_no ? Number(b.roll_no) : null,
  guardian_name: b.guardian_name?.trim() || null,
  guardian_phone: b.guardian_phone ? String(b.guardian_phone).replace(/[^\d+]/g, '') : null,
  blood_group: b.blood_group ? String(b.blood_group).trim().slice(0, 10) : null,
  dob: b.dob && /^\d{4}-\d{2}-\d{2}$/.test(String(b.dob)) ? String(b.dob) : null,
  rfid_tag: b.rfid_tag ? String(b.rfid_tag).trim().slice(0, 64) : null,
  photo: validPhoto(b.photo),
})

r.post('/students', requireAdmin, async (req, res) => {
  const s = clean(req.body || {})
  if (!s.admission_no || !s.name) return res.status(400).json({ error: 'Admission no. and name are required' })
  if (s.photo === false) return res.status(400).json({ error: 'Photo must be a PNG, JPEG or WebP image under 100 KB' })
  if (!(await ownClass(req.user.school_id, s.class_id))) return res.status(400).json({ error: 'Unknown class' })
  const max = await atStudentLimit(req.user.school_id)
  if (max !== null) return res.status(402).json({ error: limitMsg(max) })
  try {
    const { rows } = await q(
      'INSERT INTO students (school_id,admission_no,name,class_id,roll_no,guardian_name,guardian_phone,blood_group,dob,rfid_tag,photo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
      [req.user.school_id, s.admission_no, s.name, s.class_id, s.roll_no, s.guardian_name, s.guardian_phone, s.blood_group, s.dob, s.rfid_tag, s.photo],
    )
    audit(req, 'student.create', 'student', rows[0].id, { admission_no: s.admission_no })
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: e.constraint?.includes('rfid') ? 'RFID tag already assigned' : 'Admission number already exists' })
    throw e
  }
})

r.put('/students/:id', requireAdmin, async (req, res) => {
  const s = clean(req.body || {})
  if (!s.admission_no || !s.name) return res.status(400).json({ error: 'Admission no. and name are required' })
  if (s.photo === false) return res.status(400).json({ error: 'Photo must be a PNG, JPEG or WebP image under 100 KB' })
  if (!(await ownClass(req.user.school_id, s.class_id))) return res.status(400).json({ error: 'Unknown class' })
  try {
    const out = await q('UPDATE students SET admission_no=$1,name=$2,class_id=$3,roll_no=$4,guardian_name=$5,guardian_phone=$6,blood_group=$7,dob=$8,rfid_tag=$9,photo=COALESCE($10, photo) WHERE id=$11 AND school_id=$12',
      [s.admission_no, s.name, s.class_id, s.roll_no, s.guardian_name, s.guardian_phone, s.blood_group, s.dob, s.rfid_tag, req.body?.photo === null ? null : s.photo, Number(req.params.id), req.user.school_id])
    if (req.body?.photo === null) await q('UPDATE students SET photo=NULL WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
    if (!out.rowCount) return res.status(404).json({ error: 'Student not found' })
    audit(req, 'student.update', 'student', req.params.id)
    res.json({ ok: true })
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: e.constraint?.includes('rfid') ? 'RFID tag already assigned' : 'Admission number already exists' })
    throw e
  }
})

// Soft delete keeps attendance history
r.delete('/students/:id', requireAdmin, async (req, res) => {
  const out = await q('UPDATE students SET active=FALSE WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Student not found' })
  audit(req, 'student.remove', 'student', req.params.id)
  res.json({ ok: true })
})

// Bulk import: [{admission_no,name,class,section,roll_no,guardian_name,guardian_phone}]
r.post('/students/import', requireAdmin, async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : []
  const sid = req.user.school_id
  let added = 0, updated = 0
  const errors = []
  for (const [i, raw] of rows.entries()) {
    try {
      let class_id = null
      if (raw.class) {
        const c = await q(
          `INSERT INTO classes (school_id, name, section) VALUES ($1,$2,$3) ON CONFLICT (school_id, name, section) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
          [sid, String(raw.class).trim(), String(raw.section || '').trim()],
        )
        class_id = c.rows[0].id
      }
      const s = clean({ ...raw, class_id })
      if (!s.admission_no || !s.name) { errors.push(`Row ${i + 1}: admission_no and name required`); continue }
      const active = await q('SELECT 1 FROM students WHERE school_id=$1 AND admission_no=$2 AND active', [sid, s.admission_no])
      if (!active.rows.length) {
        const max = await atStudentLimit(sid)
        if (max !== null) { errors.push(`Row ${i + 1}: ${limitMsg(max)}`); break }
      }
      const { rows: out } = await q(
        `INSERT INTO students (school_id,admission_no,name,class_id,roll_no,guardian_name,guardian_phone) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (school_id, admission_no) DO UPDATE SET name=EXCLUDED.name, class_id=EXCLUDED.class_id, roll_no=EXCLUDED.roll_no,
           guardian_name=EXCLUDED.guardian_name, guardian_phone=EXCLUDED.guardian_phone, active=TRUE
         RETURNING (xmax = 0) AS inserted`,
        [sid, s.admission_no, s.name, s.class_id, s.roll_no, s.guardian_name, s.guardian_phone],
      )
      out[0].inserted ? added++ : updated++
    } catch (e) {
      errors.push(`Row ${i + 1}: ${e.message}`)
    }
  }
  audit(req, 'student.import', 'student', null, { added, updated, errors: errors.length })
  res.json({ added, updated, errors })
})

export default r
