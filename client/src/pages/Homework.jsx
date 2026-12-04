import { useCallback, useEffect, useState } from 'react'
import { api, todayIST } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, ConfirmModal, EmptyState, Field, PageHeader } from '../components/ui'

const fmt = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export function HomeworkList({ items, onDelete }) {
  if (!items.length) return <EmptyState title="No homework" body="Homework posted by teachers will appear here." />
  const today = todayIST()
  return (
    <div className="space-y-3">
      {items.map((h) => (
        <article key={h.id} className="card space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-base font-bold text-navy">{h.title}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">{h.subject}</Badge>
              <Badge tone="neutral">{h.class_name} {h.section || ''}</Badge>
              {h.due_date && <Badge tone={h.due_date < today ? 'danger' : 'warn'}>Due {fmt(h.due_date)}</Badge>}
            </div>
          </div>
          {h.details && <p className="whitespace-pre-wrap text-sm text-ink">{h.details}</p>}
          <p className="text-xs text-muted">{h.teacher_name ? `By ${h.teacher_name} · ` : ''}{new Date(h.created_at).toLocaleDateString('en-IN')}</p>
          {onDelete && <button type="button" className="text-xs font-semibold text-danger underline" onClick={() => onDelete(h)}>Delete</button>}
        </article>
      ))}
    </div>
  )
}

export default function Homework() {
  const { user } = useAuth()
  const canPost = user.role === 'admin' || user.role === 'teacher'
  const [list, setList] = useState([])
  const [classes, setClasses] = useState([])
  const [msg, setMsg] = useState(null)
  const [f, setF] = useState({ classId: '', subject: '', title: '', details: '', dueDate: '' })
  const [del, setDel] = useState(null)
  const load = useCallback(() => { api('/homework').then(setList); if (canPost) api('/classes').then(setClasses) }, [canPost])
  useEffect(() => { load() }, [load])

  async function post(e) {
    e.preventDefault()
    try {
      await api('/homework', { method: 'POST', body: { ...f, classId: Number(f.classId), dueDate: f.dueDate || null } })
      setF({ ...f, title: '', details: '', dueDate: '' })
      setMsg({ text: 'Homework posted.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function confirmDel() {
    const h = del; setDel(null)
    try { await api(`/homework/${h.id}`, { method: 'DELETE' }); setMsg({ text: 'Homework deleted.' }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Homework" subtitle={canPost ? 'Post homework for your class. Students and parents see it here.' : 'Homework for your class.'} />
      <Alert msg={msg} />
      {canPost && (
        <form onSubmit={post} className="card grid gap-4" aria-label="Post homework">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="hc" label="Class *">
              <select id="hc" className="inp" value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })} required>
                <option value="">Choose class</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
              </select>
            </Field>
            <Field id="hs" label="Subject *"><input id="hs" className="inp" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required /></Field>
          </div>
          <Field id="ht" label="Title *"><input id="ht" className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></Field>
          <Field id="hd" label="Details"><textarea id="hd" rows={3} className="inp" value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
          <Field id="hu" label="Due date" className="max-w-xs"><input id="hu" type="date" className="inp" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
          <div><button className="btn btn-saf">Post homework</button></div>
        </form>
      )}
      <HomeworkList items={list} onDelete={canPost ? setDel : undefined} />
      <ConfirmModal open={!!del} onClose={() => setDel(null)} onConfirm={confirmDel} title="Delete homework" message={del ? `Delete "${del.title}"?` : ''} confirmLabel="Delete" danger />
    </div>
  )
}
