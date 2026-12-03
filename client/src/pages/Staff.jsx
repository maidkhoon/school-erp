import { useCallback, useEffect, useState } from 'react'
import { api, todayIST } from '../api'

const OPTS = [['P', 'Present', 'bg-forest text-white'], ['A', 'Absent', 'bg-red-700 text-white'], ['L', 'Leave', 'bg-saffron text-black']]

export default function Staff() {
  const [date, setDate] = useState(todayIST())
  const [staff, setStaff] = useState([])
  const [marks, setMarks] = useState({})
  const [msg, setMsg] = useState(null)
  const [nu, setNu] = useState({ name: '', designation: '', phone: '' })

  const load = useCallback(() => api(`/staff-attendance?date=${date}`).then((d) => { setStaff(d.staff); setMarks(Object.fromEntries(d.staff.map((s) => [s.id, s.status || '']))) }), [date])
  useEffect(() => { load() }, [load])

  async function save() {
    const missing = staff.filter((s) => !marks[s.id]).length
    if (missing) return setMsg({ err: true, text: `${missing} not marked yet.` })
    try { await api('/staff-attendance', { method: 'PUT', body: { date, records: staff.map((s) => ({ staffId: s.id, status: marks[s.id] })) } }); setMsg({ text: 'Staff attendance saved.' }) }
    catch (e) { setMsg({ err: true, text: e.message }) }
  }
  async function add(e) {
    e.preventDefault()
    try { await api('/staff', { method: 'POST', body: nu }); setNu({ name: '', designation: '', phone: '' }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function remove(s) {
    if (confirm(`Remove ${s.name} from staff list?`)) { await api(`/staff/${s.id}`, { method: 'DELETE' }); load() }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={add} className="card flex flex-wrap items-end gap-3" aria-label="Add staff">
        <div><label htmlFor="sn" className="text-sm font-semibold">Name *</label><input id="sn" className="inp mt-1" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} required /></div>
        <div><label htmlFor="sd" className="text-sm font-semibold">Designation</label><input id="sd" className="inp mt-1" value={nu.designation} onChange={(e) => setNu({ ...nu, designation: e.target.value })} /></div>
        <div><label htmlFor="sp" className="text-sm font-semibold">Phone</label><input id="sp" type="tel" className="inp mt-1" value={nu.phone} onChange={(e) => setNu({ ...nu, phone: e.target.value })} /></div>
        <button className="btn">Add staff</button>
      </form>

      <div><label htmlFor="sdt" className="text-sm font-semibold">Date</label><input id="sdt" type="date" className="inp mt-1 max-w-48" max={todayIST()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
      <ul className="space-y-2">
        {staff.map((s) => (
          <li key={s.id} className="card flex flex-wrap items-center justify-between gap-3 !py-3">
            <span><span className="font-medium">{s.name}</span> <span className="text-sm text-navy/60">{s.designation}</span></span>
            <div className="flex items-center gap-2" role="group" aria-label={`Attendance for ${s.name}`}>
              {OPTS.map(([k, label, on]) => (
                <button key={k} type="button" aria-pressed={marks[s.id] === k} onClick={() => setMarks((m) => ({ ...m, [s.id]: k }))}
                  className={`min-w-20 rounded-xl border border-navy/30 px-3 py-2 text-sm font-semibold ${marks[s.id] === k ? on : 'bg-white'}`}>{label}</button>
              ))}
              <button type="button" className="ml-2 text-sm text-red-700 underline" onClick={() => remove(s)}>Remove</button>
            </div>
          </li>
        ))}
        {!staff.length && <li className="card">No staff added yet.</li>}
      </ul>
      {staff.length > 0 && <button className="btn btn-saf" onClick={save}>Save staff attendance</button>}
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
    </div>
  )
}
