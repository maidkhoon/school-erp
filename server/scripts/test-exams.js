// Exams module check against a RUNNING server (npm run dev). Creates two throwaway schools and removes them.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `ea-${tag}`, B = `eb-${tag}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }

async function call(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username) => (await call('POST', '/auth/login', { school, username, password: 'password-123' })).body.token

try {
  // schools are created directly (signup is rate-limited and covered by test:tenancy)
  const hash = await bcrypt.hash('password-123', 4)
  for (const code of [A, B]) {
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Exam Test ${code}`])).rows[0]
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Boss','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')

  const cls = (await call('POST', '/classes', { name: 'Class VIII' }, ta)).body
  const clsB = (await call('POST', '/classes', { name: 'Class VIII' }, tb)).body
  const stu = []
  for (const [i, n] of ['Asha', 'Bela', 'Chitra', 'Divya'].entries()) stu.push((await call('POST', '/students', { admission_no: String(i + 1), name: n, class_id: cls.id, roll_no: i + 1 }, ta)).body)
  const sB = (await call('POST', '/students', { admission_no: '1', name: 'Other', class_id: clsB.id }, tb)).body

  await call('POST', '/auth/users', { name: 'T1', username: 't1', password: 'password-123', role: 'teacher', classIds: [cls.id] }, ta)
  await call('POST', '/auth/users', { name: 'T2', username: 't2', password: 'password-123', role: 'teacher' }, ta)
  await call('POST', '/auth/users', { name: 'Acc', username: 'acc', password: 'password-123', role: 'accountant' }, ta)
  const t1 = await login(A, 't1'), t2 = await login(A, 't2'), tacc = await login(A, 'acc')

  check('accountant cannot open exams', (await call('GET', '/exams', null, tacc)).status === 403)
  check('teacher cannot create exam', (await call('POST', '/exams', { name: 'x' }, t1)).status === 403)
  const exam = (await call('POST', '/exams', { name: 'Half Yearly' }, ta)).body
  check('exam created', !!exam.id && exam.published === false)
  check('duplicate exam name rejected', (await call('POST', '/exams', { name: 'Half Yearly' }, ta)).status === 409)

  const bad = (items) => call('PUT', `/exams/${exam.id}/subjects`, { classId: cls.id, items }, ta)
  check('pass marks above max rejected', (await bad([{ subject: 'Maths', maxMarks: 100, passMarks: 101 }])).status === 400)
  check('duplicate subject names rejected', (await bad([{ subject: 'Maths', maxMarks: 100, passMarks: 33 }, { subject: 'maths', maxMarks: 50, passMarks: 10 }])).status === 400)
  check('teacher cannot set subjects', (await call('PUT', `/exams/${exam.id}/subjects`, { classId: cls.id, items: [] }, t1)).status === 403)
  check('subjects saved', (await bad([{ subject: 'Maths', maxMarks: 100, passMarks: 33 }, { subject: 'English', maxMarks: 50, passMarks: 17 }])).status === 200)

  const subs = (await call('GET', `/exams/${exam.id}/subjects?classId=${cls.id}`, null, t1)).body
  const maths = subs.find((s) => s.subject === 'Maths'), eng = subs.find((s) => s.subject === 'English')
  check('assigned teacher can read subjects', subs.length === 2)
  check('unassigned teacher cannot read subjects', (await call('GET', `/exams/${exam.id}/subjects?classId=${cls.id}`, null, t2)).status === 403)

  const put = (tok, subj, records) => call('PUT', `/exams/${exam.id}/marks`, { classId: cls.id, subjectId: subj.id, records }, tok)
  check('unassigned teacher cannot enter marks', (await put(t2, maths, [{ studentId: stu[0].id, marks: 50 }])).status === 403)
  check('marks above max rejected', (await put(t1, maths, [{ studentId: stu[0].id, marks: 101 }])).status === 400)
  check('negative marks rejected', (await put(t1, maths, [{ studentId: stu[0].id, marks: -1 }])).status === 400)
  check('student from other school rejected', (await put(t1, maths, [{ studentId: sB.id, marks: 5 }])).status === 400)
  check('teacher enters Maths (incl. absent)', (await put(t1, maths, [{ studentId: stu[0].id, marks: 90 }, { studentId: stu[1].id, marks: 30 }, { studentId: stu[2].id, absent: true }])).status === 200)
  check('teacher enters English', (await put(t1, eng, [{ studentId: stu[0].id, marks: 40 }, { studentId: stu[1].id, marks: 40 }, { studentId: stu[2].id, marks: 45 }])).status === 200)

  let res = (await call('GET', `/exams/${exam.id}/results?classId=${cls.id}`, null, t1)).body
  const row = (name) => res.rows.find((x) => x.name === name)
  check('max total is 150', res.maxTotal === 150)
  check('Asha: 130/150, 86.67%, A2, PASS, rank 1', row('Asha').total === 130 && row('Asha').percent === 86.67 && row('Asha').grade === 'A2' && row('Asha').result === 'PASS' && row('Asha').rank === 1)
  check('Bela fails Maths (30 < 33)', row('Bela').result === 'FAIL' && row('Bela').total === 70 && row('Bela').rank === 2)
  check('Chitra absent in Maths fails, rank 3', row('Chitra').result === 'FAIL' && row('Chitra').total === 45 && row('Chitra').rank === 3)
  check('Divya has no marks: PENDING, no rank, no grade', row('Divya').result === 'PENDING' && row('Divya').rank === null && row('Divya').grade === null)

  await put(t1, maths, [{ studentId: stu[2].id, marks: 30 }])
  await put(t1, eng, [{ studentId: stu[2].id, marks: 40 }])
  res = (await call('GET', `/exams/${exam.id}/results?classId=${cls.id}`, null, t1)).body
  check('tied totals share rank 2', row('Bela').rank === 2 && row('Chitra').rank === 2)

  // report card
  const rc = (await call('GET', `/exams/${exam.id}/reportcard/${stu[0].id}`, null, t1)).body
  check('report card has school, subjects, rank, class size', rc.school === `Exam Test ${A}` && rc.subjects.length === 2 && rc.card.rank === 1 && rc.classSize === 4)
  check('unassigned teacher cannot see report card', (await call('GET', `/exams/${exam.id}/reportcard/${stu[0].id}`, null, t2)).status === 403)

  // lowering max below an entered mark
  check('cannot lower max below entered marks', (await bad([{ subject: 'Maths', maxMarks: 80, passMarks: 33 }, { subject: 'English', maxMarks: 50, passMarks: 17 }])).status === 409)
  res = (await call('GET', `/exams/${exam.id}/results?classId=${cls.id}`, null, t1)).body
  check('failed subject update changed nothing', res.maxTotal === 150)

  // publish locks marks
  check('only admin can publish', (await call('PUT', `/exams/${exam.id}/publish`, { published: true }, t1)).status === 403)
  await call('PUT', `/exams/${exam.id}/publish`, { published: true }, ta)
  check('published exam locks marks', (await put(t1, maths, [{ studentId: stu[3].id, marks: 50 }])).status === 409)
  check('published exam locks subjects', (await bad([{ subject: 'Maths', maxMarks: 100, passMarks: 33 }])).status === 409)
  await call('PUT', `/exams/${exam.id}/publish`, { published: false }, ta)
  check('unpublish reopens marks', (await put(t1, maths, [{ studentId: stu[3].id, marks: 50 }])).status === 200)

  // isolation
  check('other school cannot see exam', (await call('GET', `/exams/${exam.id}/results?classId=${clsB.id}`, null, tb)).status === 404)
  check('other school cannot enter marks', (await call('PUT', `/exams/${exam.id}/marks`, { classId: clsB.id, subjectId: maths.id, records: [{ studentId: sB.id, marks: 5 }] }, tb)).status === 404)
  check('other school cannot publish', (await call('PUT', `/exams/${exam.id}/publish`, { published: true }, tb)).status === 404)
  check('other school exam list is empty', (await call('GET', '/exams', null, tb)).body.length === 0)
  check('A admin cannot read B class results', (await call('GET', `/exams/${exam.id}/results?classId=${clsB.id}`, null, ta)).status === 403)

  console.log(`\nAll ${passed} checks passed.`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
