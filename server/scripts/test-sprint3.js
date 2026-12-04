// Sprint 3 integration + RLS checks: Biometric/RFID webhook, Library barcode & overdue fines, Live GPS & SSE stream.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import pg from 'pg'
import { q, pool, todayIST } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `s3a-${tag}`, B = `s3b-${tag}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }

async function call(method, path, body, token, extraHeaders = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username) => (await call('POST', '/auth/login', { school, username, password: 'password-123' })).body.token

try {
  const hash = await bcrypt.hash('password-123', 4)
  const schoolIds = {}
  for (const code of [A, B]) {
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Sprint3 ${code}`])).rows[0]
    schoolIds[code] = s.id
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Admin','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')

  const clsA = (await call('POST', '/classes', { name: 'Class IX', section: 'A' }, ta)).body
  const stA = (await call('POST', '/students', { admission_no: 'BIO1', name: 'Kabir', class_id: clsA.id, rfid_tag: `TAG-STU-${tag}` }, ta)).body
  const stfA = (await call('POST', '/staff', { name: 'Meera Mam', designation: 'TGT', rfid_tag: `TAG-STF-${tag}` }, ta)).body
  const clsB = (await call('POST', '/classes', { name: 'Class IX', section: 'B' }, tb)).body
  const stB = (await call('POST', '/students', { admission_no: 'BIOB1', name: 'Rohan', class_id: clsB.id, rfid_tag: `TAG-B-${tag}` }, tb)).body

  await call('POST', '/parents', { name: 'Parent', username: 'p1', password: 'password-123', studentIds: [stA.id] }, ta)
  await call('POST', '/parents', { name: 'ParentB', username: 'p1', password: 'password-123', studentIds: [stB.id] }, tb)
  const tp = await login(A, 'p1'), tpb = await login(B, 'p1')

  // 1. Biometric device + webhook punch
  const dev = await call('POST', '/biometric/devices', { name: 'Gate Reader', deviceCode: `gate-${tag}` }, ta)
  check('admin registers biometric device & gets apiKey', dev.status === 201 && dev.body.apiKey?.startsWith('bio_'))
  check('bad device key rejected', (await call('POST', '/integrations/biometric/punch', { deviceCode: `gate-${tag}`, tag: stA.rfid_tag }, null, { 'x-device-key': 'wrong-key' })).status === 401)

  const sp = await call('POST', '/integrations/biometric/punch', { deviceCode: `gate-${tag}`, tag: stA.rfid_tag }, null, { 'x-device-key': dev.body.apiKey })
  check('student RFID punch marks attendance', sp.status === 200 && sp.body.kind === 'student' && sp.body.id === stA.id)

  const att = await call('GET', `/attendance?classId=${clsA.id}&date=${todayIST()}`, null, ta)
  check('attendance sheet reflects biometric P', att.body.students.find((x) => x.id === stA.id)?.status === 'P')

  const tfp = await call('POST', '/integrations/biometric/punch', { deviceCode: `gate-${tag}`, tag: stfA.rfid_tag }, null, { 'x-device-key': dev.body.apiKey })
  check('staff RFID punch marks staff attendance', tfp.status === 200 && tfp.body.kind === 'staff' && tfp.body.id === stfA.id)

  const cross = await call('POST', '/integrations/biometric/punch', { deviceCode: `gate-${tag}`, tag: `TAG-B-${tag}` }, null, { 'x-device-key': dev.body.apiKey })
  check('school B tag does not match on school A device', cross.status === 404)

  // 2. Library barcode lookup + overdue fine
  const bk = await call('POST', '/library/books', { title: 'Physics NCERT', author: 'NCERT', barcode: `BC-${tag}`, copies: 2 }, ta)
  check('library book added with barcode', bk.status === 201 && bk.body.barcode === `BC-${tag}`)
  const lu1 = await call('GET', `/library/lookup?code=BC-${tag}`, null, ta)
  check('barcode lookup resolves book', lu1.status === 200 && lu1.body.book?.id === bk.body.id && !lu1.body.openIssue)

  const pastDue = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)
  const iss = await call('POST', '/library/issues', { bookId: bk.body.id, studentId: stA.id, dueOn: pastDue }, ta)
  check('book issued with past due date for fine check', iss.status === 201)

  const lu2 = await call('GET', `/library/lookup?code=BC-${tag}`, null, ta)
  check('lookup now surfaces openIssue for quick return', lu2.body.openIssue?.id === iss.body.id)

  const ret = await call('PUT', `/library/issues/${iss.body.id}/return`, { finePerDay: 10 }, ta)
  check('returning overdue book computes fine (>= 20)', ret.status === 200 && Number(ret.body.fine_amount) >= 20 && ret.body.fine_paid === false)

  const pay = await call('PUT', `/library/issues/${iss.body.id}/pay-fine`, null, ta)
  check('marking library fine paid works', pay.status === 200 && pay.body.fine_paid === true)

  // 3. Live GPS Tracking + SSE stream
  const rt = await call('POST', '/transport/routes', { name: 'Route North', vehicleNo: 'HP-30-1111', driverName: 'Ramesh', stops: 'Gate, Market', monthlyFee: 600 }, ta)
  check('transport route created', rt.status === 201)
  await call('PUT', '/transport/assign', { studentId: stA.id, routeId: rt.body.id, stopName: 'Market' }, ta)

  // Start SSE listener as parent before sending ping
  const ctrl = new AbortController()
  const sseRes = await fetch(`${base}/transport/routes/${rt.body.id}/live?stream=1`, {
    headers: { Authorization: `Bearer ${tp}`, Accept: 'text/event-stream' },
    signal: ctrl.signal,
  })
  check('parent opens live GPS SSE stream', sseRes.status === 200)

  const png = await call('POST', '/transport/ping', { routeId: rt.body.id, lat: 31.3842, lng: 77.1523, speed: 34 }, ta)
  check('transport GPS ping stored', png.status === 201 && Number(png.body.lat) === 31.3842)

  // Read SSE stream chunks until our ping coordinate arrives
  const reader = sseRes.body.getReader()
  const dec = new TextDecoder()
  let gotLivePing = false
  const deadline = Date.now() + 3000
  let buf = ''
  while (Date.now() < deadline && !gotLivePing) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    if (buf.includes('31.3842')) gotLivePing = true
  }
  ctrl.abort()
  check('parent SSE stream received pushed GPS coordinate', gotLivePing)

  const pt = await call('GET', `/parent/children/${stA.id}/transport`, null, tp)
  check('parent child transport includes route and latest coordinates', pt.status === 200 && pt.body.assigned && Number(pt.body.latest?.lat) === 31.3842)
  check('other school parent blocked from route live GPS', (await call('GET', `/transport/routes/${rt.body.id}/live`, null, tpb)).status === 403)

  // 4. Direct DB RLS check
  if (process.env.APP_DATABASE_URL) {
    const app = new pg.Client({ connectionString: process.env.APP_DATABASE_URL })
    await app.connect()
    try {
      await app.query(`BEGIN; SELECT set_config('app.school_id','${schoolIds[B]}',true)`)
      const bLeak = (await app.query('SELECT count(*)::int AS n FROM biometric_devices WHERE school_id=$1', [schoolIds[A]])).rows[0].n
      const gLeak = (await app.query('SELECT count(*)::int AS n FROM gps_pings WHERE school_id=$1', [schoolIds[A]])).rows[0].n
      await app.query('ROLLBACK')
      check('RLS hides school A biometric_devices & gps_pings from school B', bLeak === 0 && gLeak === 0)
    } finally { await app.end() }
  }

  console.log(`\nALL ${passed} SPRINT 3 CHECKS PASSED`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
