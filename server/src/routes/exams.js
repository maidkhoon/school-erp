import { Router } from 'express'
import { q, tx, audit } from '../db.js'
import { requireAuth, requireSchool, requireRole, canAccessClass } from '../auth.js'

// Exams & results. Admin sets up exams/subjects and publishes; teachers enter marks for their own classes.
// Publishing locks marks for everyone. Accountants have no access.
const r = Router()
r.use(requireAuth, requireSchool, requireRole('admin', 'teacher'))
const admin = requireRole('admin')

const round2 = (n) => Math.round(n * 100) / 100

async function getExam(req) {
  const { rows } = await q('SELECT id, name, published FROM exams WHERE id=$1 AND school_id=$2', [Number(req.params.id), req.user.school_id])
  return rows[0]
}

// ---- grade scale (per school) ----
r.get('/grade-scale', async (req, res) => {
  const { rows } = await q('SELECT grade_scale FROM schools WHERE id=$1', [req.user.school_id])
  res.json(rows[0].grade_scale)
})

r.put('/grade-scale', admin, async (req, res) => {
  const items = req.body?.scale
  if (!Array.isArray(items) || !items.length || items.length > 15) {
    return res.status(400).json({ error: 'Provide 1 to 15 grade thresholds' })
  }
  const clean = items.map((x) => [Number(x?.[0]), String(x?.[1] || '').trim()])
  if (clean.some(([m, g]) => !Number.isFinite(m) || m < 0 || m > 100 || !g || g.length > 8)) {
    return res.status(400).json({ error: 'Each row needs a minimum % (0-100) and a short grade label' })
  }
  clean.sort((a, b) => b[0] - a[0])
  if (clean[clean.length - 1][0] !== 0) {
    return res.status(400).json({ error: 'Lowest threshold must be 0%' })
  }
  if (new Set(clean.map(([m]) => m)).size !== clean.length) {
    return res.status(400).json({ error: 'Duplicate percentage thresholds are not allowed' })
  }
  await q('UPDATE schools SET grade_scale=$1::jsonb WHERE id=$2', [JSON.stringify(clean), req.user.school_id])
  audit(req, 'exam.grade_scale', 'school', req.user.school_id, { count: clean.length })
  res.json(clean)
})

// ---- combined multi-exam weighted result ----
r.get('/combined', async (req, res) => {
  const classId = Number(req.query.classId)
  if (!classId || !(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  const examIds = String(req.query.examIds || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  const rawWeights = String(req.query.weights || '').split(',').map(Number)
  if (examIds.length < 2) return res.status(400).json({ error: 'Select at least 2 exams' })
  const weights = examIds.map((_, i) => (Number.isFinite(rawWeights[i]) && rawWeights[i] > 0 ? rawWeights[i] : 1))
  const weightSum = weights.reduce((a, b) => a + b, 0)

  const examsRows = (await q('SELECT id, name, published FROM exams WHERE school_id=$1 AND id = ANY($2::int[])', [req.user.school_id, examIds])).rows
  const examMap = new Map(examsRows.map((e) => [e.id, e]))
  if (examIds.some((id) => !examMap.has(id))) return res.status(404).json({ error: 'One or more exams not found' })

  const scale = (await q('SELECT grade_scale FROM schools WHERE id=$1', [req.user.school_id])).rows[0].grade_scale
  const students = (await q('SELECT id, name, admission_no, roll_no FROM students WHERE school_id=$1 AND class_id=$2 AND active ORDER BY roll_no NULLS LAST, name', [req.user.school_id, classId])).rows
  const sheets = await Promise.all(examIds.map((eid) => sheet(req.user.school_id, eid, classId)))

  const rows = students.map((st) => {
    const perExam = sheets.map((sh) => sh.rows.find((x) => x.id === st.id))
    const complete = perExam.every((r0) => r0 && r0.percent != null)
    const weightedPercent = complete
      ? round2(perExam.reduce((acc, r0, i) => acc + (r0.percent * weights[i]) / weightSum, 0))
      : null
    const grade = weightedPercent != null ? (scale.find(([min]) => weightedPercent >= min)?.[1] ?? null) : null
    const result = !complete ? 'PENDING' : perExam.some((r0) => r0.result === 'FAIL') ? 'FAIL' : 'PASS'
    return {
      ...st,
      exams: perExam.map((r0) => (r0 ? { total: r0.total, percent: r0.percent, result: r0.result } : null)),
      percent: weightedPercent,
      grade,
      result,
      rank: null,
    }
  })
  const done = rows.filter((x) => x.result !== 'PENDING').sort((a, b) => b.percent - a.percent)
  done.forEach((x, i) => { x.rank = i > 0 && x.percent === done[i - 1].percent ? done[i - 1].rank : i + 1 })
  res.json({
    exams: examIds.map((id, i) => ({ ...examMap.get(id), weight: round2((weights[i] / weightSum) * 100) })),
    rows,
  })
})

// ---- exams ----
r.get('/', async (req, res) => {
  res.json((await q('SELECT id, name, published FROM exams WHERE school_id=$1 ORDER BY id DESC', [req.user.school_id])).rows)
})
r.post('/', admin, async (req, res) => {
  const name = String(req.body?.name || '').trim()
  if (!name) return res.status(400).json({ error: 'Exam name required' })
  try {
    const { rows } = await q('INSERT INTO exams (school_id, name) VALUES ($1,$2) RETURNING id, name, published', [req.user.school_id, name])
    audit(req, 'exam.create', 'exam', rows[0].id, { name })
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'An exam with that name already exists' })
    throw e
  }
})
r.put('/:id/publish', admin, async (req, res) => {
  const published = !!req.body?.published
  const out = await q('UPDATE exams SET published=$1 WHERE id=$2 AND school_id=$3', [published, Number(req.params.id), req.user.school_id])
  if (!out.rowCount) return res.status(404).json({ error: 'Exam not found' })
  audit(req, published ? 'exam.publish' : 'exam.unpublish', 'exam', req.params.id)
  res.json({ ok: true })
})

// ---- subjects of an exam for one class ----
r.get('/:id/subjects', async (req, res) => {
  const classId = Number(req.query.classId)
  if (!(await getExam(req))) return res.status(404).json({ error: 'Exam not found' })
  if (!(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  const { rows } = await q('SELECT id, subject, max_marks, pass_marks, theory_max, internal_max FROM exam_subjects WHERE school_id=$1 AND exam_id=$2 AND class_id=$3 ORDER BY id', [req.user.school_id, Number(req.params.id), classId])
  res.json(rows)
})

// Replace the subject list. Subjects left out are removed together with their marks.
r.put('/:id/subjects', admin, async (req, res) => {
  const exam = await getExam(req)
  if (!exam) return res.status(404).json({ error: 'Exam not found' })
  if (exam.published) return res.status(409).json({ error: 'Results are published. Unpublish to change subjects.' })
  const { classId, items } = req.body || {}
  if (!(await canAccessClass(req.user, Number(classId)))) return res.status(400).json({ error: 'Unknown class' })
  if (!Array.isArray(items)) return res.status(400).json({ error: 'items required' })
  const clean = items.map((i) => {
    const hasSplit = i.theoryMax !== undefined && i.theoryMax !== '' && i.theoryMax !== null
    const theory = hasSplit ? Number(i.theoryMax) : null
    const internal = hasSplit ? Number(i.internalMax || 0) : null
    const max = hasSplit ? theory + internal : Number(i.maxMarks)
    return { subject: String(i.subject || '').trim(), max, pass: Number(i.passMarks), theory, internal }
  })
  if (clean.some((i) =>
    !i.subject || !Number.isInteger(i.max) || i.max <= 0 || !Number.isInteger(i.pass) || i.pass < 0 || i.pass > i.max ||
    (i.theory !== null && (!Number.isInteger(i.theory) || i.theory < 0 || !Number.isInteger(i.internal) || i.internal < 0))
  )) {
    return res.status(400).json({ error: 'Each subject needs a name, valid max/split marks, and pass marks between 0 and max' })
  }
  if (new Set(clean.map((i) => i.subject.toLowerCase())).size !== clean.length) return res.status(400).json({ error: 'Duplicate subject names' })
  const c = await tx()
  try {
    for (const i of clean) {
      await c.query(
        `INSERT INTO exam_subjects (school_id, exam_id, class_id, subject, max_marks, pass_marks, theory_max, internal_max) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (exam_id, class_id, subject) DO UPDATE SET max_marks=EXCLUDED.max_marks, pass_marks=EXCLUDED.pass_marks, theory_max=EXCLUDED.theory_max, internal_max=EXCLUDED.internal_max`,
        [req.user.school_id, exam.id, Number(classId), i.subject, i.max, i.pass, i.theory, i.internal])
    }
    await c.query('DELETE FROM exam_subjects WHERE exam_id=$1 AND class_id=$2 AND NOT (subject = ANY($3::text[]))', [exam.id, Number(classId), clean.map((i) => i.subject)])
    const bad = await c.query(
      `SELECT 1 FROM marks m JOIN exam_subjects es ON es.id=m.exam_subject_id WHERE es.exam_id=$1 AND es.class_id=$2 AND m.marks > es.max_marks LIMIT 1`, [exam.id, Number(classId)])
    if (bad.rows.length) { await c.query('ROLLBACK'); return res.status(409).json({ error: 'Some entered marks are higher than the new maximum. Correct those marks first.' }) }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  audit(req, 'exam_subjects.save', 'exam', exam.id, { classId, count: clean.length })
  res.json({ ok: true })
})

// ---- marks entry ----
r.get('/:id/marks', async (req, res) => {
  const classId = Number(req.query.classId), subjectId = Number(req.query.subjectId)
  if (!(await getExam(req))) return res.status(404).json({ error: 'Exam not found' })
  if (!(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  const sub = await q('SELECT id, subject, max_marks, pass_marks, theory_max, internal_max FROM exam_subjects WHERE id=$1 AND exam_id=$2 AND class_id=$3 AND school_id=$4', [subjectId, Number(req.params.id), classId, req.user.school_id])
  if (!sub.rows[0]) return res.status(404).json({ error: 'Subject not found' })
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, s.roll_no, m.marks::float8 AS marks, m.theory_marks::float8 AS theory_marks, m.internal_marks::float8 AS internal_marks,
            COALESCE(m.absent, FALSE) AS absent, (m.student_id IS NOT NULL) AS entered
     FROM students s LEFT JOIN marks m ON m.student_id=s.id AND m.exam_subject_id=$1
     WHERE s.school_id=$2 AND s.class_id=$3 AND s.active ORDER BY s.roll_no NULLS LAST, s.name`, [subjectId, req.user.school_id, classId])
  res.json({ subject: sub.rows[0], students: rows })
})

r.put('/:id/marks', async (req, res) => {
  const exam = await getExam(req)
  if (!exam) return res.status(404).json({ error: 'Exam not found' })
  if (exam.published) return res.status(409).json({ error: 'Results are published and locked.' })
  const { classId, subjectId, records } = req.body || {}
  if (!(await canAccessClass(req.user, Number(classId)))) return res.status(403).json({ error: 'Not your class' })
  const sub = (await q('SELECT id, max_marks, theory_max, internal_max FROM exam_subjects WHERE id=$1 AND exam_id=$2 AND class_id=$3 AND school_id=$4', [Number(subjectId), exam.id, Number(classId), req.user.school_id])).rows[0]
  if (!sub) return res.status(404).json({ error: 'Subject not found' })
  if (!Array.isArray(records) || !records.length) return res.status(400).json({ error: 'No records' })
  const split = sub.theory_max !== null
  const clean = records.map((x) => {
    if (x.absent) return { studentId: Number(x.studentId), absent: true, marks: null, theory: null, internal: null }
    if (split && (x.theoryMarks !== undefined || x.internalMarks !== undefined)) {
      const th = round2(Number(x.theoryMarks || 0))
      const intl = round2(Number(x.internalMarks || 0))
      return { studentId: Number(x.studentId), absent: false, marks: round2(th + intl), theory: th, internal: intl }
    }
    return { studentId: Number(x.studentId), absent: false, marks: round2(Number(x.marks)), theory: null, internal: null }
  })
  if (clean.some((x) => !x.absent && (!(x.marks >= 0 && x.marks <= sub.max_marks) || (split && x.theory !== null && (x.theory < 0 || x.theory > sub.theory_max || x.internal < 0 || x.internal > sub.internal_max))))) {
    return res.status(400).json({ error: `Marks must be within 0 and ${sub.max_marks}${split ? ` (Theory max ${sub.theory_max}, Internal max ${sub.internal_max})` : ''}` })
  }
  const ids = clean.map((x) => x.studentId)
  const valid = await q('SELECT id FROM students WHERE school_id=$1 AND class_id=$2 AND active AND id = ANY($3::int[])', [req.user.school_id, Number(classId), ids])
  if (valid.rows.length !== new Set(ids).size) return res.status(400).json({ error: 'Some students do not belong to this class' })
  const c = await tx()
  try {
    for (const x of clean) {
      await c.query(
        `INSERT INTO marks (exam_subject_id, student_id, marks, theory_marks, internal_marks, absent, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (exam_subject_id, student_id) DO UPDATE SET marks=EXCLUDED.marks, theory_marks=EXCLUDED.theory_marks, internal_marks=EXCLUDED.internal_marks, absent=EXCLUDED.absent, entered_by=EXCLUDED.entered_by, updated_at=now()`,
        [sub.id, x.studentId, x.marks, x.theory, x.internal, x.absent, req.user.id])
    }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  audit(req, 'marks.save', 'exam_subject', sub.id, { count: clean.length })
  res.json({ ok: true, saved: clean.length })
})

// ---- remarks & co-scholastic grades ----
r.get('/:id/remarks', async (req, res) => {
  const classId = Number(req.query.classId)
  if (!(await getExam(req))) return res.status(404).json({ error: 'Exam not found' })
  if (!(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  const { rows } = await q(
    `SELECT s.id, s.name, s.roll_no, s.admission_no, COALESCE(n.remark, '') AS remark, COALESCE(n.co_grades, '{}'::jsonb) AS co_grades
     FROM students s LEFT JOIN exam_student_notes n ON n.student_id=s.id AND n.exam_id=$1
     WHERE s.school_id=$2 AND s.class_id=$3 AND s.active ORDER BY s.roll_no NULLS LAST, s.name`,
    [Number(req.params.id), req.user.school_id, classId],
  )
  res.json(rows)
})

r.put('/:id/remarks', async (req, res) => {
  const exam = await getExam(req)
  if (!exam) return res.status(404).json({ error: 'Exam not found' })
  if (exam.published) return res.status(409).json({ error: 'Results are published and locked.' })
  const { classId, records } = req.body || {}
  if (!(await canAccessClass(req.user, Number(classId)))) return res.status(403).json({ error: 'Not your class' })
  if (!Array.isArray(records) || !records.length) return res.status(400).json({ error: 'No records' })
  const ids = records.map((x) => Number(x.studentId))
  const valid = await q('SELECT id FROM students WHERE school_id=$1 AND class_id=$2 AND active AND id = ANY($3::int[])', [req.user.school_id, Number(classId), ids])
  if (valid.rows.length !== new Set(ids).size) return res.status(400).json({ error: 'Some students do not belong to this class' })
  const c = await tx()
  try {
    for (const x of records) {
      const remark = String(x.remark || '').trim().slice(0, 300)
      const co = x.coGrades && typeof x.coGrades === 'object' ? x.coGrades : {}
      await c.query(
        `INSERT INTO exam_student_notes (school_id, exam_id, student_id, remark, co_grades, updated_by) VALUES ($1,$2,$3,$4,$5::jsonb,$6)
         ON CONFLICT (exam_id, student_id) DO UPDATE SET remark=EXCLUDED.remark, co_grades=EXCLUDED.co_grades, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [req.user.school_id, exam.id, Number(x.studentId), remark || null, JSON.stringify(co), req.user.id],
      )
    }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  audit(req, 'exam_remarks.save', 'exam', exam.id, { classId, count: records.length })
  res.json({ ok: true, saved: records.length })
})

// ---- results ----
export async function sheet(schoolId, examId, classId) {
  const subjects = (await q('SELECT id, subject, max_marks, pass_marks, theory_max, internal_max FROM exam_subjects WHERE school_id=$1 AND exam_id=$2 AND class_id=$3 ORDER BY id', [schoolId, examId, classId])).rows
  const students = (await q('SELECT id, name, admission_no, roll_no FROM students WHERE school_id=$1 AND class_id=$2 AND active ORDER BY roll_no NULLS LAST, name', [schoolId, classId])).rows
  const marks = subjects.length ? (await q('SELECT exam_subject_id, student_id, marks::float8 AS marks, theory_marks::float8 AS theory_marks, internal_marks::float8 AS internal_marks, absent FROM marks WHERE exam_subject_id = ANY($1::int[])', [subjects.map((s) => s.id)])).rows : []
  const notesRows = (await q('SELECT student_id, remark, co_grades FROM exam_student_notes WHERE school_id=$1 AND exam_id=$2', [schoolId, examId])).rows
  const scale = (await q('SELECT grade_scale FROM schools WHERE id=$1', [schoolId])).rows[0].grade_scale
  const byKey = new Map(marks.map((m) => [`${m.exam_subject_id}:${m.student_id}`, m]))
  const noteByStudent = new Map(notesRows.map((n) => [n.student_id, n]))
  const maxTotal = subjects.reduce((a, s) => a + s.max_marks, 0)

  const rows = students.map((st) => {
    const cells = subjects.map((sub) => {
      const m = byKey.get(`${sub.id}:${st.id}`)
      if (!m) return null
      return {
        marks: m.absent ? null : m.marks,
        theoryMarks: m.absent ? null : m.theory_marks,
        internalMarks: m.absent ? null : m.internal_marks,
        absent: m.absent,
        failed: m.absent || m.marks < sub.pass_marks,
      }
    })
    const complete = subjects.length > 0 && cells.every(Boolean)
    const total = round2(cells.reduce((a, c) => a + (c?.marks || 0), 0))
    const percent = complete ? round2((total / maxTotal) * 100) : null
    const grade = complete ? (scale.find(([min]) => percent >= min)?.[1] ?? null) : null
    const result = !complete ? 'PENDING' : cells.some((c) => c.failed) ? 'FAIL' : 'PASS'
    const note = noteByStudent.get(st.id)
    return { ...st, cells, total, percent, grade, result, rank: null, remark: note?.remark || null, coGrades: note?.co_grades || {} }
  })
  const done = rows.filter((x) => x.result !== 'PENDING').sort((a, b) => b.total - a.total)
  done.forEach((x, i) => { x.rank = i > 0 && x.total === done[i - 1].total ? done[i - 1].rank : i + 1 })
  return { subjects, maxTotal, rows }
}

r.get('/:id/results', async (req, res) => {
  const classId = Number(req.query.classId)
  const exam = await getExam(req)
  if (!exam) return res.status(404).json({ error: 'Exam not found' })
  if (!(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  res.json({ exam, ...(await sheet(req.user.school_id, exam.id, classId)) })
})

r.get('/:id/reportcard/:studentId', async (req, res) => {
  const exam = await getExam(req)
  if (!exam) return res.status(404).json({ error: 'Exam not found' })
  const st = (await q('SELECT s.id, s.class_id, s.name, s.admission_no, s.roll_no, s.guardian_name, c.name AS class_name, c.section FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=$1 AND s.school_id=$2', [Number(req.params.studentId), req.user.school_id])).rows[0]
  if (!st || !st.class_id) return res.status(404).json({ error: 'Student not found' })
  if (!(await canAccessClass(req.user, st.class_id))) return res.status(403).json({ error: 'Not your class' })
  const data = await sheet(req.user.school_id, exam.id, st.class_id)
  const row = data.rows.find((x) => x.id === st.id)
  const school = (await q('SELECT name FROM schools WHERE id=$1', [req.user.school_id])).rows[0].name
  res.json({ school, exam, student: st, subjects: data.subjects, maxTotal: data.maxTotal, classSize: data.rows.length, card: row })
})

export default r
