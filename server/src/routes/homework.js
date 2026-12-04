import { Router } from 'express'
import { q, audit } from '../db.js'
import { requireAuth, requireSchool, requireRole, canAccessClass } from '../auth.js'

// /api/homework: admin and teachers post (teachers only for their own classes); students and parents read their class.
const router = Router()
router.use(requireAuth, requireSchool)

const SELECT = `SELECT h.id, h.class_id, h.subject, h.title, h.details, h.due_date::text AS due_date, h.created_at, h.created_by,
                       c.name AS class_name, c.section, u.name AS teacher_name
                FROM homework h JOIN classes c ON c.id=h.class_id LEFT JOIN users u ON u.id=h.created_by
                WHERE h.school_id=$1`

router.get('/', async (req, res) => {
  const { role, id, school_id: sid } = req.user
  const classId = Number(req.query.classId) || null
  const tail = ' ORDER BY h.due_date NULLS LAST, h.created_at DESC LIMIT 100'
  let rows
  if (role === 'student') {
    rows = (await q(`${SELECT} AND h.class_id = (SELECT s.class_id FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=$2)${tail}`, [sid, id])).rows
  } else if (role === 'parent') {
    rows = (await q(`${SELECT} AND h.class_id IN (SELECT s.class_id FROM parent_students ps JOIN students s ON s.id=ps.student_id WHERE ps.user_id=$2 AND s.class_id IS NOT NULL)${tail}`, [sid, id])).rows
  } else if (role === 'teacher') {
    rows = (await q(`${SELECT} AND h.class_id IN (SELECT tc.class_id FROM teacher_classes tc WHERE tc.user_id=$2) AND ($3::int IS NULL OR h.class_id=$3)${tail}`, [sid, id, classId])).rows
  } else if (role === 'admin') {
    rows = (await q(`${SELECT} AND ($2::int IS NULL OR h.class_id=$2)${tail}`, [sid, classId])).rows
  } else return res.status(403).json({ error: 'Not allowed' })
  res.json(rows)
})

router.post('/', requireRole('admin', 'teacher'), async (req, res) => {
  const { classId, subject, title, details, dueDate } = req.body || {}
  if (!String(subject || '').trim() || !String(title || '').trim()) return res.status(400).json({ error: 'Subject and title are required' })
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(dueDate))) return res.status(400).json({ error: 'Bad due date' })
  if (!Number(classId) || !(await canAccessClass(req.user, Number(classId)))) return res.status(403).json({ error: 'You cannot post homework for this class' })
  const { rows } = await q(
    'INSERT INTO homework (school_id, class_id, subject, title, details, due_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [req.user.school_id, Number(classId), subject.trim(), title.trim(), String(details || '').trim() || null, dueDate || null, req.user.id])
  audit(req, 'homework.create', 'homework', rows[0].id, { title: title.trim() })
  res.status(201).json({ id: rows[0].id })
})

router.delete('/:id', requireRole('admin', 'teacher'), async (req, res) => {
  const out = await q(
    `DELETE FROM homework WHERE id=$1 AND school_id=$2 AND ($3 = 'admin' OR created_by=$4)`,
    [Number(req.params.id), req.user.school_id, req.user.role, req.user.id])
  if (!out.rowCount) return res.status(404).json({ error: 'Homework not found' })
  audit(req, 'homework.delete', 'homework', req.params.id)
  res.json({ ok: true })
})

export default router
