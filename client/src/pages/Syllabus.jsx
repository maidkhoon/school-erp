import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, downloadCsv, getToken } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, Modal, PageHeader, Tabs } from '../components/ui'

const MAX_AI_FILE = 5.5 * 1024 * 1024
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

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

function matchHpboseClass(erpName, hpboseClasses) {
  const n = String(erpName || '').toLowerCase()
  const rules = [
    [/\b(12|xii|plus\s*two|\+2)\b/, 'plus two'],
    [/\b(11|xi|plus\s*one|\+1)\b/, 'plus one'],
    [/\b(10|x|matric)\b/, 'matric'],
    [/\b(9|ix|ninth)\b/, 'ninth'],
    [/\b(8|viii|middle)\b/, 'middle'],
    [/\b(7|vii|seventh)\b/, 'seventh'],
    [/\b(6|vi|sixth)\b/, 'sixth'],
  ]
  for (const [rx, target] of rules) {
    if (rx.test(n)) {
      const hit = hpboseClasses.find((c) => c.name.toLowerCase().includes(target))
      if (hit) return hit.name
    }
  }
  return hpboseClasses[0]?.name || ''
}

function ImportModal({ open, onClose, classes, classId, onImported }) {
  const [mode, setMode] = useState('hpbose')
  const [hpMode, setHpMode] = useState('catalog') // 'catalog' | 'custom'
  const [hpData, setHpData] = useState(null)
  const [hpLoading, setHpLoading] = useState(false)
  const [hpClass, setHpClass] = useState('')
  const [hpPicked, setHpPicked] = useState([])
  const [customUrl, setCustomUrl] = useState('')
  const [customSub, setCustomSub] = useState('')
  const [aiFile, setAiFile] = useState(null)
  const [aiSubject, setAiSubject] = useState('')
  const [aiText, setAiText] = useState('')
  const [aiAutoAdd, setAiAutoAdd] = useState(true)
  const [aiPreview, setAiPreview] = useState([])
  const [aiStatus, setAiStatus] = useState('')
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

  const loadHpbose = useCallback(() => {
    setHpLoading(true)
    setErr('')
    api('/syllabus/hpbose')
      .then((d) => {
        setHpData(d)
        const def = matchHpboseClass(currentClass?.name, d.classes || [])
        setHpClass(def)
        setHpPicked([])
      })
      .catch((e) => setErr(e.message))
      .finally(() => setHpLoading(false))
  }, [currentClass?.name])

  useEffect(() => {
    if (!open) return
    setErr('')
    setAiStatus('')
    if (!copyFrom && otherClasses[0]) setCopyFrom(String(otherClasses[0].id))
    if (mode === 'hpbose' && hpMode === 'catalog' && !hpData && !hpLoading) loadHpbose()
  }, [open, mode, hpMode, hpData, hpLoading, loadHpbose, copyFrom, otherClasses])

  useEffect(() => {
    if (!open || mode !== 'copy' || !copyFrom) return
    setCopyTopics([])
    api(`/syllabus?classId=${copyFrom}`).then((d) => setCopyTopics(d.topics || [])).catch((e) => setErr(e.message))
  }, [open, mode, copyFrom])

  const hpSubjects = useMemo(
    () => (hpData?.classes?.find((c) => c.name === hpClass)?.subjects || []),
    [hpData, hpClass],
  )

  const pasteRows = useMemo(() => parsePastedLines(pasteText, pasteSubject), [pasteText, pasteSubject])
  const copyRows = useMemo(
    () => copyTopics.map((t) => ({ subject: t.subject, chapterName: t.chapter_name, status: copyStatus ? t.status : 'pending' })),
    [copyTopics, copyStatus],
  )
  const activeRows = mode === 'ai' ? aiPreview : mode === 'csv' ? csvRows : mode === 'paste' ? pasteRows : copyRows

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

  function pickAiFile(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (f.size > MAX_AI_FILE) return setErr('File is too big (max 5.5 MB).')
    if (!f.size) return setErr('That file is empty.')
    setErr('')
    setAiFile(f)
    setAiPreview([])
  }

  async function runAi() {
    if (!aiFile && !aiText.trim()) return setErr('Upload a syllabus file or paste syllabus text first.')
    setBusy(true)
    setErr('')
    setAiPreview([])
    try {
      let combined = ''
      if (aiFile) {
        setAiStatus(`Reading ${aiFile.name}…`)
        const lower = (aiFile.name || '').toLowerCase()
        if (aiFile.type?.startsWith('text/') || /\.(txt|csv|md)$/.test(lower)) {
          combined = (await aiFile.text()).slice(0, 12000)
        } else {
          const r = await fetch('/api/syllabus/extract-doc', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              Authorization: `Bearer ${getToken()}`,
              'X-File-Name': encodeURIComponent(aiFile.name || 'syllabus'),
              'X-File-Type': aiFile.type || '',
            },
            body: new Uint8Array(await aiFile.arrayBuffer()),
          })
          const ext = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(ext.error || 'Could not read the uploaded file.')
          if (ext.text) combined = ext.text
          else if (ext.note && !aiText.trim()) throw new Error(ext.note)
        }
      }
      if (aiText.trim()) {
        combined = combined ? `${combined}\n\n${aiText.trim()}` : aiText.trim()
      }
      if (!combined.trim()) throw new Error('Could not extract readable text from that file.')

      setAiStatus('AI is understanding subjects & chapters…')
      const res = await api('/syllabus/ai-parse', {
        method: 'POST',
        body: {
          classId: Number(classId),
          text: combined.slice(0, 12000),
          defaultSubject: aiSubject.trim(),
          autoAdd: aiAutoAdd,
        },
      })
      if (aiAutoAdd) {
        setAiFile(null)
        setAiText('')
        setAiPreview([])
        onImported(res, `AI understood ${res.items?.length || 0} chapters`)
        onClose()
      } else {
        setAiPreview(res.items || [])
      }
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
      setAiStatus('')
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
      setAiPreview([])
      setAiFile(null)
      setAiText('')
      onImported(r)
      onClose()
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  async function importFromUrl() {
    const selected = hpMode === 'catalog'
      ? hpSubjects.filter((s) => hpPicked.includes(s.url)).map((s) => ({ url: s.url, subject: s.subject }))
      : [{ url: customUrl.trim(), subject: customSub.trim() }]
    if (!selected.length || !selected[0].url) return setErr('Select at least one subject or enter a valid HTTPS URL.')

    setBusy(true)
    setErr('')
    setAiStatus(`Downloading & extracting ${selected.length} syllabus file${selected.length === 1 ? '' : 's'}…`)
    try {
      const r = await api('/syllabus/import-url', {
        method: 'POST',
        body: { classId: Number(classId), urls: selected },
      })
      const failed = (r.results || []).filter((x) => x.error)
      if (r.added === 0 && r.skipped === 0 && failed.length) {
        return setErr(failed.map((f) => `${f.subject || 'URL'}: ${f.error}`).join('; '))
      }
      setHpPicked([])
      setCustomUrl('')
      const warn = failed.length ? `${failed.length} link(s) failed` : ''
      onImported(
        { added: r.added, skipped: r.skipped, errors: failed.map((f) => `${f.subject || 'Link'}: ${f.error}`) },
        `Imported from ${hpMode === 'catalog' ? 'HPBOSE' : 'URL'}${r.usedAi ? ' (AI)' : ''}${warn ? ` · ${warn}` : ''}`,
      )
      onClose()
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
      setAiStatus('')
    }
  }

  const tabs = [
    ['hpbose', '🌐 HPBOSE / URL'],
    ['ai', '✨ AI Auto-Import'],
    ['csv', 'CSV file'],
    ['paste', 'Paste list'],
    ...(otherClasses.length > 0 ? [['copy', 'Copy from class']] : []),
  ]

  const subjectCount = new Set(activeRows.map((r) => r.subject.toLowerCase()).filter(Boolean)).size

  return (
    <Modal open={open} onClose={onClose} title={`Import syllabus${currentClass ? ` · ${currentClass.name} ${currentClass.section || ''}` : ''}`} maxWidth="max-w-lg">
      <div className="space-y-4">
        <Tabs items={tabs} value={mode} onChange={(m) => { setMode(m); setErr('') }} label="Import method" />

        {mode === 'hpbose' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={`btn !min-h-9 !text-xs ${hpMode === 'catalog' ? '' : 'btn-alt'}`}
                onClick={() => { setHpMode('catalog'); setErr('') }}
                disabled={busy}
              >
                HPBOSE Official
              </button>
              <button
                type="button"
                className={`btn !min-h-9 !text-xs ${hpMode === 'custom' ? '' : 'btn-alt'}`}
                onClick={() => { setHpMode('custom'); setErr('') }}
                disabled={busy}
              >
                Custom URL
              </button>
            </div>

            {hpMode === 'catalog' ? (
              hpLoading ? (
                <p className="py-4 text-center text-sm text-muted">Loading syllabus list from hpbose.org…</p>
              ) : !hpData?.classes?.length ? (
                <div className="space-y-2 rounded-xl border border-[var(--navy-border)] bg-surface-2/50 p-3 text-xs text-muted">
                  <p>Could not load HPBOSE syllabus catalog.</p>
                  <button type="button" className="btn btn-alt !min-h-9 !text-xs" onClick={loadHpbose}>Retry</button>
                </div>
              ) : (
                <div className="space-y-3">
                  <Field id="hp-cls" label="HPBOSE Class (from hpbose.org)">
                    <select
                      id="hp-cls"
                      className="inp"
                      value={hpClass}
                      onChange={(e) => { setHpClass(e.target.value); setHpPicked([]) }}
                      disabled={busy}
                    >
                      {hpData.classes.map((c) => (
                        <option key={c.name} value={c.name}>{c.name} ({c.subjects.length} subjects)</option>
                      ))}
                    </select>
                  </Field>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-ink">Select subjects to import ({hpPicked.length}/{hpSubjects.length})</span>
                      <button
                        type="button"
                        className="font-semibold text-navy underline"
                        disabled={busy}
                        onClick={() => setHpPicked(hpPicked.length === hpSubjects.length ? [] : hpSubjects.map((s) => s.url))}
                      >
                        {hpPicked.length === hpSubjects.length ? 'Clear all' : 'Select all'}
                      </button>
                    </div>
                    <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl border border-[var(--navy-border)] p-2 sm:grid-cols-2">
                      {hpSubjects.map((s) => {
                        const checked = hpPicked.includes(s.url)
                        return (
                          <label
                            key={s.url}
                            className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                              checked ? 'border-navy bg-[var(--navy-soft)] text-navy' : 'border-transparent bg-surface-2/50 text-ink hover:bg-surface-2'
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 shrink-0"
                              checked={checked}
                              disabled={busy}
                              onChange={() => setHpPicked((prev) => (prev.includes(s.url) ? prev.filter((u) => u !== s.url) : [...prev, s.url]))}
                            />
                            <span className="truncate">{s.subject}</span>
                          </label>
                        )
                      })}
                    </div>
                    {hpPicked.length > 15 && (
                      <p className="text-xs text-danger">Please select at most 15 subjects per batch.</p>
                    )}
                  </div>
                </div>
              )
            ) : (
              <div className="space-y-3">
                <Field id="curl" label="Syllabus PDF or webpage URL (HTTPS)">
                  <input
                    id="curl"
                    type="url"
                    className="inp"
                    value={customUrl}
                    onChange={(e) => setCustomUrl(e.target.value)}
                    placeholder="https://hpbose.org/Admin/Upload/Sylla.Math.9.27.06.2024.pdf"
                    disabled={busy}
                  />
                </Field>
                <Field id="csub" label="Subject name (optional)">
                  <input
                    id="csub"
                    className="inp"
                    value={customSub}
                    onChange={(e) => setCustomSub(e.target.value)}
                    placeholder="e.g. Mathematics"
                    disabled={busy}
                  />
                </Field>
              </div>
            )}
          </div>
        )}

        {mode === 'ai' && (
          <div className="space-y-3">
            <p className="rounded-xl border border-[var(--navy-border)] bg-surface-2/50 p-3 text-xs text-muted">
              Upload any syllabus file (<strong className="text-ink">PDF, Word, Excel, PowerPoint, photo/screenshot, TXT/CSV</strong>) or paste raw text — AI automatically detects subjects &amp; chapters and adds them.
            </p>

            <div className="space-y-2">
              <label className="btn btn-alt w-full cursor-pointer">
                {aiFile ? `📄 ${aiFile.name} (${kb(aiFile.size)})` : 'Upload syllabus file or photo'}
                <input
                  type="file"
                  accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                  className="sr-only"
                  onChange={pickAiFile}
                  disabled={busy}
                />
              </label>
              {aiFile && (
                <button type="button" className="text-xs font-semibold text-danger underline" onClick={() => setAiFile(null)} disabled={busy}>
                  Remove selected file
                </button>
              )}
            </div>

            <Field
              id="ai-sub"
              label="Subject hint (optional)"
              hint="Useful if the file only covers one subject and doesn't name it on every heading."
            >
              <input
                id="ai-sub"
                className="inp"
                value={aiSubject}
                onChange={(e) => setAiSubject(e.target.value)}
                placeholder="e.g. Science (leave blank for multi-subject)"
                disabled={busy}
              />
            </Field>

            <Field id="ai-txt" label="Or paste syllabus text (optional)">
              <textarea
                id="ai-txt"
                rows={4}
                className="inp text-xs sm:text-sm"
                value={aiText}
                onChange={(e) => { setAiText(e.target.value); setAiPreview([]) }}
                placeholder="Paste chapters, unit table, or WhatsApp syllabus message here…"
                disabled={busy}
              />
            </Field>

            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={aiAutoAdd}
                onChange={(e) => setAiAutoAdd(e.target.checked)}
                disabled={busy}
              />
              Automatically add extracted chapters to this class
            </label>
          </div>
        )}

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
            <ul className="max-h-36 space-y-1 overflow-y-auto text-muted">
              {(mode === 'ai' ? activeRows : activeRows.slice(0, 6)).map((r, i) => (
                <li key={i} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">• <strong className="text-ink">{r.subject || '?'}</strong>: {r.chapterName || '?'}</span>
                  {mode === 'ai' && (
                    <button
                      type="button"
                      className="shrink-0 font-bold text-danger"
                      aria-label={`Remove ${r.chapterName}`}
                      onClick={() => setAiPreview((list) => list.filter((_, idx) => idx !== i))}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
              {mode !== 'ai' && activeRows.length > 6 && <li>…and {activeRows.length - 6} more</li>}
            </ul>
          </div>
        )}

        {err && <Alert msg={{ err: true, text: err }} />}

        <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:justify-end">
          <button type="button" className="btn btn-alt" onClick={onClose} disabled={busy}>Cancel</button>
          {mode === 'hpbose' ? (
            <button
              type="button"
              className="btn btn-saf"
              disabled={busy || (hpMode === 'catalog' ? (!hpPicked.length || hpPicked.length > 15) : !customUrl.trim())}
              onClick={importFromUrl}
            >
              {busy ? (aiStatus || 'Importing…') : hpMode === 'catalog' ? `Import ${hpPicked.length || ''} subject${hpPicked.length === 1 ? '' : 's'}` : 'Import from URL'}
            </button>
          ) : mode === 'ai' && aiPreview.length === 0 ? (
            <button
              type="button"
              className="btn btn-saf"
              disabled={busy || (!aiFile && !aiText.trim())}
              onClick={runAi}
            >
              {busy ? (aiStatus || 'Analyzing…') : aiAutoAdd ? '✨ Read & Add with AI' : '✨ Preview with AI'}
            </button>
          ) : (
            <button type="button" className="btn btn-saf" disabled={busy || !activeRows.length} onClick={submit}>
              {busy ? 'Importing…' : `Import ${activeRows.length || ''} chapter${activeRows.length === 1 ? '' : 's'}`}
            </button>
          )}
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

  function onImported(r, prefix) {
    const parts = [`${prefix ? `${prefix} · ` : ''}Added ${r.added}`]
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
