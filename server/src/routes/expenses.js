import { Router } from 'express'
import { q, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'

const r = Router()
r.use(requireAuth, requireSchool, requireRole('admin', 'accountant'))

const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')
const money = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN }
const validBill = (b) => !b || (typeof b === 'string' && b.length <= 350000 && /^data:(image\/(png|jpeg|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/.test(b))

r.get('/', async (req, res) => {
  const from = req.query.from && isDate(req.query.from) ? req.query.from : null
  const to = req.query.to && isDate(req.query.to) ? req.query.to : null
  const params = [req.user.school_id]
  let where = 'WHERE e.school_id=$1'
  if (from) { params.push(from); where += ` AND e.expense_date >= $${params.length}` }
  if (to) { params.push(to); where += ` AND e.expense_date <= $${params.length}` }
  if (req.query.category) { params.push(String(req.query.category).trim()); where += ` AND e.category=$${params.length}` }
  const { rows } = await q(
    `SELECT e.id, e.category, e.amount::float8 AS amount, e.expense_date, e.vendor, e.bill_key,
            (e.bill_data IS NOT NULL) AS has_bill, e.bill_data, e.notes, e.created_at, u.name AS created_by_name
     FROM expenses e LEFT JOIN users u ON u.id=e.created_by
     ${where} ORDER BY e.expense_date DESC, e.id DESC LIMIT 300`,
    params,
  )
  res.json(rows)
})

r.post('/', async (req, res) => {
  const { category, amount, expenseDate, vendor, billKey, billData, notes } = req.body || {}
  const cat = String(category || '').trim().slice(0, 60)
  const amt = money(amount)
  const dt = expenseDate || todayIST()
  if (!cat || !(amt > 0) || !isDate(dt)) return res.status(400).json({ error: 'Category, positive amount, and valid date required' })
  if (!validBill(billData)) return res.status(400).json({ error: 'Bill attachment must be a small PNG, JPEG, WebP, or PDF (<250 KB)' })
  const { rows } = await q(
    `INSERT INTO expenses (school_id, category, amount, expense_date, vendor, bill_key, bill_data, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, category, amount::float8 AS amount, expense_date, vendor, bill_key, notes`,
    [req.user.school_id, cat, amt, dt, vendor?.trim().slice(0, 120) || null, billKey?.trim().slice(0, 120) || null, billData || null, notes?.trim().slice(0, 300) || null, req.user.id],
  )
  audit(req, 'expense.create', 'expense', rows[0].id, { category: cat, amount: amt })
  res.status(201).json(rows[0])
})

r.delete('/:id', requireRole('admin'), async (req, res) => {
  const out = await q('DELETE FROM expenses WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Expense not found' })
  audit(req, 'expense.delete', 'expense', req.params.id)
  res.json({ ok: true })
})

// Principal Cashbook: Income (non-voided fee_payments) vs Expense (expenses)
r.get('/cashbook', async (req, res) => {
  const to = req.query.to || todayIST()
  const from = req.query.from || `${to.slice(0, 7)}-01`
  if (!isDate(from) || !isDate(to) || from > to) return res.status(400).json({ error: 'Invalid date range' })
  const sid = req.user.school_id

  const incomeByMode = (await q(
    `SELECT mode, sum(amount)::float8 AS total, count(*)::int AS count
     FROM fee_payments WHERE school_id=$1 AND paid_on BETWEEN $2 AND $3 AND voided_at IS NULL
     GROUP BY mode ORDER BY total DESC`,
    [sid, from, to],
  )).rows
  const expenseByCategory = (await q(
    `SELECT category, sum(amount)::float8 AS total, count(*)::int AS count
     FROM expenses WHERE school_id=$1 AND expense_date BETWEEN $2 AND $3
     GROUP BY category ORDER BY total DESC`,
    [sid, from, to],
  )).rows

  const ledger = (await q(
    `SELECT 'income' AS kind, paid_on AS date, ('Fee Receipt #' || receipt_no || ' · ' || s.name) AS title, mode AS detail, fp.amount::float8 AS amount
     FROM fee_payments fp JOIN students s ON s.id=fp.student_id
     WHERE fp.school_id=$1 AND fp.paid_on BETWEEN $2 AND $3 AND fp.voided_at IS NULL
     UNION ALL
     SELECT 'expense' AS kind, expense_date AS date, (category || COALESCE(' · ' || vendor, '')) AS title, COALESCE(notes, '') AS detail, amount::float8 AS amount
     FROM expenses
     WHERE school_id=$1 AND expense_date BETWEEN $2 AND $3
     ORDER BY date DESC, kind ASC LIMIT 400`,
    [sid, from, to],
  )).rows

  const sum = (arr) => Math.round(arr.reduce((a, x) => a + x.total * 100, 0)) / 100
  const incomeTotal = sum(incomeByMode)
  const expenseTotal = sum(expenseByCategory)
  res.json({
    from,
    to,
    incomeTotal,
    expenseTotal,
    netBalance: Math.round((incomeTotal - expenseTotal) * 100) / 100,
    incomeByMode,
    expenseByCategory,
    ledger,
  })
})

export default r
