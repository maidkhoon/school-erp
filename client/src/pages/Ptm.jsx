import { useCallback, useEffect, useState } from 'react'
import { api, todayIST } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader } from '../components/ui'

const TONE = { open: 'success', booked: 'brand', cancelled: 'danger' }

export default function Ptm() {
  const admin = useAuth().user.role === 'admin'
  const [slots, setSlots] = useState([])
  const [teachers, setTeachers] = useState([])
  const [dateFilter, setDateFilter] = useState('')
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({ teacherId: '', date: todayIST(), startTime: '09:00', endTime: '12:00', durationMins: '15' })

  const load = useCallback(() => {
    api(`/ptm/slots${dateFilter ? `?date=${dateFilter}` : ''}`).then(setSlots).catch((e) => setMsg({ err: true, text: e.message }))
  }, [dateFilter])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (admin) api('/ptm/teachers').then((t) => { setTeachers(t); if (t[0]) setForm((f) => ({ ...f, teacherId: String(t[0].id) })) }).catch(() => {})
  }, [admin])

  async function generate(e) {
    e.preventDefault()
    setMsg(null)
    try {
      const r = await api('/ptm/slots/generate', { method: 'POST', body: { ...form, durationMins: Number(form.durationMins) } })
      setMsg({ text: `${r.created} PTM slot(s) created.` })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function cancelSlot(id) {
    try { await api(`/ptm/slots/${id}/cancel`, { method: 'PUT', body: { close: false } }); setMsg({ text: 'Slot reopened.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function removeSlot(id) {
    try { await api(`/ptm/slots/${id}`, { method: 'DELETE' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="PTM scheduler" subtitle="Generate Parent-Teacher Meeting slots and view parent bookings." />
      <Alert msg={msg} />

      <form onSubmit={generate} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-5 sm:items-end" aria-label="Generate PTM slots">
        {admin && (
          <Field id="pt" label="Teacher">
            <select id="pt" className="inp" value={form.teacherId} onChange={(e) => setForm({ ...form, teacherId: e.target.value })}>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        )}
        <Field id="pd" label="Date"><input id="pd" type="date" className="inp" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></Field>
        <Field id="ps" label="From"><input id="ps" type="time" className="inp" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} required /></Field>
        <Field id="pe" label="To"><input id="pe" type="time" className="inp" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} required /></Field>
        <Field id="pdur" label="Slot (mins)">
          <select id="pdur" className="inp" value={form.durationMins} onChange={(e) => setForm({ ...form, durationMins: e.target.value })}>
            {[10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} mins</option>)}
          </select>
        </Field>
        <div className="sm:col-span-2 lg:col-span-5">
          <button className="btn btn-saf">Generate slots</button>
        </div>
      </form>

      <div className="card flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <Field id="pf" label="Filter by date" className="w-full sm:w-48">
          <input id="pf" type="date" className="inp" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
        </Field>
        {dateFilter && <button type="button" className="btn btn-alt w-full sm:w-auto" onClick={() => setDateFilter('')}>Show all dates</button>}
      </div>

      {!slots.length ? (
        <EmptyState title="No PTM slots yet" body="Generate time slots above so parents can book meetings." />
      ) : (
        <>
          <ul className="space-y-2.5 md:hidden">
            {slots.map((s) => (
              <li key={s.id} className="card space-y-2 !p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{s.date} · <span className="font-mono">{s.start_time}–{s.end_time}</span></p>
                    <p className="text-xs text-muted">{s.teacher_name}</p>
                  </div>
                  <Badge tone={TONE[s.status]}>{s.status}</Badge>
                </div>
                {s.status === 'booked' && (
                  <p className="rounded-lg bg-surface-2/60 p-2 text-xs text-ink">
                    <strong>{s.parent_name}</strong> · {s.student_name} ({s.class_name} {s.section})
                    {s.notes && <span className="mt-0.5 block text-muted">{s.notes}</span>}
                  </p>
                )}
                <div className="flex justify-end">
                  {s.status === 'booked' ? (
                    <button type="button" className="btn btn-alt !min-h-9 !text-xs" onClick={() => cancelSlot(s.id)}>Reopen</button>
                  ) : (
                    <button type="button" className="btn btn-danger !min-h-9 !text-xs" onClick={() => removeSlot(s.id)}>Delete</button>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-sm">
              <thead><tr><th>Date</th><th>Time</th><th>Teacher</th><th>Status</th><th>Booking</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {slots.map((s) => (
                  <tr key={s.id}>
                    <td>{s.date}</td>
                    <td className="font-mono">{s.start_time}–{s.end_time}</td>
                    <td>{s.teacher_name}</td>
                    <td><Badge tone={TONE[s.status]}>{s.status}</Badge></td>
                    <td>
                      {s.status === 'booked' ? (
                        <span>
                          <strong>{s.parent_name}</strong> · {s.student_name} ({s.class_name} {s.section})
                          {s.notes && <span className="block text-xs text-muted">{s.notes}</span>}
                        </span>
                      ) : '—'}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      {s.status === 'booked' ? (
                        <button type="button" className="font-medium text-navy underline" onClick={() => cancelSlot(s.id)}>Reopen</button>
                      ) : (
                        <button type="button" className="font-medium text-danger underline" onClick={() => removeSlot(s.id)}>Delete</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
