import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader } from '../components/ui'

const NEXT_STATUS = { pending: 'in_progress', in_progress: 'completed', completed: 'pending' }
const TONE = { pending: 'neutral', in_progress: 'warn', completed: 'success' }

export default function Syllabus() {
  const { user } = useAuth()
  const canEdit = ['admin', 'teacher'].includes(user.role)
  const student = user.role === 'student'
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [data, setData] = useState({ topics: [], summary: [] })
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({ subject: '', chapterName: '' })

  useEffect(() => {
    if (student) return
    api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) }).catch(() => {})
  }, [student])

  const load = useCallback(() => {
    if (student) return api('/syllabus').then(setData).catch((e) => setMsg({ err: true, text: e.message }))
    if (classId) return api(`/syllabus?classId=${classId}`).then(setData).catch((e) => setMsg({ err: true, text: e.message }))
  }, [student, classId])
  useEffect(() => { load() }, [load])

  async function add(e) {
    e.preventDefault()
    setMsg(null)
    try {
      await api('/syllabus', { method: 'POST', body: { classId: Number(classId), ...form } })
      setForm({ ...form, chapterName: '' })
      setMsg({ text: 'Chapter added.' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function cycleStatus(t) {
    try { await api(`/syllabus/${t.id}`, { method: 'PUT', body: { status: NEXT_STATUS[t.status] } }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function del(id) {
    try { await api(`/syllabus/${id}`, { method: 'DELETE' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Syllabus tracker" subtitle="Track chapter-wise completion percentage across subjects." />
      <Alert msg={msg} />

      {!student && (
        <div className="card">
          <Field id="sc" label="Class" className="max-w-xs">
            <select id="sc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
            </select>
          </Field>
        </div>
      )}

      {data.summary.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.summary.map((s) => (
            <div key={s.subject} className="card space-y-2 !p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-navy">{s.subject}</h3>
                <Badge tone={s.percent === 100 ? 'success' : 'brand'}>{s.percent}%</Badge>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                <div className="h-full rounded-full bg-forest transition-all" style={{ width: `${s.percent}%` }} />
              </div>
              <p className="text-xs text-muted">{s.completed} of {s.total} chapters completed</p>
            </div>
          ))}
        </div>
      )}

      {canEdit && classId && (
        <form onSubmit={add} className="card grid gap-3 sm:grid-cols-3 sm:items-end" aria-label="Add chapter">
          <Field id="ssub" label="Subject *"><input id="ssub" className="inp" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="e.g. Science" required /></Field>
          <Field id="sch" label="Chapter / topic *"><input id="sch" className="inp" value={form.chapterName} onChange={(e) => setForm({ ...form, chapterName: e.target.value })} placeholder="e.g. Ch 1: Crop Production" required /></Field>
          <button className="btn btn-saf">Add chapter</button>
        </form>
      )}

      {!data.topics.length ? (
        <EmptyState title="No syllabus chapters yet" body={canEdit ? 'Add chapters above to start tracking progress.' : 'No syllabus chapters added for this class yet.'} />
      ) : (
        <>
          <ul className="space-y-2.5 md:hidden">
            {data.topics.map((t) => (
              <li key={t.id} className="card space-y-2 !p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wider text-navy">{t.subject}</p>
                    <p className="font-medium text-ink">{t.chapter_name}</p>
                  </div>
                  {canEdit ? (
                    <button type="button" onClick={() => cycleStatus(t)} title="Tap to change status" className="shrink-0">
                      <Badge tone={TONE[t.status]}>{t.status.replace('_', ' ')}</Badge>
                    </button>
                  ) : (
                    <Badge tone={TONE[t.status]}>{t.status.replace('_', ' ')}</Badge>
                  )}
                </div>
                {(t.completed_on || canEdit) && (
                  <div className="flex items-center justify-between gap-2 text-xs text-muted">
                    <span>{t.completed_on ? `Completed: ${t.completed_on}` : canEdit ? 'Tap badge to update status' : ''}</span>
                    {canEdit && <button type="button" className="font-semibold text-danger underline" onClick={() => del(t.id)}>Delete</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>

          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-sm">
              <thead><tr><th>Subject</th><th>Chapter</th><th>Status</th><th>Completed on</th>{canEdit && <th><span className="sr-only">Action</span></th>}</tr></thead>
              <tbody>
                {data.topics.map((t) => (
                  <tr key={t.id}>
                    <td className="font-semibold text-navy">{t.subject}</td>
                    <td>{t.chapter_name}</td>
                    <td>
                      {canEdit ? (
                        <button type="button" onClick={() => cycleStatus(t)} title="Click to change status">
                          <Badge tone={TONE[t.status]}>{t.status.replace('_', ' ')}</Badge>
                        </button>
                      ) : (
                        <Badge tone={TONE[t.status]}>{t.status.replace('_', ' ')}</Badge>
                      )}
                    </td>
                    <td className="text-muted">{t.completed_on || '—'}</td>
                    {canEdit && (
                      <td className="text-right">
                        <button type="button" className="text-xs font-medium text-danger underline" onClick={() => del(t.id)}>Delete</button>
                      </td>
                    )}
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
