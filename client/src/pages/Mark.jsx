import { useCallback, useEffect, useState } from 'react'
import { absentMessage, api, todayIST, waLink } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader, Skeleton } from '../components/ui'
import { IconCheck } from '../components/Icons'

const OPTS = [
  ['P', 'Present', 'bg-forest text-white border-forest', 'border-forest/40 text-forest hover:bg-emerald-50'],
  ['A', 'Absent', 'bg-danger text-white border-danger', 'border-red-300 text-danger hover:bg-red-50'],
  ['L', 'Leave', 'bg-saffron text-[#1b1305] border-saffron', 'border-amber-300 text-warn hover:bg-amber-50'],
]

export function AbsentAlerts({ date, classId }) {
  const [list, setList] = useState([])
  const load = useCallback(
    () => api(`/reports/absent?date=${date}${classId ? `&classId=${classId}` : ''}`).then((d) => setList(d.absentees)).catch(() => setList([])),
    [date, classId],
  )
  useEffect(() => { load() }, [load])
  if (!list.length) return null

  async function sent(s) {
    await api('/alerts/log', { method: 'POST', body: { studentId: s.id, date } })
    load()
  }

  return (
    <section className="card mt-6" aria-labelledby="alerts-h">
      <div className="mb-3">
        <h3 id="alerts-h" className="text-lg font-bold text-navy">Alert parents of absent students ({list.length})</h3>
        <p className="text-xs text-muted">Opens WhatsApp with a ready message. Press Send in WhatsApp.</p>
      </div>
      <ul className="divide-y divide-[var(--navy-border)]">
        {list.map((s) => {
          const href = waLink(s.guardian_phone, absentMessage(s, date))
          return (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{s.name}</p>
                <p className="text-xs text-muted">{s.class_name} {s.section} · {s.guardian_phone || 'No phone on file'}</p>
              </div>
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => sent(s)}
                  className={`btn !min-h-10 w-full !text-xs sm:w-auto ${s.alerted ? 'btn-alt' : 'btn-saf'}`}
                >
                  {s.alerted ? <><IconCheck className="h-4 w-4" /> Alerted (send again)</> : 'WhatsApp parent'}
                </a>
              ) : (
                <Badge tone="danger">Add guardian phone</Badge>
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
  const [classes, setClasses] = useState(null)
  const [classId, setClassId] = useState('')
  const [date, setDate] = useState(todayIST())
  const [data, setData] = useState(null)
  const [marks, setMarks] = useState({})
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [savedTick, setSavedTick] = useState(0)

  useEffect(() => {
    api('/classes').then((c) => {
      setClasses(c)
      if (c[0]) setClassId(String(c[0].id))
    }).catch(() => setClasses([]))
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
      await api('/attendance', {
        method: 'PUT',
        body: { classId: Number(classId), date, records: data.students.map((s) => ({ studentId: s.id, status: marks[s.id] })) },
      })
      setMsg({ text: 'Attendance saved.' })
      setSavedTick((t) => t + 1)
    } catch (e) {
      setMsg({ err: true, text: e.message })
    } finally {
      setBusy(false)
    }
  }

  if (classes === null) return <Skeleton rows={5} />
  if (!classes.length) {
    return (
      <EmptyState
        title="No classes available"
        body={user.role === 'admin'
          ? 'Add students in the Students tab or import a CSV to create classes.'
          : 'No class has been assigned to your login yet. Please ask your school admin.'}
      />
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Mark attendance" subtitle="Select a class and tap Present, Absent, or Leave for each student." />

      <div className="card grid gap-3 sm:grid-cols-2">
        <Field id="cls" label="Class">
          <select id="cls" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section} ({c.students})</option>)}
          </select>
        </Field>
        <Field id="dt" label="Date" hint={user.role !== 'admin' ? 'Teachers mark today’s attendance only.' : undefined}>
          <input
            id="dt"
            type="date"
            className="inp"
            value={date}
            max={todayIST()}
            disabled={user.role !== 'admin'}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
      </div>

      {data && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--navy-border)] bg-surface p-3 shadow-xs sm:p-3.5">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2" aria-live="polite">
              <Badge tone="success">Present: {counts.P || 0}</Badge>
              <Badge tone="danger">Absent: {counts.A || 0}</Badge>
              <Badge tone="warn">Leave: {counts.L || 0}</Badge>
              {unmarked > 0 && <Badge tone="neutral">Unmarked: {unmarked}</Badge>}
            </div>
            <button
              type="button"
              className="btn btn-alt !min-h-10 w-full !text-xs sm:w-auto"
              disabled={!data.editable || !data.students.length}
              onClick={() => setMarks(Object.fromEntries(data.students.map((s) => [s.id, 'P'])))}
            >
              Mark all present
            </button>
          </div>

          {!data.editable && (
            <Alert msg={{ err: false, text: 'This date is read-only for your account.' }} />
          )}

          {data.students.length === 0 ? (
            <EmptyState title="No students in this class" body="Add students to this class to start marking attendance." />
          ) : (
            <ul className="space-y-2">
              {data.students.map((s) => (
                <li key={s.id} className="card flex flex-col gap-2.5 !p-3 sm:flex-row sm:items-center sm:justify-between sm:!p-3.5">
                  <div className="flex items-baseline gap-2.5">
                    <span className="inline-flex min-w-7 shrink-0 justify-center rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-semibold text-muted">
                      {s.roll_no ?? '-'}
                    </span>
                    <span className="min-w-0 font-semibold text-ink">{s.name}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:flex sm:gap-2" role="group" aria-label={`Attendance for ${s.name}`}>
                    {OPTS.map(([k, label, on, off]) => (
                      <button
                        key={k}
                        type="button"
                        disabled={!data.editable}
                        aria-pressed={marks[s.id] === k}
                        onClick={() => setMarks((m) => ({ ...m, [s.id]: k }))}
                        className={`min-h-11 rounded-xl border px-1.5 py-2 text-xs font-semibold transition sm:min-w-22 sm:px-3 sm:text-sm ${
                          marks[s.id] === k ? on : `bg-white ${off}`
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 -mx-3.5 border-t border-[var(--navy-border)] bg-cream/95 px-3.5 py-2.5 backdrop-blur md:bottom-0 md:mx-0 md:rounded-2xl md:border md:px-4 md:py-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
              <button
                type="button"
                className="btn btn-saf w-full sm:w-auto"
                disabled={busy || !data.editable || !data.students.length}
                onClick={save}
              >
                {busy
                  ? 'Saving…'
                  : unmarked > 0
                    ? `Save attendance (${unmarked} left)`
                    : 'Save attendance'}
              </button>
              {msg && (
                <div className="w-full sm:w-auto sm:flex-1">
                  <Alert msg={msg} />
                </div>
              )}
            </div>
          </div>

          <AbsentAlerts key={savedTick} date={date} classId={classId} />
        </>
      )}
    </div>
  )
}
