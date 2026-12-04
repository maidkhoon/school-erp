// Sprint 1 integration + RLS checks: Certificates (TC/Bonafide/Character), QR verification, Batch ID cards, and PTM scheduler.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import pg from 'pg'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `s1a-${tag}`, B = `s1b-${tag}`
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
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Sprint1 ${code}`])).rows[0]
    schoolIds[code] = s.id
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Admin','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')

  const clsA = (await call('POST', '/classes', { name: 'Class X', section: 'A' }, ta)).body
  const stA = (await call('POST', '/students', {
    admission_no: 'S100',
    name: 'Aarav',
    class_id: clsA.id,
    roll_no: 1,
    guardian_name: 'Rajesh',
    guardian_phone: '9876543210',
    blood_group: 'O+',
    dob: '2010-05-14',
  }, ta)).body
  check('student created with blood_group & dob', stA.blood_group === 'O+' && stA.dob === '2010-05-14')

  await call('POST', '/auth/users', { name: 'Teacher One', username: 't1', password: 'password-123', role: 'teacher', classIds: [clsA.id] }, ta)
  const tt = await login(A, 't1')

  await call('POST', '/parents', { name: 'Parent One', username: 'p1', password: 'password-123', studentIds: [stA.id] }, ta)
  await call('POST', '/parents', { name: 'Parent Two', username: 'p2', password: 'password-123', studentIds: [stA.id] }, ta)
  const tp1 = await login(A, 'p1'), tp2 = await login(A, 'p2')

  // 1. Certificates + QR verification + cross-tenant isolation
  check('teacher cannot issue certificate', (await call('POST', '/certificates', { studentId: stA.id, type: 'BONAFIDE' }, tt)).status === 403)
  const cert = await call('POST', '/certificates', { studentId: stA.id, type: 'BONAFIDE', payload: { reason: 'Passport' } }, ta)
  check('bonafide certificate issued with serial & qr_hash', cert.status === 201 && cert.body.serial_no.startsWith('BON-') && cert.body.qr_hash.length === 32)
  const tc = await call('POST', '/certificates', { studentId: stA.id, type: 'TC', payload: { reason: 'Transfer' } }, ta)
  check('tc serial increments cleanly', tc.status === 201 && tc.body.serial_no !== cert.body.serial_no)
  check('other school cannot read certificate', (await call('GET', `/certificates/${cert.body.id}`, null, tb)).status === 404)
  const ver = await call('GET', `/verify/certificate/${cert.body.qr_hash}`)
  check('public QR verify succeeds without auth', ver.status === 200 && ver.body.valid === true && ver.body.student_name === 'Aarav')
  check('invalid QR hash returns 404', (await call('GET', '/verify/certificate/deadbeef00000000deadbeef00000000')).status === 404)

  // 2. Batch ID cards
  const cards = await call('GET', `/certificates/id-cards?classId=${clsA.id}`, null, ta)
  check('batch ID cards returns student with blood_group', cards.status === 200 && cards.body.students.length === 1 && cards.body.students[0].blood_group === 'O+')

  // 3. PTM Scheduler + conflict-free booking
  const gen = await call('POST', '/ptm/slots/generate', { date: '2026-12-20', startTime: '09:00', endTime: '09:45', durationMins: 15 }, tt)
  check('teacher generates 3 PTM slots', gen.status === 201 && gen.body.created === 3)
  const slots = (await call('GET', '/ptm/slots?date=2026-12-20', null, tp1)).body
  check('parent sees 3 open PTM slots', slots.length === 3)
  const slotId = slots[0].id
  const b1 = await call('PUT', `/ptm/slots/${slotId}/book`, { studentId: stA.id, notes: 'Discuss science' }, tp1)
  check('parent 1 books slot', b1.status === 200 && b1.body.status === 'booked')
  const b2 = await call('PUT', `/ptm/slots/${slotId}/book`, { studentId: stA.id }, tp2)
  check('parent 2 blocked with 409 on same slot', b2.status === 409)
  check('parent 2 cannot cancel parent 1 booking', (await call('PUT', `/ptm/slots/${slotId}/cancel`, null, tp2)).status === 403)
  check('parent 1 cancels and reopens slot', (await call('PUT', `/ptm/slots/${slotId}/cancel`, null, tp1)).status === 200)
  check('other school sees no PTM slots', (await call('GET', '/ptm/slots', null, tb)).body.length === 0)

  // 4. Direct DB RLS check on certificates & ptm_slots
  if (process.env.APP_DATABASE_URL) {
    const app = new pg.Client({ connectionString: process.env.APP_DATABASE_URL })
    await app.connect()
    try {
      await app.query(`BEGIN; SELECT set_config('app.school_id','${schoolIds[B]}',true)`)
      const cLeak = (await app.query('SELECT count(*)::int AS n FROM certificates WHERE school_id=$1', [schoolIds[A]])).rows[0].n
      const pLeak = (await app.query('SELECT count(*)::int AS n FROM ptm_slots WHERE school_id=$1', [schoolIds[A]])).rows[0].n
      await app.query('ROLLBACK')
      check('RLS hides school A certificates & ptm_slots from school B', cLeak === 0 && pLeak === 0)
    } finally { await app.end() }
  }

  console.log(`\nALL ${passed} SPRINT 1 CHECKS PASSED`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
