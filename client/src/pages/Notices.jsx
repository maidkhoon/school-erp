import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../App'

export function NoticeList({ notices, onDelete }) {
  if (!notices.length) return <p className="card text-sm text-navy/70">No notices.</p>
  return notices.map((n) => (
    <article key={n.id} className="card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-serif text-base text-navy">{n.title}</h3>
        <span className="text-xs text-navy/60">{new Date(n.created_at).toLocaleDateString('en-IN')} · {n.class_name ? `${n.class_name} ${n.section || ''}` : 'Whole school'}</span>
      </div>
      <p className="mt-1 whitespace-pre-wrap text-sm">{n.body}</p>
      {onDelete && <button className="mt-2 text-sm underline" onClick={() => onDelete(n)}>Delete</button>}
    </article>
  ))
}

// Admin: post notices to the whole school or one class; parents see them in their portal.
export default function Notices() {
  const [list, setList] = useState([])
  const [classes, setClasses] = useState([])
  const [msg, setMsg] = useState(null)
  const [f, setF] = useState({ title: '', body: '', classId: '' })
  const isAdmin = useAuth().user.role === 'admin'
  const load = useCallback(() => { api('/notices').then(setList); if (isAdmin) api('/classes').then(setClasses) }, [isAdmin])
  useEffect(() => { load() }, [load])

  async function post(e) {
    e.preventDefault()
    try { await api('/notices', { method: 'POST', body: { ...f, classId: f.classId || null } }); setF({ title: '', body: '', classId: '' }); setMsg({ text: 'Notice posted.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function del(n) {
    if (!confirm(`Delete notice "${n.title}"?`)) return
    try { await api(`/notices/${n.id}`, { method: 'DELETE' }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
      {isAdmin && <form onSubmit={post} className="card grid gap-3" aria-label="Post notice">
        <h2 className="font-serif text-lg text-navy">Post a notice</h2>
        <div><label htmlFor="nt" className="text-sm font-semibold">Title *</label><input id="nt" className="inp mt-1" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></div>
        <div><label htmlFor="nb" className="text-sm font-semibold">Message *</label><textarea id="nb" rows={4} className="inp mt-1" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required /></div>
        <div><label htmlFor="nc" className="text-sm font-semibold">For</label>
          <select id="nc" className="inp mt-1" value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
            <option value="">Whole school</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
          </select></div>
        <button className="btn btn-saf w-fit">Post notice</button>
      </form>}
      <NoticeList notices={list} onDelete={isAdmin ? del : undefined} />
    </div>
  )
}
