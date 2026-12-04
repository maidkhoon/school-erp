import { Router } from 'express'
import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import { q, pool, tx, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'
import { cleanEmail } from './auth.js'
import { normalizePhone } from '../sms.js'
import { sheet } from './exams.js'

const keyId = () => process.env.RAZORPAY_KEY_ID
const keySecret = () => process.env.RAZORPAY_KEY_SECRET
const apiUrl = () => process.env.RAZORPAY_API_URL || 'https://api.razorpay.com/v1'
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex')
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y) }

/** Settles a parent online fee Razorpay order once (safe against double browser/webhook callbacks). */
export async function settleFeeOrder(orderId, paymentId, paise) {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const o = (await c.query('SELECT * FROM fee_razorpay_orders WHERE order_id=$1 FOR UPDATE', [orderId])).rows[0]
    const stop = async (why) => { await c.query('ROLLBACK'); return why }
    if (!o) return await stop('unknown')
    if (o.status === 'paid') return await stop('duplicate')
    if (paise != null && Number(paise) !== o.amount_paise) return await stop('mismatch')
    const n = (await c.query('UPDATE schools SET next_receipt = next_receipt + 1 WHERE id=$1 RETURNING next_receipt - 1 AS n', [o.school_id])).rows[0].n
    const fp = (await c.query(
      "INSERT INTO fee_payments (school_id,student_id,receipt_no,amount,mode,paid_on,note,received_by) VALUES ($1,$2,$3,$4,'online',$5,$6,$7) RETURNING id, receipt_no",
      [o.school_id, o.student_id, n, o.amount_paise / 100, todayIST(), `Online (${paymentId})`, o.user_id],
    )).rows[0]
    await c.query("UPDATE fee_razorpay_orders SET status='paid', payment_id=$2, fee_payment_id=$3 WHERE order_id=$1", [orderId, paymentId, fp.id])
    await c.query('COMMIT')
    await pool.query("INSERT INTO audit_log (school_id, user_id, action, entity, entity_id, detail) VALUES ($1,$2,'fee_payment.razorpay_paid','student',$3,$4)",
      [o.school_id, o.user_id, String(o.student_id), { orderId, paymentId, receipt_no: fp.receipt_no }]).catch(() => {})
    return 'paid'
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}

// ---- admin: manage parent & student logins (/api/parents) ----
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
    `SELECT u.id, u.name, u.username, u.active, u.email, u.phone,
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
  const { name, username, password, studentIds, email, phone } = req.body || {}
  if (!String(name || '').trim() || !String(username || '').trim() || String(password || '').length < 8) return res.status(400).json({ error: 'Name, username and a password of 8+ characters are required' })
  const mail = email ? cleanEmail(email) : null
  if (email && !mail) return res.status(400).json({ error: 'That email address does not look right' })
  const normPhone = phone ? normalizePhone(phone) : null
  if (phone && !normPhone) return res.status(400).json({ error: 'Phone number must be 10 digits' })
  const ids = await ownStudents(req.user.school_id, studentIds)
  if (!ids || !ids.length) return res.status(400).json({ error: 'Link at least one student of this school' })
  const c = await tx()
  try {
    const u = await c.query("INSERT INTO users (school_id, name, username, password_hash, role, email, phone) VALUES ($1,$2,$3,$4,'parent',$5,$6) RETURNING id",
      [req.user.school_id, name.trim(), username.trim(), await bcrypt.hash(String(password), 10), mail, normPhone])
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

parentAdmin.get('/student-logins', async (req, res) => {
  const { rows } = await q(
    `SELECT u.id, u.username, u.active, u.email, u.phone, s.id AS student_id, s.name AS student_name, s.admission_no FROM users u JOIN students s ON s.id=u.student_id
     WHERE u.school_id=$1 AND u.role='student' ORDER BY s.name`, [req.user.school_id])
  res.json(rows)
})

parentAdmin.post('/student-logins', async (req, res) => {
  const { username, password, studentId, email, phone } = req.body || {}
  if (!String(username || '').trim() || String(password || '').length < 8) return res.status(400).json({ error: 'Username and a password of 8+ characters are required' })
  const mail = email ? cleanEmail(email) : null
  if (email && !mail) return res.status(400).json({ error: 'That email address does not look right' })
  const normPhone = phone ? normalizePhone(phone) : null
  if (phone && !normPhone) return res.status(400).json({ error: 'Phone number must be 10 digits' })
  const st = (await q('SELECT id, name FROM students WHERE id=$1 AND school_id=$2 AND active', [Number(studentId), req.user.school_id])).rows[0]
  if (!st) return res.status(400).json({ error: 'Choose a student of this school' })
  try {
    const { rows } = await q("INSERT INTO users (school_id, name, username, password_hash, role, student_id, email, phone) VALUES ($1,$2,$3,$4,'student',$5,$6,$7) RETURNING id",
      [req.user.school_id, st.name, username.trim(), await bcrypt.hash(String(password), 10), st.id, mail, normPhone])
    audit(req, 'student_login.create', 'user', rows[0].id, { student: st.id })
    res.status(201).json({ id: rows[0].id })
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: e.constraint === 'users_student_uq' ? 'This student already has a login' : 'Username already exists' })
    throw e
  }
})

// ---- parent: view own children (/api/parent) ----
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
  res.json({ charges, payments, balance: (cents(charges) - cents(payments)) / 100, online: Boolean(keyId() && keySecret()) })
})

parentView.post('/children/:id/fees/order', async (req, res) => {
  if (!keyId() || !keySecret()) return res.status(503).json({ error: 'Online fee payment is not set up yet.' })
  const st = await child(req, res); if (!st) return
  const charges = (await q('SELECT amount::float8 AS amount FROM fee_charges WHERE student_id=$1 AND school_id=$2', [st.id, req.user.school_id])).rows
  const payments = (await q('SELECT amount::float8 AS amount FROM fee_payments WHERE student_id=$1 AND school_id=$2 AND voided_at IS NULL', [st.id, req.user.school_id])).rows
  const cents = (a) => a.reduce((t, x) => t + Math.round(x.amount * 100), 0)
  const duePaise = cents(charges) - cents(payments)
  const requested = req.body?.amount ? Math.round(Number(req.body.amount) * 100) : duePaise
  if (!(duePaise > 0) || !(requested > 0) || requested > duePaise) {
    return res.status(400).json({ error: 'Amount must be between ₹1 and the remaining due balance' })
  }
  const rz = await fetch(`${apiUrl()}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId()}:${keySecret()}`).toString('base64') },
    body: JSON.stringify({ amount: requested, currency: 'INR', receipt: `fee-${st.id}-${Date.now()}`, notes: { school_id: req.user.school_id, student_id: st.id } }),
  }).catch(() => null)
  const order = rz?.ok ? await rz.json().catch(() => null) : null
  if (!order?.id) return res.status(502).json({ error: 'Could not reach the payment service. Try again.' })
  await q('INSERT INTO fee_razorpay_orders (order_id, school_id, student_id, user_id, amount_paise) VALUES ($1,$2,$3,$4,$5)', [order.id, req.user.school_id, st.id, req.user.id, requested])
  res.status(201).json({ orderId: order.id, amount: requested, currency: 'INR', keyId: keyId() })
})

parentView.post('/children/:id/fees/verify', async (req, res) => {
  const st = await child(req, res); if (!st) return
  const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = req.body || {}
  if (!keySecret() || !oid || !pid || !sig || !same(sig, hmac(keySecret(), `${oid}|${pid}`))) return res.status(400).json({ error: 'Payment could not be verified' })
  const own = (await q('SELECT 1 FROM fee_razorpay_orders WHERE order_id=$1 AND student_id=$2', [oid, st.id])).rows.length
  if (!own) return res.status(404).json({ error: 'Unknown order' })
  const out = await settleFeeOrder(oid, pid, null)
  res.json({ ok: out === 'paid' || out === 'duplicate', status: out })
})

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

parentView.get('/children/:id/timetable', async (req, res) => {
  const st = await child(req, res); if (!st) return
  if (!st.class_id) return res.json([])
  const { rows } = await q(
    `SELECT t.id, t.day_of_week, t.period_no, t.start_time, t.end_time, t.subject, u.name AS teacher_name
     FROM timetable_slots t LEFT JOIN users u ON u.id=t.teacher_id
     WHERE t.school_id=$1 AND t.class_id=$2 ORDER BY t.day_of_week, t.period_no`,
    [req.user.school_id, st.class_id],
  )
  res.json(rows)
})

parentView.get('/children/:id/transport', async (req, res) => {
  const st = await child(req, res); if (!st) return
  const row = (await q(
    `SELECT st.route_id, st.stop_name, r.name AS route_name, r.vehicle_no, r.driver_name, r.driver_phone, r.stops, r.monthly_fee::float8 AS monthly_fee
     FROM student_transport st JOIN transport_routes r ON r.id=st.route_id
     WHERE st.student_id=$1 AND st.school_id=$2`,
    [st.id, req.user.school_id],
  )).rows[0] || null
  if (!row) return res.json({ assigned: false })
  const latest = (await q(
    'SELECT route_id, lat, lng, speed, heading, recorded_at FROM gps_pings WHERE school_id=$1 AND route_id=$2 ORDER BY id DESC LIMIT 1',
    [req.user.school_id, row.route_id],
  )).rows[0] || null
  res.json({ assigned: true, ...row, latest })
})

// ---- notices (/api/notices) ----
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
