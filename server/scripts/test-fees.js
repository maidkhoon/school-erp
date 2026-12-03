// Fees module check against a RUNNING server (npm run dev). Creates two throwaway schools and removes them.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `fa-${tag}`, B = `fb-${tag}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }

async function call(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username, password) => (await call('POST', '/auth/login', { school, username, password })).body.token

try {
  // schools are created directly (signup is rate-limited and covered by test:tenancy)
  const hash = await bcrypt.hash('password-123', 4)
  for (const code of [A, B]) {
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Fee Test ${code}`])).rows[0]
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Boss','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss', 'password-123'), tb = await login(B, 'boss', 'password-123')

  const cls = (await call('POST', '/classes', { name: 'Class I' }, ta)).body
  const clsB = (await call('POST', '/classes', { name: 'Class I' }, tb)).body
  const s1 = (await call('POST', '/students', { admission_no: '1', name: 'Asha', class_id: cls.id }, ta)).body
  const s2 = (await call('POST', '/students', { admission_no: '2', name: 'Bela', class_id: cls.id }, ta)).body
  const sB = (await call('POST', '/students', { admission_no: '1', name: 'Other', class_id: clsB.id }, tb)).body

  // roles
  await call('POST', '/auth/users', { name: 'Acc', username: 'acc', password: 'password-123', role: 'accountant' }, ta)
  await call('POST', '/auth/users', { name: 'Tch', username: 'tch', password: 'password-123', role: 'teacher' }, ta)
  const tacc = await login(A, 'acc', 'password-123'), ttch = await login(A, 'tch', 'password-123')
  check('teacher cannot open fees', (await call('GET', '/fees/dues', null, ttch)).status === 403)
  check('accountant can open fees', (await call('GET', '/fees/dues', null, tacc)).status === 200)
  check('accountant sees school classes', (await call('GET', '/fees/classes', null, tacc)).body.length === 1)

  // setup
  const tuition = (await call('POST', '/fees/heads', { name: 'Tuition' }, ta)).body
  const bus = (await call('POST', '/fees/heads', { name: 'Bus' }, ta)).body
  check('duplicate fee head rejected', (await call('POST', '/fees/heads', { name: 'Tuition' }, ta)).status === 409)
  check('structure saved', (await call('PUT', '/fees/structure', { classId: cls.id, items: [{ headId: tuition.id, amount: 500 }, { headId: bus.id, amount: 200.5 }] }, ta)).status === 200)
  check('cannot use other school class in structure', (await call('PUT', '/fees/structure', { classId: clsB.id, items: [] }, ta)).status === 400)

  // charges
  const g1 = (await call('POST', '/fees/charges/generate', { classId: cls.id, period: '2026-04', dueDate: '2026-04-10' }, ta)).body
  check('generate creates 2 heads x 2 students', g1.created === 4)
  check('generate twice does not double charge', (await call('POST', '/fees/charges/generate', { classId: cls.id, period: '2026-04' }, ta)).body.created === 0)
  check('generate only chosen heads for a new period', (await call('POST', '/fees/charges/generate', { classId: cls.id, period: '2026-05', headIds: [tuition.id] }, ta)).body.created === 2)

  const led = (await call('GET', `/fees/ledger/${s1.id}`, null, ta)).body
  check('ledger balance = 500+200.50+500', led.balance === 1200.5)

  // concession then payment
  await call('POST', '/fees/charges', { studentId: s1.id, label: 'Sibling concession', amount: -100.5 }, ta)
  check('concession reduces balance', (await call('GET', `/fees/ledger/${s1.id}`, null, ta)).body.balance === 1100)
  check('zero charge rejected', (await call('POST', '/fees/charges', { studentId: s1.id, label: 'x', amount: 0 }, ta)).status === 400)

  const p1 = await call('POST', '/fees/payments', { studentId: s1.id, amount: 600, mode: 'cash' }, tacc)
  const p2 = await call('POST', '/fees/payments', { studentId: s1.id, amount: 100, mode: 'upi', note: 'ref 123' }, ta)
  check('receipt numbers are sequential from 1', p1.body.receipt_no === 1 && p2.body.receipt_no === 2)
  check('balance after payments', (await call('GET', `/fees/ledger/${s1.id}`, null, ta)).body.balance === 400)
  check('bad mode / zero / future date rejected',
    (await call('POST', '/fees/payments', { studentId: s1.id, amount: 5, mode: 'gold' }, ta)).status === 400 &&
    (await call('POST', '/fees/payments', { studentId: s1.id, amount: 0, mode: 'cash' }, ta)).status === 400 &&
    (await call('POST', '/fees/payments', { studentId: s1.id, amount: 5, mode: 'cash', paidOn: '2999-01-01' }, ta)).status === 400)

  // dues and collection
  const dues = (await call('GET', '/fees/dues', null, ta)).body
  check('dues lists both students, biggest first, total 1600.50', dues.students.length === 2 && dues.total === 1600.5 && dues.students[0].balance >= dues.students[1].balance)
  const col = (await call('GET', '/fees/reports/collection', null, ta)).body
  check('collection report totals 700 (600 cash + 100 upi)', col.total === 700 && col.byMode.length === 2)

  // void
  check('void needs a reason', (await call('POST', `/fees/payments/${p1.body.id}/void`, {}, ta)).status === 400)
  check('void works once', (await call('POST', `/fees/payments/${p1.body.id}/void`, { reason: 'wrong student' }, ta)).status === 200 && (await call('POST', `/fees/payments/${p1.body.id}/void`, { reason: 'again' }, ta)).status === 404)
  check('voided payment restores balance', (await call('GET', `/fees/ledger/${s1.id}`, null, ta)).body.balance === 1000)
  check('voided payment leaves collection report', (await call('GET', '/fees/reports/collection', null, ta)).body.total === 100)
  const p3 = await call('POST', '/fees/payments', { studentId: s2.id, amount: 1, mode: 'cash' }, ta)
  check('receipt numbers never reused after void', p3.body.receipt_no === 3)
  const rc = (await call('GET', `/fees/payments/${p2.body.id}`, null, ta)).body
  check('receipt has student and school', rc.student_name === 'Asha' && rc.school_name === `Fee Test ${A}`)

  // isolation
  check('cannot read other school ledger', (await call('GET', `/fees/ledger/${sB.id}`, null, ta)).status === 404)
  check('cannot pay other school student', (await call('POST', '/fees/payments', { studentId: sB.id, amount: 5, mode: 'cash' }, ta)).status === 404)
  check('cannot charge other school student', (await call('POST', '/fees/charges', { studentId: sB.id, label: 'x', amount: 5 }, ta)).status === 404)
  check('cannot view other school receipt', (await call('GET', `/fees/payments/${p2.body.id}`, null, tb)).status === 404)
  check('other school sees no dues from A', (await call('GET', '/fees/dues', null, tb)).body.students.length === 0)
  check('other school receipt numbers start at 1', (await call('POST', '/fees/payments', { studentId: sB.id, amount: 5, mode: 'cash' }, tb)).body.receipt_no === 1)

  console.log(`\nAll ${passed} checks passed.`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
