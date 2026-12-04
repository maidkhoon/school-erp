import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, getBranding } from '../api'
import { Alert, Badge, Skeleton } from '../components/ui'
import { IconPrint } from '../components/Icons'

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

// Printable fee receipt (opens in its own tab; use browser Print / Save as PDF)
export default function Receipt() {
  const { id } = useParams()
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/fees/payments/${id}`).then(setR).catch((e) => setErr(e.message)) }, [id])

  if (err) return <div className="mx-auto max-w-lg p-6"><Alert msg={{ err: true, text: err }} /></div>
  if (!r) return <div className="mx-auto max-w-lg p-6"><Skeleton rows={6} /></div>

  const b = getBranding()
  const row = (k, v) => (
    <tr>
      <th scope="row" className="w-28 py-2 text-left font-medium text-muted sm:w-40">{k}</th>
      <td className="py-2 text-ink">{v}</td>
    </tr>
  )

  return (
    <main className="mx-auto my-4 max-w-lg px-3.5 sm:my-6 sm:px-4 print:my-0 print:px-0">
      <div className="card space-y-5 !border-2 p-4 sm:p-6">
        <header className="border-b border-[var(--navy-border)] pb-4 text-center">
          {b.logo && <img src={b.logo} alt="" className="mx-auto mb-2 h-16 object-contain" />}
          <h1 className="text-xl font-bold text-navy">{r.school_name}</h1>
          {(b.address || b.phone) && (
            <p className="mt-0.5 text-xs text-muted">{[b.address, b.phone].filter(Boolean).join(' · ')}</p>
          )}
          <p className="mt-2 text-xs font-bold uppercase tracking-widest text-navy">Fee receipt</p>
          {r.voided_at && <div className="mt-2"><Badge tone="danger">VOID</Badge></div>}
        </header>

        <table className="w-full text-sm">
          <tbody>
            {row('Receipt no.', <span className="font-mono font-semibold">#{r.receipt_no}</span>)}
            {row('Date', r.paid_on)}
            {row('Student', <span className="font-semibold">{r.student_name}</span>)}
            {row('Admission no.', r.admission_no)}
            {row('Class', `${r.class_name || ''} ${r.section || ''}`)}
            {row('Mode', <span className="uppercase">{r.mode}</span>)}
            {r.note && row('Note', r.note)}
            {row('Amount received', <strong className="text-base text-navy">{inr(r.amount)}</strong>)}
            {r.balance !== undefined && row('Remaining balance', <span className="font-semibold">{inr(r.balance)}</span>)}
            {row('Received by', r.received_by)}
          </tbody>
        </table>

        {r.headSummary?.length > 0 && (
          <div className="rounded-xl border border-[var(--navy-border)] p-3 text-xs">
            <p className="mb-1.5 font-bold uppercase tracking-wider text-muted">Fee head summary</p>
            <div className="space-y-1">
              {r.headSummary.map((h) => (
                <div key={h.head} className="flex justify-between">
                  <span>{h.head}</span>
                  <span className="font-semibold">{inr(h.total)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <button type="button" className="btn w-full print:hidden" onClick={() => window.print()}>
          <IconPrint className="h-4 w-4" /> Print receipt
        </button>
      </div>
    </main>
  )
}
