// Password reset by email: no account leaks, one-time expiring links, old sessions die, email validation.
// Needs the API running on PORT (default 4000). The forgot throttle (8 per 15 min per IP) is part of the test,
// so restart the server before running this a second time within 15 minutes.
import 'dotenv/config'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
let failed = 0
const ok = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failed++ }
const call = async (path, { method = 'GET', body, token } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, data: await r.json().catch(() => ({})) }
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tag = 'rst' + Date.now().toString(36)
const pw = 'test-password-1'
const hash = await bcrypt.hash(pw, 4)

try {
  const sid = (await pool.query('INSERT INTO schools (slug,name) VALUES ($1,$2) RETURNING id', [tag, 'Reset school'])).rows[0].id
  const mk = async (username, role, email, active = true) => (await pool.query('INSERT INTO users (school_id,name,username,password_hash,role,email,active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [sid, username, username, hash, role, email, active])).rows[0].id
  const adminId = await mk('admin', 'admin', `admin@${tag}.example`)
  const teacherId = await mk('teacher', 'teacher', null)
  const offId = await mk('gone', 'teacher', `gone@${tag}.example`, false)
  const login = async (u, p = pw) => (await call('/auth/login', { method: 'POST', body: { school: tag, username: u, password: p } })).data.token
  const rows = async (id) => (await pool.query('SELECT count(*)::int AS n FROM password_resets WHERE user_id=$1', [id])).rows[0].n
  const forgot = (school, username) => call('/auth/forgot', { method: 'POST', body: { school, username } })

  // forgot never reveals whether an account exists, and only creates a link when it should
  const a = await forgot(tag, 'nobody'), b = await forgot(tag, 'teacher'), c = await forgot(tag, 'admin'), d = await forgot('other-school', 'admin'), e = await forgot(tag, 'gone')
  ok([a, b, c, d, e].every((x) => x.status === 200 && x.data.message === a.data.message), 'same answer for unknown user, no email, real user, wrong school, disabled user')
  ok(await rows(teacherId) === 0 && await rows(offId) === 0, 'no link for a user without email or a disabled user')
  ok(await rows(adminId) === 1, 'a link was created for the user with an email')
  await forgot(tag, 'admin')
  ok(await rows(adminId) === 1, 'asking again replaces the old link instead of piling up')

  // reset flow, using links we plant ourselves (the real one is only in the email)
  const plant = async (token, hours = 1) => pool.query("INSERT INTO password_resets (token_hash,user_id,expires_at) VALUES ($1,$2, now() + make_interval(hours => $3))", [sha(token), adminId, hours])
  const oldSession = await login('admin')
  await sleep(1200) // sessions are compared at one-second precision
  await pool.query('DELETE FROM password_resets WHERE user_id=$1', [adminId])
  await plant(`good-${tag}`); await plant(`late-${tag}`, -1)
  const reset = (token, password) => call('/auth/reset', { method: 'POST', body: { token, password } })
  ok((await reset(`good-${tag}`, 'short')).status === 400, 'rejects a short new password')
  ok((await reset('made-up', 'brand-new-pass-1')).status === 400, 'rejects an unknown link')
  ok((await reset(`late-${tag}`, 'brand-new-pass-1')).status === 400, 'rejects an expired link')
  ok((await call('/auth/me', { token: oldSession })).status === 200, 'old session still works before the reset')
  ok((await reset(`good-${tag}`, 'brand-new-pass-1')).status === 200, 'valid link changes the password')
  ok((await reset(`good-${tag}`, 'another-pass-123')).status === 400, 'the same link cannot be used twice')
  ok(!(await login('admin', pw)) && !!(await login('admin', 'brand-new-pass-1')), 'old password stops working, new one works')
  ok((await call('/auth/me', { token: oldSession })).status === 401, 'sessions from before the reset are rejected')

  // admin resetting someone else's password also ends that person's sessions
  const teacherSession = await login('teacher')
  await sleep(1200)
  const adminToken = await login('admin', 'brand-new-pass-1')
  ok((await call(`/auth/users/${teacherId}`, { method: 'PUT', body: { password: 'teacher-new-pass-1' }, token: adminToken })).status === 200, 'admin sets a teacher password')
  ok((await call('/auth/me', { token: teacherSession })).status === 401, "teacher's old session is rejected")

  // email field on users
  ok((await call('/auth/users', { method: 'POST', body: { name: 'x', username: 'x1', password: pw, email: 'not-an-email' }, token: adminToken })).status === 400, 'create user rejects a bad email')
  ok((await call(`/auth/users/${teacherId}`, { method: 'PUT', body: { email: 'bad@' }, token: adminToken })).status === 400, 'update rejects a bad email')
  ok((await call(`/auth/users/${teacherId}`, { method: 'PUT', body: { email: '  Teacher@Example.COM ' }, token: adminToken })).status === 200, 'admin sets a teacher email')
  const list = (await call('/auth/users', { token: adminToken })).data
  ok(list.find((u) => u.id === teacherId)?.email === 'teacher@example.com', 'email is stored trimmed and lower-case')
  ok((await call(`/auth/users/${teacherId}`, { method: 'PUT', body: { email: '' }, token: adminToken })).status === 200 && !(await call('/auth/users', { token: adminToken })).data.find((u) => u.id === teacherId).email, 'email can be removed')

  // throttle: 6 forgot calls so far, 2 more allowed, then blocked
  await forgot(tag, 'nobody'); await forgot(tag, 'nobody')
  ok((await forgot(tag, 'nobody')).status === 429, 'too many reset requests from one network are blocked')
} finally {
  await pool.query('DELETE FROM schools WHERE slug=$1', [tag])
  await pool.end()
}
console.log(failed ? `\n${failed} FAILED` : '\nAll reset checks passed')
process.exit(failed ? 1 : 0)
