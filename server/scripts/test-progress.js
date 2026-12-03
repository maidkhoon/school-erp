// Progress card check against a RUNNING server. Creates two throwaway schools and removes them.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `ga-${tag}`, B = `gb-${tag}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }

async function call(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username, password = 'password-123') => (await call('POST', '/auth/login', { school, username, password })).body.token

try {
  const hash = await bcrypt.hash('password-123', 4)
  for (const code of [A, B]) {
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Progress Test ${code}`])).rows[0]
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Boss','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')
  const c5 = (await call('POST', '/classes', { name: 'Class V' }, ta)).body
  const c6 = (await call('POST', '/classes', { name: 'Class VI' }, ta)).body
  const cB = (await call('POST', '/classes', { name: 'Class V' }, tb)).body
  const mk = async (adm, name, cls, tok = ta) => (await call('POST', '/students', { admission_no: adm, name, class_id: cls.id }, tok)).body
  const kid1 = await mk('1', 'Kid One', c5), kid2 = await mk('2', 'Kid Two', c6), sib = await mk('3', 'Class V Mate', c5), kidB = await mk('1', 'Other School Kid', cB, tb)
  await call('POST', '/auth/users', { name: 'T5', username: 'teach5', password: 'password-123', role: 'teacher', classIds: [c5.id] }, ta)
  await call('POST', '/parents', { name: 'P1', username: 'par1', password: 'password-123', studentIds: [kid1.id] }, ta)
  await call('POST', '/parents', { name: 'P2', username: 'par2', password: 'password-123', studentIds: [kid2.id] }, ta)
  await call('POST', '/parents/student-logins', { username: 'stud1', password: 'password-123', studentId: kid1.id }, ta)
  await call('POST', '/parents/student-logins', { username: 'stud2', password: 'password-123', studentId: kid2.id }, ta)
  const [tt, p1, p2, s1, s2] = await Promise.all(['teach5', 'par1', 'par2', 'stud1', 'stud2'].map((u) => login(A, u)))
  check('all logins work', [tt, p1, p2, s1, s2].every(Boolean))

  // ---- skills: defaults seeded per school, two separate lists ----
  const sk = (await call('GET', '/progress/skills', null, ta)).body
  const school = sk.filter((s) => s.category === 'school'), home = sk.filter((s) => s.category === 'home')
  check('default school and home skill lists exist and differ', school.length >= 5 && home.length >= 5 && !school.some((s) => home.some((h) => h.name === s.name)))
  check('parent can read skill lists', (await call('GET', '/progress/skills', null, p1)).body.length === sk.length)
  check('other school got its own defaults', (await call('GET', '/progress/skills', null, tb)).body.every((s) => !sk.some((x) => x.id === s.id)))
  check('parent cannot add skills', (await call('POST', '/progress/skills', { name: 'X', category: 'home' }, p1)).status === 403)
  check('student cannot add skills', (await call('POST', '/progress/skills', { name: 'X', category: 'home' }, s1)).status === 403)
  check('bad category rejected', (await call('POST', '/progress/skills', { name: 'X', category: 'other' }, ta)).status === 400)
  const extra = await call('POST', '/progress/skills', { name: 'Chess', category: 'school' }, tt)
  check('teacher adds a skill', extra.status === 201)
  const dup = await call('POST', '/progress/skills', { name: 'Chess', category: 'school' }, ta)
  check('adding same skill again reuses it', dup.status === 201 && dup.body.id === extra.body.id)
  const skB = (await call('GET', '/progress/skills', null, tb)).body
  check('other school cannot edit my skill', (await call('PUT', `/progress/skills/${extra.body.id}`, { active: false }, tb)).status === 404)

  // ---- teacher rates school skills of own class only ----
  const sid = school[0].id, sid2 = school[1].id, hid = home[0].id, hid2 = home[1].id
  const rate = (tok, student, ratings, term = 'Term 1') => call('PUT', `/progress/students/${student.id}/ratings`, { term, ratings }, tok)
  check('teacher rates own class student', (await rate(tt, kid1, [{ skillId: sid, score: 8, notes: 'Reads well' }, { skillId: sid2, score: 0 }])).status === 200)
  check('score 11 rejected', (await rate(tt, kid1, [{ skillId: sid, score: 11 }])).status === 400)
  check('score -1 rejected', (await rate(tt, kid1, [{ skillId: sid, score: -1 }])).status === 400)
  check('fractional score rejected', (await rate(tt, kid1, [{ skillId: sid, score: 7.5 }])).status === 400)
  check('text score rejected', (await rate(tt, kid1, [{ skillId: sid, score: 'ten' }])).status === 400)
  check('empty term rejected', (await rate(tt, kid1, [{ skillId: sid, score: 5 }], '  ')).status === 400)
  check('teacher cannot rate a student of another class', (await rate(tt, kid2, [{ skillId: sid, score: 5 }])).status === 404)
  check('teacher cannot rate home skills', (await rate(tt, kid1, [{ skillId: hid, score: 5 }])).status === 400)
  check('skill of another school rejected', (await rate(ta, kid1, [{ skillId: skB[0].id, score: 5 }])).status === 400)
  check('student of another school is not found', (await rate(ta, kidB, [{ skillId: sid, score: 5 }])).status === 404)
  check('other school admin cannot rate my student', (await rate(tb, kid1, [{ skillId: skB.find((s) => s.category === 'school').id, score: 5 }])).status === 404)
  check('admin can rate any class', (await rate(ta, kid2, [{ skillId: sid, score: 6 }])).status === 200)

  // ---- parent rates home skills of own child only ----
  check('parent rates own child home skills', (await rate(p1, kid1, [{ skillId: hid, score: 9, notes: 'Helps a lot' }, { skillId: hid2, score: 4 }])).status === 200)
  check('parent cannot rate school skills', (await rate(p1, kid1, [{ skillId: sid, score: 10 }])).status === 400)
  check('parent cannot rate another family\'s child', (await rate(p1, kid2, [{ skillId: hid, score: 10 }])).status === 404)
  check('parent cannot rate a classmate', (await rate(p1, sib, [{ skillId: hid, score: 10 }])).status === 404)
  check('student cannot rate', (await rate(s1, kid1, [{ skillId: hid, score: 10 }])).status === 403)
  check('parent score out of range rejected', (await rate(p1, kid1, [{ skillId: hid, score: 12 }])).status === 400)

  // ---- reading the card ----
  const card = async (tok, student, term = 'Term 1') => call('GET', `/progress/students/${student.id}/card?term=${encodeURIComponent(term)}`, null, tok)
  const byName = (c, id) => c.body.skills.find((s) => s.id === id)
  const forTeacher = await card(tt, kid1)
  check('teacher sees school score, note and parent\'s home score', byName(forTeacher, sid)?.score === 8 && byName(forTeacher, sid)?.notes === 'Reads well' && byName(forTeacher, sid2)?.score === 0 && byName(forTeacher, hid)?.score === 9 && forTeacher.body.rates === 'school')
  const forParent = await card(p1, kid1)
  check('parent sees both lists side by side', byName(forParent, sid)?.score === 8 && byName(forParent, hid)?.score === 9 && forParent.body.rates === 'home')
  const forStudent = await card(s1, kid1)
  check('student reads own card (read only)', forStudent.status === 200 && byName(forStudent, sid)?.score === 8 && forStudent.body.rates === null)
  check('student cannot read another student\'s card', (await card(s1, kid2)).status === 404 && (await card(s1, sib)).status === 404)
  check('parent cannot read another child\'s card', (await card(p1, kid2)).status === 404 && (await card(p2, kid1)).status === 404)
  check('teacher cannot read another class\'s card', (await card(tt, kid2)).status === 404)
  check('admin reads all cards', (await card(ta, kid1)).status === 200 && (await card(ta, kid2)).status === 200)
  check('other school cannot read card', (await card(tb, kid1)).status === 404)
  check('a term with no scores is empty', (await card(tt, kid1, 'Term 2')).body.skills.every((s) => s.score === null))
  check('latest term is the default and listed', (await call('GET', `/progress/students/${kid1.id}/card`, null, tt)).body.terms[0] === 'Term 1')

  // ---- update + clear ----
  await rate(tt, kid1, [{ skillId: sid, score: 10 }, { skillId: sid2, score: null }])
  const upd = await card(tt, kid1)
  check('rating updates in place, blank clears', byName(upd, sid)?.score === 10 && byName(upd, sid)?.notes === null && byName(upd, sid2)?.score === null)
  check('student login me endpoint', (await call('GET', '/progress/me', null, s1)).body.studentId === kid1.id)
  check('parent has no /me', (await call('GET', '/progress/me', null, p1)).status === 403)

  // ---- hidden skills keep old scores but cannot be rated ----
  await call('PUT', `/progress/skills/${sid}`, { active: false }, ta)
  check('hidden skill still shows on a card that has its score', byName(await card(tt, kid1), sid)?.score === 10)
  check('hidden skill cannot be rated', (await rate(tt, kid1, [{ skillId: sid, score: 3 }])).status === 400)
  check('hidden skill drops off cards without a score', byName(await card(tt, kid1, 'Term 2'), sid) === undefined)


  // ---- assessment type FA/SA: teacher only ----
  const typed = (tok, student, assessmentType, ratings, term = 'Term 1') => call('PUT', `/progress/students/${student.id}/ratings`, { term, ratings, assessmentType }, tok)
  const sch = [{ skillId: school[2].id, score: 7 }]
  check('teacher sets FA', (await typed(tt, kid1, 'FA', sch)).status === 200 && (await card(tt, kid1)).body.assessmentType === 'FA')
  check('teacher changes to SA', (await typed(tt, kid1, 'SA', sch)).status === 200 && (await card(p1, kid1)).body.assessmentType === 'SA')
  check('SA applies to every school score of the term', (await card(tt, kid1)).body.skills.filter((x) => x.category === 'school' && x.score != null).every((x) => x.assessment_type === 'SA'))
  check('student sees the type', (await card(s1, kid1)).body.assessmentType === 'SA')
  check('invalid type rejected', (await typed(tt, kid1, 'XX', sch)).status === 400 && (await typed(tt, kid1, null, sch)).status === 400 && (await typed(tt, kid1, 'fa', sch)).status === 400)
  check('parent cannot set type', (await typed(p1, kid1, 'FA', [{ skillId: hid, score: 5 }])).status === 403)
  check('student cannot set type', (await typed(s1, kid1, 'FA', [{ skillId: hid, score: 5 }])).status === 403)
  check('admin cannot set type', (await typed(ta, kid1, 'FA', sch)).status === 403)
  check('type unchanged after refused attempts', (await card(tt, kid1)).body.assessmentType === 'SA')
  check('parent and admin saves without the field keep the type', (await rate(p1, kid1, [{ skillId: hid, score: 6 }])).status === 200 && (await rate(ta, kid1, sch)).status === 200 && (await card(tt, kid1)).body.assessmentType === 'SA')
  check('home ratings carry no type', (await card(tt, kid1)).body.skills.filter((x) => x.category === 'home').every((x) => x.assessment_type === null))
  check('a term never typed has none', (await card(tt, kid1, 'Term 2')).body.assessmentType === null)
  check('DB rejects bad type', await q("UPDATE progress_ratings SET assessment_type='ZZ' WHERE student_id=$1", [kid1.id]).then(() => false, () => true))

  // ---- database-level checks ----
  check('DB rejects score 11', await q("INSERT INTO progress_ratings (school_id,student_id,skill_id,term,score) SELECT school_id,$1,$2,'x',11 FROM students WHERE id=$1", [kid1.id, sid2]).then(() => false, () => true))
  check('unauthenticated request rejected', (await call('GET', '/progress/skills')).status === 401)
  check('accountant is not a progress role', await (async () => {
    await call('POST', '/auth/users', { name: 'Acc', username: 'acc', password: 'password-123', role: 'accountant' }, ta)
    return (await call('GET', '/progress/skills', null, await login(A, 'acc'))).status === 403
  })())

  console.log(`\nAll ${passed} progress checks passed`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
