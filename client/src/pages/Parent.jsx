import { useCallback, useEffect, useState } from 'react'
import { api, getBranding, todayIST } from '../api'
import { NoticeList } from './Notices'
import { HomeworkList } from './Homework'
import { ParentProgress } from './Progress'
import { Alert, Badge, EmptyState, Field, Skeleton, StatCard, Tabs } from '../components/ui'

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
const STATUS = { P: ['Present', 'success'], A: ['Absent', 'danger'], L: ['Leave', 'warn'] }
const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const loadCheckout = () => new Promise((resolve, reject) => {
  if (window.Razorpay) return resolve()
  const s = document.createElement('script')
  s.src = 'https://checkout.razorpay.com/v1/checkout.js'
  s.onload = resolve
  s.onerror = () => reject(new Error('Could not load the payment window. Check your internet and try again.'))
  document.head.appendChild(s)
})

function Attendance({ id }) {
  const [month, setMonth] = useState(todayIST().slice(0, 7))
  const [d, setD] = useState(null)
  useEffect(() => { api(`/parent/children/${id}/attendance?month=${month}`).then(setD).catch(() => setD(null)) }, [id, month])
  return (
    <div className="space-y-4">
      <div className="card">
        <Field id="pm" label="Month" className="max-w-xs">
          <input id="pm" type="month" className="inp" value={month} max={todayIST().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </Field>
      </div>
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Attendance" value={d.percent == null ? '-' : `${d.percent}%`} tone={d.percent != null && d.percent < 75 ? 'danger' : 'brand'} />
            <StatCard label="Present" value={d.present} tone="success" />
            <StatCard label="Absent" value={d.absent} tone="danger" />
            <StatCard label="Leave" value={d.leave} tone="warn" />
          </div>
          {d.days.length ? (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead><tr><th>Date</th><th>Status</th></tr></thead>
                <tbody>
                  {d.days.map((x) => {
                    const [label, tone] = STATUS[x.status] || [x.status, 'neutral']
                    return (
                      <tr key={x.date}>
                        <td>{new Date(`${x.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' })}</td>
                        <td><Badge tone={tone}>{label}</Badge></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="No attendance recorded" body="No attendance has been marked for this month yet." />
          )}
        </>
      )}
    </div>
  )
}

function Fees({ id, studentName }) {
  const [d, setD] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api(`/parent/children/${id}/fees`).then(setD).catch(() => setD(null)), [id])
  useEffect(() => { load() }, [load])

  async function payOnline() {
    setBusy(true); setMsg(null)
    try {
      await loadCheckout()
      const o = await api(`/parent/children/${id}/fees/order`, { method: 'POST', body: { amount: d.balance } })
      new window.Razorpay({
        key: o.keyId,
        order_id: o.orderId,
        amount: o.amount,
        currency: o.currency,
        name: getBranding().name || 'School Fees',
        description: `Fee payment for ${studentName}`,
        handler: async (resp) => {
          try {
            await api(`/parent/children/${id}/fees/verify`, { method: 'POST', body: resp })
            setMsg({ text: 'Payment received! Your receipt has been updated.' })
            load()
          } catch (x) {
            setMsg({ err: true, text: x.message })
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      }).open()
    } catch (x) { setMsg({ err: true, text: x.message }) } finally { setBusy(false) }
  }

  if (!d) return <Skeleton rows={4} />
  return (
    <div className="space-y-4">
      <Alert msg={msg} />
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            {d.balance > 0 ? 'Fees due' : d.balance < 0 ? 'Advance paid' : 'Fee status'}
          </p>
          <p className={`text-2xl font-bold ${d.balance > 0 ? 'text-danger' : 'text-forest'}`}>
            {d.balance === 0 ? 'All paid' : inr(Math.abs(d.balance))}
          </p>
        </div>
        {d.online && d.balance > 0 && (
          <button type="button" className="btn btn-saf w-full sm:w-auto" disabled={busy} onClick={payOnline}>
            {busy ? 'Opening payment…' : `Pay ${inr(d.balance)} online`}
          </button>
        )}
      </div>

      <div className="card overflow-x-auto p-0">
        <h3 className="px-4 pt-3.5 text-base font-bold text-navy sm:pt-4">Charges</h3>
        <table className="mt-2 w-full text-sm">
          <tbody>
            {d.charges.map((c) => (
              <tr key={c.id}>
                <td>
                  <span className="font-medium text-ink">{c.label}</span>
                  {c.due_date ? <span className="block text-xs text-muted sm:ml-2 sm:inline">(due {c.due_date})</span> : ''}
                </td>
                <td className="whitespace-nowrap text-right font-semibold">{inr(c.amount)}</td>
              </tr>
            ))}
            {!d.charges.length && <tr><td className="py-5 text-center text-muted">No charges yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto p-0">
        <h3 className="px-4 pt-3.5 text-base font-bold text-navy sm:pt-4">Payments</h3>
        {d.payments.length ? (
          <table className="mt-2 w-full text-sm">
            <tbody>
              {d.payments.map((p) => (
                <tr key={p.id}>
                  <td>#{p.receipt_no} · {p.paid_on}</td>
                  <td className="text-xs uppercase text-muted">{p.mode}</td>
                  <td className="whitespace-nowrap text-right font-semibold">{inr(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-4 py-5 text-sm text-muted">No payments yet.</p>
        )}
      </div>
    </div>
  )
}

function Results({ id }) {
  const [list, setList] = useState(null)
  useEffect(() => { api(`/parent/children/${id}/results`).then(setList).catch(() => setList([])) }, [id])
  if (!list) return <Skeleton rows={4} />
  if (!list.length) return <EmptyState title="No published results yet" body="Exam results will appear here once published by the school." />
  return (
    <div className="space-y-4">
      {list.map(({ exam, subjects, maxTotal, classSize, card }) => {
        const coEntries = Object.entries(card.coGrades || {}).filter(([, v]) => v)
        return (
          <div key={exam.id} className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-navy">{exam.name}</h3>
              <Badge tone={card.result === 'FAIL' ? 'danger' : 'success'}>{card.result}</Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr><th className="text-left">Subject</th><th className="text-center">Max</th><th className="text-center">Obtained</th></tr></thead>
                <tbody>
                  {subjects.map((s, i) => {
                    const c = card.cells[i]
                    return (
                      <tr key={s.id}>
                        <td>{s.subject}</td>
                        <td className="text-center text-muted">{s.max_marks}</td>
                        <td className={`text-center font-semibold ${c?.failed ? 'text-danger' : ''}`}>{c ? (c.absent ? 'AB' : c.marks) : '-'}</td>
                      </tr>
                    )
                  })}
                  <tr className="border-t-2 border-[var(--navy-border)] font-bold">
                    <td>Total</td>
                    <td className="text-center">{maxTotal}</td>
                    <td className="text-center text-navy">{card.total}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-sm text-muted">
              Percentage <b className="text-ink">{card.percent != null ? `${card.percent}%` : '-'}</b> · Grade <b className="text-ink">{card.grade ?? '-'}</b>
              {card.rank ? <> · Rank <b className="text-ink">{card.rank}</b> of {classSize}</> : null}
            </p>
            {(coEntries.length > 0 || card.remark) && (
              <div className="rounded-xl bg-surface-2/60 p-3 text-xs space-y-1">
                {coEntries.length > 0 && <p><b>Co-scholastic:</b> {coEntries.map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>}
                {card.remark && <p><b>Remark:</b> {card.remark}</p>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ChildTimetable({ id }) {
  const [slots, setSlots] = useState(null)
  useEffect(() => { api(`/parent/children/${id}/timetable`).then(setSlots).catch(() => setSlots([])) }, [id])
  if (!slots) return <Skeleton rows={4} />
  if (!slots.length) return <EmptyState title="No timetable yet" body="Class timetable has not been published yet." />
  return (
    <div className="space-y-3">
      {[1, 2, 3, 4, 5, 6].map((day) => {
        const list = slots.filter((s) => s.day_of_week === day)
        if (!list.length) return null
        return (
          <div key={day} className="card space-y-2">
            <h3 className="text-sm font-bold text-navy">{DAYS[day]}</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {list.map((s) => (
                <div key={s.id} className="rounded-xl border border-[var(--navy-border)] p-2.5 text-sm">
                  <div className="flex justify-between">
                    <span className="font-semibold text-ink">P{s.period_no} · {s.subject}</span>
                    {(s.start_time || s.end_time) && <span className="text-xs text-muted">{s.start_time}–{s.end_time}</span>}
                  </div>
                  {s.teacher_name && <p className="text-xs text-muted">{s.teacher_name}</p>}
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function ChildPtm({ id }) {
  const [slots, setSlots] = useState(null)
  const [msg, setMsg] = useState(null)
  const [note, setNote] = useState('')
  const load = useCallback(() => api('/ptm/slots').then(setSlots).catch(() => setSlots([])), [])
  useEffect(() => { load() }, [load])

  async function book(slotId) {
    setMsg(null)
    try {
      await api(`/ptm/slots/${slotId}/book`, { method: 'PUT', body: { studentId: id, notes: note } })
      setNote('')
      setMsg({ text: 'PTM slot booked!' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }); load() }
  }
  async function cancel(slotId) {
    setMsg(null)
    try { await api(`/ptm/slots/${slotId}/cancel`, { method: 'PUT' }); setMsg({ text: 'Booking cancelled.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  if (!slots) return <Skeleton rows={4} />
  const mine = slots.filter((s) => s.status === 'booked' && s.student_id === id)
  const open = slots.filter((s) => s.status === 'open')
  return (
    <div className="space-y-4">
      <Alert msg={msg} />
      {mine.length > 0 && (
        <div className="card space-y-2">
          <h3 className="text-base font-bold text-navy">Your booked PTM meetings</h3>
          {mine.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--navy-border)] p-3 text-sm">
              <div>
                <p className="font-semibold text-ink">{s.date} · {s.start_time}–{s.end_time}</p>
                <p className="text-xs text-muted">Teacher: {s.teacher_name}</p>
              </div>
              <button type="button" className="btn btn-danger !min-h-9 !text-xs" onClick={() => cancel(s.id)}>Cancel</button>
            </div>
          ))}
        </div>
      )}
      <div className="card space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-navy">Available PTM slots</h3>
            <p className="text-xs text-muted">Pick a convenient time slot to meet your child&apos;s teacher.</p>
          </div>
          <Field id="ptm-note" label="Topic / note (optional)" className="w-full sm:w-64">
            <input id="ptm-note" className="inp" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Discuss Maths progress" />
          </Field>
        </div>
        {!open.length ? <EmptyState title="No open PTM slots" body="Teachers will publish available PTM slots soon." /> : (
          <div className="grid gap-2 sm:grid-cols-2">
            {open.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--navy-border)] p-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{s.date} · {s.start_time}–{s.end_time}</p>
                  <p className="truncate text-xs text-muted">{s.teacher_name}</p>
                </div>
                <button type="button" className="btn btn-saf !min-h-9 shrink-0 !text-xs" onClick={() => book(s.id)}>Book</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default function Parent() {
  const [kids, setKids] = useState(null)
  const [kid, setKid] = useState(null)
  const [tab, setTab] = useState('attendance')
  const [notices, setNotices] = useState([])
  const [homework, setHomework] = useState([])
  useEffect(() => {
    api('/homework').then(setHomework)
    api('/parent/children').then((k) => { setKids(k); setKid(k[0]?.id ?? null) })
    api('/notices').then(setNotices)
  }, [])
  if (!kids) return <Skeleton rows={5} />
  if (!kids.length) return <EmptyState title="No student linked" body="No student is linked to this login. Please contact the school office." />
  const tabs = [['attendance', 'Attendance'], ['fees', 'Fees'], ['results', 'Results'], ['homework', 'Homework'], ['progress', 'Progress card'], ['timetable', 'Timetable'], ['ptm', 'PTM'], ['bus', 'Bus'], ['notices', 'Notices']]
  const current = kids.find((k) => k.id === kid)

  return (
    <div className="space-y-4">
      {kids.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Choose child">
          {kids.map((k) => (
            <button
              key={k.id}
              type="button"
              className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold transition ${
                kid === k.id ? 'bg-navy text-white' : 'border border-[var(--navy-border)] bg-surface text-navy hover:bg-[var(--navy-soft)]'
              }`}
              onClick={() => setKid(k.id)}
            >
              {k.name}
            </button>
          ))}
        </div>
      )}

      {current && (
        <div className="card flex flex-wrap items-center justify-between gap-2 !py-3.5">
          <div>
            <p className="text-lg font-bold text-navy">{current.name}</p>
            <p className="text-xs text-muted">{current.class_name} {current.section} · Adm. no. {current.admission_no}</p>
          </div>
        </div>
      )}

      <Tabs items={tabs} value={tab} onChange={setTab} label="Student sections" />

      {tab === 'attendance' && <Attendance id={kid} />}
      {tab === 'fees' && <Fees id={kid} studentName={current?.name || ''} />}
      {tab === 'results' && <Results id={kid} />}
      {tab === 'progress' && <ParentProgress key={kid} id={kid} />}
      {tab === 'timetable' && <ChildTimetable id={kid} />}
      {tab === 'ptm' && <ChildPtm id={kid} />}
      {tab === 'bus' && <ChildTransport id={kid} />}
      {tab === 'notices' && <NoticeList notices={notices} />}
      {tab === 'homework' && <HomeworkList items={homework.filter((h) => !current?.class_id || h.class_id === current.class_id)} />}
    </div>
  )
}

function ChildTransport({ id }) {
  const [info, setInfo] = useState(null)
  const [live, setLive] = useState(null)

  useEffect(() => {
    let stop
    setInfo(null)
    setLive(null)
    api(`/parent/children/${id}/transport`).then((d) => {
      setInfo(d)
      setLive(d.latest || null)
      if (d.assigned && d.route_id) {
        stop = streamSse(`/transport/routes/${d.route_id}/live?stream=1`, (p) => {
          if (p) setLive(p)
        })
      }
    })
    return () => stop?.()
  }, [id])

  if (!info) return <Skeleton rows={3} />
  if (!info.assigned) return <EmptyState title="No bus route assigned" body="Your child is not assigned to a school transport route yet." />

  return (
    <div className="space-y-4">
      <div className="card space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-navy">{info.route_name}</h3>
            <p className="text-xs text-muted">
              Pickup stop: <strong className="text-ink">{info.stop_name || '—'}</strong>
              {info.vehicle_no ? ` · Vehicle ${info.vehicle_no}` : ''}
            </p>
          </div>
          <Badge tone={live ? 'success' : 'brand'}>{live ? 'Live tracking active' : 'Waiting for GPS ping'}</Badge>
        </div>
        {(info.driver_name || info.driver_phone) && (
          <p className="text-sm text-ink">
            Driver: {info.driver_name || '—'} {info.driver_phone && <span className="font-mono text-muted">({info.driver_phone})</span>}
          </p>
        )}
        {info.stops && <p className="text-xs text-muted">Route stops: {info.stops}</p>}
      </div>

      {live ? (
        <div className="card flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-navy">Latest bus position</p>
            <p className="font-mono text-xs text-ink">
              {Number(live.lat).toFixed(5)}, {Number(live.lng).toFixed(5)}
              {live.speed != null ? ` · ${live.speed} km/h` : ''}
            </p>
            {live.recorded_at && <p className="text-xs text-muted">Updated {new Date(live.recorded_at).toLocaleString('en-IN')}</p>}
          </div>
          <a
            href={`https://www.openstreetmap.org/?mlat=${live.lat}&mlon=${live.lng}#map=16/${live.lat}/${live.lng}`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-saf"
          >
            Open on map ↗
          </a>
        </div>
      ) : (
        <EmptyState title="No recent GPS location" body="The bus driver's live location will appear here automatically once the trip begins." />
      )}
    </div>
  )
}
