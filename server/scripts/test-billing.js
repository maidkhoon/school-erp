// Razorpay billing: order creation, signature checks, exactly-once settlement, isolation.
// Needs the API running with RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and RAZORPAY_API_URL=http://localhost:4010
// (this script plays Razorpay on that port). Example: see "Razorpay" in DEPLOY.md.
import 'dotenv/config'
import http from 'node:http'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { pool } from '../src/db.js'

const { RAZORPAY_KEY_ID: KEY, RAZORPAY_KEY_SECRET: SECRET, RAZORPAY_WEBHOOK_SECRET: WH } = process.env
if (!KEY || !SECRET || !WH || process.env.RAZORPAY_API_URL !== 'http://localhost:4010') {
  console.log('SKIP  set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and RAZORPAY_API_URL=http://localhost:4010 (same values as the server)')
  process.exit(0)
}
const base = `http://localhost:${process.env.PORT || 4000}/api`
let failed = 0
const ok = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failed++ }
const call = async (path, { method = 'GET', body, token, headers = {}, raw } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) }).catch((e) => { throw new Error(`${method} ${path}: ${e.cause?.code || e.message}`) })
  return { status: r.status, data: await r.json().catch(() => ({})) }
}
const sign = (secret, s) => crypto.createHmac('sha256', secret).update(s).digest('hex')

// Fake Razorpay: records the order requests and hands back order ids
const seen = []
const fake = http.createServer((req, res) => {
  let b = ''
  req.on('data', (d) => (b += d))
  req.on('end', () => { const body = JSON.parse(b || '{}'); seen.push({ auth: req.headers.authorization, body }); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ id: `order_t${seen.length}_${tag}`, amount: body.amount })) })
})
const tag = Date.now().toString(36)
await new Promise((r) => fake.listen(4010, r))

let planId, oldPrice
try {
  const hash = await bcrypt.hash('test-password-1', 4)
  const ids = {}
  for (const n of ['a', 'b']) {
    ids[n] = (await pool.query('INSERT INTO schools (slug,name) VALUES ($1,$2) RETURNING id', [`bill${tag}-${n}`, `Bill ${n}`])).rows[0].id
    for (const role of ['admin', 'teacher']) await pool.query('INSERT INTO users (school_id,name,username,password_hash,role) VALUES ($1,$2,$3,$4,$5)', [ids[n], role, role, hash, role])
  }
  planId = (await pool.query('SELECT plan_id FROM schools WHERE id=$1', [ids.a])).rows[0].plan_id
  oldPrice = (await pool.query('SELECT price_monthly FROM plans WHERE id=$1', [planId])).rows[0].price_monthly
  const login = async (n, u) => (await call('/auth/login', { method: 'POST', body: { school: `bill${tag}-${n}`, username: u, password: 'test-password-1' } })).data.token
  const adminA = await login('a', 'admin'), teacherA = await login('a', 'teacher'), adminB = await login('b', 'admin')
  const payCount = async () => (await pool.query('SELECT count(*)::int AS n FROM school_payments WHERE school_id=$1', [ids.a])).rows[0].n
  const validUntil = async () => (await pool.query('SELECT valid_until FROM schools WHERE id=$1', [ids.a])).rows[0].valid_until

  ok((await call('/billing', { token: adminA })).data.online === true, 'billing page reports online payment is on')
  ok((await call('/billing', { token: teacherA })).status === 403, 'teacher cannot open billing')
  ok((await call('/billing')).status === 401, 'login required')

  await pool.query('UPDATE plans SET price_monthly=NULL WHERE id=$1', [planId])
  ok((await call('/billing/order', { method: 'POST', body: { months: 3 }, token: adminA })).status === 400, 'no order when the plan has no price')
  await pool.query('UPDATE plans SET price_monthly=500 WHERE id=$1', [planId])
  ok((await call('/billing/order', { method: 'POST', body: { months: 0 }, token: adminA })).status === 400 && (await call('/billing/order', { method: 'POST', body: { months: 25 }, token: adminA })).status === 400, 'rejects 0 and 25 months')
  ok((await call('/billing/order', { method: 'POST', body: { months: 3 }, token: teacherA })).status === 403, 'teacher cannot start a payment')

  await pool.query("UPDATE schools SET valid_until = now() - interval '1 day' WHERE id=$1", [ids.a])
  ok((await call('/students', { token: adminA })).status === 402, 'expired school is blocked from normal pages')
  ok((await call('/billing', { token: adminA })).status === 200 && (await call('/auth/me', { token: adminA })).status === 200, 'but an expired school can still open billing and /me to renew')
  const o1 = await call('/billing/order', { method: 'POST', body: { months: 3, amount: 1 }, token: adminA })
  ok(o1.status === 201 && o1.data.amount === 150000 && o1.data.keyId === KEY, 'order amount is computed on the server (3 x 500 rupees), browser amount ignored')
  ok(seen[0].body.amount === 150000 && seen[0].auth === 'Basic ' + Buffer.from(`${KEY}:${SECRET}`).toString('base64'), 'Razorpay was called with the key and the right paise')

  const before = await validUntil()
  const pid1 = `pay_${tag}_1`
  ok((await call('/billing/verify', { method: 'POST', body: { razorpay_order_id: o1.data.orderId, razorpay_payment_id: pid1, razorpay_signature: 'bad' }, token: adminA })).status === 400, 'bad checkout signature rejected')
  const good = { razorpay_order_id: o1.data.orderId, razorpay_payment_id: pid1, razorpay_signature: sign(SECRET, `${o1.data.orderId}|${pid1}`) }
  ok((await call('/billing/verify', { method: 'POST', body: good, token: adminB })).status === 404, "another school cannot settle this school's order")
  ok(await payCount() === 0 && +(await validUntil()) === +before, 'nothing changed after the failed attempts')
  ok((await call('/billing/verify', { method: 'POST', body: good, token: adminA })).data.status === 'paid', 'valid signature settles the order')
  const after = await validUntil()
  ok(after > before && Math.round((after - before) / 86400000) >= 89, 'access extended by about 3 months')
  ok((await call('/students', { token: adminA })).status === 200, 'paying brings the expired school back')
  ok((await call('/billing/verify', { method: 'POST', body: good, token: adminA })).data.status === 'duplicate' && await payCount() === 1, 'second report of the same payment adds nothing')

  const hook = (event, orderId, paymentId, amount, secret = WH) => { const raw = JSON.stringify({ event, payload: { payment: { entity: { id: paymentId, order_id: orderId, amount } } } }); return call('/billing/webhook', { method: 'POST', raw, headers: { 'x-razorpay-signature': sign(secret, raw) } }) }
  ok((await hook('payment.captured', o1.data.orderId, pid1, 150000, 'wrong-secret')).status === 400, 'webhook with a wrong signature rejected')
  ok((await call('/billing/webhook', { method: 'POST', body: { event: 'payment.captured' } })).status === 400, 'webhook without a signature rejected')

  const o2 = await call('/billing/order', { method: 'POST', body: { months: 1 }, token: adminA })
  ok((await hook('payment.captured', o2.data.orderId, `pay_${tag}_2`, 50000)).status === 200 && await payCount() === 2, 'webhook settles an order the browser never reported')
  await hook('order.paid', o2.data.orderId, `pay_${tag}_2`, 50000)
  ok(await payCount() === 2, 'replayed webhook adds nothing')

  const o3 = await call('/billing/order', { method: 'POST', body: { months: 1 }, token: adminA })
  ok((await hook('payment.captured', o3.data.orderId, `pay_${tag}_3`, 100)).status === 200 && await payCount() === 2, 'webhook with the wrong amount is ignored')
  ok((await hook('payment.captured', 'order_unknown', 'pay_x', 100)).status === 200 && await payCount() === 2, 'webhook for an unknown order is ignored')
  ok((await hook('payment.failed', o3.data.orderId, `pay_${tag}_3`, 50000)).status === 200 && await payCount() === 2, 'other events are ignored')

  const list = (await call('/billing', { token: adminA })).data
  ok(list.payments.length === 2 && list.payments.every((p) => p.online) && list.price_monthly === 500, 'billing page lists the online payments')
  const inv = await call(`/billing/payments/${list.payments[0].id}`, { token: adminA })
  ok(inv.status === 200 && inv.data.school_name === 'Bill a' && inv.data.razorpay_payment_id, 'receipt data available to the school')
  ok((await call(`/billing/payments/${list.payments[0].id}`, { token: adminB })).status === 404, "another school cannot read this school's receipt")
  ok((await call('/billing', { token: adminB })).data.payments.length === 0, 'other school sees no payments')
} finally {
  if (planId) await pool.query('UPDATE plans SET price_monthly=$2 WHERE id=$1', [planId, oldPrice ?? null])
  await pool.query('DELETE FROM schools WHERE slug LIKE $1', [`bill${tag}-%`])
  await pool.end()
  fake.close()
}
console.log(failed ? `\n${failed} FAILED` : '\nAll billing checks passed')
process.exit(failed ? 1 : 0)
