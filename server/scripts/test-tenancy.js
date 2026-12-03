// Tenant-isolation and SaaS-rule check against a RUNNING server (npm run dev). Cleans up after itself.
import 'dotenv/config'
import assert from 'node:assert/strict'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `ta-${tag}`, B = `tb-${tag}`, PLAN = `tp-${tag}`
let passed = 0

async function call(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }
const login = async (school, username, password) => (await call('POST', '/auth/login', { school, username, password })).body.token

try {
  for (const code of [A, B]) {
    const r = await call('POST', '/public/signup', { schoolName: `Test ${code}`, slug: code, adminName: 'Boss', username: 'boss', password: 'password-123' })
    check(`signup ${code}`, r.status === 201)
  }
  check('duplicate school code rejected', (await call('POST', '/public/signup', { schoolName: 'x', slug: A, adminName: 'x', username: 'x', password: 'password-123' })).status === 409)

  const ta = await login(A, 'boss', 'password-123'), tb = await login(B, 'boss', 'password-123')
  check('same username works in two schools', !!ta && !!tb)
  check('wrong school code fails', !(await login(`nope-${tag}`, 'boss', 'password-123')))

  const ca = (await call('POST', '/classes', { name: 'Class I' }, ta)).body
  const cb = (await call('POST', '/classes', { name: 'Class I' }, tb)).body
  const sa = (await call('POST', '/students', { admission_no: 'X1', name: 'A Kid', class_id: ca.id }, ta)).body
  const sb = (await call('POST', '/students', { admission_no: 'X1', name: 'B Kid', class_id: cb.id }, tb)).body
  check('same admission no allowed in two schools', sa.id && sb.id && sa.id !== sb.id)

  const listA = (await call('GET', '/students', null, ta)).body
  check('school A sees only its own students', listA.length === 1 && listA[0].name === 'A Kid')
  check('cannot edit other school student', (await call('PUT', `/students/${sb.id}`, { admission_no: 'X1', name: 'hacked' }, ta)).status === 404)
  check('cannot remove other school student', (await call('DELETE', `/students/${sb.id}`, null, ta)).status === 404)
  check('cannot put student in other school class', (await call('POST', '/students', { admission_no: 'X2', name: 'n', class_id: cb.id }, ta)).status === 400)
  check('cannot read other school attendance', (await call('GET', `/attendance?classId=${cb.id}`, null, ta)).status === 403)
  check('cannot mark other school attendance', (await call('PUT', '/attendance', { classId: cb.id, date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), records: [{ studentId: sb.id, status: 'A' }] }, ta)).status === 403)
  check('cannot read other school monthly report', (await call('GET', `/reports/monthly?classId=${cb.id}&month=2026-01`, null, ta)).status === 403)
  check('cannot alert other school student', (await call('POST', '/alerts/log', { studentId: sb.id, date: '2026-01-01' }, ta)).status === 404)

  const tu = await call('POST', '/auth/users', { name: 'T', username: 'tch', password: 'password-123', role: 'teacher', classIds: [ca.id, cb.id] }, ta)
  const own = (await call('GET', '/auth/users', null, ta)).body.find((u) => u.username === 'tch')
  check('teacher gets only own-school classes', tu.status === 201 && own.class_ids.length === 1 && own.class_ids[0] === ca.id)
  const bossB = (await q('SELECT id FROM users WHERE school_id=(SELECT id FROM schools WHERE slug=$1) AND username=$2', [B, 'boss'])).rows[0].id
  check('school admin cannot edit other school user', (await call('PUT', `/auth/users/${bossB}`, { active: false }, ta)).status === 404)
  const tt = await login(A, 'tch', 'password-123')
  check('teacher cannot open users or platform', (await call('GET', '/auth/users', null, tt)).status === 403 && (await call('GET', '/platform/schools', null, tt)).status === 403)

  // platform owner
  check('super admin needs empty school code', !(await login(A, process.env.SUPER_ADMIN_USERNAME, process.env.SUPER_ADMIN_PASSWORD)))
  const ts = await login('', process.env.SUPER_ADMIN_USERNAME, process.env.SUPER_ADMIN_PASSWORD)
  check('super admin can list schools', (await call('GET', '/platform/schools', null, ts)).body.filter((s) => [A, B].includes(s.slug)).length === 2)
  check('super admin cannot read school data', (await call('GET', '/students', null, ts)).status === 403)
  const idA = (await q('SELECT id FROM schools WHERE slug=$1', [A])).rows[0].id

  await call('PATCH', `/platform/schools/${idA}`, { status: 'suspended' }, ts)
  check('suspended school is locked out', (await call('GET', '/students', null, ta)).status === 403)
  await call('PATCH', `/platform/schools/${idA}`, { status: 'active', validUntil: '2020-01-01' }, ts)
  check('expired school is locked out (402)', (await call('GET', '/students', null, ta)).status === 402)
  await call('PATCH', `/platform/schools/${idA}`, { extendDays: 30 }, ts)
  check('extend renews access', (await call('GET', '/students', null, ta)).status === 200)

  await q('INSERT INTO plans (id,name,max_students) VALUES ($1,$1,2)', [PLAN])
  await call('PATCH', `/platform/schools/${idA}`, { planId: PLAN }, ts)
  check('2nd student fits the plan', (await call('POST', '/students', { admission_no: 'X2', name: 'k2', class_id: ca.id }, ta)).status === 201)
  check('3rd student blocked by plan limit', (await call('POST', '/students', { admission_no: 'X3', name: 'k3', class_id: ca.id }, ta)).status === 402)
  const imp = (await call('POST', '/students/import', { rows: [{ admission_no: 'X3', name: 'k3' }] }, ta)).body
  check('import also respects the plan limit', imp.added === 0 && imp.errors.length === 1)

  console.log(`\nAll ${passed} checks passed.`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await q('DELETE FROM plans WHERE id=$1', [PLAN])
  await pool.end()
}
