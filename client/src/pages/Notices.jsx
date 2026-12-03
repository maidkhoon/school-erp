import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, ConfirmModal, EmptyState, Field, PageHeader } from '../components/ui'

export function NoticeList({ notices, onDelete }) {
  if (!notices.length) return <EmptyState title="No notices yet" body="School and class announcements will appear here." />
  return (
    <div className="space-y-3">
      {notices.map((n) => (
        <article key={n.id} className="card space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-base font-bold text-navy">{n.title}</h3>
            <div className="flex items-center gap-2">
              <Badge tone={n.class_name ? 'brand' : 'neutral'}>
                {n.class_name ? `${n.class_name} ${n.section || ''}` : 'Whole school'}
              </Badge>
              <span className="text-xs text-muted">{new Date(n.created_at).toLocaleDateString('en-IN')}</span>
            </div>
          </div>
          <p className="whitespace-pre-wrap text-sm text-ink">{n.body}</p>
          {onDelete && (
            <div className="pt-1">
              <button type="button" className="text-xs font-semibold text-danger underline" onClick={() => onDelete(n)}>
                Delete notice
              </button>
            </div>
          )}
        </article>
      ))}
    </div>
  )
}

export default function Notices() {
  const [list, setList] = useState([])
  const [classes, setClasses] = useState([])
  const [msg, setMsg] = useState(null)
  const [f, setF] = useState({ title: '', body: '', classId: '' })
  const [delTarget, setDelTarget] = useState(null)
  const isAdmin = useAuth().user.role === 'admin'
  const load = useCallback(() => { api('/notices').then(setList); if (isAdmin) api('/classes').then(setClasses) }, [isAdmin])
  useEffect(() => { load() }, [load])

  async function post(e) {
    e.preventDefault()
    try {
      await api('/notices', { method: 'POST', body: { ...f, classId: f.classId || null } })
      setF({ title: '', body: '', classId: '' })
      setMsg({ text: 'Notice posted.' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function confirmDel() {
    if (!delTarget) return
    const n = delTarget
    setDelTarget(null)
    try { await api(`/notices/${n.id}`, { method: 'DELETE' }); setMsg({ text: 'Notice deleted.' }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Notices" subtitle={isAdmin ? 'Post announcements to the whole school or a specific class.' : 'School and class announcements.'} />
      <Alert msg={msg} />

      {isAdmin && (
        <form onSubmit={post} className="card grid gap-4" aria-label="Post notice">
          <h3 className="text-base font-bold text-navy">Post a notice</h3>
          <Field id="nt" label="Title *"><input id="nt" className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></Field>
          <Field id="nb" label="Message *"><textarea id="nb" rows={4} className="inp" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required /></Field>
          <Field id="nc" label="Audience" className="max-w-xs">
            <select id="nc" className="inp" value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
              <option value="">Whole school</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
            </select>
          </Field>
          <div><button className="btn btn-saf">Post notice</button></div>
        </form>
      )}

      <NoticeList notices={list} onDelete={isAdmin ? setDelTarget : undefined} />

      <ConfirmModal
        open={!!delTarget}
        onClose={() => setDelTarget(null)}
        onConfirm={confirmDel}
        title="Delete notice"
        message={delTarget ? `Delete notice "${delTarget.title}"?` : ''}
        confirmLabel="Delete"
        danger
      />
    </div>
  )
}
