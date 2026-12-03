import { Router } from 'express'
import { q, tx, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'

// Fees & accounts. Ledger model: balance = sum(charges) - sum(non-voided payments).
// Only admin and accountant touch money; teachers never reach these routes.
const r = Router()
r.use(requireAuth, requireSchool, requireRole('admin', 'accountant'))

const MODES = ['cash', 'upi', 'cheque', 'bank', 'online']
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')
const money = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN }

// All classes of the school (the shared /classes route only lists a teacher's own classes)
r.get('/classes', async (req, res) => {
  res.json((await q('SELECT id, name, section FROM classes WHERE school_id=$1 ORDER BY id', [req.user.school_id])).rows)
})

// ---- fee heads ----
r.get('/heads', async (req, res) => {
  res.json((await q('SELECT id, name, active FROM fee_heads WHERE school_id=$1 ORDER BY id', [req.user.school_id])).rows)
})
r.post('/heads', async (req, res) => {
  const name = String(req.body?.name || '').trim()
  if (!name) return res.status(400).json({ error: 'Fee head name required' })
  try {
    const { rows } = await q('INSERT INTO fee_heads (school_id, name) VALUES ($1,$2) RETURNING id, name, active', [req.user.school_id, name])
    audit(req, 'fee_head.create', 'fee_head', rows[0].id, { name })
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'That fee head already exists' })
    throw e
  }
})
r.put('/heads/:id', async (req, res) => {
  const out = await q('UPDATE fee_heads SET active=$1 WHERE id=$2 AND school_id=$3', [!!req.body?.active, Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Fee head not found' })
  res.json({ ok: true })
})

// ---- fee structure: amount per head for a class ----
r.get('/structure', async (req, res) => {
  const classId = Number(req.query.classId)
  const { rows } = await q(
    `SELECT fs.head_id, h.name, fs.amount::float8 AS amount FROM fee_structure fs JOIN fee_heads h ON h.id=fs.head_id
     WHERE fs.school_id=$1 AND fs.class_id=$2 ORDER BY h.id`, [req.user.school_id, classId])
  res.json(rows)
})
// Replaces the class's structure. items: [{headId, amount}]
r.put('/structure', async (req, res) => {
  const { classId, items } = req.body || {}
  if (!Array.isArray(items)) return res.status(400).json({ error: 'items required' })
  const own = await q('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [Number(classId), req.user.school_id])
  if (!own.rows.length) return res.status(400).json({ error: 'Unknown class' })
  const clean = items.map((i) => ({ headId: Number(i.headId), amount: money(i.amount) }))
  if (clean.some((i) => !(i.amount >= 0))) return res.status(400).json({ error: 'Amounts must be 0 or more' })
  const heads = await q('SELECT id FROM fee_heads WHERE school_id=$1 AND id = ANY($2::int[])', [req.user.school_id, clean.map((i) => i.headId)])
  if (heads.rows.length !== new Set(clean.map((i) => i.headId)).size) return res.status(400).json({ error: 'Unknown fee head' })
  const c = await tx()
  try {
    await c.query('DELETE FROM fee_structure WHERE class_id=$1 AND school_id=$2', [Number(classId), req.user.school_id])
    for (const i of clean) await c.query('INSERT INTO fee_structure (school_id,class_id,head_id,amount) VALUES ($1,$2,$3,$4)', [req.user.school_id, Number(classId), i.headId, i.amount])
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  audit(req, 'fee_structure.save', 'class', classId, { items: clean.length })
  res.json({ ok: true })
})

// ---- charges ----
// Create a charge for every active student of a class from its structure. Safe to repeat: no double charging.
r.post('/charges/generate', async (req, res) => {
  const { classId, period, dueDate, headIds } = req.body || {}
  const label = String(period || '').trim()
  if (!label || label.length > 20) return res.status(400).json({ error: 'Period required (e.g. 2026-04), max 20 characters' })
  if (dueDate && !isDate(dueDate)) return res.status(400).json({ error: 'Invalid due date' })
  const own = await q('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [Number(classId), req.user.school_id])
  if (!own.rows.length) return res.status(400).json({ error: 'Unknown class' })
  const out = await q(
    `INSERT INTO fee_charges (school_id, student_id, head_id, label, period, amount, due_date, created_by)
     SELECT $1, s.id, h.id, h.name || ' - ' || $3, $3, fs.amount, $4, $5
     FROM students s JOIN fee_structure fs ON fs.class_id=s.class_id JOIN fee_heads h ON h.id=fs.head_id
     WHERE s.school_id=$1 AND s.class_id=$2 AND s.active AND h.school_id=$1 AND h.active AND fs.amount > 0
       AND ($6::int[] IS NULL OR h.id = ANY($6::int[]))
     ON CONFLICT DO NOTHING`,
    [req.user.school_id, Number(classId), label, dueDate || null, req.user.id, Array.isArray(headIds) && headIds.length ? headIds.map(Number) : null])
  audit(req, 'fee_charges.generate', 'class', classId, { period: label, created: out.rowCount })
  res.json({ created: out.rowCount })
})

// One-off charge for a student. A negative amount is a concession/discount.
r.post('/charges', async (req, res) => {
  const { studentId, label, amount, dueDate } = req.body || {}
  const amt = money(amount)
  if (!String(label || '').trim() || !Number.isFinite(amt) || amt === 0) return res.status(400).json({ error: 'Label and a non-zero amount are required' })
  if (dueDate && !isDate(dueDate)) return res.status(400).json({ error: 'Invalid due date' })
  const st = await q('SELECT 1 FROM students WHERE id=$1 AND school_id=$2', [Number(studentId), req.user.school_id])
  if (!st.rows.length) return res.status(404).json({ error: 'Student not found' })
  const { rows } = await q('INSERT INTO fee_charges (school_id,student_id,label,amount,due_date,created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [req.user.school_id, Number(studentId), String(label).trim(), amt, dueDate || null, req.user.id])
  audit(req, 'fee_charge.create', 'student', studentId, { label, amount: amt })
  res.status(201).json({ id: rows[0].id })
})

// Split a total amount into N equal installments with monthly due dates for a class or one student
r.post('/charges/installments', async (req, res) => {
  const { classId, studentId, label, totalAmount, count, firstDueDate } = req.body || {}
  const n = Number(count)
  const total = money(totalAmount)
  const cleanLabel = String(label || '').trim()
  if (!cleanLabel || !(total > 0) || !Number.isInteger(n) || n < 2 || n > 12 || !isDate(firstDueDate)) {
    return res.status(400).json({ error: 'Label, positive total amount, 2-12 installments, and valid first due date are required' })
  }
  let targetStudents = []
  if (studentId) {
    const st = await q('SELECT id FROM students WHERE id=$1 AND school_id=$2 AND active', [Number(studentId), req.user.school_id])
    if (!st.rows.length) return res.status(404).json({ error: 'Student not found' })
    targetStudents = st.rows.map((x) => x.id)
  } else if (classId) {
    const sts = await q('SELECT id FROM students WHERE class_id=$1 AND school_id=$2 AND active', [Number(classId), req.user.school_id])
    if (!sts.rows.length) return res.status(400).json({ error: 'No active students in this class' })
    targetStudents = sts.rows.map((x) => x.id)
  } else {
    return res.status(400).json({ error: 'Select a class or a student' })
  }

  const totalPaise = Math.round(total * 100)
  const basePaise = Math.floor(totalPaise / n)
  const rem = totalPaise - basePaise * n
  const addMonths = (ymd, m) => {
    const d = new Date(`${ymd}T00:00:00Z`)
    d.setUTCMonth(d.getUTCMonth() + m)
    return d.toISOString().slice(0, 10)
  }

  const c = await tx()
  let created = 0
  try {
    for (const sid of targetStudents) {
      for (let i = 0; i < n; i++) {
        const amt = (basePaise + (i === n - 1 ? rem : 0)) / 100
        const due = addMonths(firstDueDate, i)
        await c.query(
          'INSERT INTO fee_charges (school_id,student_id,label,period,amount,due_date,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [req.user.school_id, sid, `${cleanLabel} (${i + 1}/${n})`, `${cleanLabel.slice(0, 12)}-${i + 1}`, amt, due, req.user.id],
        )
        created++
      }
    }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  audit(req, 'fee_charges.installments', studentId ? 'student' : 'class', studentId || classId, { count: n, created })
  res.status(201).json({ created })
})

// Apply a one-time late fee to students who have overdue unpaid charges (due_date < today and balance > 0)
r.post('/charges/late-fee', async (req, res) => {
  const { classId, period, amount } = req.body || {}
  const amt = money(amount)
  const per = String(period || '').trim()
  if (!per || per.length > 20 || !(amt > 0)) return res.status(400).json({ error: 'Period label (max 20 chars) and positive amount required' })
  const today = todayIST()
  const label = `Late fee - ${per}`
  const params = [req.user.school_id, today, label]
  let extra = ''
  if (classId) { params.push(Number(classId)); extra = ` AND s.class_id=$${params.length}` }
  const { rows: overdue } = await q(
    `SELECT s.id
     FROM students s
     LEFT JOIN (SELECT student_id, sum(amount) t FROM fee_charges WHERE school_id=$1 GROUP BY 1) ch ON ch.student_id=s.id
     LEFT JOIN (SELECT student_id, sum(amount) t FROM fee_payments WHERE school_id=$1 AND voided_at IS NULL GROUP BY 1) p ON p.student_id=s.id
     WHERE s.school_id=$1 AND s.active${extra}
       AND COALESCE(ch.t,0) - COALESCE(p.t,0) > 0
       AND EXISTS (SELECT 1 FROM fee_charges fc WHERE fc.student_id=s.id AND fc.due_date IS NOT NULL AND fc.due_date < $2)
       AND NOT EXISTS (SELECT 1 FROM fee_charges fc WHERE fc.student_id=s.id AND fc.label=$3)`,
    params,
  )
  for (const s of overdue) {
    await q('INSERT INTO fee_charges (school_id,student_id,label,period,amount,created_by) VALUES ($1,$2,$3,$4,$5,$6)',
      [req.user.school_id, s.id, label, per, amt, req.user.id])
  }
  audit(req, 'fee_charges.late_fee', 'school', req.user.school_id, { period: per, applied: overdue.length })
  res.json({ applied: overdue.length })
})

// ---- student lookup + ledger ----
r.get('/students', async (req, res) => {
  const term = `%${String(req.query.search || '').trim()}%`
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, c.name AS class_name, c.section
     FROM students s LEFT JOIN classes c ON c.id=s.class_id
     WHERE s.school_id=$1 AND s.active AND (s.name ILIKE $2 OR s.admission_no ILIKE $2) ORDER BY s.name LIMIT 20`, [req.user.school_id, term])
  res.json(rows)
})

r.get('/ledger/:studentId', async (req, res) => {
  const id = Number(req.params.studentId), sid = req.user.school_id
  const st = await q('SELECT s.id, s.name, s.admission_no, s.guardian_name, s.guardian_phone, c.name AS class_name, c.section FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=$1 AND s.school_id=$2', [id, sid])
  if (!st.rows[0]) return res.status(404).json({ error: 'Student not found' })
  const charges = (await q('SELECT id, label, amount::float8 AS amount, due_date, created_at FROM fee_charges WHERE student_id=$1 AND school_id=$2 ORDER BY created_at, id', [id, sid])).rows
  const payments = (await q('SELECT id, receipt_no, amount::float8 AS amount, mode, paid_on, note, voided_at, void_reason FROM fee_payments WHERE student_id=$1 AND school_id=$2 ORDER BY paid_on, id', [id, sid])).rows
  const headSummary = (await q(
    `SELECT COALESCE(h.name, 'Other / One-off') AS head, sum(fc.amount)::float8 AS total
     FROM fee_charges fc LEFT JOIN fee_heads h ON h.id=fc.head_id
     WHERE fc.student_id=$1 AND fc.school_id=$2 GROUP BY 1 ORDER BY 1`,
    [id, sid],
  )).rows
  const cents = (arr) => arr.reduce((a, x) => a + Math.round(x.amount * 100), 0)
  const totalCharges = cents(charges) / 100
  const totalPaid = cents(payments.filter((p) => !p.voided_at)) / 100
  const balance = (cents(charges) - cents(payments.filter((p) => !p.voided_at))) / 100
  res.json({ student: st.rows[0], charges, payments, headSummary, totalCharges, totalPaid, balance })
})

// ---- payments ----
r.post('/payments', async (req, res) => {
  const { studentId, amount, mode, paidOn, note } = req.body || {}
  const amt = money(amount)
  const date = paidOn || todayIST()
  if (!(amt > 0)) return res.status(400).json({ error: 'Amount must be more than 0' })
  if (!MODES.includes(mode)) return res.status(400).json({ error: 'Invalid payment mode' })
  if (!isDate(date) || date > todayIST()) return res.status(400).json({ error: 'Invalid or future date' })
  const st = await q('SELECT 1 FROM students WHERE id=$1 AND school_id=$2', [Number(studentId), req.user.school_id])
  if (!st.rows.length) return res.status(404).json({ error: 'Student not found' })
  const c = await tx()
  try {
    // receipt numbers are gap-free and per school; the UPDATE locks the counter row until commit
    const n = (await c.query('UPDATE schools SET next_receipt = next_receipt + 1 WHERE id=$1 RETURNING next_receipt - 1 AS n', [req.user.school_id])).rows[0].n
    const { rows } = await c.query(
      'INSERT INTO fee_payments (school_id,student_id,receipt_no,amount,mode,paid_on,note,received_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, receipt_no',
      [req.user.school_id, Number(studentId), n, amt, mode, date, note?.trim() || null, req.user.id])
    await c.query('COMMIT')
    audit(req, 'fee_payment.create', 'student', studentId, { receipt_no: rows[0].receipt_no, amount: amt, mode })
    res.status(201).json(rows[0])
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
})

// Payments are never deleted. A mistake is voided with a reason and stays visible.
r.post('/payments/:id/void', async (req, res) => {
  const reason = String(req.body?.reason || '').trim()
  if (!reason) return res.status(400).json({ error: 'A reason is required' })
  const out = await q('UPDATE fee_payments SET voided_at=now(), void_reason=$1 WHERE id=$2 AND school_id=$3 AND voided_at IS NULL RETURNING receipt_no',
    [reason, Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Payment not found or already voided' })
  audit(req, 'fee_payment.void', 'payment', req.params.id, { receipt_no: out.rows[0].receipt_no, reason })
  res.json({ ok: true })
})

r.get('/payments/:id', async (req, res) => {
  const { rows } = await q(
    `SELECT p.id, p.student_id, p.receipt_no, p.amount::float8 AS amount, p.mode, p.paid_on, p.note, p.voided_at,
            s.name AS student_name, s.admission_no, c.name AS class_name, c.section, sc.name AS school_name, u.name AS received_by
     FROM fee_payments p JOIN students s ON s.id=p.student_id LEFT JOIN classes c ON c.id=s.class_id
     JOIN schools sc ON sc.id=p.school_id LEFT JOIN users u ON u.id=p.received_by
     WHERE p.id=$1 AND p.school_id=$2`, [Number(req.params.id), req.user.school_id])
  if (!rows[0]) return res.status(404).json({ error: 'Receipt not found' })
  const row = rows[0]
  const headSummary = (await q(
    `SELECT COALESCE(h.name, 'Other / One-off') AS head, sum(fc.amount)::float8 AS total
     FROM fee_charges fc LEFT JOIN fee_heads h ON h.id=fc.head_id
     WHERE fc.student_id=$1 AND fc.school_id=$2 GROUP BY 1 ORDER BY 1`,
    [row.student_id, req.user.school_id],
  )).rows
  const bal = (await q(
    `SELECT (COALESCE((SELECT sum(amount) FROM fee_charges WHERE student_id=$1 AND school_id=$2),0)
            - COALESCE((SELECT sum(amount) FROM fee_payments WHERE student_id=$1 AND school_id=$2 AND voided_at IS NULL),0))::float8 AS balance`,
    [row.student_id, req.user.school_id],
  )).rows[0].balance
  res.json({ ...row, headSummary, balance: bal })
})

// ---- reports ----
r.get('/dues', async (req, res) => {
  const classId = req.query.classId ? Number(req.query.classId) : null
  const params = [req.user.school_id]
  let extra = ''
  if (classId) { params.push(classId); extra = ' AND s.class_id=$2' }
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, s.guardian_name, s.guardian_phone, c.name AS class_name, c.section,
            (COALESCE(ch.t,0) - COALESCE(p.t,0))::float8 AS balance
     FROM students s LEFT JOIN classes c ON c.id=s.class_id
     LEFT JOIN (SELECT student_id, sum(amount) t FROM fee_charges WHERE school_id=$1 GROUP BY 1) ch ON ch.student_id=s.id
     LEFT JOIN (SELECT student_id, sum(amount) t FROM fee_payments WHERE school_id=$1 AND voided_at IS NULL GROUP BY 1) p ON p.student_id=s.id
     WHERE s.school_id=$1 AND s.active${extra} AND COALESCE(ch.t,0) - COALESCE(p.t,0) > 0
     ORDER BY balance DESC, s.name`, params)
  res.json({ students: rows, total: Math.round(rows.reduce((a, x) => a + x.balance * 100, 0)) / 100 })
})

r.get('/reports/collection', async (req, res) => {
  const from = req.query.from || todayIST(), to = req.query.to || from
  if (!isDate(from) || !isDate(to) || from > to) return res.status(400).json({ error: 'Invalid date range' })
  const base = 'FROM fee_payments WHERE school_id=$1 AND paid_on BETWEEN $2 AND $3 AND voided_at IS NULL'
  const p = [req.user.school_id, from, to]
  const byMode = (await q(`SELECT mode, sum(amount)::float8 AS total, count(*)::int AS receipts ${base} GROUP BY mode ORDER BY mode`, p)).rows
  const byDay = (await q(`SELECT paid_on AS date, sum(amount)::float8 AS total, count(*)::int AS receipts ${base} GROUP BY paid_on ORDER BY paid_on`, p)).rows
  const voided = (await q('SELECT count(*)::int AS n FROM fee_payments WHERE school_id=$1 AND paid_on BETWEEN $2 AND $3 AND voided_at IS NOT NULL', p)).rows[0].n
  res.json({ from, to, total: Math.round(byMode.reduce((a, x) => a + x.total * 100, 0)) / 100, byMode, byDay, voided })
})

export default r
