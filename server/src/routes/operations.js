import { Router } from 'express'
import { EventEmitter } from 'node:events'
import { q, tx, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole, canAccessClass } from '../auth.js'

const gpsBus = new EventEmitter()
gpsBus.setMaxListeners(200)

const admin = requireRole('admin')
const staffOnly = requireRole('admin', 'teacher')

// ---- 1. Admissions (/api/admissions) ----
export const admissions = Router()
admissions.use(requireAuth, requireSchool, admin)

admissions.get('/', async (req, res) => {
  const { rows } = await q(
    `SELECT a.*, c.name AS class_name, c.section
     FROM admissions a LEFT JOIN classes c ON c.id=a.class_id
     WHERE a.school_id=$1 ORDER BY a.id DESC`,
    [req.user.school_id],
  )
  res.json(rows)
})

admissions.post('/', async (req, res) => {
  const { applicantName, classId, guardianName, guardianPhone, previousSchool, notes, status = 'enquiry' } = req.body || {}
  if (!String(applicantName || '').trim()) return res.status(400).json({ error: 'Applicant name required' })
  if (!['enquiry', 'applied'].includes(status)) return res.status(400).json({ error: 'Invalid initial status' })
  if (classId) {
    const own = await q('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [Number(classId), req.user.school_id])
    if (!own.rows.length) return res.status(400).json({ error: 'Unknown class' })
  }
  const { rows } = await q(
    `INSERT INTO admissions (school_id, applicant_name, class_id, guardian_name, guardian_phone, previous_school, notes, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [
      req.user.school_id,
      String(applicantName).trim(),
      classId ? Number(classId) : null,
      guardianName?.trim() || null,
      guardianPhone?.trim() || null,
      previousSchool?.trim() || null,
      notes?.trim() || null,
      status,
      req.user.id,
    ],
  )
  audit(req, 'admission.create', 'admission', rows[0].id)
  res.status(201).json(rows[0])
})

admissions.put('/:id', async (req, res) => {
  const id = Number(req.params.id)
  const { status, notes, classId } = req.body || {}
  if (status && !['enquiry', 'applied', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status' })
  const out = await q(
    `UPDATE admissions SET
       status = COALESCE($3, status),
       notes = COALESCE($4, notes),
       class_id = COALESCE($5, class_id)
     WHERE id=$1 AND school_id=$2 AND status <> 'admitted' RETURNING *`,
    [id, req.user.school_id, status || null, notes !== undefined ? String(notes || '').trim() || null : null, classId ? Number(classId) : null],
  )
  if (!out.rows[0]) return res.status(404).json({ error: 'Admission record not found or already admitted' })
  res.json(out.rows[0])
})

admissions.post('/:id/admit', async (req, res) => {
  const id = Number(req.params.id)
  const { admissionNo, classId, rollNo } = req.body || {}
  if (!String(admissionNo || '').trim()) return res.status(400).json({ error: 'Admission number is required' })
  const c = await tx()
  try {
    const adm = (await c.query('SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE', [id, req.user.school_id])).rows[0]
    if (!adm) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'Application not found' }) }
    if (adm.status === 'admitted') { await c.query('ROLLBACK'); return res.status(409).json({ error: 'Already admitted' }) }
    const targetClass = classId ? Number(classId) : adm.class_id
    if (targetClass) {
      const own = await c.query('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [targetClass, req.user.school_id])
      if (!own.rows.length) { await c.query('ROLLBACK'); return res.status(400).json({ error: 'Unknown class' }) }
    }
    const st = (await c.query(
      `INSERT INTO students (school_id, admission_no, name, class_id, roll_no, guardian_name, guardian_phone)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [req.user.school_id, String(admissionNo).trim(), adm.applicant_name, targetClass || null, rollNo ? Number(rollNo) : null, adm.guardian_name, adm.guardian_phone],
    )).rows[0]
    await c.query("UPDATE admissions SET status='admitted', student_id=$2, class_id=$3 WHERE id=$1", [id, st.id, targetClass || null])
    await c.query('COMMIT')
    audit(req, 'admission.admit', 'student', st.id, { admissionId: id })
    res.status(201).json({ studentId: st.id })
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    if (e.code === '23505') return res.status(409).json({ error: 'Admission number already exists' })
    throw e
  } finally { c.release() }
})

// ---- 2. Timetable (/api/timetable) ----
export const timetable = Router()
timetable.use(requireAuth, requireSchool)

timetable.get('/teachers', admin, async (req, res) => {
  const { rows } = await q("SELECT id, name, username FROM users WHERE school_id=$1 AND role IN ('teacher','admin') AND active ORDER BY name", [req.user.school_id])
  res.json(rows)
})

timetable.get('/', async (req, res) => {
  const mine = req.query.mine === '1'
  if (req.user.role === 'student') {
    const { rows } = await q(
      `SELECT t.*, c.name AS class_name, c.section, u.name AS teacher_name
       FROM timetable_slots t JOIN classes c ON c.id=t.class_id LEFT JOIN users u ON u.id=t.teacher_id
       WHERE t.school_id=$1 AND t.class_id=(SELECT s.class_id FROM users uu JOIN students s ON s.id=uu.student_id WHERE uu.id=$2)
       ORDER BY t.day_of_week, t.period_no`,
      [req.user.school_id, req.user.id],
    )
    return res.json(rows)
  }
  if (mine) {
    const { rows } = await q(
      `SELECT t.*, c.name AS class_name, c.section, u.name AS teacher_name
       FROM timetable_slots t JOIN classes c ON c.id=t.class_id LEFT JOIN users u ON u.id=t.teacher_id
       WHERE t.school_id=$1 AND t.teacher_id=$2 ORDER BY t.day_of_week, t.period_no`,
      [req.user.school_id, req.user.id],
    )
    return res.json(rows)
  }
  const classId = Number(req.query.classId)
  if (!classId) return res.status(400).json({ error: 'classId required' })
  if (!['admin', 'teacher'].includes(req.user.role) || !(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not allowed' })
  const { rows } = await q(
    `SELECT t.*, u.name AS teacher_name
     FROM timetable_slots t LEFT JOIN users u ON u.id=t.teacher_id
     WHERE t.school_id=$1 AND t.class_id=$2 ORDER BY t.day_of_week, t.period_no`,
    [req.user.school_id, classId],
  )
  res.json(rows)
})

timetable.put('/', admin, async (req, res) => {
  const { classId, slots } = req.body || {}
  const cid = Number(classId)
  const own = await q('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [cid, req.user.school_id])
  if (!own.rows.length) return res.status(400).json({ error: 'Unknown class' })
  if (!Array.isArray(slots)) return res.status(400).json({ error: 'slots array required' })
  const clean = slots.map((s) => ({
    day: Number(s.dayOfWeek),
    period: Number(s.periodNo),
    start: String(s.startTime || '').trim().slice(0, 12) || null,
    end: String(s.endTime || '').trim().slice(0, 12) || null,
    subject: String(s.subject || '').trim().slice(0, 60),
    teacherId: s.teacherId ? Number(s.teacherId) : null,
  }))
  if (clean.some((s) => !Number.isInteger(s.day) || s.day < 1 || s.day > 6 || !Number.isInteger(s.period) || s.period < 1 || s.period > 12 || !s.subject)) {
    return res.status(400).json({ error: 'Each slot needs day (1-6), period (1-12), and subject' })
  }
  const c = await tx()
  try {
    await c.query('DELETE FROM timetable_slots WHERE class_id=$1 AND school_id=$2', [cid, req.user.school_id])
    for (const s of clean) {
      await c.query(
        `INSERT INTO timetable_slots (school_id, class_id, day_of_week, period_no, start_time, end_time, subject, teacher_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [req.user.school_id, cid, s.day, s.period, s.start, s.end, s.subject, s.teacherId],
      )
    }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  audit(req, 'timetable.save', 'class', cid, { slots: clean.length })
  res.json({ ok: true })
})

// ---- 3. Library (/api/library) ----
export const library = Router()
library.use(requireAuth, requireSchool, staffOnly)

library.get('/books', async (req, res) => {
  const { rows } = await q(
    `SELECT b.*, (b.copies - COALESCE((SELECT count(*)::int FROM library_issues li WHERE li.book_id=b.id AND li.returned_on IS NULL), 0))::int AS available
     FROM library_books b WHERE b.school_id=$1 ORDER BY b.title`,
    [req.user.school_id],
  )
  res.json(rows)
})

library.post('/books', admin, async (req, res) => {
  const { title, author, isbn, barcode, copies = 1 } = req.body || {}
  const n = Number(copies)
  if (!String(title || '').trim() || !Number.isInteger(n) || n < 1) return res.status(400).json({ error: 'Book title and 1+ copies required' })
  try {
    const { rows } = await q(
      'INSERT INTO library_books (school_id, title, author, isbn, barcode, copies) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [req.user.school_id, String(title).trim(), author?.trim() || null, isbn?.trim() || null, barcode?.trim() || null, n],
    )
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Barcode already exists on another book' })
    throw e
  }
})

library.get('/lookup', async (req, res) => {
  const code = String(req.query.code || '').trim()
  if (!code) return res.status(400).json({ error: 'code required' })
  const book = (await q(
    `SELECT b.*, (b.copies - COALESCE((SELECT count(*)::int FROM library_issues li WHERE li.book_id=b.id AND li.returned_on IS NULL), 0))::int AS available
     FROM library_books b WHERE b.school_id=$1 AND (b.barcode=$2 OR b.isbn=$2) LIMIT 1`,
    [req.user.school_id, code],
  )).rows[0] || null
  const openIssue = book ? (await q(
    `SELECT li.*, s.name AS student_name, s.admission_no
     FROM library_issues li JOIN students s ON s.id=li.student_id
     WHERE li.book_id=$1 AND li.school_id=$2 AND li.returned_on IS NULL ORDER BY li.id DESC LIMIT 1`,
    [book.id, req.user.school_id],
  )).rows[0] || null : null
  const student = !book ? (await q(
    `SELECT id, name, admission_no FROM students WHERE school_id=$1 AND active AND (admission_no=$2 OR rfid_tag=$2) LIMIT 1`,
    [req.user.school_id, code],
  )).rows[0] || null : null
  res.json({ book, openIssue, student })
})

library.delete('/books/:id', admin, async (req, res) => {
  const open = await q('SELECT 1 FROM library_issues WHERE book_id=$1 AND school_id=$2 AND returned_on IS NULL LIMIT 1', [Number(req.params.id), req.user.school_id])
  if (open.rows.length) return res.status(409).json({ error: 'Return issued copies before deleting this book' })
  const out = await q('DELETE FROM library_books WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Book not found' })
  res.json({ ok: true })
})

library.get('/issues', async (req, res) => {
  const { rows } = await q(
    `SELECT li.*, li.fine_amount::float8 AS fine_amount, b.title AS book_title, b.barcode, s.name AS student_name, s.admission_no, c.name AS class_name, c.section
     FROM library_issues li JOIN library_books b ON b.id=li.book_id JOIN students s ON s.id=li.student_id LEFT JOIN classes c ON c.id=s.class_id
     WHERE li.school_id=$1 ORDER BY (li.returned_on IS NULL) DESC, li.id DESC LIMIT 200`,
    [req.user.school_id],
  )
  res.json(rows)
})

library.post('/issues', async (req, res) => {
  const { bookId, studentId, dueOn } = req.body || {}
  if (!dueOn || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) return res.status(400).json({ error: 'Valid due date required' })
  const c = await tx()
  try {
    const b = (await c.query('SELECT id, copies FROM library_books WHERE id=$1 AND school_id=$2 FOR UPDATE', [Number(bookId), req.user.school_id])).rows[0]
    if (!b) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'Book not found' }) }
    const out = (await c.query('SELECT count(*)::int AS n FROM library_issues WHERE book_id=$1 AND returned_on IS NULL', [b.id])).rows[0].n
    if (out >= b.copies) { await c.query('ROLLBACK'); return res.status(409).json({ error: 'No copies currently available' }) }
    const st = await c.query('SELECT 1 FROM students WHERE id=$1 AND school_id=$2 AND active', [Number(studentId), req.user.school_id])
    if (!st.rows.length) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'Student not found' }) }
    const { rows } = await c.query(
      'INSERT INTO library_issues (school_id, book_id, student_id, issued_on, due_on, issued_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [req.user.school_id, b.id, Number(studentId), todayIST(), dueOn, req.user.id],
    )
    await c.query('COMMIT')
    res.status(201).json(rows[0])
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
})

library.put('/issues/:id/return', async (req, res) => {
  const today = todayIST()
  const finePerDay = Math.max(0, Number(req.body?.finePerDay ?? 5))
  const cur = (await q('SELECT id, due_on FROM library_issues WHERE id=$1 AND school_id=$2 AND returned_on IS NULL', [Number(req.params.id), req.user.school_id])).rows[0]
  if (!cur) return res.status(404).json({ error: 'Open issue not found' })
  const overdueDays = Math.max(0, Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${cur.due_on}T00:00:00Z`)) / 86400000))
  const fine = Math.round(overdueDays * finePerDay * 100) / 100
  const out = await q(
    'UPDATE library_issues SET returned_on=$3, fine_amount=$4, fine_paid=$5 WHERE id=$1 AND school_id=$2 RETURNING *, fine_amount::float8 AS fine_amount',
    [cur.id, req.user.school_id, today, fine, fine === 0],
  )
  res.json(out.rows[0])
})

library.put('/issues/:id/pay-fine', async (req, res) => {
  const out = await q('UPDATE library_issues SET fine_paid=TRUE WHERE id=$1 AND school_id=$2 RETURNING *, fine_amount::float8 AS fine_amount', [Number(req.params.id), req.user.school_id])
  if (!out.rows[0]) return res.status(404).json({ error: 'Issue record not found' })
  res.json(out.rows[0])
})

// ---- 4. Transport (/api/transport) ----
export const transport = Router()
transport.use(requireAuth, requireSchool)

// Live GPS snapshot or SSE stream (accessible to admin, teacher, and parents whose child is on that route)
transport.get('/routes/:routeId/live', async (req, res) => {
  const routeId = Number(req.params.routeId)
  if (!['admin', 'teacher', 'parent'].includes(req.user.role)) return res.status(403).json({ error: 'Not allowed' })
  if (req.user.role === 'parent') {
    const ok = await q(
      `SELECT 1 FROM student_transport st JOIN parent_students ps ON ps.student_id=st.student_id
       WHERE ps.user_id=$1 AND st.route_id=$2 AND st.school_id=$3`,
      [req.user.id, routeId, req.user.school_id],
    )
    if (!ok.rows.length) return res.status(403).json({ error: 'Not your route' })
  }
  const latest = (await q(
    'SELECT route_id, lat, lng, speed, heading, recorded_at FROM gps_pings WHERE school_id=$1 AND route_id=$2 ORDER BY id DESC LIMIT 1',
    [req.user.school_id, routeId],
  )).rows[0] || null

  const wantsStream = req.query.stream === '1' || (req.get('accept') || '').includes('text/event-stream')
  if (!wantsStream) return res.json({ latest })

  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  res.flushHeaders?.()
  res.write(`data: ${JSON.stringify(latest)}\n\n`)
  const key = `ping:${req.user.school_id}:${routeId}`
  const onPing = (p) => res.write(`data: ${JSON.stringify(p)}\n\n`)
  gpsBus.on(key, onPing)
  const hb = setInterval(() => res.write(': ping\n\n'), 20000)
  req.on('close', () => { clearInterval(hb); gpsBus.off(key, onPing) })
})

transport.use(staffOnly)

transport.post('/ping', async (req, res) => {
  const { routeId, lat, lng, speed = null, heading = null } = req.body || {}
  const rid = Number(routeId), lt = Number(lat), ln = Number(lng)
  if (!rid || !Number.isFinite(lt) || !Number.isFinite(ln) || lt < -90 || lt > 90 || ln < -180 || ln > 180) {
    return res.status(400).json({ error: 'Valid routeId, lat, and lng required' })
  }
  const own = await q('SELECT 1 FROM transport_routes WHERE id=$1 AND school_id=$2', [rid, req.user.school_id])
  if (!own.rows.length) return res.status(404).json({ error: 'Route not found' })
  const { rows } = await q(
    'INSERT INTO gps_pings (school_id, route_id, lat, lng, speed, heading) VALUES ($1,$2,$3,$4,$5,$6) RETURNING route_id, lat, lng, speed, heading, recorded_at',
    [req.user.school_id, rid, lt, ln, speed != null ? Number(speed) : null, heading != null ? Number(heading) : null],
  )
  gpsBus.emit(`ping:${req.user.school_id}:${rid}`, rows[0])
  res.status(201).json(rows[0])
})

transport.get('/routes', async (req, res) => {
  const { rows } = await q(
    `SELECT r.*, r.monthly_fee::float8 AS monthly_fee, count(st.student_id)::int AS students_count
     FROM transport_routes r LEFT JOIN student_transport st ON st.route_id=r.id
     WHERE r.school_id=$1 GROUP BY r.id ORDER BY r.name`,
    [req.user.school_id],
  )
  res.json(rows)
})

transport.post('/routes', admin, async (req, res) => {
  const { name, vehicleNo, driverName, driverPhone, stops, monthlyFee = 0 } = req.body || {}
  const fee = Number(monthlyFee || 0)
  if (!String(name || '').trim() || !(fee >= 0)) return res.status(400).json({ error: 'Route name and non-negative monthly fee required' })
  try {
    const { rows } = await q(
      'INSERT INTO transport_routes (school_id, name, vehicle_no, driver_name, driver_phone, stops, monthly_fee) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [req.user.school_id, String(name).trim(), vehicleNo?.trim() || null, driverName?.trim() || null, driverPhone?.trim() || null, stops?.trim() || null, fee],
    )
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Route name already exists' })
    throw e
  }
})

transport.delete('/routes/:id', admin, async (req, res) => {
  const out = await q('DELETE FROM transport_routes WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Route not found' })
  res.json({ ok: true })
})

transport.get('/assignments', async (req, res) => {
  const { rows } = await q(
    `SELECT st.student_id, st.route_id, st.stop_name, s.name AS student_name, s.admission_no, c.name AS class_name, c.section, r.name AS route_name, r.monthly_fee::float8 AS monthly_fee
     FROM student_transport st JOIN students s ON s.id=st.student_id LEFT JOIN classes c ON c.id=s.class_id JOIN transport_routes r ON r.id=st.route_id
     WHERE st.school_id=$1 ORDER BY r.name, s.name`,
    [req.user.school_id],
  )
  res.json(rows)
})

transport.put('/assign', admin, async (req, res) => {
  const { studentId, routeId, stopName } = req.body || {}
  const st = await q('SELECT 1 FROM students WHERE id=$1 AND school_id=$2 AND active', [Number(studentId), req.user.school_id])
  const rt = await q('SELECT 1 FROM transport_routes WHERE id=$1 AND school_id=$2', [Number(routeId), req.user.school_id])
  if (!st.rows.length || !rt.rows.length) return res.status(400).json({ error: 'Unknown student or route' })
  await q(
    `INSERT INTO student_transport (school_id, student_id, route_id, stop_name) VALUES ($1,$2,$3,$4)
     ON CONFLICT (student_id) DO UPDATE SET route_id=EXCLUDED.route_id, stop_name=EXCLUDED.stop_name`,
    [req.user.school_id, Number(studentId), Number(routeId), stopName?.trim() || null],
  )
  res.json({ ok: true })
})

transport.delete('/assign/:studentId', admin, async (req, res) => {
  await q('DELETE FROM student_transport WHERE student_id=$1 AND school_id=$2', [Number(req.params.studentId), req.user.school_id])
  res.json({ ok: true })
})

// ---- 5. HR & Payroll (/api/payroll) ----
export const payroll = Router()
payroll.use(requireAuth, requireSchool, admin)

payroll.get('/salaries', async (req, res) => {
  const { rows } = await q(
    `SELECT st.id AS staff_id, st.name, st.designation, st.phone,
            COALESCE(ss.basic, 0)::float8 AS basic, COALESCE(ss.allowances, 0)::float8 AS allowances, COALESCE(ss.deductions, 0)::float8 AS deductions
     FROM staff st LEFT JOIN staff_salaries ss ON ss.staff_id=st.id
     WHERE st.school_id=$1 AND st.active ORDER BY st.name`,
    [req.user.school_id],
  )
  res.json(rows)
})

payroll.put('/salaries/:staffId', async (req, res) => {
  const staffId = Number(req.params.staffId)
  const { basic = 0, allowances = 0, deductions = 0 } = req.body || {}
  const b = Number(basic), a = Number(allowances), d = Number(deductions)
  if (!(b >= 0 && a >= 0 && d >= 0)) return res.status(400).json({ error: 'Amounts must be 0 or more' })
  const own = await q('SELECT 1 FROM staff WHERE id=$1 AND school_id=$2 AND active', [staffId, req.user.school_id])
  if (!own.rows.length) return res.status(404).json({ error: 'Staff member not found' })
  await q(
    `INSERT INTO staff_salaries (school_id, staff_id, basic, allowances, deductions) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (staff_id) DO UPDATE SET basic=EXCLUDED.basic, allowances=EXCLUDED.allowances, deductions=EXCLUDED.deductions, updated_at=now()`,
    [req.user.school_id, staffId, b, a, d],
  )
  res.json({ ok: true })
})

payroll.get('/payslips', async (req, res) => {
  const month = req.query.month || todayIST().slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'month must be YYYY-MM' })
  const { rows } = await q(
    `SELECT p.id, p.staff_id, p.month, p.basic::float8 AS basic, p.allowances::float8 AS allowances,
            p.deductions::float8 AS deductions, p.net_pay::float8 AS net_pay, p.paid_on, p.note,
            st.name, st.designation
     FROM staff_payslips p JOIN staff st ON st.id=p.staff_id
     WHERE p.school_id=$1 AND p.month=$2 ORDER BY st.name`,
    [req.user.school_id, month],
  )
  res.json(rows)
})

payroll.post('/payslips/generate', async (req, res) => {
  const month = req.body?.month || todayIST().slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'month must be YYYY-MM' })
  const out = await q(
    `INSERT INTO staff_payslips (school_id, staff_id, month, basic, allowances, deductions, net_pay, created_by)
     SELECT $1, st.id, $2, ss.basic, ss.allowances, ss.deductions, GREATEST(0, ss.basic + ss.allowances - ss.deductions), $3
     FROM staff st JOIN staff_salaries ss ON ss.staff_id=st.id
     WHERE st.school_id=$1 AND st.active AND (ss.basic + ss.allowances) > 0
     ON CONFLICT (staff_id, month) DO NOTHING`,
    [req.user.school_id, month, req.user.id],
  )
  audit(req, 'payroll.generate', 'payroll', month, { created: out.rowCount })
  res.json({ created: out.rowCount })
})

payroll.put('/payslips/:id/pay', async (req, res) => {
  const { paidOn = todayIST(), note } = req.body || {}
  const out = await q(
    'UPDATE staff_payslips SET paid_on=$3, note=$4 WHERE id=$1 AND school_id=$2 RETURNING *',
    [Number(req.params.id), req.user.school_id, paidOn, note?.trim() || null],
  )
  if (!out.rows[0]) return res.status(404).json({ error: 'Payslip not found' })
  res.json(out.rows[0])
})
