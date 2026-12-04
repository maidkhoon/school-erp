// Homework check against a RUNNING server. Creates two throwaway schools and removes them.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `ha-${tag}`, B = `hb-${tag}`
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); console.log('PASS', name) }

async function call(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username) => (await call('POST', '/auth/login', { school, username, password: 'password-123' })).body.token

try {
  const hash = await bcrypt.hash('password-123', 4)
  for (const code of [A, B]) {
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Homework Test ${code}`])).rows[0]
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Boss','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')
  const c5 = (await call('POST', '/classes', { name: 'Class V' }, ta)).body
  const c6 = (await call('POST', '/classes', { name: 'Class VI' }, ta)).body
  const cB = (await call('POST', '/classes', { name: 'Class V' }, tb)).body
  const kid5 = (await call('POST', '/students', { admission_no: '1', name: 'Kid Five', class_id: c5.id }, ta)).body
  await call('POST', '/auth/users', { name: 'T5', username: 't5', password: 'password-123', role: 'teacher', classIds: [c5.id] }, ta)
  await call('POST', '/auth/users', { name: 'T6', username: 't6', password: 'password-123', role: 'teacher', classIds: [c6.id] }, ta)
  await call('POST', '/parents', { name: 'Parent', username: 'p5', password: 'password-123', studentIds: [kid5.id] }, ta)
  const t5 = await login(A, 't5'), t6 = await login(A, 't6'), p5 = await login(A, 'p5')

  const hw = { classId: c5.id, subject: 'Maths', title: 'Chapter 3 sums', details: 'Do 1 to 10', dueDate: '2030-01-15' }
  check('teacher posts for own class', (await call('POST', '/homework', hw, t5)).status === 201)
  check('teacher blocked for another class', (await call('POST', '/homework', { ...hw, classId: c6.id }, t5)).status === 403)
  check('class from another school blocked', (await call('POST', '/homework', { ...hw, classId: cB.id }, ta)).status === 403)
  check('missing title rejected', (await call('POST', '/homework', { ...hw, title: ' ' }, t5)).status === 400)
  check('bad due date rejected', (await call('POST', '/homework', { ...hw, dueDate: 'soon' }, t5)).status === 400)
  check('parent cannot post', (await call('POST', '/homework', hw, p5)).status === 403)

  const adminHw = await call('POST', '/homework', { ...hw, classId: c6.id, title: 'Class VI task' }, ta)
  check('admin posts for any class', adminHw.status === 201)

  const mine = (await call('GET', '/homework', null, p5)).body
  check('parent sees only own child class homework', mine.length === 1 && mine[0].title === 'Chapter 3 sums' && mine[0].due_date === '2030-01-15')
  const t5list = (await call('GET', '/homework', null, t5)).body
  check('teacher sees only own classes', t5list.length === 1 && t5list[0].class_id === c5.id)
  check('admin sees all in school', (await call('GET', '/homework', null, ta)).body.length === 2)
  check('other school sees none', (await call('GET', '/homework', null, tb)).body.length === 0)

  check('other teacher cannot delete', (await call('DELETE', `/homework/${mine[0].id}`, null, t6)).status === 404)
  check('other school admin cannot delete', (await call('DELETE', `/homework/${mine[0].id}`, null, tb)).status === 404)
  check('parent cannot delete', (await call('DELETE', `/homework/${mine[0].id}`, null, p5)).status === 403)
  check('author deletes own', (await call('DELETE', `/homework/${mine[0].id}`, null, t5)).status === 200)
  check('admin deletes any', (await call('DELETE', `/homework/${adminHw.body.id}`, null, ta)).status === 200)
  console.log('homework: all checks passed')
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]]).catch(() => {})
  await pool.end()
}
