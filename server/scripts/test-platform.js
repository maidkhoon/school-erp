// Phase 5 check against a RUNNING server: billing ledger, plan prices, data export, security headers.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const code = `pl-${Math.random().toString(36).slice(2, 7)}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }

async function call(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => ({})) }
}
const login = async (school, username, password) => (await call('POST', '/auth/login', { school, username, password })).body.token

let origPrice
try {
  const hash = await bcrypt.hash('password-123', 4)
  const s = (await q("INSERT INTO schools (slug, name, plan_id, valid_until) VALUES ($1,'Platform Test','trial', now() + interval '5 days') RETURNING id", [code])).rows[0]
  await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Boss','boss',$2,'admin')", [s.id, hash])
  await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Teach','teach',$2,'teacher')", [s.id, hash])
  const ta = await login(code, 'boss', 'password-123'), tt = await login(code, 'teach', 'password-123')
  const owner = await login('', process.env.SUPER_ADMIN_USERNAME, process.env.SUPER_ADMIN_PASSWORD)
  check('platform owner can log in', !!owner)

  // ---- security headers ----
  const h = await call('GET', '/health')
  check('helmet headers present', h.headers.get('x-content-type-options') === 'nosniff' && !!h.headers.get('content-security-policy'))
  check('rate-limit headers present', !!(h.headers.get('ratelimit') || h.headers.get('ratelimit-limit')))
  check('x-powered-by hidden', !h.headers.get('x-powered-by'))

  // ---- plan prices ----
  origPrice = (await q("SELECT price_monthly FROM plans WHERE id='starter'")).rows[0].price_monthly
  check('school admin cannot set prices', (await call('PATCH', '/platform/plans/starter', { priceMonthly: 1 }, ta)).status === 403)
  check('bad price rejected', (await call('PATCH', '/platform/plans/starter', { priceMonthly: -5 }, owner)).status === 400)
  check('price set', (await call('PATCH', '/platform/plans/starter', { priceMonthly: 999 }, owner)).status === 200)
  check('public plans show the price', (await call('GET', '/public/plans')).body.find((p) => p.id === 'starter').price_monthly === 999)

  // ---- subscription payments ----
  const pay = (body, tok = owner) => call('POST', `/platform/schools/${s.id}/payments`, body, tok)
  check('school admin cannot record payments', (await pay({ amount: 100, months: 1 }, ta)).status === 403)
  check('zero amount rejected', (await pay({ amount: 0, months: 1 })).status === 400)
  check('61 months rejected', (await pay({ amount: 100, months: 61 })).status === 400)
  check('unknown plan rejected', (await pay({ amount: 100, months: 1, planId: 'nope' })).status === 400)
  const before = (await q('SELECT valid_until FROM schools WHERE id=$1', [s.id])).rows[0].valid_until
  const p1 = await pay({ amount: 5988, months: 12, planId: 'starter', note: 'UPI ref 123' })
  check('payment recorded', p1.status === 201)
  const after = (await q('SELECT plan_id, valid_until FROM schools WHERE id=$1', [s.id])).rows[0]
  check('plan switched to starter', after.plan_id === 'starter')
  const months = (after.valid_until - before) / 86400000
  check('access extended ~12 months from current expiry', months > 359 && months < 367)
  const p2 = await pay({ amount: 499, months: 1 })
  check('second payment stacks on the first', p2.status === 201 && new Date(p2.body.valid_until) > new Date(p1.body.valid_until))
  const hist = (await call('GET', `/platform/schools/${s.id}/payments`, null, owner)).body
  check('history lists both payments, newest first', hist.length === 2 && hist[0].amount === 499 && hist[1].note === 'UPI ref 123')
  check('payment on missing school is 404', (await call('POST', '/platform/schools/999999/payments', { amount: 1, months: 1 }, owner)).status === 404)

  // ---- owner resets a school admin's password ----
  const adminId = (await q("SELECT id FROM users WHERE school_id=$1 AND username='boss'", [s.id])).rows[0].id
  const teachId = (await q("SELECT id FROM users WHERE school_id=$1 AND username='teach'", [s.id])).rows[0].id
  const rpath = `/platform/schools/${s.id}/admins/${adminId}/password`
  check('school admin cannot list admins', (await call('GET', `/platform/schools/${s.id}/admins`, null, ta)).status === 403)
  check('school admin cannot reset passwords', (await call('POST', rpath, { password: 'hacked-pass-1' }, ta)).status === 403)
  const adm = (await call('GET', `/platform/schools/${s.id}/admins`, null, owner)).body
  check('owner lists only the school admins', adm.length === 1 && adm[0].username === 'boss' && !JSON.stringify(adm).includes('hash'))
  check('short password rejected', (await call('POST', rpath, { password: 'short' }, owner)).status === 400)
  check('teacher cannot be reset here', (await call('POST', `/platform/schools/${s.id}/admins/${teachId}/password`, { password: 'new-pass-1234' }, owner)).status === 404)
  check('admin of another school is 404', (await call('POST', `/platform/schools/999999/admins/${adminId}/password`, { password: 'new-pass-1234' }, owner)).status === 404)
  await q("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ('platform-test-tok',$1, now() + interval '1 hour')", [adminId])
  await q("UPDATE users SET pw_changed_at = now() - interval '1 minute' WHERE id=$1", [adminId])
  check('owner resets admin password', (await call('POST', rpath, { password: 'new-pass-1234' }, owner)).status === 200)
  check('old password no longer works', !(await login(code, 'boss', 'password-123')))
  check('new password works', !!(await login(code, 'boss', 'new-pass-1234')))
  check('admin old session is signed out', (await call('GET', '/auth/me', null, ta)).status === 401)
  check('pending reset links are deleted', (await q('SELECT 1 FROM password_resets WHERE user_id=$1', [adminId])).rows.length === 0)
  check('reset is audited', (await q("SELECT 1 FROM audit_log WHERE action='user.password_reset_by_owner' AND entity_id=$1", [String(adminId)])).rows.length === 1)

  // ---- data export ----
  check('teacher cannot export', (await call('GET', '/export', null, tt)).status === 403)
  const ex = await call('GET', '/export', null, await login(code, 'boss', 'new-pass-1234'))
  check('admin export works', ex.status === 200 && ex.body.school.slug === code && Array.isArray(ex.body.students))
  check('export lists users without password hashes', ex.body.users.length === 2 && !JSON.stringify(ex.body).includes('password_hash'))
  check('export is a download', /attachment/.test(ex.headers.get('content-disposition') || ''))

  console.log(`\nAll ${passed} platform checks passed`)
} finally {
  if (origPrice !== undefined) await q("UPDATE plans SET price_monthly=$1 WHERE id='starter'", [origPrice])
  await q('DELETE FROM schools WHERE slug=$1', [code])
  await pool.end()
}
