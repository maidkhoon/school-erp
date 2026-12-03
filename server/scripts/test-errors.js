// Error monitoring: health check, server and browser errors are recorded once with a counter, owner-only access, resolve and reopen.
// Needs the API running on PORT (default 4000) and SUPER_ADMIN_* in .env. The client-error limit is 10 per minute per IP,
// so wait a minute (or restart the server) before running this twice in a row.
import 'dotenv/config'
import bcrypt from 'bcryptjs'
import { pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
let failed = 0
const ok = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failed++ }
const call = async (path, { method = 'GET', body, token } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  return { status: r.status, data: await r.json().catch(() => ({})) }
}
const tag = 'err' + Date.now().toString(36)
const hash = await bcrypt.hash('test-password-1', 4)

try {
  ok((await call('/health')).data.ok === true, 'health check answers ok when the database is up')

  const sid = (await pool.query('INSERT INTO schools (slug,name) VALUES ($1,$2) RETURNING id', [tag, 'Err school'])).rows[0].id
  await pool.query("INSERT INTO users (school_id,name,username,password_hash,role) VALUES ($1,'a','admin',$2,'admin')", [sid, hash])
  const admin = (await call('/auth/login', { method: 'POST', body: { school: tag, username: 'admin', password: 'test-password-1' } })).data.token
  const owner = (await call('/auth/login', { method: 'POST', body: { school: '', username: process.env.SUPER_ADMIN_USERNAME, password: process.env.SUPER_ADMIN_PASSWORD } })).data.token
  ok(!!owner, 'platform owner can log in')
  const list = async () => (await call('/platform/errors', { token: owner })).data

  // browser errors
  const msg = `TypeError: ${tag} is not a function`
  ok((await call('/public/client-error', { method: 'POST', body: { message: msg, stack: 'Error\n at x (app.js:1:1)', url: '/fees?token=secret#frag' } })).status === 204, 'browser error accepted without login')
  let row = (await list()).find((e) => e.message === msg)
  ok(row && row.source === 'client' && row.count === 1 && row.path === '/fees', 'recorded once, query string and fragment stripped')
  await call('/public/client-error', { method: 'POST', body: { message: msg, stack: 'Error\n at x (app.js:1:1)', url: '/fees' } })
  row = (await list()).find((e) => e.message === msg)
  ok(row.count === 2 && (await list()).filter((e) => e.message === msg).length === 1, 'the same error again only raises the counter')
  ok((await call('/public/client-error', { method: 'POST', body: { url: '/x' } })).status === 400, 'report without a message rejected')
  await call('/public/client-error', { method: 'POST', body: { message: 'm'.repeat(5000), stack: 's'.repeat(20000) } })
  const long = (await list()).find((e) => e.message.startsWith('mmmm'))
  ok(long && long.message.length === 500 && long.stack.length === 4000, 'oversized report is trimmed')

  // server error: a number where a name is expected makes name.trim() throw. If that validation gets fixed, use another input that crashes.
  const crash = () => call('/auth/users', { method: 'POST', body: { name: 5, username: `u${tag}`, password: 'test-password-1' }, token: admin })
  ok((await crash()).status === 500, 'a crashing request answers a plain 500')
  row = (await list()).find((e) => e.source === 'server' && /trim/.test(e.message) && e.path === 'POST /api/auth/users')
  ok(row && row.school_id === sid, 'server error recorded with the request and the school')
  const before = row.count
  await crash()
  ok((await list()).find((e) => e.id === row.id).count === before + 1, 'repeat bumps the counter')
  ok((await call('/auth/login', { method: 'POST', body: '{bad json' })).status === 400, 'malformed JSON is a 400, not a logged server error')

  // owner only
  ok((await call('/platform/errors', { token: admin })).status === 403, 'a school admin cannot read the error log')
  ok((await call('/platform/errors')).status === 401, 'login required')
  ok((await call(`/platform/errors/${row.id}/resolve`, { method: 'POST', token: admin })).status === 403, 'a school admin cannot resolve errors')

  // resolve and reopen
  ok((await call(`/platform/errors/${row.id}/resolve`, { method: 'POST', token: owner })).status === 200 && (await list()).find((e) => e.id === row.id).resolved_at, 'owner resolves an error')
  ok((await call('/platform/errors/999999999/resolve', { method: 'POST', token: owner })).status === 404, 'unknown error id is a 404')
  await crash()
  ok(!(await list()).find((e) => e.id === row.id).resolved_at, 'a resolved error that happens again reopens')
} finally {
  await pool.query("DELETE FROM error_log WHERE message LIKE $1 OR message LIKE 'mmmm%' OR (path = 'POST /api/auth/users' AND message LIKE '%trim%')", [`%${tag}%`])
  await pool.query('DELETE FROM schools WHERE slug=$1', [tag])
  await pool.end()
}
console.log(failed ? `\n${failed} FAILED` : '\nAll error-monitoring checks passed')
process.exit(failed ? 1 : 0)
