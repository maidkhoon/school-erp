import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, getBranding } from '../api'
import { Alert, Badge, Skeleton } from '../components/ui'
import { IconPrint } from '../components/Icons'

// Printable report card (opens in its own tab; use browser Print / Save as PDF)
export default function ReportCard() {
  const { examId, studentId } = useParams()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/exams/${examId}/reportcard/${studentId}`).then(setD).catch((e) => setErr(e.message)) }, [examId, studentId])

  if (err) return <div className="mx-auto max-w-2xl p-6"><Alert msg={{ err: true, text: err }} /></div>
  if (!d) return <div className="mx-auto max-w-2xl p-6"><Skeleton rows={7} /></div>

  const { card, subjects, student } = d
  const b = getBranding()
  const hasSplit = subjects.some((s) => s.theory_max != null)
  const coEntries = Object.entries(card?.coGrades || {}).filter(([, v]) => v)

  return (
    <main className="mx-auto my-4 max-w-2xl px-3.5 sm:my-6 sm:px-4 print:my-0 print:px-0">
      <div className="card space-y-5 !border-2 p-4 sm:p-6">
        <header className="border-b border-[var(--navy-border)] pb-4 text-center">
          {b.logo && <img src={b.logo} alt="" className="mx-auto mb-2 h-16 object-contain" />}
          <h1 className="text-xl font-bold text-navy">{d.school}</h1>
          {(b.address || b.phone) && <p className="mt-0.5 text-xs text-muted">{[b.address, b.phone].filter(Boolean).join(' · ')}</p>}
          <p className="mt-2 text-xs font-bold uppercase tracking-widest text-navy">Report card · {d.exam.name}</p>
          {!d.exam.published && <div className="mt-2"><Badge tone="warn">DRAFT — results not published yet</Badge></div>}
        </header>

        <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 rounded-xl bg-surface-2/60 p-3.5 text-sm sm:grid-cols-2">
          <div><dt className="inline text-muted">Name: </dt><dd className="inline font-semibold text-ink">{student.name}</dd></div>
          <div><dt className="inline text-muted">Admission no.: </dt><dd className="inline">{student.admission_no}</dd></div>
          <div><dt className="inline text-muted">Class: </dt><dd className="inline">{student.class_name} {student.section}</dd></div>
          <div><dt className="inline text-muted">Roll no.: </dt><dd className="inline">{student.roll_no ?? '-'}</dd></div>
          {student.guardian_name && <div className="sm:col-span-2"><dt className="inline text-muted">Guardian: </dt><dd className="inline">{student.guardian_name}</dd></div>}
        </dl>

        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="text-left">Subject</th>
              <th className="text-center">Max</th>
              <th className="text-center">Pass</th>
              {hasSplit && <th className="text-center">Theory / Int.</th>}
              <th className="text-center">Obtained</th>
            </tr>
          </thead>
          <tbody>
            {subjects.map((s, i) => {
              const c = card.cells[i]
              return (
                <tr key={s.id}>
                  <td className="font-medium text-ink">{s.subject}</td>
                  <td className="text-center text-muted">{s.max_marks}</td>
                  <td className="text-center text-muted">{s.pass_marks}</td>
                  {hasSplit && (
                    <td className="text-center text-xs text-muted">
                      {s.theory_max != null && c && !c.absent && c.theoryMarks != null ? `${c.theoryMarks} + ${c.internalMarks ?? 0}` : '—'}
                    </td>
                  )}
                  <td className={`text-center font-semibold ${c?.failed ? 'text-danger' : 'text-ink'}`}>{c ? (c.absent ? 'AB' : c.marks) : '-'}</td>
                </tr>
              )
            })}
            <tr className="border-t-2 border-[var(--navy-border)] font-bold">
              <td>Total</td>
              <td className="text-center">{d.maxTotal}</td>
              <td />
              {hasSplit && <td />}
              <td className="text-center text-navy">{card.total}</td>
            </tr>
          </tbody>
        </table>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-center sm:grid-cols-4">
          {[
            ['Percentage', card.percent != null ? `${card.percent}%` : '-'],
            ['Grade', card.grade ?? '-'],
            ['Result', card.result],
            ['Rank', card.rank ? `${card.rank} of ${d.classSize}` : '-'],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-[var(--navy-border)] p-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{k}</p>
              <p className={`mt-0.5 text-lg font-bold ${v === 'FAIL' ? 'text-danger' : 'text-navy'}`}>{v}</p>
            </div>
          ))}
        </div>

        {(coEntries.length > 0 || card?.remark) && (
          <div className="space-y-2 rounded-xl border border-[var(--navy-border)] p-3.5 text-sm">
            {coEntries.length > 0 && (
              <div className="flex flex-wrap gap-3">
                <span className="font-semibold text-navy">Co-scholastic:</span>
                {coEntries.map(([area, g]) => <span key={area}>{area}: <b>{g}</b></span>)}
              </div>
            )}
            {card?.remark && <p><span className="font-semibold text-navy">Teacher remark:</span> {card.remark}</p>}
          </div>
        )}

        <p className="text-xs text-muted">AB = absent. A student passes only if every subject is at or above its pass marks.</p>

        <button type="button" className="btn w-full print:hidden" onClick={() => window.print()}>
          <IconPrint className="h-4 w-4" /> Print report card
        </button>
      </div>
    </main>
  )
}
