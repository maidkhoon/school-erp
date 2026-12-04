import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, downloadCsv } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, Modal, PageHeader, Tabs } from '../components/ui'

const NEXT_STATUS = { pending: 'in_progress', in_progress: 'completed', completed: 'pending' }
const TONE = { pending: 'neutral', in_progress: 'warn', completed: 'success' }

function parseCsv(text) {
  const cleanText = String(text || '').replace(/^\uFEFF/, '')
  const rows = []
  let cur = [], v = '', q = false
  for (let i = 0; i < cleanText.length; i++) {
    const c = cleanText[i]
    if (q) {
      if (c === '"' && cleanText[i + 1] === '"') { v += '"'; i++ }
      else if (c === '"') q = false
      else v += c
    } else if (c === '"') q = true
    else if (c === ',') { cur.push(v); v = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && cleanText[i + 1] === '\n') i++
      cur.push(v); v = ''
      if (cur.some((x) => x.trim())) rows.push(cur)
      cur = []
    } else v += c
  }
  cur.push(v)
  if (cur.some((x) => x.trim())) rows.push(cur)
  if (rows.length < 2) return []
  const [head, ...body] = rows
  const keys = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'))
  return body.map((r) => {
    const raw = Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()]))
    return {
      subject: raw.subject || '',
      chapterName: raw.chapter_name || raw.chapter || raw.topic || raw.title || '',
      status: raw.status || '',
      class: raw.class || raw.class_name || '',
      section: raw.section || '',
    }
  })
}

function parsePastedLines(text, defaultSubject) {
  const sub = defaultSubject.trim()
  const out = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*•]\s+/, '')
    if (!line) continue
    if (sub) {
      out.push({ subject: sub, chapterName: line })
      continue
    }
    const m = line.match(/^([^|,\t:]+?)\s*(?:\||,|\t|:)\s*(.+)$/)
    if (m && m[1].trim() && m[2].trim()) {
      out.push({ subject: m[1].trim(), chapterName: m[2].trim() })
    }
  }
  return out
}

function ImportModal({ open, onClose, classes, classId, onImported }) {
  const [mode, setMode] = useState('csv')
  const [csvRows, setCsvRows] = useState([])
  const [csvName, setCsvName] = useState('')
  const [pasteSubject, setPasteSubject] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [copyFrom, setCopyFrom] = useState('')
  const [copyTopics, setCopyTopics] = useState([])
  const [copyStatus, setCopyStatus] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const otherClasses = useMemo(() => classes.filter((c) => String(c.id) !== String(classId)), [classes, classId])
  const currentClass = classes.find((c) => String(c.id) === String(classId))

  useEffect(() => {
    if (!open) return
    setErr('')
    if (!copyFrom && otherClasses[0]) setCopyFrom(String(otherClasses[0].id))
  }, [open, copyFrom, otherClasses])

  useEffect(() => {
    if (!open || mode !== 'copy' || !copyFrom) return
    setCopyTopics([])
    api(`/syllabus?classId=${copyFrom}`).then((d) => setCopyTopics(d.topics || [])).catch((e) => setErr(e.message))
  }, [open, mode, copyFrom])

  const pasteRows = useMemo(() => parsePastedLines(pasteText, pasteSubject), [pasteText, pasteSubject])
  const copyRows = useMemo(
    () => copyTopics.map((t) => ({ subject: t.subject, chapterName: t.chapter_name, status: copyStatus ? t.status : 'pending' })),
    [copyTopics, copyStatus],
  )
  const activeRows = mode === 'csv' ? csvRows : mode === 'paste' ? pasteRows : copyRows

  async function pickCsv(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setErr('')
    try {
      const parsed = parseCsv(await file.text())
      if (!parsed.length) return setErr('No data rows found. Make sure the first row is headers: subject,chapter')
      setCsvName(file.name)
      setCsvRows(parsed)
    } catch (x) {
      setErr(x.message)
    }
  }

  async function submit() {
    if (!activeRows.length) return
    setBusy(true)
    setErr('')
    try {
      const r = await api('/syllabus/import', {
        method: 'POST',
        body: { classId: classId ? Number(classId) : null, rows: activeRows },
      })
      setCsvRows([])
      setCsvName('')
      setPasteText('')
      onImported(r)
      onClose()
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  const tabs = [
    ['csv', 'CSV file'],
    ['paste', 'Paste list'],
    ...(otherClasses.length > 0 ? [['copy', 'Copy from class']] : []),
  ]

  const subjectCount = new Set(activeRows.map((r) => r.subject.toLowerCase()).filter(Boolean)).size

  return (
    <Modal open={open} onClose={onClose} title={`Import syllabus${currentClass ? ` · ${currentClass.name} ${currentClass.section || ''}` : ''}`} maxWidth="max-w-lg">
      <div className="space-y-4">
        <Tabs items={tabs} value={mode} onChange={(m) => { setMode(m); setErr('') }} label="Import method" />

        {mode === 'csv' && (
          <div className="space-y-3">
            <div className="rounded-xl border border-[var(--navy-border)] bg-surface-2/50 p-3 text-xs text-muted space-y-1.5">
              <p>Upload a CSV with columns <code className="font-mono text-ink">subject, chapter</code> (optional: <code className="font-mono text-ink">status</code>, <code className="font-mono text-ink">class, section</code>).</p>
              <button
                type="button"
                className="font-semibold text-navy underline"
                onClick={() => downloadCsv('syllabus-sample.csv', [
                  ['subject', 'chapter', 'status'],
                  ['Mathematics', 'Ch 1: Rational Numbers', 'pending'],
                  ['Mathematics', 'Ch 2: Linear Equations in One Variable', 'pending'],
                  ['Science', 'Ch 1: Crop Production and Management', 'completed'],
                ])}
              >
                Download sample CSV
              </button>
            </div>
            <label className="btn btn-alt w-full cursor-pointer">
              {csvName ? `Selected: ${csvName}` : 'Choose CSV file'}
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={pickCsv} />
            </label>
          </div>
        )}

        {mode === 'paste' && (
          <div className="space-y-3">
            <Field
              id="imp-sub"
              label="Subject (optional)"
              hint="If filled, every line below is added to this subject. Leave blank to paste Subject: Chapter lines."
            >
              <input
                id="imp-sub"
                className="inp"
                value={pasteSubject}
                onChange={(e) => setPasteSubject(e.target.value)}
                placeholder="e.g. Science (or leave blank for multi-subject)"
              />
            </Field>
            <Field id="imp-txt" label="Chapters (one per line)">
              <textarea
                id="imp-txt"
                rows={6}
                className="inp font-mono text-xs sm:text-sm"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={pasteSubject.trim()
                  ? 'Ch 1: Crop Production\nCh 2: Microorganisms\nCh 3: Coal and Petroleum'
                  : 'Mathematics: Ch 1 Rational Numbers\nMathematics: Ch 2 Linear Equations\nScience: Ch 1 Crop Production'}
              />
            </Field>
          </div>
        )}

        {mode === 'copy' && (
          <div className="space-y-3">
            <Field id="imp-cls" label="Copy chapters from class">
              <select id="imp-cls" className="inp" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                {otherClasses.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="checkbox" className="h-4 w-4" checked={copyStatus} onChange={(e) => setCopyStatus(e.target.checked)} />
              Keep completion status (unchecked imports all as pending)
            </label>
          </div>
        )}

        {activeRows.length > 0 && (
          <div className="rounded-xl border border-[var(--navy-border)] bg-surface-2/40 p-3 text-xs space-y-1.5">
            <p className="font-semibold text-navy">
              Ready to import {activeRows.length} chapter{activeRows.length === 1 ? '' : 's'}
              {subjectCount > 0 ? ` across ${subjectCount} subject${subjectCount === 1 ? '' : 's'}` : ''}
            </p>
            <ul className="max-h-28 space-y-0.5 overflow-y-auto text-muted">
              {activeRows.slice(0, 6).map((r, i) => (
                <li key={i} className="truncate">• <strong className="text-ink">{r.subject || '?'}</strong>: {r.chapterName || '?'}</li>
              ))}
              {activeRows.length > 6 && <li>…and {activeRows.length - 6} more</li>}
            </ul>
          </div>
        )}

        {err && <Alert msg={{ err: true, text: err }} />}

        <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:justify-end">
          <button type="button" className="btn btn-alt" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-saf" disabled={busy || !activeRows.length} onClick={submit}>
            {busy ? 'Importing…' : `Import ${activeRows.length || ''} chapter${activeRows.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default function Syllabus() {
  const { user } = useAuth()
  const canEdit = ['admin', 'teacher'].includes(user.role)
  const student = user.role === 'student'
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [data, setData] = useState({ topics: [], summary: [] })
  const [subjectFilter, setSubjectFilter] = useState('ALL')
  const [importOpen, setImportOpen] = useState(false)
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
  useEffect(() => { setSubjectFilter('ALL'); load() }, [load])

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

  function onImported(r) {
    const parts = [`Added ${r.added}`]
    if (r.skipped) parts.push(`skipped ${r.skipped} duplicate${r.skipped === 1 ? '' : 's'}`)
    if (r.errors?.length) parts.push(`issues: ${r.errors.slice(0, 3).join('; ')}`)
    setMsg({ err: r.errors?.length > 0 && r.added === 0, text: `${parts.join(', ')}.` })
    load()
  }

  const visibleTopics = subjectFilter === 'ALL' ? data.topics : data.topics.filter((t) => t.subject === subjectFilter)

  return (
    <div className="space-y-5">
      <PageHeader
        title="Syllabus tracker"
        subtitle="Track chapter-wise completion percentage across subjects."
        actions={canEdit && classId ? (
          <button type="button" className="btn btn-saf w-full sm:w-auto" onClick={() => setImportOpen(true)}>
            Import syllabus
          </button>
        ) : null}
      />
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

      {data.summary.length > 1 && (
        <div className="no-scrollbar -mx-3.5 flex items-center gap-1.5 overflow-x-auto px-3.5 pb-1 sm:mx-0 sm:px-0" role="group" aria-label="Filter by subject">
          <button
            type="button"
            onClick={() => setSubjectFilter('ALL')}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
              subjectFilter === 'ALL' ? 'border-navy bg-navy text-white' : 'border-[var(--navy-border)] bg-surface text-ink hover:bg-[var(--navy-soft)]'
            }`}
          >
            All ({data.topics.length})
          </button>
          {data.summary.map((s) => (
            <button
              key={s.subject}
              type="button"
              onClick={() => setSubjectFilter(s.subject)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                subjectFilter === s.subject ? 'border-navy bg-navy text-white' : 'border-[var(--navy-border)] bg-surface text-ink hover:bg-[var(--navy-soft)]'
              }`}
            >
              {s.subject} ({s.total})
            </button>
          ))}
        </div>
      )}

      {!data.topics.length ? (
        <EmptyState
          title="No syllabus chapters yet"
          body={canEdit ? 'Add chapters above or import a syllabus via CSV / paste list.' : 'No syllabus chapters added for this class yet.'}
          action={canEdit && classId ? <button type="button" className="btn btn-saf" onClick={() => setImportOpen(true)}>Import syllabus</button> : null}
        />
      ) : (
        <>
          <ul className="space-y-2.5 md:hidden">
            {visibleTopics.map((t) => (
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
                {visibleTopics.map((t) => (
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

      {canEdit && (
        <ImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          classes={classes}
          classId={classId}
          onImported={onImported}
        />
      )}
    </div>
  )
}
