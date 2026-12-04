import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, getBranding } from '../api'
import { Alert, Badge, Field, PageHeader, Skeleton } from '../components/ui'
import { IconPrint } from '../components/Icons'

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const day = (d) => String(d).slice(0, 10)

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
          try { await api('/billing/verify', { method: 'POST', body: resp }); setMsg({ text: 'Payment received. Your subscription is extended.' }); await load() }
          catch (x) { setMsg({ err: true, text: `${x.message}. If money was deducted it will be applied automatically within a few minutes.` }) }
        },
        modal: { ondismiss: () => setBusy(false) },
      }).open()
    } catch (x) { setMsg({ err: true, text: x.message }) } finally { setBusy(false) }
  }

  async function subscribe() {
    setBusy(true); setMsg(null)
    try {
      await loadCheckout()
      const s = await api('/billing/subscribe', { method: 'POST' })
      new window.Razorpay({
        key: s.keyId,
        subscription_id: s.subscriptionId,
        name: getBranding().name || 'School auto-renew subscription',
        description: `Monthly auto-renew · ${b.plan_name} plan`,
        handler: () => {
          setMsg({ text: 'Auto-renew subscription authorized. Access updates automatically on charge.' })
          load()
        },
        modal: { ondismiss: () => setBusy(false) },
      }).open()
    } catch (x) { setMsg({ err: true, text: x.message }) } finally { setBusy(false) }
  }

  if (!b) return msg ? <Alert msg={msg} /> : <Skeleton rows={5} />
  return (
    <div className="space-y-5">
      <PageHeader title="Subscription & billing" subtitle="Manage your school's plan, manual or auto-renew payments, and receipts." />
      <Alert msg={msg} />

      <section className="card space-y-4" aria-label="Subscription">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">Current plan</p>
            <h3 className="text-xl font-bold text-navy">{b.plan_name}</h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {b.razorpay_subscription_id && <Badge tone="success">Auto-renew active</Badge>}
            <Badge tone={b.valid_until ? 'brand' : 'success'}>
              {b.valid_until ? `Paid until ${day(b.valid_until)}` : 'No expiry date'}
            </Badge>
          </div>
        </div>
        {b.price_monthly ? <p className="text-sm text-muted">{inr(b.price_monthly)} per month</p> : null}

        {b.online && b.price_monthly ? (
          <div className="flex flex-col gap-3 border-t border-[var(--navy-border)] pt-3 sm:flex-row sm:flex-wrap sm:items-end">
            <Field id="mo" label="Renew for" className="w-full sm:w-auto">
              <select id="mo" className="inp" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                {[1, 3, 6, 12, 24].map((m) => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''}</option>)}
              </select>
            </Field>
            <button type="button" className="btn btn-saf w-full sm:w-auto" disabled={busy} onClick={pay}>
              {busy ? 'Please wait…' : `Pay ${inr(b.price_monthly * months)}`}
            </button>
            <button type="button" className="btn btn-alt w-full sm:w-auto" disabled={busy} onClick={subscribe}>
              Set up monthly auto-renew
            </button>
          </div>
        ) : (
          <p className="text-sm text-muted">
            {b.online ? 'No price is set for your plan yet. Contact support to renew.' : 'Online payment is not enabled yet. Contact support to renew.'}
          </p>
        )}
      </section>

      <section className="card overflow-x-auto p-0" aria-label="Payment history">
        <h3 className="px-4 pt-4 text-base font-bold text-navy">Payment history</h3>
        {b.payments.length === 0 ? (
          <p className="px-4 py-5 text-sm text-muted">No payments yet.</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-[var(--navy-border)] px-4 pb-2 md:hidden">
              {b.payments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{inr(p.amount)} · {p.months} mo</p>
                    <p className="text-xs text-muted">{day(p.paid_on)} → until {day(p.valid_to)}</p>
                  </div>
                  <Link to={`/billing-receipt/${p.id}`} target="_blank" className="btn btn-alt !min-h-9 shrink-0 !px-3 !text-xs">Receipt</Link>
                </li>
              ))}
            </ul>
            <table className="mt-2 hidden w-full text-left text-sm md:table">
              <thead><tr><th scope="col">Date</th><th scope="col">Amount</th><th scope="col">Months</th><th scope="col">Paid until</th><th scope="col"><span className="sr-only">Receipt</span></th></tr></thead>
              <tbody>
                {b.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{day(p.paid_on)}</td>
                    <td className="font-semibold">{inr(p.amount)}</td>
                    <td>{p.months}</td>
                    <td>{day(p.valid_to)}</td>
                    <td className="text-right"><Link to={`/billing-receipt/${p.id}`} target="_blank" className="font-medium text-navy underline">Receipt</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  )
}

export function BillingReceipt() {
  const { id } = useParams()
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/billing/payments/${id}`).then(setR).catch((e) => setErr(e.message)) }, [id])
  if (err) return <div className="mx-auto max-w-lg p-6"><Alert msg={{ err: true, text: err }} /></div>
  if (!r) return <div className="mx-auto max-w-lg p-6"><Skeleton rows={6} /></div>
  const row = (k, v) => <tr><th scope="row" className="w-44 py-2 text-left font-medium text-muted">{k}</th><td className="py-2 text-ink">{v}</td></tr>
  return (
    <main className="mx-auto my-6 max-w-lg px-4 print:my-0 print:px-0">
      <div className="card space-y-5 !border-2 p-6">
        <header className="border-b border-[var(--navy-border)] pb-4 text-center">
          <h1 className="text-xl font-bold text-navy">{r.school_name}</h1>
          <p className="mt-1 text-xs font-bold uppercase tracking-widest text-muted">Subscription payment receipt</p>
        </header>
        <table className="w-full text-sm">
          <tbody>
            {row('Receipt no.', <span className="font-mono font-semibold">SUB-{String(r.id).padStart(5, '0')}</span>)}
            {row('Date', day(r.paid_on))}
            {row('Plan', r.plan_name)}
            {row('Period', `${day(r.valid_from)} to ${day(r.valid_to)} (${r.months} month${r.months > 1 ? 's' : ''})`)}
            {r.razorpay_payment_id && row('Razorpay payment id', r.razorpay_payment_id)}
            {!r.razorpay_payment_id && r.note && row('Note', r.note)}
            {row('Amount paid', <strong className="text-base text-navy">{inr(r.amount)}</strong>)}
          </tbody>
        </table>
        <button type="button" className="btn w-full print:hidden" onClick={() => window.print()}>
          <IconPrint className="h-4 w-4" /> Print receipt
        </button>
      </div>
    </main>
  )
}
