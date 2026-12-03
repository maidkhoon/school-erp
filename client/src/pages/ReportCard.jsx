import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, getBranding } from '../api'

// Printable report card (opens in its own tab; use the browser's print / save as PDF)
export default function ReportCard() {
  const { examId, studentId } = useParams()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/exams/${examId}/reportcard/${studentId}`).then(setD).catch((e) => setErr(e.message)) }, [examId, studentId])

  if (err) return <p role="alert" className="p-8 text-center text-red-700">{err}</p>
  if (!d) return <p className="p-8 text-center">Loading…</p>
  const { card, subjects, student } = d
  return (
    <main className="mx-auto my-6 max-w-2xl px-4">
      <div className="card space-y-4 !border-2">
        <header className="text-center">
          {getBranding().logo && <img src={getBranding().logo} alt="" className="mx-auto mb-2 h-16 object-contain" />}
          <h1 className="font-serif text-xl font-semibold text-navy">{d.school}</h1>
          {(getBranding().address || getBranding().phone) && <p className="text-xs text-navy/70">{[getBranding().address, getBranding().phone].filter(Boolean).join(' · ')}</p>}
          <p className="text-sm uppercase tracking-widest text-navy/70">Report card · {d.exam.name}</p>
          {!d.exam.published && <p className="mt-1 text-sm font-semibold text-saffron">DRAFT: results are not published yet</p>}
        </header>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
          <div><dt className="inline text-navy/70">Name: </dt><dd className="inline font-medium">{student.name}</dd></div>
          <div><dt className="inline text-navy/70">Admission no.: </dt><dd className="inline">{student.admission_no}</dd></div>
          <div><dt className="inline text-navy/70">Class: </dt><dd className="inline">{student.class_name} {student.section}</dd></div>
          <div><dt className="inline text-navy/70">Roll no.: </dt><dd className="inline">{student.roll_no ?? '-'}</dd></div>
          {student.guardian_name && <div className="col-span-2"><dt className="inline text-navy/70">Guardian: </dt><dd className="inline">{student.guardian_name}</dd></div>}
        </dl>
        <table className="w-full text-sm">
          <thead><tr><th className="text-left">Subject</th><th>Max</th><th>Pass</th><th>Obtained</th></tr></thead>
          <tbody>
            {subjects.map((s, i) => { const c = card.cells[i]; return (
              <tr key={s.id}><td>{s.subject}</td><td className="text-center">{s.max_marks}</td><td className="text-center">{s.pass_marks}</td>
                <td className={`text-center font-medium ${c?.failed ? 'text-red-700' : ''}`}>{c ? (c.absent ? 'AB' : c.marks) : '-'}</td></tr>) })}
            <tr className="border-t border-navy/30 font-semibold"><td>Total</td><td className="text-center">{d.maxTotal}</td><td /><td className="text-center">{card.total}</td></tr>
          </tbody>
        </table>
        <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          {[['Percentage', card.percent != null ? `${card.percent}%` : '-'], ['Grade', card.grade ?? '-'], ['Result', card.result], ['Rank', card.rank ? `${card.rank} of ${d.classSize}` : '-']].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-navy/20 p-2"><p className="text-xs uppercase tracking-wider text-navy/60">{k}</p><p className={`font-serif text-lg ${v === 'FAIL' ? 'text-red-700' : 'text-navy'}`}>{v}</p></div>
          ))}
        </div>
        <p className="text-xs text-navy/60">AB = absent. A student passes only if every subject is at or above its pass marks.</p>
        <button className="btn w-full print:hidden" onClick={() => window.print()}>Print</button>
      </div>
    </main>
  )
}
