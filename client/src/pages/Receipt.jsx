import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, getBranding } from '../api'

// Printable fee receipt (opens in its own tab; use the browser's print / save as PDF)
export default function Receipt() {
  const { id } = useParams()
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/fees/payments/${id}`).then(setR).catch((e) => setErr(e.message)) }, [id])

  if (err) return <p role="alert" className="p-8 text-center text-red-700">{err}</p>
  if (!r) return <p className="p-8 text-center">Loading…</p>
  const row = (k, v) => <tr><th scope="row" className="w-40 py-1 text-left font-medium text-navy/70">{k}</th><td className="py-1">{v}</td></tr>
  return (
    <main className="mx-auto my-6 max-w-lg px-4">
      <div className="card space-y-4 !border-2">
        <header className="text-center">
          {getBranding().logo && <img src={getBranding().logo} alt="" className="mx-auto mb-2 h-16 object-contain" />}
          <h1 className="font-serif text-xl font-semibold text-navy">{r.school_name}</h1>
          {(getBranding().address || getBranding().phone) && <p className="text-xs text-navy/70">{[getBranding().address, getBranding().phone].filter(Boolean).join(' · ')}</p>}
          <p className="text-sm uppercase tracking-widest text-navy/70">Fee receipt</p>
          {r.voided_at && <p className="mt-1 font-bold text-red-700">VOID</p>}
        </header>
        <table className="w-full text-sm">
          <tbody>
            {row('Receipt no.', `#${r.receipt_no}`)}
            {row('Date', r.paid_on)}
            {row('Student', r.student_name)}
            {row('Admission no.', r.admission_no)}
            {row('Class', `${r.class_name || ''} ${r.section || ''}`)}
            {row('Mode', r.mode)}
            {r.note && row('Note', r.note)}
            {row('Amount received', <strong>₹{Number(r.amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>)}
            {row('Received by', r.received_by)}
          </tbody>
        </table>
        <button className="btn w-full print:hidden" onClick={() => window.print()}>Print</button>
      </div>
    </main>
  )
}
