import { Router } from 'express'
import { q, pool, tx, todayIST, audit } from '../db.js'
import { sendSms, normalizePhone } from '../sms.js'
import { requireAuth, requireAdmin, requireSchool, notParent, canAccessClass } from '../auth.js'

const r = Router()
r.use(requireAuth, requireSchool, notParent)

const STATUS = ['P', 'A', 'L']
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')

// Teachers may only mark today. Admin may mark/correct any past or present date. Nobody can mark the future.
function checkDate(user, date) {
  if (!isDate(date)) return 'Invalid date'
  const today = todayIST()
  if (date > today) return 'Cannot mark attendance for a future date'
  if (user.role !== 'admin' && date !== today) return "Teachers can only mark today's attendance. Ask the admin to correct past dates."
  return null
}

// ---------- student attendance ----------
r.get('/attendance', async (req, res) => {
  const classId = Number(req.query.classId)
  const date = req.query.date || todayIST()
  if (!classId || !isDate(date)) return res.status(400).json({ error: 'classId and valid date required' })
  if (!(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  const { rows } = await q(
    `SELECT s.id, s.admission_no, s.name, s.roll_no, s.guardian_name, s.guardian_phone, a.status
     FROM students s LEFT JOIN attendance a ON a.student_id=s.id AND a.date=$2
     WHERE s.class_id=$1 AND s.active ORDER BY s.roll_no NULLS LAST, s.name`,
    [classId, date],
  )
  res.json({ date, editable: !checkDate(req.user, date), students: rows })
})

r.put('/attendance', async (req, res) => {
  const { classId, date, records } = req.body || {}
  const err = checkDate(req.user, date)
  if (err) return res.status(400).json({ error: err })
  if (!Array.isArray(records) || !records.length) return res.status(400).json({ error: 'No records' })
  if (!(await canAccessClass(req.user, Number(classId)))) return res.status(403).json({ error: 'Not your class' })
  if (records.some((x) => !STATUS.includes(x.status))) return res.status(400).json({ error: 'Invalid status' })

  const ids = records.map((x) => Number(x.studentId))
  const valid = await q('SELECT id FROM students WHERE class_id=$1 AND school_id=$3 AND active AND id = ANY($2)', [Number(classId), ids, req.user.school_id])
  if (valid.rows.length !== new Set(ids).size) return res.status(400).json({ error: 'Some students do not belong to this class' })

  const c = await tx()
  try {
    for (const x of records) {
      await c.query(
        `INSERT INTO attendance (student_id,date,status,marked_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (student_id,date) DO UPDATE SET status=EXCLUDED.status, marked_by=EXCLUDED.marked_by, marked_at=now()`,
        [Number(x.studentId), date, x.status, req.user.id],
      )
    }
    await c.query('COMMIT')
    audit(req, 'attendance.save', 'class', classId, { date, count: records.length })
    if (process.env.AUTO_ABSENT_ALERT === 'true') {
      const absentIds = records.filter((x) => x.status === 'A').map((x) => Number(x.studentId))
      if (absentIds.length) {
        const { rows: sts } = await q(
          `SELECT s.id, s.name, s.guardian_name, s.guardian_phone, sc.name AS school_name
           FROM students s JOIN schools sc ON sc.id=s.school_id
           WHERE s.id = ANY($1::int[]) AND s.school_id=$2
             AND NOT EXISTS (SELECT 1 FROM alert_log l WHERE l.student_id=s.id AND l.date=$3 AND l.channel='sms')`,
          [absentIds, req.user.school_id, date],
        )
        for (const s of sts) {
          const to = normalizePhone(s.guardian_phone)
          if (!to) continue
          sendSms({
            to,
            type: 'absent_alert',
            message: `Namaste ${s.guardian_name || ''}, ${s.name} is absent today (${date}). - ${s.school_name}`,
          }).then(() => pool.query("INSERT INTO alert_log (student_id,date,channel,sent_by) VALUES ($1,$2,'sms',$3) ON CONFLICT DO NOTHING", [s.id, date, req.user.id]))
            .catch((e) => console.error('auto absent sms failed:', e.message))
        }
      }
    }
    res.json({ ok: true, saved: records.length })
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
})

// ---------- reports (admin) ----------
r.get('/reports/summary', requireAdmin, async (req, res) => {
  const date = req.query.date || todayIST()
  const { rows } = await q(
    `SELECT c.id AS class_id, c.name, c.section,
       count(s.id)::int AS total,
       count(a.id) FILTER (WHERE a.status='P')::int AS present,
       count(a.id) FILTER (WHERE a.status='A')::int AS absent,
       count(a.id) FILTER (WHERE a.status='L')::int AS leave,
       (count(s.id) - count(a.id))::int AS unmarked
     FROM classes c
     LEFT JOIN students s ON s.class_id=c.id AND s.active
     LEFT JOIN attendance a ON a.student_id=s.id AND a.date=$1
     WHERE c.school_id=$2
     GROUP BY c.id ORDER BY c.id`,
    [date, req.user.school_id],
  )
  res.json({ date, classes: rows })
})

r.get('/reports/monthly', requireAdmin, async (req, res) => {
  const classId = Number(req.query.classId)
  const month = req.query.month // YYYY-MM
  if (!classId || !/^\d{4}-\d{2}$/.test(month || '')) return res.status(400).json({ error: 'classId and month (YYYY-MM) required' })
  if (!(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Unknown class' })
  const start = `${month}-01`
  const { rows } = await q(
    `SELECT s.id, s.admission_no, s.name, s.roll_no,
       count(a.id) FILTER (WHERE a.status='P')::int AS present,
       count(a.id) FILTER (WHERE a.status='A')::int AS absent,
       count(a.id) FILTER (WHERE a.status='L')::int AS leave,
       count(a.id)::int AS marked_days
     FROM students s
     LEFT JOIN attendance a ON a.student_id=s.id AND a.date >= $2::date AND a.date < ($2::date + interval '1 month')
     WHERE s.class_id=$1 AND s.active GROUP BY s.id ORDER BY s.roll_no NULLS LAST, s.name`,
    [classId, start],
  )
  res.json(rows.map((x) => ({ ...x, percent: x.marked_days ? Math.round((x.present / x.marked_days) * 1000) / 10 : null })))
})

// Absentees for a date, with guardian phone, to alert parents
r.get('/reports/absent', async (req, res) => {
  const date = req.query.date || todayIST()
  const classId = req.query.classId ? Number(req.query.classId) : null
  if (req.user.role !== 'admin' && !(classId && (await canAccessClass(req.user, classId)))) return res.status(403).json({ error: 'Not your class' })
  const params = [date, req.user.school_id]
  let extra = ''
  if (classId) { params.push(classId); extra = ` AND s.class_id=$${params.length}` }
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, s.guardian_name, s.guardian_phone, c.name AS class_name, c.section,
            EXISTS (SELECT 1 FROM alert_log l WHERE l.student_id=s.id AND l.date=$1) AS alerted
     FROM attendance a JOIN students s ON s.id=a.student_id LEFT JOIN classes c ON c.id=s.class_id
     WHERE a.date=$1 AND a.status='A' AND s.active AND s.school_id=$2${extra} ORDER BY c.id, s.roll_no NULLS LAST, s.name`,
    params,
  )
  res.json({ date, absentees: rows })
})

r.post('/alerts/log', async (req, res) => {
  const { studentId, date } = req.body || {}
  if (!isDate(date)) return res.status(400).json({ error: 'Invalid date' })
  const { rows } = await q('SELECT class_id FROM students WHERE id=$1 AND school_id=$2', [Number(studentId), req.user.school_id])
  if (!rows[0]) return res.status(404).json({ error: 'Student not found' })
  if (req.user.role !== 'admin' && !(await canAccessClass(req.user, rows[0].class_id))) return res.status(403).json({ error: 'Not your class' })
  await q(`INSERT INTO alert_log (student_id,date,channel,sent_by) VALUES ($1,$2,'whatsapp',$3) ON CONFLICT DO NOTHING`, [Number(studentId), date, req.user.id])
  res.json({ ok: true })
})

// ---------- staff + staff attendance (admin) ----------
r.get('/staff', requireAdmin, async (req, res) => {
  const { rows } = await q('SELECT * FROM staff WHERE school_id=$1 AND active ORDER BY name', [req.user.school_id])
  res.json(rows)
})
r.post('/staff', requireAdmin, async (req, res) => {
  const { name, designation, phone, blood_group, rfid_tag, photo } = req.body || {}
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' })
  if (photo && (typeof photo !== 'string' || photo.length > 150000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo))) {
    return res.status(400).json({ error: 'Photo must be a PNG, JPEG or WebP image under 100 KB' })
  }
  try {
    const { rows } = await q('INSERT INTO staff (school_id,name,designation,phone,blood_group,rfid_tag,photo) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [req.user.school_id, name.trim(), designation || null, phone || null, blood_group?.trim().slice(0, 10) || null, rfid_tag?.trim().slice(0, 64) || null, photo || null])
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'RFID tag already assigned' })
    throw e
  }
})
r.put('/staff/:id', requireAdmin, async (req, res) => {
  const { name, designation, phone, blood_group, rfid_tag, photo } = req.body || {}
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' })
  if (photo && (typeof photo !== 'string' || photo.length > 150000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo))) {
    return res.status(400).json({ error: 'Photo must be a PNG, JPEG or WebP image under 100 KB' })
  }
  try {
    const out = await q(
      'UPDATE staff SET name=$1, designation=$2, phone=$3, blood_group=$4, rfid_tag=$5, photo=COALESCE($6, photo) WHERE id=$7 AND school_id=$8',
      [name.trim(), designation || null, phone || null, blood_group?.trim().slice(0, 10) || null, rfid_tag?.trim().slice(0, 64) || null, photo || null, Number(req.params.id), req.user.school_id],
    )
    if (photo === null) await q('UPDATE staff SET photo=NULL WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
    if (!out.rowCount) return res.status(404).json({ error: 'Staff member not found' })
    res.json({ ok: true })
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'RFID tag already assigned' })
    throw e
  }
})
r.delete('/staff/:id', requireAdmin, async (req, res) => {
  const out = await q('UPDATE staff SET active=FALSE WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Staff member not found' })
  res.json({ ok: true })
})

r.get('/staff-attendance', requireAdmin, async (req, res) => {
  const date = req.query.date || todayIST()
  if (!isDate(date)) return res.status(400).json({ error: 'Invalid date' })
  const { rows } = await q(
    `SELECT s.id, s.name, s.designation, a.status FROM staff s LEFT JOIN staff_attendance a ON a.staff_id=s.id AND a.date=$1 WHERE s.school_id=$2 AND s.active ORDER BY s.name`,
    [date, req.user.school_id],
  )
  res.json({ date, staff: rows })
})
r.put('/staff-attendance', requireAdmin, async (req, res) => {
  const { date, records } = req.body || {}
  if (!isDate(date) || date > todayIST()) return res.status(400).json({ error: 'Invalid or future date' })
  if (!Array.isArray(records) || records.some((x) => !STATUS.includes(x.status))) return res.status(400).json({ error: 'Invalid records' })
  const ids = records.map((x) => Number(x.staffId))
  const own = await q('SELECT id FROM staff WHERE school_id=$1 AND id = ANY($2)', [req.user.school_id, ids])
  if (own.rows.length !== new Set(ids).size) return res.status(400).json({ error: 'Unknown staff member' })
  for (const x of records) {
    await q(
      `INSERT INTO staff_attendance (staff_id,date,status,marked_by) VALUES ($1,$2,$3,$4)
       ON CONFLICT (staff_id,date) DO UPDATE SET status=EXCLUDED.status, marked_by=EXCLUDED.marked_by`,
      [Number(x.staffId), date, x.status, req.user.id],
    )
  }
  audit(req, 'staff_attendance.save', 'staff', null, { date, count: records.length })
  res.json({ ok: true })
})

export default r
