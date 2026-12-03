import { useCallback, useEffect, useState } from 'react'
import { api, todayIST } from '../api'
import { Alert, ConfirmModal, EmptyState, Field, PageHeader } from '../components/ui'

const OPTS = [
  ['P', 'Present', 'bg-forest text-white border-forest'],
  ['A', 'Absent', 'bg-danger text-white border-danger'],
  ['L', 'Leave', 'bg-saffron text-[#1b1305] border-saffron'],
]

export default function Staff() {
  const [date, setDate] = useState(todayIST())
  const [staff, setStaff] = useState([])
  const [marks, setMarks] = useState({})
  const [msg, setMsg] = useState(null)
  const [nu, setNu] = useState({ name: '', designation: '', phone: '' })
  const [confirmDel, setConfirmDel] = useState(null)

  const load = useCallback(
    () => api(`/staff-attendance?date=${date}`).then((d) => {
      setStaff(d.staff)
      setMarks(Object.fromEntries(d.staff.map((s) => [s.id, s.status || ''])))
    }),
    [date],
  )
  useEffect(() => { load() }, [load])

  async function save() {
    const missing = staff.filter((s) => !marks[s.id]).length
    if (missing) return setMsg({ err: true, text: `${missing} staff member(s) not marked yet.` })
    try {
      await api('/staff-attendance', { method: 'PUT', body: { date, records: staff.map((s) => ({ staffId: s.id, status: marks[s.id] })) } })
      setMsg({ text: 'Staff attendance saved.' })
    } catch (e) { setMsg({ err: true, text: e.message }) }
  }
  async function add(e) {
    e.preventDefault()
    try { await api('/staff', { method: 'POST', body: nu }); setNu({ name: '', designation: '', phone: '' }); setMsg({ text: 'Staff member added.' }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function remove() {
    if (!confirmDel) return
    await api(`/staff/${confirmDel.id}`, { method: 'DELETE' })
    setConfirmDel(null); setMsg({ text: 'Staff member removed.' }); load()
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Staff & attendance" subtitle="Manage school staff and mark daily staff attendance." />
      <Alert msg={msg} />

      <form onSubmit={add} className="card flex flex-wrap items-end gap-3" aria-label="Add staff">
        <Field id="sn" label="Name *" className="min-w-40 flex-1"><input id="sn" className="inp" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} required /></Field>
        <Field id="sd" label="Designation" className="min-w-36 flex-1"><input id="sd" className="inp" placeholder="e.g. TGT Science" value={nu.designation} onChange={(e) => setNu({ ...nu, designation: e.target.value })} /></Field>
        <Field id="sp" label="Phone" className="min-w-36 flex-1"><input id="sp" type="tel" className="inp" value={nu.phone} onChange={(e) => setNu({ ...nu, phone: e.target.value })} /></Field>
        <button className="btn">Add staff</button>
      </form>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="sdt" label="Attendance date" className="w-full sm:w-48">
          <input id="sdt" type="date" className="inp" max={todayIST()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>

      {!staff.length ? (
        <EmptyState title="No staff added yet" body="Use the form above to add teachers and non-teaching staff." />
      ) : (
        <>
          <ul className="space-y-2">
            {staff.map((s) => (
              <li key={s.id} className="card flex flex-col gap-3 !p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-semibold text-ink">{s.name}</p>
                  {s.designation && <p className="text-xs text-muted">{s.designation}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Attendance for ${s.name}`}>
                  {OPTS.map(([k, label, on]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={marks[s.id] === k}
                      onClick={() => setMarks((m) => ({ ...m, [s.id]: k }))}
                      className={`min-h-11 min-w-20 rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                        marks[s.id] === k ? on : 'border-[var(--navy-border)] bg-white text-ink hover:bg-surface-2'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  <button type="button" className="ml-auto text-sm font-medium text-danger underline sm:ml-2" onClick={() => setConfirmDel(s)}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-saf" onClick={save}>Save staff attendance</button>
        </>
      )}

      <ConfirmModal
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        onConfirm={remove}
        title="Remove staff member"
        message={confirmDel ? `Remove ${confirmDel.name} from the staff list?` : ''}
        confirmLabel="Remove"
        danger
      />
    </div>
  )
}
