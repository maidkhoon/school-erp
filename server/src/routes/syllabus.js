import { Router } from 'express'
import { q, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole, canAccessClass } from '../auth.js'

const r = Router()
r.use(requireAuth, requireSchool)

r.get('/', async (req, res) => {
  let classId = req.query.classId ? Number(req.query.classId) : null
  if (req.user.role === 'student') {
    const st = (await q('SELECT s.class_id FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=$1', [req.user.id])).rows[0]
    classId = st?.class_id || null
    if (!classId) return res.json({ topics: [], summary: [] })
  } else if (req.user.role === 'parent') {
    if (!classId) return res.status(400).json({ error: 'classId required' })
    const own = await q('SELECT 1 FROM parent_students ps JOIN students s ON s.id=ps.student_id WHERE ps.user_id=$1 AND s.class_id=$2 AND s.school_id=$3', [req.user.id, classId, req.user.school_id])
    if (!own.rows.length) return res.status(403).json({ error: 'Not allowed' })
  } else if (['admin', 'teacher'].includes(req.user.role)) {
    if (!classId || !(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  } else {
    return res.status(403).json({ error: 'Not allowed' })
  }

  const topics = (await q(
    `SELECT t.*, u.name AS updated_by_name
     FROM syllabus_topics t LEFT JOIN users u ON u.id=t.updated_by
     WHERE t.school_id=$1 AND t.class_id=$2
     ORDER BY t.subject, t.id`,
    [req.user.school_id, classId],
  )).rows

  const bySubj = new Map()
  for (const t of topics) {
    const cur = bySubj.get(t.subject) || { subject: t.subject, total: 0, completed: 0, in_progress: 0 }
    cur.total++
    if (t.status === 'completed') cur.completed++
    else if (t.status === 'in_progress') cur.in_progress++
    bySubj.set(t.subject, cur)
  }
  const summary = [...bySubj.values()].map((s) => ({
    ...s,
    percent: s.total ? Math.round((s.completed / s.total) * 100) : 0,
  }))
  res.json({ topics, summary })
})

r.post('/', requireRole('admin', 'teacher'), async (req, res) => {
  const { classId, subject, chapterName, status = 'pending' } = req.body || {}
  const cid = Number(classId)
  const sub = String(subject || '').trim().slice(0, 80)
  const chap = String(chapterName || '').trim().slice(0, 140)
  if (!cid || !sub || !chap) return res.status(400).json({ error: 'Class, subject, and chapter name required' })
  if (!['pending', 'in_progress', 'completed'].includes(status)) return res.status(400).json({ error: 'Invalid status' })
  if (!(await canAccessClass(req.user, cid))) return res.status(403).json({ error: 'Not your class' })

  try {
    const { rows } = await q(
      `INSERT INTO syllabus_topics (school_id, class_id, subject, chapter_name, status, completed_on, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.school_id, cid, sub, chap, status, status === 'completed' ? todayIST() : null, req.user.id],
    )
    audit(req, 'syllabus.create', 'syllabus_topic', rows[0].id, { subject: sub })
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Chapter already exists for this subject' })
    throw e
  }
})

r.put('/:id', requireRole('admin', 'teacher'), async (req, res) => {
  const id = Number(req.params.id)
  const cur = (await q('SELECT * FROM syllabus_topics WHERE id=$1 AND school_id=$2', [id, req.user.school_id])).rows[0]
  if (!cur) return res.status(404).json({ error: 'Topic not found' })
  if (!(await canAccessClass(req.user, cur.class_id))) return res.status(403).json({ error: 'Not your class' })

  const status = req.body?.status
  if (!['pending', 'in_progress', 'completed'].includes(status)) return res.status(400).json({ error: 'Invalid status' })
  const completedOn = status === 'completed' ? (cur.completed_on || todayIST()) : null
  const { rows } = await q(
    'UPDATE syllabus_topics SET status=$1, completed_on=$2, updated_by=$3, updated_at=now() WHERE id=$4 AND school_id=$5 RETURNING *',
    [status, completedOn, req.user.id, id, req.user.school_id],
  )
  res.json(rows[0])
})

r.delete('/:id', requireRole('admin', 'teacher'), async (req, res) => {
  const id = Number(req.params.id)
  const cur = (await q('SELECT class_id FROM syllabus_topics WHERE id=$1 AND school_id=$2', [id, req.user.school_id])).rows[0]
  if (!cur) return res.status(404).json({ error: 'Topic not found' })
  if (!(await canAccessClass(req.user, cur.class_id))) return res.status(403).json({ error: 'Not your class' })
  await q('DELETE FROM syllabus_topics WHERE id=$1 AND school_id=$2', [id, req.user.school_id])
  res.json({ ok: true })
})

export default r
