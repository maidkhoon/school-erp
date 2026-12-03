import { useEffect, useState } from 'react'
import { api, downloadCsv, todayIST } from '../api'
import { AbsentAlerts } from './Mark'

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

  const tot = sum.reduce((a, c) => ({ total: a.total + c.total, present: a.present + c.present, absent: a.absent + c.absent, leave: a.leave + c.leave }), { total: 0, present: 0, absent: 0, leave: 0 })
  const cname = classes.find((c) => String(c.id) === classId)

  return (
    <div className="space-y-8">
      <section aria-labelledby="d-h">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="d-h" className="font-serif text-xl text-navy">Daily summary</h2>
          <div><label htmlFor="dd" className="text-sm font-semibold">Date</label><input id="dd" type="date" className="inp mt-1" max={todayIST()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['Students', tot.total], ['Present', tot.present], ['Absent', tot.absent], ['Leave', tot.leave]].map(([l, v]) => (
            <div key={l} className="card text-center"><p className="font-serif text-3xl text-navy">{v}</p><p className="text-xs uppercase tracking-wider text-navy/60">{l}</p></div>
          ))}
        </div>
        <div className="card mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><th>Class</th><th>Total</th><th>Present</th><th>Absent</th><th>Leave</th><th>Not marked</th></tr></thead>
            <tbody>{sum.map((c) => (
              <tr key={c.class_id}><td className="font-medium">{c.name} {c.section}</td><td>{c.total}</td><td>{c.present}</td><td>{c.absent}</td><td>{c.leave}</td>
                <td className={c.unmarked && c.total ? 'font-semibold text-red-700' : ''}>{c.total ? c.unmarked : '-'}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <AbsentAlerts key={date} date={date} classId="" />
      </section>

      <section aria-labelledby="m-h">
        <h2 id="m-h" className="font-serif text-xl text-navy">Monthly report</h2>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div><label htmlFor="mc" className="text-sm font-semibold">Class</label>
            <select id="mc" className="inp mt-1" value={classId} onChange={(e) => setClassId(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}</select></div>
          <div><label htmlFor="mm" className="text-sm font-semibold">Month</label><input id="mm" type="month" className="inp mt-1" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
          <button className="btn btn-alt" disabled={!monthly.length}
            onClick={() => downloadCsv(`attendance-${cname?.name}-${cname?.section}-${month}.csv`.replace(/\s+/g, '_'),
              [['Roll', 'Adm no', 'Name', 'Present', 'Absent', 'Leave', 'Days marked', '%'], ...monthly.map((s) => [s.roll_no, s.admission_no, s.name, s.present, s.absent, s.leave, s.marked_days, s.percent ?? ''])])}>Download CSV</button>
        </div>
        <div className="card mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><th>Roll</th><th>Name</th><th>Present</th><th>Absent</th><th>Leave</th><th>Days</th><th>%</th></tr></thead>
            <tbody>{monthly.map((s) => (
              <tr key={s.id}><td>{s.roll_no ?? ''}</td><td className="font-medium">{s.name}</td><td>{s.present}</td><td>{s.absent}</td><td>{s.leave}</td><td>{s.marked_days}</td>
                <td className={s.percent !== null && s.percent < 75 ? 'font-semibold text-red-700' : ''}>{s.percent ?? '-'}</td></tr>
            ))}{!monthly.length && <tr><td colSpan="7" className="text-navy/60">No students.</td></tr>}</tbody>
          </table>
          <p className="mt-2 text-xs text-navy/60">Percentages below 75% are shown in red.</p>
        </div>
      </section>
    </div>
  )
}
