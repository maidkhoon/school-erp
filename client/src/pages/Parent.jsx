import { useEffect, useState } from 'react'
import { api, todayIST } from '../api'
import { NoticeList } from './Notices'
import { ParentProgress } from './Progress'

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
const STATUS = { P: 'Present', A: 'Absent', L: 'Leave' }

function Attendance({ id }) {
  const [month, setMonth] = useState(todayIST().slice(0, 7))
  const [d, setD] = useState(null)
  useEffect(() => { api(`/parent/children/${id}/attendance?month=${month}`).then(setD).catch(() => setD(null)) }, [id, month])
  return (
    <div className="card space-y-3">
      <div><label htmlFor="pm" className="text-sm font-semibold">Month </label><input id="pm" type="month" className="inp w-auto" value={month} max={todayIST().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
      {d && (<>
        <p className="text-sm">Present <b>{d.present}</b> · Absent <b className="text-red-700">{d.absent}</b> · Leave <b>{d.leave}</b> · Attendance <b>{d.percent == null ? '-' : `${d.percent}%`}</b></p>
        {d.days.length ? (
          <table className="w-full text-sm"><thead><tr><th className="text-left">Date</th><th className="text-left">Status</th></tr></thead>
            <tbody>{d.days.map((x) => <tr key={x.date}><td>{new Date(`${x.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' })}</td><td className={x.status === 'A' ? 'font-semibold text-red-700' : ''}>{STATUS[x.status]}</td></tr>)}</tbody></table>
        ) : <p className="text-sm text-navy/70">No attendance recorded this month.</p>}
      </>)}
    </div>
  )
}

function Fees({ id }) {
  const [d, setD] = useState(null)
  useEffect(() => { api(`/parent/children/${id}/fees`).then(setD).catch(() => setD(null)) }, [id])
  if (!d) return null
  return (
    <div className="card space-y-3">
      <p className="text-lg">{d.balance > 0 ? <>Fees due: <b className="text-red-700">{inr(d.balance)}</b></> : d.balance < 0 ? <>Advance paid: <b>{inr(-d.balance)}</b></> : <b className="text-forest">No fees due</b>}</p>
      <h3 className="font-semibold">Charges</h3>
      <table className="w-full text-sm"><tbody>{d.charges.map((c) => <tr key={c.id}><td>{c.label}</td><td className="text-right">{inr(c.amount)}</td></tr>)}</tbody></table>
      <h3 className="font-semibold">Payments</h3>
      {d.payments.length ? <table className="w-full text-sm"><tbody>{d.payments.map((p) => <tr key={p.id}><td>#{p.receipt_no} · {p.paid_on}</td><td className="uppercase">{p.mode}</td><td className="text-right">{inr(p.amount)}</td></tr>)}</tbody></table> : <p className="text-sm text-navy/70">No payments yet.</p>}
    </div>
  )
}

function Results({ id }) {
  const [list, setList] = useState(null)
  useEffect(() => { api(`/parent/children/${id}/results`).then(setList).catch(() => setList([])) }, [id])
  if (!list) return null
  if (!list.length) return <p className="card text-sm text-navy/70">No published results yet.</p>
  return list.map(({ exam, subjects, maxTotal, classSize, card }) => (
    <div key={exam.id} className="card space-y-2">
      <h3 className="font-serif text-base text-navy">{exam.name}</h3>
      <table className="w-full text-sm"><thead><tr><th className="text-left">Subject</th><th>Max</th><th>Obtained</th></tr></thead>
        <tbody>{subjects.map((s, i) => { const c = card.cells[i]; return <tr key={s.id}><td>{s.subject}</td><td className="text-center">{s.max_marks}</td><td className={`text-center font-medium ${c?.failed ? 'text-red-700' : ''}`}>{c ? (c.absent ? 'AB' : c.marks) : '-'}</td></tr> })}
          <tr className="border-t border-navy/30 font-semibold"><td>Total</td><td className="text-center">{maxTotal}</td><td className="text-center">{card.total}</td></tr></tbody></table>
      <p className="text-sm">Percentage <b>{card.percent != null ? `${card.percent}%` : '-'}</b> · Grade <b>{card.grade ?? '-'}</b> · Result <b className={card.result === 'FAIL' ? 'text-red-700' : ''}>{card.result}</b>{card.rank ? <> · Rank <b>{card.rank}</b> of {classSize}</> : null}</p>
    </div>
  ))
}

// Parent home: read-only view of the linked children.
export default function Parent() {
  const [kids, setKids] = useState(null)
  const [kid, setKid] = useState(null)
  const [tab, setTab] = useState('attendance')
  const [notices, setNotices] = useState([])
  useEffect(() => {
    api('/parent/children').then((k) => { setKids(k); setKid(k[0]?.id ?? null) })
    api('/notices').then(setNotices)
  }, [])
  if (!kids) return <p>Loading…</p>
  if (!kids.length) return <p className="card text-sm">No student is linked to this login. Please contact the school office.</p>
  const tabs = [['attendance', 'Attendance'], ['fees', 'Fees'], ['results', 'Results'], ['progress', 'Progress card'], ['notices', 'Notices']]
  return (
    <div className="space-y-4">
      {kids.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Choose child">{kids.map((k) => (
          <button key={k.id} className={`rounded-full px-3 py-1.5 text-sm font-medium ${kid === k.id ? 'bg-navy text-white' : 'border border-navy/30 text-navy'}`} onClick={() => setKid(k.id)}>{k.name}</button>
        ))}</div>
      )}
      {kids.filter((k) => k.id === kid).map((k) => <p key={k.id} className="text-sm text-navy/70"><b className="text-navy">{k.name}</b> · {k.class_name} {k.section} · Adm. no. {k.admission_no}</p>)}
      <div className="flex flex-wrap gap-2" role="tablist">{tabs.map(([key, name]) => (
        <button key={key} role="tab" aria-selected={tab === key} className={`rounded-full px-3 py-1.5 text-sm font-medium ${tab === key ? 'bg-saffron text-white' : 'text-navy hover:bg-navy/10'}`} onClick={() => setTab(key)}>{name}</button>
      ))}</div>
      {tab === 'attendance' && <Attendance id={kid} />}
      {tab === 'fees' && <Fees id={kid} />}
      {tab === 'results' && <Results id={kid} />}
      {tab === 'progress' && <ParentProgress key={kid} id={kid} />}
      {tab === 'notices' && <NoticeList notices={notices} />}
    </div>
  )
}
