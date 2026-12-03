// Per-school branding: validation, role gate, isolation. Needs the API running on PORT (default 4000).
import 'dotenv/config'
import bcrypt from 'bcryptjs'
import { pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
let failed = 0
const ok = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failed++ }
const call = async (path, { method = 'GET', body, token } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, data: await r.json().catch(() => ({})) }
}
const tag = 'brand' + Date.now().toString(36)
const hash = await bcrypt.hash('test-password-1', 4)
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

try {
  const ids = {}
  for (const n of ['a', 'b']) {
    ids[n] = (await pool.query('INSERT INTO schools (slug,name) VALUES ($1,$2) RETURNING id', [`${tag}-${n}`, `Brand ${n}`])).rows[0].id
    for (const role of ['admin', 'teacher']) await pool.query('INSERT INTO users (school_id,name,username,password_hash,role) VALUES ($1,$2,$3,$4,$5)', [ids[n], role, role, hash, role])
  }
  const login = async (n, u) => (await call('/auth/login', { method: 'POST', body: { school: `${tag}-${n}`, username: u, password: 'test-password-1' } })).data.token
  const adminA = await login('a', 'admin'), teacherA = await login('a', 'teacher'), adminB = await login('b', 'admin')
  const put = (body, token = adminA) => call('/auth/branding', { method: 'PUT', body, token })

  ok((await put({ brandColor: '#1a5276', address: '  Main Road, Karsog ', phone: '01908-222222', logo: PNG })).status === 200, 'admin saves colour, address, phone, logo')
  const me = (await call('/auth/me', { token: adminA })).data.user.school
  ok(me.brandColor === '#1a5276' && me.address === 'Main Road, Karsog' && me.phone === '01908-222222' && me.logo === PNG, '/me returns the branding (address trimmed)')
  ok((await call('/auth/me', { token: teacherA })).data.user.school.logo === PNG, 'teachers of the school see the logo too')
  const other = (await call('/auth/me', { token: adminB })).data.user.school
  ok(!other.logo && !other.brandColor && !other.address, 'other school is not affected')
  ok((await put({ address: 'only address' })).status === 200 && (await call('/auth/me', { token: adminA })).data.user.school.brandColor === '#1a5276', 'partial update keeps the other fields')

  ok((await put({ brandColor: 'red' })).status === 400, 'rejects a non-hex colour')
  ok((await put({ brandColor: '#ffff00' })).status === 400, 'rejects a colour too light for white text')
  ok((await put({ logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).status === 400, 'rejects SVG logos')
  ok((await put({ logo: 'https://example.com/x.png' })).status === 400, 'rejects a logo URL')
  ok((await put({ logo: 'data:image/png;base64,' + 'A'.repeat(150001) })).status === 400, 'rejects an oversize logo')
  ok((await put({ address: 'x'.repeat(201) })).status === 400, 'rejects a very long address')
  ok((await put({})).status === 400, 'rejects an empty update')
  ok((await put({ brandColor: '#000000' }, teacherA)).status === 403, 'teacher cannot change branding')
  ok((await call('/auth/branding', { method: 'PUT', body: { phone: '1' } })).status === 401, 'login required')

  ok((await put({ logo: null, brandColor: null, address: null, phone: null })).status === 200, 'admin can clear everything')
  const cleared = (await call('/auth/me', { token: adminA })).data.user.school
  ok(!cleared.logo && !cleared.brandColor && !cleared.address && !cleared.phone, 'cleared branding reads back empty')
} finally {
  await pool.query('DELETE FROM schools WHERE slug LIKE $1', [`${tag}-%`])
  await pool.end()
}
console.log(failed ? `\n${failed} FAILED` : '\nAll branding checks passed')
process.exit(failed ? 1 : 0)
