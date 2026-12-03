import { Router } from 'express'
import crypto from 'node:crypto'
import { q, pool, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireAdmin } from '../auth.js'

// Razorpay Orders + Checkout: a school admin pays for subscription months, Razorpay confirms, access is extended.
// Keys come from .env (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET). No keys = online payment is off.
const keyId = () => process.env.RAZORPAY_KEY_ID
const keySecret = () => process.env.RAZORPAY_KEY_SECRET
const apiUrl = () => process.env.RAZORPAY_API_URL || 'https://api.razorpay.com/v1' // overridable so tests can fake Razorpay
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex')
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y) }

/** Extends a school's access by `months` and records the payment. Run inside the caller's transaction on an owner connection.
 *  Returns null (no such school), 'plan' (unknown plan) or { id, valid_until }. Shared with the manual route in platform.js. */
export async function addPayment(c, { schoolId, amount, months, planId, paidOn, note, userId, razorpayPaymentId }) {
  const s = (await c.query('SELECT plan_id, GREATEST(COALESCE(valid_until, now()), now()) AS from_ts FROM schools WHERE id=$1 FOR UPDATE', [schoolId])).rows[0]
  if (!s) return null
  const plan = planId || s.plan_id
  if (!(await c.query('SELECT 1 FROM plans WHERE id=$1', [plan])).rows.length) return 'plan'
  const to = (await c.query('UPDATE schools SET plan_id=$2, valid_until=$3::timestamptz + make_interval(months => $4) WHERE id=$1 RETURNING valid_until', [schoolId, plan, s.from_ts, months])).rows[0].valid_until
  const pay = await c.query(
    'INSERT INTO school_payments (school_id, amount, months, plan_id, paid_on, note, valid_from, valid_to, created_by, razorpay_payment_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
    [schoolId, amount, months, plan, paidOn || todayIST(), note || null, s.from_ts, to, userId ?? null, razorpayPaymentId ?? null])
  return { id: pay.rows[0].id, valid_until: to }
}

/** Marks a Razorpay order paid and extends the school, once. Safe to call twice (webhook and browser both report the same payment).
 *  paise = amount Razorpay says it captured (webhook), or null when only the signed order+payment ids are known. */
export async function settle(orderId, paymentId, paise) {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const o = (await c.query('SELECT * FROM razorpay_orders WHERE order_id=$1 FOR UPDATE', [orderId])).rows[0]
    const stop = async (why) => { await c.query('ROLLBACK'); return why }
    if (!o) return await stop('unknown')
    if (o.status === 'paid') return await stop('duplicate')
    if (paise != null && Number(paise) !== o.amount_paise) return await stop('mismatch')
    const p = await addPayment(c, { schoolId: o.school_id, amount: o.amount_paise / 100, months: o.months, planId: o.plan_id, note: `Razorpay ${paymentId}`, razorpayPaymentId: paymentId })
    if (!p || p === 'plan') return await stop('unknown')
    await c.query("UPDATE razorpay_orders SET status='paid', payment_id=$2 WHERE order_id=$1", [orderId, paymentId])
    await c.query('COMMIT')
    await pool.query("INSERT INTO audit_log (school_id, action, entity, entity_id, detail) VALUES ($1,'school.razorpay_paid','school_payment',$2,$3)", [o.school_id, String(p.id), { orderId, paymentId }]).catch(() => {})
    return 'paid'
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}

const r = Router()

// Razorpay calls this (no login). The signature over the raw body is the only credential.
// Handles school subscription orders, recurring subscription charges, and parent online fee payments.
r.post('/webhook', async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  if (!secret) return res.status(503).json({ error: 'Webhook not configured' })
  if (!req.rawBody || !same(req.get('x-razorpay-signature') || '', hmac(secret, req.rawBody))) return res.status(400).json({ error: 'Bad signature' })
  const pay = req.body?.payload?.payment?.entity
  const sub = req.body?.payload?.subscription?.entity
  if (['payment.captured', 'order.paid'].includes(req.body?.event) && pay?.order_id && pay?.id) {
    const out = await settle(pay.order_id, pay.id, pay.amount)
    if (out === 'unknown') {
      // Also check parent fee orders
      const { settleFeeOrder } = await import('./portal.js')
      await settleFeeOrder(pay.order_id, pay.id, pay.amount)
    } else if (out === 'mismatch') {
      console.error(`razorpay webhook ${out}: order ${pay.order_id} payment ${pay.id}`)
    }
  }
  if (req.body?.event === 'subscription.charged' && sub?.id && pay?.id) {
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      const sc = (await c.query('SELECT id, plan_id FROM schools WHERE razorpay_subscription_id=$1', [sub.id])).rows[0]
      const dup = (await c.query('SELECT 1 FROM school_payments WHERE razorpay_payment_id=$1', [pay.id])).rows.length
      if (sc && !dup) {
        await addPayment(c, { schoolId: sc.id, amount: Number(pay.amount || 0) / 100, months: 1, planId: sc.plan_id, note: `Auto-renew ${pay.id}`, razorpayPaymentId: pay.id })
      }
      await c.query('COMMIT')
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
  }
  res.json({ ok: true }) // always 200 once the signature is good, so Razorpay stops retrying events we ignore
})

r.use(requireAuth, requireSchool, requireAdmin)

// Plan, expiry, price and payment history for the admin's own school
r.get('/', async (req, res) => {
  const s = (await q('SELECT s.plan_id, p.name AS plan_name, p.price_monthly, s.valid_until, s.razorpay_subscription_id FROM schools s JOIN plans p ON p.id=s.plan_id WHERE s.id=$1', [req.user.school_id])).rows[0]
  const payments = (await q('SELECT id, amount::float8 AS amount, months, plan_id, paid_on, valid_to, razorpay_payment_id IS NOT NULL AS online FROM school_payments ORDER BY paid_on DESC, id DESC')).rows
  res.json({ ...s, payments, online: Boolean(keyId() && keySecret()) })
})

// Starts a recurring Razorpay Subscription for automatic monthly renewal (when RAZORPAY_PLAN_<PLANID> or dynamic plan creation is supported)
r.post('/subscribe', async (req, res) => {
  if (!keyId() || !keySecret()) return res.status(503).json({ error: 'Online payment is not set up yet. Contact support.' })
  const s = (await q('SELECT s.plan_id, p.name AS plan_name, p.price_monthly FROM schools s JOIN plans p ON p.id=s.plan_id WHERE s.id=$1', [req.user.school_id])).rows[0]
  if (!s.price_monthly) return res.status(400).json({ error: 'No price is set for your plan yet. Contact support.' })
  const authHeader = 'Basic ' + Buffer.from(`${keyId()}:${keySecret()}`).toString('base64')
  let planId = process.env[`RAZORPAY_PLAN_${String(s.plan_id).toUpperCase()}`]
  if (!planId) {
    const pr = await fetch(`${apiUrl()}/plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ period: 'monthly', interval: 1, item: { name: `School ERP ${s.plan_name}`, amount: s.price_monthly * 100, currency: 'INR' } }),
    }).catch(() => null)
    const pJson = pr?.ok ? await pr.json().catch(() => null) : null
    planId = pJson?.id
  }
  if (!planId) return res.status(502).json({ error: 'Could not create recurring plan with payment service.' })
  const sr = await fetch(`${apiUrl()}/subscriptions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authHeader },
    body: JSON.stringify({ plan_id: planId, total_count: 60, customer_notify: 1, notes: { school_id: req.user.school_id, plan_id: s.plan_id } }),
  }).catch(() => null)
  const sub = sr?.ok ? await sr.json().catch(() => null) : null
  if (!sub?.id) return res.status(502).json({ error: 'Could not create subscription. Try again.' })
  await q('UPDATE schools SET razorpay_subscription_id=$1 WHERE id=$2', [sub.id, req.user.school_id])
  audit(req, 'school.razorpay_subscribe', 'school', req.user.school_id, { subscriptionId: sub.id })
  res.status(201).json({ subscriptionId: sub.id, keyId: keyId() })
})

// Starts a payment for N months of the school's current plan. The amount is computed here, never taken from the browser.
r.post('/order', async (req, res) => {
  if (!keyId() || !keySecret()) return res.status(503).json({ error: 'Online payment is not set up yet. Contact support.' })
  const months = Number(req.body?.months)
  if (!Number.isInteger(months) || months < 1 || months > 24) return res.status(400).json({ error: 'Choose 1 to 24 months' })
  const s = (await q('SELECT s.plan_id, p.price_monthly FROM schools s JOIN plans p ON p.id=s.plan_id WHERE s.id=$1', [req.user.school_id])).rows[0]
  if (!s.price_monthly) return res.status(400).json({ error: 'No price is set for your plan yet. Contact support.' })
  const paise = s.price_monthly * months * 100
  const rz = await fetch(`${apiUrl()}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId()}:${keySecret()}`).toString('base64') },
    body: JSON.stringify({ amount: paise, currency: 'INR', receipt: `s${req.user.school_id}-${Date.now()}`, notes: { school_id: req.user.school_id, months, plan_id: s.plan_id } }),
  }).catch(() => null)
  const order = rz?.ok ? await rz.json().catch(() => null) : null
  if (!order?.id) return res.status(502).json({ error: 'Could not reach the payment service. Try again.' })
  await q('INSERT INTO razorpay_orders (order_id, school_id, months, plan_id, amount_paise) VALUES ($1,$2,$3,$4,$5)', [order.id, req.user.school_id, months, s.plan_id, paise])
  audit(req, 'school.razorpay_order', 'school', req.user.school_id, { orderId: order.id, months, paise })
  res.status(201).json({ orderId: order.id, amount: paise, currency: 'INR', keyId: keyId() })
})

// Browser reports a finished Checkout. The signed ids prove it; the webhook may have settled it already (that is fine).
r.post('/verify', async (req, res) => {
  const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = req.body || {}
  if (!keySecret() || !oid || !pid || !sig || !same(sig, hmac(keySecret(), `${oid}|${pid}`))) return res.status(400).json({ error: 'Payment could not be verified' })
  const own = (await q('SELECT 1 FROM razorpay_orders WHERE order_id=$1', [oid])).rows.length // RLS: only this school's orders are visible
  if (!own) return res.status(404).json({ error: 'Unknown order' })
  const out = await settle(oid, pid, null)
  res.json({ ok: out === 'paid' || out === 'duplicate', status: out })
})

// One payment, for the printable receipt
r.get('/payments/:id', async (req, res) => {
  const row = (await q(`SELECT sp.id, sp.amount::float8 AS amount, sp.months, sp.paid_on, sp.valid_from, sp.valid_to, sp.note, sp.razorpay_payment_id,
                               p.name AS plan_name, s.name AS school_name
                        FROM school_payments sp JOIN plans p ON p.id=sp.plan_id JOIN schools s ON s.id=sp.school_id WHERE sp.id=$1`, [Number(req.params.id)])).rows[0]
  if (!row) return res.status(404).json({ error: 'Payment not found' })
  res.json(row)
})

export default r
