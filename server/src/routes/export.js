import { Router } from 'express'
import { q, audit } from '../db.js'
import { requireAuth, requireSchool, requireAdmin } from '../auth.js'

// A school can always take its own data with it: one JSON file with everything it owns. Admin only.
// Users are exported without password hashes.
const r = Router()
r.use(requireAuth, requireSchool, requireAdmin)

const TABLES = {
  classes: 'SELECT * FROM classes WHERE school_id=$1 ORDER BY id',
  students: 'SELECT * FROM students WHERE school_id=$1 ORDER BY id',
  attendance: 'SELECT a.* FROM attendance a JOIN students s ON s.id=a.student_id WHERE s.school_id=$1 ORDER BY a.date, a.id',
  staff: 'SELECT * FROM staff WHERE school_id=$1 ORDER BY id',
  users: 'SELECT id, name, username, role, active, created_at FROM users WHERE school_id=$1 ORDER BY id',
  fee_heads: 'SELECT * FROM fee_heads WHERE school_id=$1 ORDER BY id',
  fee_charges: 'SELECT * FROM fee_charges WHERE school_id=$1 ORDER BY id',
  fee_payments: 'SELECT * FROM fee_payments WHERE school_id=$1 ORDER BY id',
  exams: 'SELECT * FROM exams WHERE school_id=$1 ORDER BY id',
  exam_subjects: 'SELECT * FROM exam_subjects WHERE school_id=$1 ORDER BY id',
  marks: 'SELECT m.* FROM marks m JOIN students s ON s.id=m.student_id WHERE s.school_id=$1 ORDER BY m.exam_subject_id, m.student_id',
  notices: 'SELECT * FROM notices WHERE school_id=$1 ORDER BY id',
  admissions: 'SELECT * FROM admissions WHERE school_id=$1 ORDER BY id',
  timetable_slots: 'SELECT * FROM timetable_slots WHERE school_id=$1 ORDER BY id',
  library_books: 'SELECT * FROM library_books WHERE school_id=$1 ORDER BY id',
  library_issues: 'SELECT * FROM library_issues WHERE school_id=$1 ORDER BY id',
  transport_routes: 'SELECT * FROM transport_routes WHERE school_id=$1 ORDER BY id',
  student_transport: 'SELECT * FROM student_transport WHERE school_id=$1 ORDER BY student_id',
  staff_salaries: 'SELECT * FROM staff_salaries WHERE school_id=$1 ORDER BY staff_id',
  staff_payslips: 'SELECT * FROM staff_payslips WHERE school_id=$1 ORDER BY id',
}

r.get('/', async (req, res) => {
  const school = (await q('SELECT slug, name FROM schools WHERE id=$1', [req.user.school_id])).rows[0]
  const out = { exported_at: new Date().toISOString(), school }
  for (const [name, sql] of Object.entries(TABLES)) out[name] = (await q(sql, [req.user.school_id])).rows
  audit(req, 'school.export', 'school', req.user.school_id)
  res.set('Content-Disposition', `attachment; filename="school-export-${new Date().toISOString().slice(0, 10)}.json"`).json(out)
})

export default r
