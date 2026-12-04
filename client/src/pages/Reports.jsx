import { useEffect, useState } from 'react'
import { api, downloadCsv, todayIST } from '../api'
import { AbsentAlerts } from './Mark'
import { Badge, EmptyState, Field, PageHeader, StatCard } from '../components/ui'

export default function Reports() {
  const [date, setDate] = useState(todayIST())
  const [sum, setSum] = useState([])
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [month, setMonth] = useState(todayIST().slice(0, 7))
  const [monthly, setMonthly] = useState([])

  useEffect(() => { api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) }) }, [])
  useEffect(() => { api(`/reports/summary?date=${date}`).then((d) => setSum(d.classes)) }, [date])
  useEffect(() => { if (classId) api(`/reports/monthly?classId=${classId}&month=${month}`).then(setMonthly) }, [classId, month])

  const tot = sum.reduce(
    (a, c) => ({ total: a.total + c.total, present: a.present + c.present, absent: a.absent + c.absent, leave: a.leave + c.leave }),
    { total: 0, present: 0, absent: 0, leave: 0 },
  )
  const cname = classes.find((c) => String(c.id) === classId)

  return (
    <div className="space-y-8">
      <PageHeader title="Attendance reports" subtitle="Daily school-wide summary and monthly class register." />

      <section aria-labelledby="d-h" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 id="d-h" className="text-lg font-bold text-navy">Daily summary</h3>
          <Field id="dd" label="Date" className="w-full sm:w-auto">
            <input id="dd" type="date" className="inp" max={todayIST()} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Students" value={tot.total} tone="brand" />
          <StatCard label="Present" value={tot.present} tone="success" />
          <StatCard label="Absent" value={tot.absent} tone="danger" />
          <StatCard label="Leave" value={tot.leave} tone="warn" />
        </div>

        {sum.length === 0 ? (
          <EmptyState title="No classes yet" body="Daily attendance breakdown will appear once classes are created." />
        ) : (
          <>
            <ul className="space-y-2.5 md:hidden">
              {sum.map((c) => (
                <li key={c.class_id} className="card space-y-2 !p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-navy">{c.name} {c.section}</span>
                    {c.total ? (
                      c.unmarked > 0 ? <Badge tone="danger">{c.unmarked} pending</Badge> : <Badge tone="success">Complete</Badge>
                    ) : <Badge tone="neutral">No students</Badge>}
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-lg bg-surface-2 px-2 py-1 font-medium text-ink">Total: {c.total}</span>
                    <span className="rounded-lg bg-emerald-50 px-2 py-1 font-semibold text-forest">P: {c.present}</span>
                    <span className="rounded-lg bg-red-50 px-2 py-1 font-semibold text-danger">A: {c.absent}</span>
                    <span className="rounded-lg bg-amber-50 px-2 py-1 font-semibold text-warn">L: {c.leave}</span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="card hidden overflow-x-auto p-0 md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr><th>Class</th><th>Total</th><th>Present</th><th>Absent</th><th>Leave</th><th>Not marked</th></tr>
                </thead>
                <tbody>
                  {sum.map((c) => (
                    <tr key={c.class_id}>
                      <td className="font-semibold text-ink">{c.name} {c.section}</td>
                      <td>{c.total}</td>
                      <td className="text-forest font-medium">{c.present}</td>
                      <td className="text-danger font-medium">{c.absent}</td>
                      <td className="text-warn font-medium">{c.leave}</td>
                      <td>
                        {c.total ? (
                          c.unmarked > 0 ? <Badge tone="danger">{c.unmarked} pending</Badge> : <Badge tone="success">Complete</Badge>
                        ) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <AbsentAlerts key={date} date={date} classId="" />
      </section>

      <section aria-labelledby="m-h" className="space-y-4">
        <h3 id="m-h" className="text-lg font-bold text-navy">Monthly report</h3>
        <div className="card grid gap-3 sm:grid-cols-3 sm:items-end">
          <Field id="mc" label="Class">
            <select id="mc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
            </select>
          </Field>
          <Field id="mm" label="Month">
            <input id="mm" type="month" className="inp" value={month} onChange={(e) => setMonth(e.target.value)} />
          </Field>
          <button
            type="button"
            className="btn btn-alt w-full sm:w-auto"
            disabled={!monthly.length}
            onClick={() => downloadCsv(
              `attendance-${cname?.name}-${cname?.section}-${month}.csv`.replace(/\s+/g, '_'),
              [['Roll', 'Adm no', 'Name', 'Present', 'Absent', 'Leave', 'Days marked', '%'], ...monthly.map((s) => [s.roll_no, s.admission_no, s.name, s.present, s.absent, s.leave, s.marked_days, s.percent ?? ''])],
            )}
          >
            Download CSV
          </button>
        </div>

        <div className="space-y-2.5 md:hidden">
          {monthly.map((s) => (
            <div key={s.id} className="card space-y-2 !p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate font-semibold text-ink">{s.roll_no ? `${s.roll_no}. ` : ''}{s.name}</p>
                {s.percent !== null && s.percent < 75 ? (
                  <Badge tone="danger">{s.percent}% (Low)</Badge>
                ) : (
                  <Badge tone="success">{s.percent ?? '-'}%</Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-lg bg-emerald-50 px-2 py-0.5 font-medium text-forest">P: {s.present}</span>
                <span className="rounded-lg bg-red-50 px-2 py-0.5 font-medium text-danger">A: {s.absent}</span>
                <span className="rounded-lg bg-amber-50 px-2 py-0.5 font-medium text-warn">L: {s.leave}</span>
                <span className="rounded-lg bg-surface-2 px-2 py-0.5 text-muted">{s.marked_days} days</span>
              </div>
            </div>
          ))}
          {!monthly.length && <EmptyState title="No students in this class" body="Select another class or add students first." />}
        </div>

        <div className="card hidden overflow-x-auto p-0 md:block">
          <table className="w-full text-sm">
            <thead><tr><th>Roll</th><th>Name</th><th>Present</th><th>Absent</th><th>Leave</th><th>Days</th><th>Attendance</th></tr></thead>
            <tbody>
              {monthly.map((s) => (
                <tr key={s.id}>
                  <td className="text-muted">{s.roll_no ?? ''}</td>
                  <td className="font-semibold text-ink">{s.name}</td>
                  <td>{s.present}</td>
                  <td>{s.absent}</td>
                  <td>{s.leave}</td>
                  <td>{s.marked_days}</td>
                  <td>
                    {s.percent !== null && s.percent < 75 ? (
                      <Badge tone="danger">{s.percent}% (Low)</Badge>
                    ) : (
                      <span className="font-medium">{s.percent ?? '-'}%</span>
                    )}
                  </td>
                </tr>
              ))}
              {!monthly.length && <tr><td colSpan="7" className="py-6 text-center text-muted">No students in this class.</td></tr>}
            </tbody>
          </table>
          <p className="px-4 py-2.5 text-xs text-muted">Students below 75% attendance are flagged as Low.</p>
        </div>
      </section>
    </div>
  )
}
