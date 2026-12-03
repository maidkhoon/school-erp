import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'

export default function Users() {
  const [users, setUsers] = useState([])
  const [classes, setClasses] = useState([])
  const [msg, setMsg] = useState(null)
  const blank = { name: '', username: '', password: '', email: '', role: 'teacher', classIds: [] }
  const [nu, setNu] = useState(blank)

  const load = useCallback(() => { api('/auth/users').then(setUsers); api('/classes').then(setClasses) }, [])
  useEffect(() => { load() }, [load])

  const toggle = (arr, id) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id])

  async function add(e) {
    e.preventDefault()
    try { await api('/auth/users', { method: 'POST', body: nu }); setNu(blank); setMsg({ text: 'Login created.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function patch(id, body, ok) {
    try { await api(`/auth/users/${id}`, { method: 'PUT', body }); setMsg({ text: ok }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function exportAll() {
    try {
      const data = await api('/export')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      a.download = `school-export-${new Date().toISOString().slice(0, 10)}.json`
      a.click(); URL.revokeObjectURL(a.href)
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  function resetPw(u) {
    const p = prompt(`New password for ${u.username} (8+ characters):`)
    if (p) patch(u.id, { password: p }, 'Password changed.')
  }

  return (
    <div className="space-y-5">
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
      <form onSubmit={add} className="card grid gap-3 sm:grid-cols-2" aria-label="Create login">
        <h2 className="font-serif text-lg text-navy sm:col-span-2">Create a teacher login</h2>
        <div><label htmlFor="un" className="text-sm font-semibold">Name *</label><input id="un" className="inp mt-1" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} required /></div>
        <div><label htmlFor="uu" className="text-sm font-semibold">Username *</label><input id="uu" className="inp mt-1" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} required autoComplete="off" /></div>
        <div><label htmlFor="up" className="text-sm font-semibold">Password * (8+ chars)</label><input id="up" type="password" minLength={8} className="inp mt-1" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} required autoComplete="new-password" /></div>
        <div><label htmlFor="ue" className="text-sm font-semibold">Email (for password reset)</label><input id="ue" type="email" className="inp mt-1" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} autoComplete="off" /></div>
        <div><label htmlFor="ur" className="text-sm font-semibold">Role</label><select id="ur" className="inp mt-1" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}><option value="teacher">Teacher</option><option value="accountant">Accountant (fees)</option><option value="admin">Admin</option></select></div>
        {nu.role === 'teacher' && (
          <fieldset className="sm:col-span-2"><legend className="text-sm font-semibold">Classes this teacher can mark</legend>
            <div className="mt-1 flex flex-wrap gap-3">{classes.map((c) => (
              <label key={c.id} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={nu.classIds.includes(c.id)} onChange={() => setNu({ ...nu, classIds: toggle(nu.classIds, c.id) })} />{c.name} {c.section}</label>
            ))}</div></fieldset>
        )}
        <button className="btn btn-saf sm:col-span-2 sm:w-fit">Create login</button>
      </form>

      <div className="card flex flex-wrap items-center justify-between gap-2 text-sm">
        <p>Your data is yours: download everything your school has stored (students, attendance, fees, exams) as one file.</p>
        <button className="btn btn-alt" onClick={exportAll}>Download all data</button>
      </div>

      <div className="space-y-3">
        {users.map((u) => (
          <div key={u.id} className={`card ${u.active ? '' : 'opacity-60'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p><span className="font-medium">{u.name}</span> <span className="text-sm text-navy/60">@{u.username} · {u.role}{u.active ? '' : ' · disabled'} · {u.email || 'no email'}</span></p>
              <div className="flex gap-3 text-sm">
                <button className="underline" onClick={() => { const e = prompt(`Email for ${u.username} (empty to remove):`, u.email || ''); if (e !== null) patch(u.id, { email: e.trim() }, 'Email saved.') }}>Email</button>
                <button className="underline" onClick={() => resetPw(u)}>Reset password</button>
                <button className="underline" onClick={() => patch(u.id, { active: !u.active }, u.active ? 'Login disabled.' : 'Login enabled.')}>{u.active ? 'Disable' : 'Enable'}</button>
              </div>
            </div>
            {u.role === 'teacher' && (
              <div className="mt-2 flex flex-wrap gap-3 text-sm">
                {classes.map((c) => (
                  <label key={c.id} className="flex items-center gap-1"><input type="checkbox" checked={u.class_ids.includes(c.id)} onChange={() => patch(u.id, { classIds: toggle(u.class_ids, c.id) }, 'Classes updated.')} />{c.name} {c.section}</label>
                ))}
                {!classes.length && <span className="text-navy/60">No classes yet.</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
