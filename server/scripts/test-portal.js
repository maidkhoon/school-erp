// Parent portal + notices check against a RUNNING server. Creates two throwaway schools and removes them.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { q, pool, todayIST } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `pa-${tag}`, B = `pb-${tag}`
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
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Portal Test ${code}`])).rows[0]
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Boss','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')
  const c5 = (await call('POST', '/classes', { name: 'Class V' }, ta)).body
  const c6 = (await call('POST', '/classes', { name: 'Class VI' }, ta)).body
  const cB = (await call('POST', '/classes', { name: 'Class V' }, tb)).body
  const mk = async (adm, name, cls, tok = ta) => (await call('POST', '/students', { admission_no: adm, name, class_id: cls.id }, tok)).body
  const kid1 = await mk('1', 'Kid One', c5), kid2 = await mk('2', 'Kid Two', c6), other = await mk('3', 'Other Kid', c5), kidB = await mk('1', 'Other School Kid', cB, tb)

  // ---- parent creation (admin only, same school only) ----
  const mkParent = (body, tok = ta) => call('POST', '/parents', { name: 'Parent', username: 'p1', password: 'password-123', studentIds: [kid1.id], ...body }, tok)
  check('weak password rejected', (await mkParent({ password: 'short' })).status === 400)
  check('no students rejected', (await mkParent({ studentIds: [] })).status === 400)
  check('student from another school rejected', (await mkParent({ studentIds: [kidB.id] })).status === 400)
  const p1 = await mkParent({ studentIds: [kid1.id, kid2.id] })
  check('parent created', p1.status === 201)
  check('duplicate username rejected', (await mkParent({})).status === 409)
  await call('POST', '/auth/users', { name: 'T', username: 'teach', password: 'password-123', role: 'teacher', classIds: [c5.id] }, ta)
  const tt = await login(A, 'teach')
  check('teacher cannot create parents', (await mkParent({ username: 'p9' }, tt)).status === 403)
  check('admin of other school cannot relink', (await call('PUT', `/parents/${p1.body.id}/students`, { studentIds: [kidB.id] }, tb)).status === 404)
  const list = (await call('GET', '/parents', null, ta)).body
  check('parent list shows two linked students', list.length === 1 && list[0].students.length === 2)

  const tp = await login(A, 'p1')
  check('parent can log in', !!tp)

  // ---- data to read ----
  const today = todayIST(), month = today.slice(0, 7)
  await call('PUT', '/attendance', { classId: c5.id, date: today, records: [{ studentId: kid1.id, status: 'A' }, { studentId: other.id, status: 'P' }] }, ta)
  await call('POST', '/fees/charges', { studentId: kid1.id, label: 'Tuition', amount: 1000 }, ta)
  const pay = await call('POST', '/fees/payments', { studentId: kid1.id, amount: 400, mode: 'cash' }, ta)
  const voided = await call('POST', '/fees/payments', { studentId: kid1.id, amount: 100, mode: 'cash' }, ta)
  await call('POST', `/fees/payments/${voided.body.id}/void`, { reason: 'test' }, ta)

  // ---- parent reads own children only ----
  const kids = (await call('GET', '/parent/children', null, tp)).body
  check('parent sees exactly their 2 children', kids.length === 2 && !kids.some((k) => k.id === other.id))
  check('other child blocked (same school)', (await call('GET', `/parent/children/${other.id}/fees`, null, tp)).status === 404)
  check('other school child blocked', (await call('GET', `/parent/children/${kidB.id}/attendance`, null, tp)).status === 404)
  const att = (await call('GET', `/parent/children/${kid1.id}/attendance?month=${month}`, null, tp)).body
  check('attendance shows 1 absent', att.absent === 1 && att.present === 0 && att.marked === 1 && att.percent === 0)
  check('bad month rejected', (await call('GET', `/parent/children/${kid1.id}/attendance?month=nope`, null, tp)).status === 400)
  const fees = (await call('GET', `/parent/children/${kid1.id}/fees`, null, tp)).body
  check('fees balance 600, voided payment hidden', fees.balance === 600 && fees.payments.length === 1 && fees.payments[0].receipt_no === pay.body.receipt_no)

  // ---- results: only published ----
  const exam = (await call('POST', '/exams', { name: 'Unit Test' }, ta)).body
  await call('PUT', `/exams/${exam.id}/subjects`, { classId: c5.id, items: [{ subject: 'Maths', maxMarks: 100, passMarks: 33 }] }, ta)
  const subj = (await call('GET', `/exams/${exam.id}/subjects?classId=${c5.id}`, null, ta)).body[0]
  await call('PUT', `/exams/${exam.id}/marks`, { classId: c5.id, subjectId: subj.id, records: [{ studentId: kid1.id, marks: 80 }] }, ta)
  check('unpublished results hidden', (await call('GET', `/parent/children/${kid1.id}/results`, null, tp)).body.length === 0)
  await call('PUT', `/exams/${exam.id}/publish`, { published: true }, ta)
  const res = (await call('GET', `/parent/children/${kid1.id}/results`, null, tp)).body
  check('published result visible with PASS', res.length === 1 && res[0].card.result === 'PASS' && res[0].card.total === 80)

  // ---- parent is locked out of everything else ----
  for (const [m, path] of [['GET', '/students'], ['GET', '/classes'], ['GET', `/attendance?classId=${c5.id}`], ['GET', '/fees/dues'], ['GET', '/exams'], ['GET', '/parents'], ['GET', '/auth/users'], ['GET', '/reports/summary']]) {
    check(`parent blocked from ${m} ${path.split('?')[0]}`, [401, 403].includes((await call(m, path, null, tp)).status))
  }
  check('parent cannot post notice', (await call('POST', '/notices', { title: 'x', body: 'y' }, tp)).status === 403)
  check('staff cannot use parent API', (await call('GET', '/parent/children', null, ta)).status === 403)

  // ---- notices ----
  check('notice needs title and body', (await call('POST', '/notices', { title: '', body: 'y' }, ta)).status === 400)
  check('notice for other school class rejected', (await call('POST', '/notices', { title: 'x', body: 'y', classId: cB.id }, ta)).status === 400)
  const all = await call('POST', '/notices', { title: 'Holiday', body: 'School closed Monday' }, ta)
  const c6n = await call('POST', '/notices', { title: 'Class VI only', body: 'Bring books', classId: c6.id }, ta)
  const c5only = await call('POST', '/notices', { title: 'Class V only', body: 'Test', classId: c5.id }, ta)
  check('notices created', all.status === 201 && c6n.status === 201 && c5only.status === 201)
  const titles = (await call('GET', '/notices', null, tp)).body.map((n) => n.title)
  check('parent sees school-wide + children classes', titles.includes('Holiday') && titles.includes('Class VI only') && titles.includes('Class V only'))
  const solo = await call('POST', '/parents', { name: 'Solo', username: 'p2', password: 'password-123', studentIds: [kid2.id] }, ta)
  const tp2 = await login(A, 'p2')
  const titles2 = (await call('GET', '/notices', null, tp2)).body.map((n) => n.title)
  check('parent of Class VI does not see Class V notice', solo.status === 201 && titles2.includes('Class VI only') && !titles2.includes('Class V only'))
  const tTitles = (await call('GET', '/notices', null, tt)).body.map((n) => n.title)
  check('teacher sees school-wide + own class notices only', tTitles.includes('Holiday') && tTitles.includes('Class V only') && !tTitles.includes('Class VI only'))
  check('teacher cannot post notice', (await call('POST', '/notices', { title: 'x', body: 'y' }, tt)).status === 403)
  check('teacher cannot delete notice', (await call('DELETE', `/notices/${all.body.id}`, null, tt)).status === 403)
  check('other school sees none of them', (await call('GET', '/notices', null, tb)).body.length === 0)
  check('other school cannot delete notice', (await call('DELETE', `/notices/${all.body.id}`, null, tb)).status === 404)
  check('admin deletes notice', (await call('DELETE', `/notices/${all.body.id}`, null, ta)).status === 200)

  // ---- relink + disable ----
  check('admin relinks to Kid Two only', (await call('PUT', `/parents/${p1.body.id}/students`, { studentIds: [kid2.id] }, ta)).status === 200)
  check('parent loses access to unlinked child', (await call('GET', `/parent/children/${kid1.id}/fees`, null, tp)).status === 404)
  await call('PUT', `/auth/users/${p1.body.id}`, { active: false }, ta)
  check('disabled parent cannot log in', !(await login(A, 'p1')))

  console.log(`\nAll ${passed} portal checks passed`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
