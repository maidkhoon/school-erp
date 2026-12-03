import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'

const label = (s) => `${s.name} (${s.admission_no}${s.class_name ? `, ${s.class_name} ${s.section || ''}` : ''})`

// Student search + chips. `list` is the picked students, `set` replaces them.
function Picker({ list, set, id }) {
  const [search, setSearch] = useState('')
  const [found, setFound] = useState([])
  useEffect(() => {
    if (search.trim().length < 2) { setFound([]); return }
    const t = setTimeout(() => api(`/parents/students?search=${encodeURIComponent(search.trim())}`).then(setFound).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [search])
  return (
    <div className="sm:col-span-2">
      <label htmlFor={id} className="text-sm font-semibold">Find student (name or admission no.) *</label>
      <input id={id} className="inp mt-1" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />
      {found.length > 0 && <ul className="mt-1 rounded-xl border border-navy/20 bg-white">{found.map((s) => (
        <li key={s.id}><button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-navy/10" onClick={() => { if (!list.some((x) => x.id === s.id)) set([...list, s]); setSearch('') }}>{label(s)}</button></li>
      ))}</ul>}
      <div className="mt-2 flex flex-wrap gap-2">{list.map((s) => (
        <span key={s.id} className="rounded-full bg-navy/10 px-3 py-1 text-sm">{s.class_name ? label(s) : s.name} <button type="button" aria-label={`Remove ${s.name}`} className="ml-1 font-bold" onClick={() => set(list.filter((x) => x.id !== s.id))}>×</button></span>
      ))}</div>
    </div>
  )
}

// Admin: one login per student. Students only get the private chat with their teachers and a parent.
function StudentLogins() {
  const [list, setList] = useState([]), [msg, setMsg] = useState(null), [form, setForm] = useState({ username: '', password: '' }), [picked, setPicked] = useState([])
  const load = useCallback(() => api('/parents/student-logins').then(setList), [])
  useEffect(() => { load() }, [load])
  async function create(e) {
    e.preventDefault()
    try {
      await api('/parents/student-logins', { method: 'POST', body: { ...form, studentId: picked[0].id } })
      setForm({ username: '', password: '' }); setPicked([]); setMsg({ text: 'Student login created. Give them the school code, username and password.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function patch(id, body, ok) {
    try { await api(`/auth/users/${id}`, { method: 'PUT', body }); setMsg({ text: ok }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  return (
    <div className="space-y-3">
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
      <form onSubmit={create} className="card grid gap-3 sm:grid-cols-2" aria-label="Create student login">
        <h2 className="font-serif text-lg text-navy sm:col-span-2">Create a student login (for private chat)</h2>
        <Picker id="sl" list={picked} set={(l) => setPicked(l.slice(-1))} />
        <div><label htmlFor="su" className="text-sm font-semibold">Username *</label><input id="su" className="inp mt-1" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required autoComplete="off" /></div>
        <div><label htmlFor="sp" className="text-sm font-semibold">Password * (8+ chars)</label><input id="sp" type="password" minLength={8} className="inp mt-1" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" /></div>
        <button className="btn btn-saf sm:col-span-2 sm:w-fit" disabled={!picked.length}>Create student login</button>
      </form>
      {list.map((s) => (
        <div key={s.id} className={`card flex flex-wrap items-center justify-between gap-2 ${s.active ? '' : 'opacity-60'}`}>
          <p><span className="font-medium">{s.student_name}</span> <span className="text-sm text-navy/60">({s.admission_no}) @{s.username}{s.active ? '' : ' · disabled'}</span></p>
          <div className="flex gap-3 text-sm">
            <button className="underline" onClick={() => { const pw = prompt(`New password for ${s.username} (8+ characters):`); if (pw) patch(s.id, { password: pw }, 'Password changed.') }}>Reset password</button>
            <button className="underline" onClick={() => patch(s.id, { active: !s.active }, s.active ? 'Login disabled.' : 'Login enabled.')}>{s.active ? 'Disable' : 'Enable'}</button>
          </div>
        </div>
      ))}
    </div>
  )
}

// Admin: create parent logins (no OTP) and link them to students.
export default function Parents() {
  const [parents, setParents] = useState([])
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({ name: '', username: '', password: '' })
  const [picked, setPicked] = useState([])
  const [relink, setRelink] = useState(null) // { id, picked }

  const load = useCallback(() => api('/parents').then(setParents), [])
  useEffect(() => { load() }, [load])

  async function create(e) {
    e.preventDefault()
    try {
      await api('/parents', { method: 'POST', body: { ...form, studentIds: picked.map((s) => s.id) } })
      setForm({ name: '', username: '', password: '' }); setPicked([])
      setMsg({ text: 'Parent login created. Give them the school code, username and password.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function saveRelink() {
    try {
      await api(`/parents/${relink.id}/students`, { method: 'PUT', body: { studentIds: relink.picked.map((s) => s.id) } })
      setRelink(null); setMsg({ text: 'Linked students updated.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function patch(id, body, ok) {
    try { await api(`/auth/users/${id}`, { method: 'PUT', body }); setMsg({ text: ok }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
      <form onSubmit={create} className="card grid gap-3 sm:grid-cols-2" aria-label="Create parent login">
        <h2 className="font-serif text-lg text-navy sm:col-span-2">Create a parent login</h2>
        <div><label htmlFor="pn" className="text-sm font-semibold">Parent name *</label><input id="pn" className="inp mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></div>
        <div><label htmlFor="pu" className="text-sm font-semibold">Username *</label><input id="pu" className="inp mt-1" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required autoComplete="off" /></div>
        <div><label htmlFor="pp" className="text-sm font-semibold">Password * (8+ chars)</label><input id="pp" type="password" minLength={8} className="inp mt-1" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" /></div>
        <Picker id="ps" list={picked} set={setPicked} />
        <button className="btn btn-saf sm:col-span-2 sm:w-fit" disabled={!picked.length}>Create parent login</button>
      </form>

      <div className="space-y-3">
        {parents.map((p) => (
          <div key={p.id} className={`card ${p.active ? '' : 'opacity-60'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p><span className="font-medium">{p.name}</span> <span className="text-sm text-navy/60">@{p.username}{p.active ? '' : ' · disabled'}</span></p>
              <div className="flex gap-3 text-sm">
                <button className="underline" onClick={() => { const pw = prompt(`New password for ${p.username} (8+ characters):`); if (pw) patch(p.id, { password: pw }, 'Password changed.') }}>Reset password</button>
                <button className="underline" onClick={() => patch(p.id, { active: !p.active }, p.active ? 'Login disabled.' : 'Login enabled.')}>{p.active ? 'Disable' : 'Enable'}</button>
                <button className="underline" onClick={() => setRelink({ id: p.id, picked: p.students })}>Change students</button>
              </div>
            </div>
            <p className="mt-1 text-sm">Children: {p.students.map((s) => s.name).join(', ') || 'none'}</p>
            {relink?.id === p.id && (
              <div className="mt-3 grid gap-3 rounded-xl border border-navy/20 p-3">
                <Picker id={`pr${p.id}`} list={relink.picked} set={(l) => setRelink({ ...relink, picked: l })} />
                <div className="flex gap-2"><button className="btn btn-saf" disabled={!relink.picked.length} onClick={saveRelink}>Save</button><button className="btn btn-alt" onClick={() => setRelink(null)}>Cancel</button></div>
              </div>
            )}
          </div>
        ))}
        {!parents.length && <p className="card text-sm text-navy/70">No parent logins yet.</p>}
      </div>
      <StudentLogins />
    </div>
  )
}
