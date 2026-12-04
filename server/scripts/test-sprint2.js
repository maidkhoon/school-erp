// Sprint 2 integration + RLS checks: Expense Accounting, Cashbook, and Syllabus Progress.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import pg from 'pg'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `s2a-${tag}`, B = `s2b-${tag}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }

async function call(method, path, body, token) {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username) => (await call('POST', '/auth/login', { school, username, password: 'password-123' })).body.token

try {
  const hash = await bcrypt.hash('password-123', 4)
  const schoolIds = {}
  for (const code of [A, B]) {
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Sprint2 ${code}`])).rows[0]
    schoolIds[code] = s.id
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Admin','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')

  const clsA = (await call('POST', '/classes', { name: 'Class VIII', section: 'A' }, ta)).body
  const stA = (await call('POST', '/students', { admission_no: 'E1', name: 'Neha', class_id: clsA.id }, ta)).body
  await call('POST', '/auth/users', { name: 'Teacher', username: 't1', password: 'password-123', role: 'teacher', classIds: [clsA.id] }, ta)
  await call('POST', '/auth/users', { name: 'Accountant', username: 'acc', password: 'password-123', role: 'accountant' }, ta)
  const tt = await login(A, 't1'), tacc = await login(A, 'acc')

  // 1. Expenses + Cashbook
  check('teacher blocked from expenses', (await call('GET', '/expenses', null, tt)).status === 403)
  const ex = await call('POST', '/expenses', { category: 'Utilities', amount: 1500, expenseDate: '2026-12-01', vendor: 'Power Co' }, tacc)
  check('accountant records expense', ex.status === 201 && ex.body.amount === 1500)
  const fp = await call('POST', '/fees/payments', { studentId: stA.id, amount: 4000, mode: 'upi', paidOn: '2026-12-02' }, tacc)
  check('fee payment recorded for cashbook', fp.status === 201)
  const cb = await call('GET', '/expenses/cashbook?from=2026-12-01&to=2026-12-04', null, ta)
  check('cashbook computes income 4000, expense 1500, net 2500', cb.status === 200 && cb.body.incomeTotal === 4000 && cb.body.expenseTotal === 1500 && cb.body.netBalance === 2500)
  check('other school sees no expenses', (await call('GET', '/expenses', null, tb)).body.length === 0)

  // 2. Syllabus
  check('accountant blocked from syllabus', (await call('GET', `/syllabus?classId=${clsA.id}`, null, tacc)).status === 403)
  const t1 = await call('POST', '/syllabus', { classId: clsA.id, subject: 'Maths', chapterName: 'Ch 1 Linear Eq' }, tt)
  const t2 = await call('POST', '/syllabus', { classId: clsA.id, subject: 'Maths', chapterName: 'Ch 2 Geometry' }, tt)
  check('teacher adds syllabus topics', t1.status === 201 && t2.status === 201)
  check('teacher marks Ch 1 completed', (await call('PUT', `/syllabus/${t1.body.id}`, { status: 'completed' }, tt)).body.status === 'completed')
  const syl = await call('GET', `/syllabus?classId=${clsA.id}`, null, ta)
  check('syllabus summary shows 50%', syl.status === 200 && syl.body.summary[0].percent === 50)
  check('other school blocked from school A syllabus class', (await call('GET', `/syllabus?classId=${clsA.id}`, null, tb)).status === 403)

  // 2b. Bulk Syllabus Import
  const imp1 = await call('POST', '/syllabus/import', {
    classId: clsA.id,
    rows: [
      { subject: 'Science', chapterName: 'Ch 1 Crop Production', status: 'completed' },
      { subject: 'Science', chapterName: 'Ch 2 Microorganisms' },
      { subject: 'Maths', chapterName: 'Ch 1 Linear Eq' }, // duplicate of t1
      { subject: '', chapterName: 'Missing subject' },
    ],
  }, tt)
  check('bulk syllabus import adds new chapters, skips duplicates, reports row errors', imp1.status === 200 && imp1.body.added === 2 && imp1.body.skipped === 1 && imp1.body.errors.length === 1)
  const imp2 = await call('POST', '/syllabus/import', {
    classId: clsA.id,
    rows: [{ subject: 'Science', chapterName: 'Ch 1 Crop Production' }],
  }, tt)
  check('re-importing same chapter is idempotent (skipped=1)', imp2.status === 200 && imp2.body.added === 0 && imp2.body.skipped === 1)
  check('other school blocked from importing into school A class', (await call('POST', '/syllabus/import', { classId: clsA.id, rows: [{ subject: 'Art', chapterName: 'Sketching' }] }, tb)).status === 403)

  // 2c. AI Syllabus Extract & Parse guards
  const extRes = await fetch(base + '/syllabus/extract-doc', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${tt}`,
      'X-File-Name': 'syllabus.txt',
      'X-File-Type': 'text/plain',
    },
    body: 'Physics:\n1. Motion\n2. Laws of Motion',
  })
  const extBody = await extRes.json()
  check('extract-doc reads uploaded syllabus file text', extRes.status === 200 && extBody.text.includes('Laws of Motion'))
  check('ai-parse rejects empty text', (await call('POST', '/syllabus/ai-parse', { classId: clsA.id, text: '   ' }, tt)).status === 400)
  check('ai-parse blocks other school class', (await call('POST', '/syllabus/ai-parse', { classId: clsA.id, text: 'Maths: Ch 1' }, tb)).status === 403)
  const aiRes = await call('POST', '/syllabus/ai-parse', { classId: clsA.id, text: 'Physics: Ch 1 Motion' }, tt)
  check('ai-parse returns 503 without key or 200 with key', [200, 503].includes(aiRes.status))

  // 2d. URL / HPBOSE import guards (SSRF & tenancy)
  check('import-url blocks other school class', (await call('POST', '/syllabus/import-url', { classId: clsA.id, url: 'https://hpbose.org/Admin/Upload/Sylla.Math.9.27.06.2024.pdf' }, tb)).status === 403)
  check('import-url rejects empty url list', (await call('POST', '/syllabus/import-url', { classId: clsA.id, urls: [] }, tt)).status === 400)
  const ssrf = await call('POST', '/syllabus/import-url', { classId: clsA.id, url: 'http://127.0.0.1:4000/api/health', subject: 'Test' }, tt)
  check('import-url rejects private/non-https URLs (SSRF guard)', ssrf.status === 200 && ssrf.body.added === 0 && ssrf.body.results?.[0]?.error?.includes('HTTPS'))
  check('accountant blocked from hpbose catalog', (await call('GET', '/syllabus/hpbose', null, tacc)).status === 403)

  // 3. Direct DB RLS check
  if (process.env.APP_DATABASE_URL) {
    const app = new pg.Client({ connectionString: process.env.APP_DATABASE_URL })
    await app.connect()
    try {
      await app.query(`BEGIN; SELECT set_config('app.school_id','${schoolIds[B]}',true)`)
      const eLeak = (await app.query('SELECT count(*)::int AS n FROM expenses WHERE school_id=$1', [schoolIds[A]])).rows[0].n
      const sLeak = (await app.query('SELECT count(*)::int AS n FROM syllabus_topics WHERE school_id=$1', [schoolIds[A]])).rows[0].n
      await app.query('ROLLBACK')
      check('RLS hides school A expenses & syllabus_topics from school B', eLeak === 0 && sLeak === 0)
    } finally { await app.end() }
  }

  console.log(`\nALL ${passed} SPRINT 2 CHECKS PASSED`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
