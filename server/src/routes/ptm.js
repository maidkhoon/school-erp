import { Router } from 'express'
import { q, tx, audit } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'

const r = Router()
r.use(requireAuth, requireSchool, requireRole('admin', 'teacher', 'parent'))

const toMins = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  return h >= 0 && h <= 23 && min >= 0 && min <= 59 ? h * 60 + min : null
}
const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

// List slots (role-scoped)
r.get('/slots', async (req, res) => {
  const date = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : null
  const params = [req.user.school_id]
  let where = 'WHERE p.school_id=$1'
  if (date) { params.push(date); where += ` AND p.date=$${params.length}` }

  if (req.user.role === 'teacher') {
    params.push(req.user.id)
    where += ` AND p.teacher_id=$${params.length}`
  } else if (req.user.role === 'admin' && req.query.teacherId) {
    params.push(Number(req.query.teacherId))
    where += ` AND p.teacher_id=$${params.length}`
  } else if (req.user.role === 'parent') {
    params.push(req.user.id)
    where += ` AND (p.status='open' OR p.parent_id=$${params.length})`
  }

  const { rows } = await q(
    `SELECT p.*, tu.name AS teacher_name, pu.name AS parent_name, s.name AS student_name, s.admission_no, c.name AS class_name, c.section
     FROM ptm_slots p
     JOIN users tu ON tu.id=p.teacher_id
     LEFT JOIN users pu ON pu.id=p.parent_id
     LEFT JOIN students s ON s.id=p.student_id
     LEFT JOIN classes c ON c.id=s.class_id
     ${where}
     ORDER BY p.date, p.start_time, tu.name`,
    params,
  )
  res.json(rows)
})

r.get('/teachers', requireRole('admin'), async (req, res) => {
  const { rows } = await q("SELECT id, name, username FROM users WHERE school_id=$1 AND role IN ('teacher','admin') AND active ORDER BY name", [req.user.school_id])
  res.json(rows)
})

// Generate slots for a date (teacher for self, or admin for any teacher)
r.post('/slots/generate', requireRole('admin', 'teacher'), async (req, res) => {
  const { teacherId, date, startTime, endTime, durationMins = 15 } = req.body || {}
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Valid date (YYYY-MM-DD) required' })
  const st = toMins(startTime), en = toMins(endTime), dur = Number(durationMins)
  if (st === null || en === null || en <= st) return res.status(400).json({ error: 'Valid start and end time (HH:MM) required' })
  if (!Number.isInteger(dur) || dur < 5 || dur > 60) return res.status(400).json({ error: 'Slot duration must be 5 to 60 minutes' })

  const targetTeacher = req.user.role === 'admin' && teacherId ? Number(teacherId) : req.user.id
  const validT = await q("SELECT 1 FROM users WHERE id=$1 AND school_id=$2 AND role IN ('teacher','admin') AND active", [targetTeacher, req.user.school_id])
  if (!validT.rows.length) return res.status(404).json({ error: 'Teacher not found' })

  const slots = []
  for (let t = st; t + dur <= en && slots.length < 30; t += dur) {
    slots.push([toHHMM(t), toHHMM(t + dur)])
  }
  if (!slots.length) return res.status(400).json({ error: 'Time range too short for even one slot' })

  const c = await tx()
  let created = 0
  try {
    for (const [s0, e0] of slots) {
      const out = await c.query(
        `INSERT INTO ptm_slots (school_id, teacher_id, date, start_time, end_time) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [req.user.school_id, targetTeacher, date, s0, e0],
      )
      created += out.rowCount
    }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  audit(req, 'ptm.generate', 'ptm_slots', targetTeacher, { date, created })
  res.status(201).json({ created })
})

// Parent conflict-free atomic booking
r.put('/slots/:id/book', requireRole('parent'), async (req, res) => {
  const slotId = Number(req.params.id)
  const { studentId, notes } = req.body || {}
  const own = await q(
    `SELECT 1 FROM parent_students ps JOIN students s ON s.id=ps.student_id
     WHERE ps.user_id=$1 AND s.id=$2 AND s.school_id=$3 AND s.active`,
    [req.user.id, Number(studentId), req.user.school_id],
  )
  if (!own.rows.length) return res.status(403).json({ error: 'Choose one of your linked children' })

  const { rows } = await q(
    `UPDATE ptm_slots SET parent_id=$1, student_id=$2, status='booked', notes=$3
     WHERE id=$4 AND school_id=$5 AND status='open' RETURNING *`,
    [req.user.id, Number(studentId), notes?.trim().slice(0, 200) || null, slotId, req.user.school_id],
  )
  if (!rows[0]) {
    const exists = await q('SELECT status FROM ptm_slots WHERE id=$1 AND school_id=$2', [slotId, req.user.school_id])
    return res.status(exists.rows.length ? 409 : 404).json({ error: exists.rows.length ? 'This slot was just booked by another parent.' : 'Slot not found' })
  }
  audit(req, 'ptm.book', 'ptm_slot', slotId, { studentId: Number(studentId) })
  res.json(rows[0])
})

// Cancel / reopen a slot
r.put('/slots/:id/cancel', async (req, res) => {
  const slotId = Number(req.params.id)
  const cur = (await q('SELECT * FROM ptm_slots WHERE id=$1 AND school_id=$2', [slotId, req.user.school_id])).rows[0]
  if (!cur) return res.status(404).json({ error: 'Slot not found' })
  if (req.user.role === 'parent' && cur.parent_id !== req.user.id) return res.status(403).json({ error: 'Not your booking' })
  if (req.user.role === 'teacher' && cur.teacher_id !== req.user.id) return res.status(403).json({ error: 'Not your slot' })

  // Parent cancels booking -> reopens slot for others. Teacher/Admin can reopen or mark cancelled.
  const closeSlot = req.user.role !== 'parent' && req.body?.close === true
  const { rows } = await q(
    closeSlot
      ? `UPDATE ptm_slots SET status='cancelled', parent_id=NULL, student_id=NULL WHERE id=$1 AND school_id=$2 RETURNING *`
      : `UPDATE ptm_slots SET status='open', parent_id=NULL, student_id=NULL, notes=NULL WHERE id=$1 AND school_id=$2 RETURNING *`,
    [slotId, req.user.school_id],
  )
  audit(req, 'ptm.cancel', 'ptm_slot', slotId, { closed: closeSlot })
  res.json(rows[0])
})

r.delete('/slots/:id', requireRole('admin', 'teacher'), async (req, res) => {
  const slotId = Number(req.params.id)
  const params = [slotId, req.user.school_id]
  let extra = ''
  if (req.user.role === 'teacher') { params.push(req.user.id); extra = ' AND teacher_id=$3' }
  const out = await q(`DELETE FROM ptm_slots WHERE id=$1 AND school_id=$2${extra}`, params)
  if (!out.rowCount) return res.status(404).json({ error: 'Slot not found' })
  res.json({ ok: true })
})

export default r
