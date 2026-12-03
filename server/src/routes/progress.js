import { Router } from 'express'
import { q, tx, audit } from '../db.js'
import { requireAuth, requireSchool, requireRole, canAccessClass } from '../auth.js'

// Progress card: skills scored 0-10, like a parent-teacher meeting.
//  - 'school' skills are rated by the teacher (admin too), 'home' skills by the parent. The two lists are different.
//  - teacher: only students of classes in teacher_classes. parent: only own children (parent_students), home skills only.
//  - student login: reads own card only. admin: reads everything.
const r = Router()
r.use(requireAuth, requireSchool, requireRole('admin', 'teacher', 'parent', 'student'))

const DEFAULTS = {
  school: ['Reading', 'Writing', 'Maths', 'Speaking', 'Class participation', 'Discipline', 'Neatness', 'Teamwork', 'Creativity'],
  home: ['Helping at home', 'Hygiene & cleanliness', 'Homework habit', 'Respect for elders', 'Sleep routine', 'Reading at home', 'Screen-time discipline', 'Honesty'],
}
// A school's first visit adds the default lists. Skills are only ever deactivated, so the count never drops back to 0.
async function seedDefaults(schoolId) {
  const n = (await q('SELECT count(*)::int AS n FROM progress_skills WHERE school_id=$1', [schoolId])).rows[0].n
  if (n) return
  for (const [category, names] of Object.entries(DEFAULTS))
    for (const [i, name] of names.entries())
      await q('INSERT INTO progress_skills (school_id, name, category, sort_order) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [schoolId, name, category, i])
}

// ---- skills ----
r.get('/skills', async (req, res) => {
  await seedDefaults(req.user.school_id)
  const all = req.query.all === '1' && ['admin', 'teacher'].includes(req.user.role)
  const { rows } = await q(
    `SELECT id, name, category, sort_order, active FROM progress_skills WHERE school_id=$1 ${all ? '' : 'AND active'} ORDER BY category DESC, sort_order, id`, [req.user.school_id])
  res.json(rows)
})

const skillName = (v) => { const s = String(v ?? '').trim(); return s.length >= 1 && s.length <= 60 ? s : null }

r.post('/skills', requireRole('admin', 'teacher'), async (req, res) => {
  const { category } = req.body || {}
  const name = skillName(req.body?.name)
  if (!name || !['school', 'home'].includes(category)) return res.status(400).json({ error: 'Skill name (up to 60 characters) and category school/home are required' })
  await seedDefaults(req.user.school_id)
  const { rows } = await q(
    `INSERT INTO progress_skills (school_id, name, category, sort_order)
     VALUES ($1,$2,$3,(SELECT COALESCE(max(sort_order),0)+1 FROM progress_skills WHERE school_id=$1 AND category=$3))
     ON CONFLICT (school_id, category, name) DO UPDATE SET active=TRUE RETURNING id`, [req.user.school_id, name, category])
  audit(req, 'progress.skill_add', 'progress_skill', rows[0].id, { name, category })
  res.status(201).json({ id: rows[0].id })
})

r.put('/skills/:id', requireRole('admin', 'teacher'), async (req, res) => {
  const { active } = req.body || {}
  const name = req.body?.name === undefined ? null : skillName(req.body.name)
  if (req.body?.name !== undefined && !name) return res.status(400).json({ error: 'Skill name must be 1-60 characters' })
  try {
    const out = await q('UPDATE progress_skills SET name=COALESCE($1,name), active=COALESCE($2,active) WHERE id=$3 AND school_id=$4',
      [name, typeof active === 'boolean' ? active : null, Number(req.params.id), req.user.school_id])
    if (!out.rowCount) return res.status(404).json({ error: 'Skill not found' })
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'That skill already exists' })
    throw e
  }
  audit(req, 'progress.skill_edit', 'progress_skill', req.params.id)
  res.json({ ok: true })
})

// ---- who may touch which student's card. Returns the student plus which skills the caller may rate, or null ----
async function access(req, studentId) {
  if (!Number.isInteger(studentId)) return null
  const { rows } = await q(
    `SELECT s.id, s.name, s.admission_no, s.roll_no, s.guardian_name, s.class_id, c.name AS class_name, c.section
     FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=$1 AND s.school_id=$2 AND s.active`, [studentId, req.user.school_id])
  const st = rows[0]
  if (!st) return null
  const { role, id, school_id } = req.user
  if (role === 'admin') return { st, rates: 'school' }
  if (role === 'teacher') return st.class_id && await canAccessClass(req.user, st.class_id) ? { st, rates: 'school' } : null
  if (role === 'parent') return (await q('SELECT 1 FROM parent_students WHERE user_id=$1 AND student_id=$2', [id, studentId])).rows.length ? { st, rates: 'home' } : null
  return (await q('SELECT 1 FROM users WHERE id=$1 AND student_id=$2 AND school_id=$3', [id, studentId, school_id])).rows.length ? { st, rates: null } : null // student: read only
}

// the student a student login belongs to
r.get('/me', requireRole('student'), async (req, res) => {
  const { rows } = await q('SELECT student_id FROM users WHERE id=$1', [req.user.id])
  res.json({ studentId: rows[0]?.student_id ?? null })
})

// ---- the card: all active skills with the score for one term ----
r.get('/students/:id/card', async (req, res) => {
  const a = await access(req, Number(req.params.id))
  if (!a) return res.status(404).json({ error: 'Student not found' })
  await seedDefaults(req.user.school_id)
  const terms = (await q('SELECT term FROM progress_ratings WHERE student_id=$1 GROUP BY term ORDER BY max(updated_at) DESC', [a.st.id])).rows.map((x) => x.term)
  const term = String(req.query.term ?? terms[0] ?? '').trim().slice(0, 40)
  const { rows } = await q(
    `SELECT k.id, k.name, k.category, g.score, g.notes, g.assessment_type, g.updated_at, u.name AS rated_by_name
     FROM progress_skills k LEFT JOIN progress_ratings g ON g.skill_id=k.id AND g.student_id=$1 AND g.term=$2 LEFT JOIN users u ON u.id=g.rated_by
     WHERE k.school_id=$3 AND (k.active OR g.id IS NOT NULL) ORDER BY k.category DESC, k.sort_order, k.id`, [a.st.id, term, req.user.school_id])
  const assessmentType = rows.find((x) => x.category === 'school' && x.assessment_type)?.assessment_type ?? null
  res.json({ student: a.st, school: req.user.school_name, term, terms, rates: a.rates, assessmentType, skills: rows })
})

// ---- save scores (null/empty score clears one). Teacher/admin write school skills, parent writes home skills ----
r.put('/students/:id/ratings', requireRole('admin', 'teacher', 'parent'), async (req, res) => {
  const a = await access(req, Number(req.params.id))
  if (!a) return res.status(404).json({ error: 'Student not found' })
  // FA/SA is the teacher's call alone: any other role sending the field is refused, not silently ignored
  const hasType = req.body && 'assessmentType' in req.body
  if (hasType && req.user.role !== 'teacher') return res.status(403).json({ error: 'Only the class teacher can set the assessment type' })
  const atype = hasType ? req.body.assessmentType : undefined
  if (hasType && !['FA', 'SA'].includes(atype)) return res.status(400).json({ error: 'Assessment type must be FA or SA' })
  const term = String(req.body?.term ?? '').trim()
  const items = req.body?.ratings
  if (term.length < 1 || term.length > 40) return res.status(400).json({ error: 'Term / period name is required (up to 40 characters)' })
  if (!Array.isArray(items) || !items.length || items.length > 100) return res.status(400).json({ error: 'ratings must be a list of skill scores' })
  const clean = []
  for (const it of items) {
    const skillId = Number(it?.skillId)
    const blank = it?.score === null || it?.score === ''
    const score = Number(it?.score)
    const notes = it?.notes == null ? null : String(it.notes).trim().slice(0, 300) || null
    if (!Number.isInteger(skillId) || (!blank && !(Number.isInteger(score) && score >= 0 && score <= 10))) return res.status(400).json({ error: 'Each score must be a whole number from 0 to 10' })
    clean.push({ skillId, score: blank ? null : score, notes })
  }
  const ids = [...new Set(clean.map((x) => x.skillId))]
  const ok = (await q('SELECT id FROM progress_skills WHERE school_id=$1 AND active AND category=$2 AND id = ANY($3::int[])', [req.user.school_id, a.rates, ids])).rows
  if (ok.length !== ids.length) return res.status(400).json({ error: a.rates === 'home' ? 'Parents can rate home skills only' : 'Teachers can rate school skills only' })
  const c = await tx()
  try {
    for (const x of clean) {
      if (x.score === null) await c.query('DELETE FROM progress_ratings WHERE student_id=$1 AND skill_id=$2 AND term=$3', [a.st.id, x.skillId, term])
      else await c.query(
        `INSERT INTO progress_ratings (school_id, student_id, skill_id, term, score, notes, rated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (student_id, skill_id, term) DO UPDATE SET score=$5, notes=$6, rated_by=$7, updated_at=now()`,
        [req.user.school_id, a.st.id, x.skillId, term, x.score, x.notes, req.user.id])
    }
    // one type for the whole school-skill set of this term; saving without it leaves the stored value alone
    if (atype) await c.query("UPDATE progress_ratings g SET assessment_type=$3 FROM progress_skills k WHERE k.id=g.skill_id AND k.category='school' AND g.student_id=$1 AND g.term=$2", [a.st.id, term, atype])
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
  audit(req, 'progress.rate', 'student', a.st.id, { term, n: clean.length, category: a.rates, assessmentType: atype })
  res.json({ ok: true })
})

export default r
