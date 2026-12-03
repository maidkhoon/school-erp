import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { q, tx, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'
import { sheet } from './exams.js'

// Parent portal. No OTP: the school admin creates each parent login and links it to the child/children.
// A parent can only ever read the students linked to their own login. Everything is read-only.

// ---- admin: manage parent logins (/api/parents) ----
export const parentAdmin = Router()
parentAdmin.use(requireAuth, requireSchool, requireRole('admin'))

parentAdmin.get('/students', async (req, res) => {
  const term = `%${String(req.query.search || '').trim()}%`
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, s.guardian_name, c.name AS class_name, c.section FROM students s LEFT JOIN classes c ON c.id=s.class_id
     WHERE s.school_id=$1 AND s.active AND (s.name ILIKE $2 OR s.admission_no ILIKE $2) ORDER BY s.name LIMIT 20`, [req.user.school_id, term])
  res.json(rows)
})

parentAdmin.get('/', async (req, res) => {
  const { rows } = await q(
    `SELECT u.id, u.name, u.username, u.active,
            COALESCE(json_agg(json_build_object('id', s.id, 'name', s.name, 'admission_no', s.admission_no) ORDER BY s.name) FILTER (WHERE s.id IS NOT NULL), '[]') AS students
     FROM users u LEFT JOIN parent_students ps ON ps.user_id=u.id LEFT JOIN students s ON s.id=ps.student_id
     WHERE u.school_id=$1 AND u.role='parent' GROUP BY u.id ORDER BY u.name`, [req.user.school_id])
  res.json(rows)
})

const ownStudents = async (schoolId, ids) => {
  const clean = [...new Set((ids || []).map(Number))]
  const { rows } = await q('SELECT id FROM students WHERE school_id=$1 AND id = ANY($2::int[])', [schoolId, clean])
  return rows.length === clean.length ? clean : null
}

parentAdmin.post('/', async (req, res) => {
  const { name, username, password, studentIds } = req.body || {}
  if (!String(name || '').trim() || !String(username || '').trim() || String(password || '').length < 8) return res.status(400).json({ error: 'Name, username and a password of 8+ characters are required' })
  const ids = await ownStudents(req.user.school_id, studentIds)
  if (!ids || !ids.length) return res.status(400).json({ error: 'Link at least one student of this school' })
  const c = await tx()
  try {
    const u = await c.query("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,$2,$3,$4,'parent') RETURNING id",
      [req.user.school_id, name.trim(), username.trim(), await bcrypt.hash(String(password), 10)])
    for (const sid of ids) await c.query('INSERT INTO parent_students VALUES ($1,$2)', [u.rows[0].id, sid])
    await c.query('COMMIT')
    audit(req, 'parent.create', 'user', u.rows[0].id, { username: username.trim(), students: ids.length })
    res.status(201).json({ id: u.rows[0].id })
  } catch (e) {
    await c.query('ROLLBACK')
    if (e.code === '23505') return res.status(409).json({ error: 'Username already exists' })
    throw e
  } finally { c.release() }
})

// Replace the students linked to a parent login
parentAdmin.put('/:id/students', async (req, res) => {
  const id = Number(req.params.id)
  const p = await q("SELECT 1 FROM users WHERE id=$1 AND school_id=$2 AND role='parent'", [id, req.user.school_id])
  if (!p.rows.length) return res.status(404).json({ error: 'Parent login not found' })
  const ids = await ownStudents(req.user.school_id, req.body?.studentIds)
  if (!ids || !ids.length) return res.status(400).json({ error: 'Link at least one student of this school' })
  await q('DELETE FROM parent_students WHERE user_id=$1', [id])
  await q('INSERT INTO parent_students SELECT $1, unnest($2::int[])', [id, ids])
  audit(req, 'parent.relink', 'user', id, { students: ids.length })
  res.json({ ok: true })
})
// Password reset and enable/disable use the shared PUT /api/auth/users/:id (works for parents too).

// Student logins: one per student. A student can only use the private chat (see routes/chat.js).
parentAdmin.get('/student-logins', async (req, res) => {
  const { rows } = await q(
    `SELECT u.id, u.username, u.active, s.id AS student_id, s.name AS student_name, s.admission_no FROM users u JOIN students s ON s.id=u.student_id
     WHERE u.school_id=$1 AND u.role='student' ORDER BY s.name`, [req.user.school_id])
  res.json(rows)
})

parentAdmin.post('/student-logins', async (req, res) => {
  const { username, password, studentId } = req.body || {}
  if (!String(username || '').trim() || String(password || '').length < 8) return res.status(400).json({ error: 'Username and a password of 8+ characters are required' })
  const st = (await q('SELECT id, name FROM students WHERE id=$1 AND school_id=$2 AND active', [Number(studentId), req.user.school_id])).rows[0]
  if (!st) return res.status(400).json({ error: 'Choose a student of this school' })
  try {
    const { rows } = await q("INSERT INTO users (school_id, name, username, password_hash, role, student_id) VALUES ($1,$2,$3,$4,'student',$5) RETURNING id",
      [req.user.school_id, st.name, username.trim(), await bcrypt.hash(String(password), 10), st.id])
    audit(req, 'student_login.create', 'user', rows[0].id, { student: st.id })
    res.status(201).json({ id: rows[0].id })
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: e.constraint === 'users_student_uq' ? 'This student already has a login' : 'Username already exists' })
    throw e
  }
})

// ---- parent: read-only view of own children (/api/parent) ----
export const parentView = Router()
parentView.use(requireAuth, requireSchool, requireRole('parent'))

async function child(req, res) {
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, s.roll_no, s.class_id, c.name AS class_name, c.section
     FROM parent_students ps JOIN students s ON s.id=ps.student_id LEFT JOIN classes c ON c.id=s.class_id
     WHERE ps.user_id=$1 AND s.id=$2 AND s.school_id=$3 AND s.active`, [req.user.id, Number(req.params.id), req.user.school_id])
  if (!rows[0]) { res.status(404).json({ error: 'Student not found' }); return null }
  return rows[0]
}

parentView.get('/children', async (req, res) => {
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, s.roll_no, c.name AS class_name, c.section
     FROM parent_students ps JOIN students s ON s.id=ps.student_id LEFT JOIN classes c ON c.id=s.class_id
     WHERE ps.user_id=$1 AND s.school_id=$2 AND s.active ORDER BY s.name`, [req.user.id, req.user.school_id])
  res.json(rows)
})

parentView.get('/children/:id/attendance', async (req, res) => {
  const st = await child(req, res); if (!st) return
  const month = req.query.month || todayIST().slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'month must be YYYY-MM' })
  const { rows } = await q(
    `SELECT date, status FROM attendance WHERE student_id=$1 AND date >= $2::date AND date < ($2::date + interval '1 month') ORDER BY date`, [st.id, `${month}-01`])
  const n = (s) => rows.filter((r) => r.status === s).length
  const marked = rows.length
  res.json({ month, days: rows, present: n('P'), absent: n('A'), leave: n('L'), marked, percent: marked ? Math.round((n('P') / marked) * 1000) / 10 : null })
})

parentView.get('/children/:id/fees', async (req, res) => {
  const st = await child(req, res); if (!st) return
  const charges = (await q('SELECT id, label, amount::float8 AS amount, due_date FROM fee_charges WHERE student_id=$1 AND school_id=$2 ORDER BY created_at, id', [st.id, req.user.school_id])).rows
  const payments = (await q('SELECT id, receipt_no, amount::float8 AS amount, mode, paid_on FROM fee_payments WHERE student_id=$1 AND school_id=$2 AND voided_at IS NULL ORDER BY paid_on, id', [st.id, req.user.school_id])).rows
  const cents = (a) => a.reduce((t, x) => t + Math.round(x.amount * 100), 0)
  res.json({ charges, payments, balance: (cents(charges) - cents(payments)) / 100 })
})

// Only published exams are visible to parents
parentView.get('/children/:id/results', async (req, res) => {
  const st = await child(req, res); if (!st) return
  const out = []
  if (st.class_id) {
    const exams = (await q('SELECT id, name FROM exams WHERE school_id=$1 AND published ORDER BY id DESC', [req.user.school_id])).rows
    for (const exam of exams) {
      const data = await sheet(req.user.school_id, exam.id, st.class_id)
      const card = data.rows.find((x) => x.id === st.id)
      if (data.subjects.length && card) out.push({ exam, subjects: data.subjects, maxTotal: data.maxTotal, classSize: data.rows.length, card })
    }
  }
  res.json(out)
})

// ---- notices (/api/notices): admin posts, everyone in the school reads what is addressed to them ----
export const notices = Router()
notices.use(requireAuth, requireSchool)

notices.get('/', async (req, res) => {
  const base = 'SELECT n.id, n.title, n.body, n.created_at, n.class_id, c.name AS class_name, c.section FROM notices n LEFT JOIN classes c ON c.id=n.class_id WHERE n.school_id=$1'
  const { rows } = req.user.role === 'student'
    ? await q(`${base} AND (n.class_id IS NULL OR n.class_id = (SELECT s.class_id FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=$2)) ORDER BY n.created_at DESC LIMIT 50`, [req.user.school_id, req.user.id])
    : req.user.role === 'parent'
    ? await q(`${base} AND (n.class_id IS NULL OR n.class_id IN (SELECT s.class_id FROM parent_students ps JOIN students s ON s.id=ps.student_id WHERE ps.user_id=$2 AND s.class_id IS NOT NULL)) ORDER BY n.created_at DESC LIMIT 50`, [req.user.school_id, req.user.id])
    : req.user.role === 'teacher'
    ? await q(`${base} AND (n.class_id IS NULL OR n.class_id IN (SELECT tc.class_id FROM teacher_classes tc WHERE tc.user_id=$2)) ORDER BY n.created_at DESC LIMIT 50`, [req.user.school_id, req.user.id])
    : await q(`${base} ORDER BY n.created_at DESC LIMIT 50`, [req.user.school_id])
  res.json(rows)
})

notices.post('/', requireRole('admin'), async (req, res) => {
  const { title, body, classId } = req.body || {}
  if (!String(title || '').trim() || !String(body || '').trim()) return res.status(400).json({ error: 'Title and message are required' })
  if (classId) {
    const own = await q('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [Number(classId), req.user.school_id])
    if (!own.rows.length) return res.status(400).json({ error: 'Unknown class' })
  }
  const { rows } = await q('INSERT INTO notices (school_id, class_id, title, body, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [req.user.school_id, classId ? Number(classId) : null, title.trim(), body.trim(), req.user.id])
  audit(req, 'notice.create', 'notice', rows[0].id, { title: title.trim() })
  res.status(201).json({ id: rows[0].id })
})

notices.delete('/:id', requireRole('admin'), async (req, res) => {
  const out = await q('DELETE FROM notices WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Notice not found' })
  audit(req, 'notice.delete', 'notice', req.params.id)
  res.json({ ok: true })
})
