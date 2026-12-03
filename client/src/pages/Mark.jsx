import { useCallback, useEffect, useState } from 'react'
import { absentMessage, api, todayIST, waLink } from '../api'
import { useAuth } from '../App'

const OPTS = [
  ['P', 'Present', 'bg-forest text-white', 'border-forest text-forest'],
  ['A', 'Absent', 'bg-red-700 text-white', 'border-red-700 text-red-700'],
  ['L', 'Leave', 'bg-saffron text-black', 'border-saffron text-[#8a5410]'],
]

export function AbsentAlerts({ date, classId }) {
  const [list, setList] = useState([])
  const load = useCallback(() => api(`/reports/absent?date=${date}${classId ? `&classId=${classId}` : ''}`).then((d) => setList(d.absentees)).catch(() => setList([])), [date, classId])
  useEffect(() => { load() }, [load])
  if (!list.length) return null
  async function sent(s) {
    await api('/alerts/log', { method: 'POST', body: { studentId: s.id, date } })
    load()
  }
  return (
    <section className="card mt-6" aria-labelledby="alerts-h">
      <h3 id="alerts-h" className="font-serif text-lg text-navy">Alert parents of absent students</h3>
      <p className="text-xs text-navy/60">Opens WhatsApp with a ready message. You press Send there.</p>
      <ul className="mt-3 divide-y divide-navy/10">
        {list.map((s) => {
          const href = waLink(s.guardian_phone, absentMessage(s, date))
          return (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{s.name}</span>
                <span className="text-sm text-navy/60"> · {s.class_name} {s.section} · {s.guardian_phone || 'no phone'}</span>
              </span>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => sent(s)} className={`btn ${s.alerted ? 'btn-alt' : 'btn-saf'} text-sm`}>
                  {s.alerted ? 'Alerted ✓ (send again)' : 'WhatsApp parent'}
                </a>
              ) : (
                <span className="text-sm text-red-700">Add guardian phone</span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default function Mark() {
  const { user } = useAuth()
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [date, setDate] = useState(todayIST())
  const [data, setData] = useState(null)
  const [marks, setMarks] = useState({})
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [savedTick, setSavedTick] = useState(0)

  useEffect(() => {
    api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) })
  }, [])

  useEffect(() => {
    if (!classId) return
    setMsg(null)
    api(`/attendance?classId=${classId}&date=${date}`).then((d) => {
      setData(d)
      setMarks(Object.fromEntries(d.students.map((s) => [s.id, s.status || ''])))
    }).catch((e) => setMsg({ err: true, text: e.message }))
  }, [classId, date])

  const counts = Object.values(marks).reduce((a, v) => ({ ...a, [v]: (a[v] || 0) + 1 }), {})
  const unmarked = data ? data.students.filter((s) => !marks[s.id]).length : 0

  async function save() {
    if (unmarked) return setMsg({ err: true, text: `${unmarked} student(s) not marked yet. Mark everyone, then save.` })
    setBusy(true)
    try {
      await api('/attendance', { method: 'PUT', body: { classId: Number(classId), date, records: data.students.map((s) => ({ studentId: s.id, status: marks[s.id] })) } })
      setMsg({ text: 'Attendance saved.' })
      setSavedTick((t) => t + 1)
    } catch (e) {
      setMsg({ err: true, text: e.message })
    } finally {
      setBusy(false)
    }
  }

  if (!classes.length) return <p className="card">{user.role === 'admin' ? 'No classes yet. Add students (Students tab) or import a CSV to create classes.' : 'No class has been assigned to you yet. Ask the admin.'}</p>

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="cls" className="text-sm font-semibold">Class</label>
          <select id="cls" className="inp mt-1" value={classId} onChange={(e) => setClassId(e.target.value)}>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section} ({c.students})</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="dt" className="text-sm font-semibold">Date</label>
          <input id="dt" type="date" className="inp mt-1" value={date} max={todayIST()} disabled={user.role !== 'admin'} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>

      {data && (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button className="btn btn-alt" disabled={!data.editable} onClick={() => setMarks(Object.fromEntries(data.students.map((s) => [s.id, 'P'])))}>Mark all present</button>
            <p className="text-sm" aria-live="polite">Present {counts.P || 0} · Absent {counts.A || 0} · Leave {counts.L || 0} · Unmarked {unmarked}</p>
          </div>
          {!data.editable && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm">This date is read-only for your account.</p>}

          {data.students.length === 0 ? <p className="card mt-4">No students in this class yet.</p> : (
            <ul className="mt-4 space-y-2">
              {data.students.map((s) => (
                <li key={s.id} className="card flex flex-wrap items-center justify-between gap-3 !py-3">
                  <span><span className="mr-2 text-sm text-navy/50">{s.roll_no ?? '-'}</span><span className="font-medium">{s.name}</span></span>
                  <div className="flex gap-2" role="group" aria-label={`Attendance for ${s.name}`}>
                    {OPTS.map(([k, label, on, off]) => (
                      <button key={k} type="button" disabled={!data.editable} aria-pressed={marks[s.id] === k}
                        onClick={() => setMarks((m) => ({ ...m, [s.id]: k }))}
                        className={`min-w-20 rounded-xl border px-3 py-2 text-sm font-semibold ${marks[s.id] === k ? on : `bg-white ${off}`}`}>{label}</button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="sticky bottom-0 -mx-4 mt-4 bg-cream/95 px-4 py-3 backdrop-blur">
            <button className="btn btn-saf w-full sm:w-auto" disabled={busy || !data.editable || !data.students.length} onClick={save}>{busy ? 'Saving…' : 'Save attendance'}</button>
            {msg && <p role={msg.err ? 'alert' : 'status'} className={`mt-2 text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
          </div>
          <AbsentAlerts key={savedTick} date={date} classId={classId} />
        </>
      )}
    </div>
  )
}
