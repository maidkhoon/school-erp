// Sprint 4 integration + RLS checks: Expo/FCM push token registration + tenant isolation.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import pg from 'pg'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `s4a-${tag}`, B = `s4b-${tag}`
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
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Sprint4 ${code}`])).rows[0]
    schoolIds[code] = s.id
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Admin','boss',$2,'admin')", [s.id, hash])
  }
  const ta = await login(A, 'boss')

  check('rejects empty push token', (await call('POST', '/auth/push-token', { token: '' }, ta)).status === 400)
  const reg = await call('POST', '/auth/push-token', { token: `ExponentPushToken[test-${tag}]`, platform: 'android' }, ta)
  check('registers Expo push token for mobile user', reg.status === 200 && reg.body.ok)

  // Upsert same token cleanly
  const up = await call('POST', '/auth/push-token', { token: `ExponentPushToken[test-${tag}]`, platform: 'ios' }, ta)
  check('upserts existing push token idempotently', up.status === 200 && up.body.ok)

  // Direct DB RLS check before deleting
  if (process.env.APP_DATABASE_URL) {
    const app = new pg.Client({ connectionString: process.env.APP_DATABASE_URL })
    await app.connect()
    try {
      await app.query(`BEGIN; SELECT set_config('app.school_id','${schoolIds[B]}',true)`)
      const pLeak = (await app.query('SELECT count(*)::int AS n FROM user_push_tokens WHERE school_id=$1', [schoolIds[A]])).rows[0].n
      await app.query('ROLLBACK')
      check('RLS hides school A push tokens from school B', pLeak === 0)
    } finally { await app.end() }
  }

  const del = await call('DELETE', '/auth/push-token', { token: `ExponentPushToken[test-${tag}]` }, ta)
  check('deletes push token on logout', del.status === 200 && del.body.ok)

  console.log(`\nALL ${passed} SPRINT 4 CHECKS PASSED`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
