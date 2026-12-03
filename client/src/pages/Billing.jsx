import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, getBranding } from '../api'

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const day = (d) => String(d).slice(0, 10)

// Razorpay's Checkout script is loaded only when someone presses Pay
const loadCheckout = () => new Promise((resolve, reject) => {
  if (window.Razorpay) return resolve()
  const s = document.createElement('script')
  s.src = 'https://checkout.razorpay.com/v1/checkout.js'
  s.onload = resolve
  s.onerror = () => reject(new Error('Could not load the payment window. Check your internet and try again.'))
  document.head.appendChild(s)
})

export default function Billing() {
  const [b, setB] = useState(null)
  const [months, setMonths] = useState(12)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => api('/billing').then(setB).catch((e) => setMsg({ err: true, text: e.message }))
  useEffect(() => { load() }, [])

  async function pay() {
    setBusy(true); setMsg(null)
    try {
      await loadCheckout()
      const o = await api('/billing/order', { method: 'POST', body: { months } })
      new window.Razorpay({
        key: o.keyId, order_id: o.orderId, amount: o.amount, currency: o.currency, name: getBranding().name || 'School subscription', description: `${months} month(s), ${b.plan_name} plan`,
        handler: async (resp) => {
          try { await api('/billing/verify', { method: 'POST', body: resp }); setMsg({ text: 'Payment received. Your subscription is extended.' }); await load() } catch (x) { setMsg({ err: true, text: `${x.message}. If money was deducted it will be applied automatically within a few minutes.` }) }
        },
        modal: { ondismiss: () => setBusy(false) },
      }).open()
    } catch (x) { setMsg({ err: true, text: x.message }) } finally { setBusy(false) }
  }

  if (!b) return msg ? <p role="alert" className="card text-red-700">{msg.text}</p> : <p>Loading…</p>
  return (
    <div className="space-y-5">
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
      <section className="card space-y-3" aria-label="Subscription">
        <h2 className="font-serif text-lg text-navy">Subscription</h2>
        <p className="text-sm">Plan: <strong>{b.plan_name}</strong>{b.price_monthly ? <> · {inr(b.price_monthly)} per month</> : null}</p>
        <p className="text-sm">{b.valid_until ? <>Paid until <strong>{day(b.valid_until)}</strong></> : 'No expiry date set.'}</p>
        {b.online && b.price_monthly ? (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="mo" className="text-sm font-semibold">Renew for</label>
              <select id="mo" className="inp mt-1" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                {[1, 3, 6, 12, 24].map((m) => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''}</option>)}
              </select>
            </div>
            <button className="btn btn-saf" disabled={busy} onClick={pay}>{busy ? 'Please wait…' : `Pay ${inr(b.price_monthly * months)}`}</button>
          </div>
        ) : <p className="text-sm text-navy/70">{b.online ? 'No price is set for your plan yet. Contact support to renew.' : 'Online payment is not enabled yet. Contact support to renew.'}</p>}
      </section>

      <section className="card" aria-label="Payment history">
        <h2 className="mb-2 font-serif text-lg text-navy">Payment history</h2>
        {b.payments.length === 0 ? <p className="text-sm text-navy/70">No payments yet.</p> : (
          <table className="w-full text-left text-sm">
            <thead><tr><th scope="col">Date</th><th scope="col">Amount</th><th scope="col">Months</th><th scope="col">Paid until</th><th scope="col"><span className="sr-only">Receipt</span></th></tr></thead>
            <tbody>{b.payments.map((p) => (
              <tr key={p.id}><td>{day(p.paid_on)}</td><td>{inr(p.amount)}</td><td>{p.months}</td><td>{day(p.valid_to)}</td><td><Link to={`/billing-receipt/${p.id}`} target="_blank" className="underline">Receipt</Link></td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </div>
  )
}

// Printable subscription receipt (own tab, no app chrome)
export function BillingReceipt() {
  const { id } = useParams()
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/billing/payments/${id}`).then(setR).catch((e) => setErr(e.message)) }, [id])
  if (err) return <p role="alert" className="p-8 text-center text-red-700">{err}</p>
  if (!r) return <p className="p-8 text-center">Loading…</p>
  const row = (k, v) => <tr><th scope="row" className="w-44 py-1 text-left font-medium text-navy/70">{k}</th><td className="py-1">{v}</td></tr>
  return (
    <main className="mx-auto my-6 max-w-lg px-4">
      <div className="card space-y-4 !border-2">
        <header className="text-center">
          <h1 className="font-serif text-xl font-semibold text-navy">{r.school_name}</h1>
          <p className="text-sm uppercase tracking-widest text-navy/70">Subscription payment receipt</p>
        </header>
        <table className="w-full text-sm">
          <tbody>
            {row('Receipt no.', `SUB-${String(r.id).padStart(5, '0')}`)}
            {row('Date', day(r.paid_on))}
            {row('Plan', r.plan_name)}
            {row('Period', `${day(r.valid_from)} to ${day(r.valid_to)} (${r.months} month${r.months > 1 ? 's' : ''})`)}
            {r.razorpay_payment_id && row('Razorpay payment id', r.razorpay_payment_id)}
            {!r.razorpay_payment_id && r.note && row('Note', r.note)}
            {row('Amount paid', <strong>{inr(r.amount)}</strong>)}
          </tbody>
        </table>
        <button className="btn w-full print:hidden" onClick={() => window.print()}>Print</button>
      </div>
    </main>
  )
}
