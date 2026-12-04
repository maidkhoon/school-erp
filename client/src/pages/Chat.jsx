import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getToken } from '../api'
import { useAuth } from '../App'
import { useI18n } from '../i18n'
import * as C from '../chatCrypto'
import { Alert, Badge, ConfirmModal, EmptyState, Field, Modal, Skeleton } from '../components/ui'
import { IconLock } from '../components/Icons'

// Private chat: teacher + parent + student, end-to-end encrypted in this browser (see chatCrypto.js).
let unlocked = null // { userId, privateKey }
export const lockChat = () => { unlocked = null }

const when = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const pack = (text, re, f, k) => (re || f || k ? JSON.stringify({ v: 1, t: text, ...(re ? { re } : {}), ...(f ? { f } : {}), ...(k ? { k } : {}) }) : text)

export const TAGS = { hw: '📚 Homework', result: '📝 Test / exam', progress: '📈 Progress' }
const autoTag = (text) => {
  const t = text || ''
  if (/\b(home\s?work|hw|assignment|worksheet|project|revision|revise|practice|submit|notebook|copy work)\b|होमवर्क|गृहकार्य/i.test(t)) return 'hw'
  if (/\b(results?|marks?|scores?|scored|grades?|percent(age)?|rank|tests?|exams?|quiz|fa\s?\d?|sa\s?\d?|pt\s?\d?|report card|paper)\b|परीक्षा|रिजल्ट|अंक/i.test(t)) return 'result'
  if (/progress|improv|weak|strong|attention|behaviou?r|focus|concentrat|attendance|performance|discipline|talent|skill|दिक्कत|सुधार/i.test(t)) return 'progress'
  return null
}
const tagOf = (m) => m.k || autoTag(m.text)
const unpack = (plain) => {
  if (plain.startsWith('{"v":1,')) {
    try {
      const j = JSON.parse(plain)
      if (typeof j.t === 'string') return {
        text: j.t,
        re: j.re && typeof j.re.q === 'string' ? { id: Number(j.re.id), n: String(j.re.n || ''), q: j.re.q } : null,
        k: ['hw', 'result', 'progress'].includes(j.k) ? j.k : null,
        f: j.f && Number.isInteger(j.f.id) ? { id: j.f.id, name: String(j.f.name || 'file').slice(0, 120), type: String(j.f.type || ''), size: Number(j.f.size) || 0 } : null,
      }
    } catch { /* plain text */ }
  }
  return { text: plain, re: null, f: null, k: null }
}
const MAX_FILE = 5 * 1024 * 1024
const IMG = /^image\/(png|jpeg|webp|gif)$/
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

async function fetchFile(threadKey, threadId, f) {
  const r = await fetch(`/api/chat/threads/${threadId}/files/${f.id}`, { headers: { Authorization: `Bearer ${getToken()}` } })
  if (!r.ok) throw new Error('File not available')
  return C.decryptFile(threadKey, threadId, Number(r.headers.get('X-Sender-Id')), await r.arrayBuffer())
}

function Attachment({ f, threadKey, threadId }) {
  const [url, setUrl] = useState(null), [err, setErr] = useState(false)
  const image = IMG.test(f.type)
  useEffect(() => {
    if (!image || !threadKey) return
    let u, dead = false
    fetchFile(threadKey, threadId, f).then((b) => { if (!dead) { u = URL.createObjectURL(new Blob([b], { type: f.type })); setUrl(u) } }).catch(() => setErr(true))
    return () => { dead = true; if (u) URL.revokeObjectURL(u) }
  }, [f, image, threadKey, threadId])
  async function save() {
    try {
      const b = await fetchFile(threadKey, threadId, f)
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b], { type: 'application/octet-stream' })); a.download = f.name.replace(/[\\/:*?"<>|]/g, '_'); a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch { setErr(true) }
  }
  if (err) return <p className="mb-1 text-xs">⚠ Attachment could not be opened</p>
  if (image) return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={f.name} className="mb-1.5 max-h-60 rounded-lg" /></a> : <p className="mb-1 text-xs opacity-70">Loading image…</p>
  return (
    <button type="button" onClick={save} className="mb-1.5 flex w-full items-center gap-2 rounded-lg bg-white/25 px-2.5 py-1.5 text-left text-xs underline">
      📎 <span className="min-w-0 flex-1 truncate">{f.name}</span><span>{kb(f.size)}</span>
    </button>
  )
}

function Bubble({ m, mine, name, onReply, jump, threadKey, threadId }) {
  const [dx, setDx] = useState(0), start = useRef(null)
  const down = (e) => { start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: false } }
  const move = (e) => {
    const s0 = start.current; if (!s0) return
    const x = e.touches[0].clientX - s0.x, y = Math.abs(e.touches[0].clientY - s0.y)
    if (!s0.lock && y > 12 && y > Math.abs(x)) { start.current = null; setDx(0); return }
    if (x > 8) { s0.lock = true; setDx(Math.min(x, 90)) }
  }
  const up = () => { if (dx > 60 && m.text != null) { onReply(m); navigator.vibrate?.(10) } start.current = null; setDx(0) }
  const tag = tagOf(m)
  return (
    <div id={`m-${m.id}`} className={`group flex items-center gap-1 rounded-xl transition-colors ${mine ? 'flex-row-reverse' : ''}`} onTouchStart={down} onTouchMove={move} onTouchEnd={up} onTouchCancel={up}>
      <div
        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-xs ${
          mine ? 'rounded-br-sm bg-navy text-white' : 'rounded-bl-sm border border-[var(--navy-border)] bg-surface-2/70 text-ink'
        }`}
        style={{ transform: `translateX(${dx}px)`, transition: dx ? 'none' : 'transform .15s' }}
      >
        {!mine && <p className="mb-0.5 text-xs font-bold text-navy">{name(m.sender_id)}</p>}
        {m.re && (
          <button
            type="button"
            onClick={() => jump(m.re.id)}
            className={`mb-1.5 block w-full rounded-lg border-l-4 px-2.5 py-1 text-left text-xs ${
              mine ? 'border-white/60 bg-white/15' : 'border-navy/50 bg-white/80'
            }`}
          >
            <b>{m.re.n}</b>
            <span className="block truncate opacity-80">{m.re.q}</span>
          </button>
        )}
        {tag && (
          <p className={`mb-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            mine ? 'bg-white/15 text-white' : 'bg-white text-navy'
          }`}>
            {TAGS[tag]}
          </p>
        )}
        {m.f && <Attachment f={m.f} threadKey={threadKey} threadId={threadId} />}
        {(m.text || m.text == null) && <p className="whitespace-pre-wrap break-words">{m.text ?? '⚠ Could not decrypt this message'}</p>}
        <p className="mt-1 text-right text-[10px] opacity-70">{when(m.created_at)}</p>
      </div>
      {m.text != null && (
        <button
          type="button"
          aria-label="Reply"
          title="Reply"
          onClick={() => onReply(m)}
          className="px-1.5 py-1 text-muted opacity-65 hover:text-navy focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
        >
          ↩
        </button>
      )}
    </div>
  )
}

function Setup({ me, keys, onDone }) {
  const [pass, setPass] = useState(''), [again, setAgain] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const first = !keys.hasKeys
  async function submit(e) {
    e.preventDefault(); setErr('')
    if (first && (pass.length < 10 || pass !== again)) return setErr('Use 10+ characters, typed the same twice.')
    setBusy(true)
    try {
      if (first) {
        const id = await C.createIdentity(pass)
        await api('/chat/keys', { method: 'PUT', body: { pub: id.pub, wrapped: id.wrapped, salt: id.salt } })
        unlocked = { userId: me.id, privateKey: id.privateKey }
      } else unlocked = { userId: me.id, privateKey: await C.unlockIdentity(keys, pass) }
      onDone()
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  async function forgot() {
    setConfirmReset(false)
    await api('/chat/keys/reset', { method: 'POST' })
    onDone(true)
  }
  return (
    <div className="mx-auto max-w-md py-4">
      <form onSubmit={submit} className="card space-y-4 p-6" aria-label="Chat passphrase">
        <div className="flex items-center gap-2.5 text-navy">
          <span className="rounded-xl bg-[var(--navy-soft)] p-2.5"><IconLock className="h-5 w-5" /></span>
          <div>
            <h2 className="text-lg font-bold">{first ? 'Set up private chat' : 'Unlock private chat'}</h2>
            <p className="text-xs text-muted">End-to-end encrypted</p>
          </div>
        </div>
        <p className="text-sm text-muted">
          {first
            ? 'Messages are locked with a key that only exists on your devices. Choose a chat passphrase (different from your login password). Nobody, not even the school or FTAS, can recover it.'
            : 'Enter your chat passphrase to read and send messages.'}
        </p>
        <Field id="cp" label="Chat passphrase">
          <input id="cp" type="password" className="inp" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete={first ? 'new-password' : 'current-password'} required />
        </Field>
        {first && (
          <Field id="cp2" label="Type it again">
            <input id="cp2" type="password" className="inp" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
          </Field>
        )}
        {err && <Alert msg={{ err: true, text: err }} />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button className="btn btn-saf" disabled={busy}>{busy ? 'Please wait…' : first ? 'Create passphrase' : 'Unlock'}</button>
          {!first && (
            <button type="button" className="text-sm font-medium text-navy underline" onClick={() => setConfirmReset(true)}>
              Forgot passphrase?
            </button>
          )}
        </div>
      </form>

      <ConfirmModal
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={forgot}
        title="Reset chat keys"
        message="You will NOT be able to read old messages until another person in the chat re-shares the key with you. Nobody can recover your old passphrase."
        confirmLabel="Reset chat keys"
        danger
      />
    </div>
  )
}

function Thread({ id, me, onBack }) {
  const { lang } = useI18n()
  const [info, setInfo] = useState(null), [msgs, setMsgs] = useState([]), [text, setText] = useState(''), [err, setErr] = useState(''), [replyTo, setReplyTo] = useState(null), [file, setFile] = useState(null), [busy, setBusy] = useState(false)
  const [tag, setTag] = useState(me.role === 'student' ? 'none' : 'auto'), [filter, setFilter] = useState('all')
  const [codes, setCodes] = useState({})
  const [reshareTarget, setReshareTarget] = useState(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiFocus, setAiFocus] = useState('summary')
  const [aiLang, setAiLang] = useState(lang)
  const [aiDocs, setAiDocs] = useState(true)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiStatus, setAiStatus] = useState('')
  const [aiOut, setAiOut] = useState(null)
  const [aiErr, setAiErr] = useState('')
  const key = useRef(null), last = useRef(0), end = useRef(null)
  const name = (uid) => info?.members.find((m) => m.id === uid)?.name || 'Someone'

  const loadInfo = useCallback(async () => {
    const d = await api(`/chat/threads/${id}`)
    const mine = d.members.find((m) => m.id === me.id)
    key.current = mine.wrapped_key ? await C.unwrapThreadKey(mine.wrapped_key, unlocked.privateKey) : null
    const c = {}; for (const m of d.members) if (m.pub) c[m.id] = (await C.fingerprint(m.pub)).short
    setCodes(c); setInfo(d)
  }, [id, me.id])

  useEffect(() => { key.current = null; last.current = 0; setMsgs([]); loadInfo().catch((x) => setErr(x.message)) }, [loadInfo])

  useEffect(() => {
    if (!info) return
    let stop = false
    const pull = async () => {
      if (!key.current) return
      try {
        const rows = await api(`/chat/threads/${id}/messages${last.current ? `?after=${last.current}` : ''}`)
        if (!rows.length || stop) return
        const out = await Promise.all(rows.map(async (m) => {
          try { return { ...m, ...unpack(await C.decryptMessage(key.current, id, m.sender_id, m)) } } catch { return { ...m, text: null, re: null, f: null, k: null } }
        }))
        if (stop) return
        last.current = rows[rows.length - 1].id
        setMsgs((old) => [...old, ...out])
      } catch { /* retry on next poll */ }
    }
    pull(); const t = setInterval(pull, 4000)
    return () => { stop = true; clearInterval(t) }
  }, [info, id])

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs.length])

  async function send(e) {
    e.preventDefault()
    const t = text.trim(); if ((!t && !file) || !key.current || busy) return
    setErr(''); setBusy(true)
    try {
      let f = null
      if (file) {
        const enc = await C.encryptFile(key.current, id, me.id, new Uint8Array(await file.arrayBuffer()))
        const r = await fetch(`/api/chat/threads/${id}/files`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${getToken()}` }, body: enc })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || 'Upload failed')
        f = { id: d.id, name: file.name, type: file.type, size: file.size }
      }
      const re = replyTo && { id: replyTo.id, n: replyTo.sender_id === me.id ? 'You' : name(replyTo.sender_id), q: (replyTo.text || (replyTo.f ? `📎 ${replyTo.f.name}` : '')).slice(0, 120) }
      await api(`/chat/threads/${id}/messages`, { method: 'POST', body: await C.encryptMessage(key.current, id, me.id, pack(t, re, f, tag === 'auto' ? autoTag(t) : tag === 'none' ? null : tag)) })
      setText(''); setReplyTo(null); setFile(null); setTag('auto')
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  function pick(e) {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    if (f.size > MAX_FILE) return setErr('File is too big (max 5 MB).')
    if (!f.size) return setErr('That file is empty.')
    setErr(''); setFile(f)
  }

  async function confirmReshare() {
    if (!reshareTarget) return
    const m = reshareTarget
    setReshareTarget(null)
    try {
      await api(`/chat/threads/${id}/members/${m.id}/key`, { method: 'PUT', body: { wrapped: await C.wrapFor(key.current, m.pub), fp: (await C.fingerprint(m.pub)).full } })
      loadInfo()
    } catch (x) { setErr(x.message) }
  }

  const counts = { hw: 0, result: 0, progress: 0, files: 0 }
  for (const m of msgs) { const g = tagOf(m); if (g) counts[g]++; if (m.f) counts.files++ }
  const shown = filter === 'all' ? msgs : filter === 'files' ? msgs.filter((m) => m.f) : msgs.filter((m) => tagOf(m) === filter)
  function downloadRecord() {
    const lines = shown.map((m) => `[${when(m.created_at)}] ${m.sender_id === me.id ? 'You' : name(m.sender_id)}${tagOf(m) ? ` (${TAGS[tagOf(m)].replace(/^\S+\s/, '')})` : ''}: ${m.text || ''}${m.f ? ` [file: ${m.f.name}]` : ''}`)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([`Progress record: ${info.student.name} (${info.student.class_name || ''} ${info.student.section || ''})\n\n${lines.join('\n')}\n`], { type: 'text/plain' }))
    a.download = `progress-${info.student.name.replace(/[^a-z0-9]+/gi, '-')}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  const jump = (mid) => { const el = document.getElementById(`m-${mid}`); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('bg-amber-100'); setTimeout(() => el.classList.remove('bg-amber-100'), 1200) } }

  async function runAi() {
    const relevant = shown.filter((m) => (typeof m.text === 'string' && m.text.trim()) || (aiDocs && m.f))
    if (!relevant.length) return setAiErr('No readable messages or documents in this view to analyze.')
    setAiBusy(true); setAiErr(''); setAiOut(null); setAiStatus('')
    try {
      const docIds = aiDocs
        ? new Set(relevant.filter((m) => m.f).slice(-5).map((m) => m.id))
        : new Set()
      let docDone = 0
      const payload = []
      for (const m of relevant) {
        let fileText = ''
        if (docIds.has(m.id) && m.f && key.current) {
          docDone++
          setAiStatus(`Reading ${m.f.name} (${docDone}/${docIds.size})…`)
          try {
            const buf = await fetchFile(key.current, id, m.f)
            const lower = (m.f.name || '').toLowerCase()
            if (m.f.type?.startsWith('text/') || /\.(txt|csv|md|json|log)$/.test(lower)) {
              fileText = new TextDecoder().decode(buf).slice(0, 6000)
            } else {
              const r = await fetch(`/api/chat/threads/${id}/extract-doc`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/octet-stream',
                  Authorization: `Bearer ${getToken()}`,
                  'X-File-Name': encodeURIComponent(m.f.name || 'file'),
                  'X-File-Type': m.f.type || '',
                },
                body: buf,
              })
              const ext = await r.json().catch(() => ({}))
              if (ext.text) fileText = ext.text.slice(0, 6000)
            }
          } catch { /* skip unreadable attachment */ }
        }
        if ((typeof m.text === 'string' && m.text.trim()) || fileText) {
          payload.push({
            sender: m.sender_id === me.id ? `${me.name} (${me.role})` : name(m.sender_id),
            tag: tagOf(m) ? TAGS[tagOf(m)].replace(/^\S+\s/, '') : '',
            time: when(m.created_at),
            text: m.text || '',
            ...(fileText ? { fileName: m.f.name, fileText } : {}),
          })
        }
      }
      if (!payload.length) return setAiErr('Could not extract readable text from the messages or attachments.')
      setAiStatus('Analyzing with NVIDIA AI…')
      setAiOut(await api(`/chat/threads/${id}/analyze`, { method: 'POST', body: { messages: payload, lang: aiLang, focus: aiFocus } }))
    } catch (x) {
      setAiErr(x.message)
    } finally {
      setAiBusy(false); setAiStatus('')
    }
  }

  if (!info) return err ? <Alert msg={{ err: true, text: err }} /> : <Skeleton rows={5} />
  const lost = info.members.filter((m) => !m.has_key)
  return (
    <div className="card flex h-[calc(100dvh-9rem-env(safe-area-inset-bottom))] min-h-[22rem] flex-col p-3 sm:p-4 md:h-[calc(100dvh-5.5rem)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--navy-border)] pb-2.5 sm:pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-alt !min-h-9 shrink-0 !px-2.5 !text-xs md:hidden" onClick={onBack}>← Back</button>
            <h3 className="truncate font-bold text-navy">{info.student.name}</h3>
            <span className="shrink-0 text-xs text-muted">{info.student.class_name} {info.student.section}</span>
          </div>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted">
            <IconLock className="h-3.5 w-3.5 shrink-0 text-forest" />
            <span className="truncate">End-to-end encrypted · {info.members.map((m) => m.name).join(', ')}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {me.role !== 'student' && key.current && (
            <button
              type="button"
              className="btn btn-alt !min-h-9 !px-3 !text-xs"
              onClick={() => { setAiErr(''); setAiOpen(true) }}
            >
              ✨ AI Analyze
            </button>
          )}
          <details className="text-xs text-muted">
            <summary className="cursor-pointer font-medium text-navy">Security codes</summary>
            <ul className="mt-1.5 space-y-0.5 rounded-lg bg-surface-2 p-2">
              {info.members.map((m) => <li key={m.id}>{m.name}: <code className="font-mono">{codes[m.id] || 'no keys'}</code></li>)}
            </ul>
            <p className="mt-1 max-w-xs">Compare these with the other person by phone to verify encryption keys.</p>
          </details>
        </div>
      </div>

      {!key.current && (
        <Alert className="mt-3" msg={{ err: true, text: 'You do not have the key for this chat (your chat keys were reset). Ask another member to open this chat and re-share it with you.' }} />
      )}
      {key.current && lost.map((m) => (
        <div key={m.id} className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-warn">
          {m.name} has no key for this chat.{' '}
          {m.pub ? (
            <button type="button" className="font-semibold underline" onClick={() => setReshareTarget(m)}>
              Check code &amp; re-share
            </button>
          ) : 'They need to open Chat and set a new passphrase first.'}
        </div>
      ))}

      {me.role !== 'student' && (
        <div className="no-scrollbar mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs" role="group" aria-label="Filter messages">
          {[['all', 'All', msgs.length], ['hw', TAGS.hw, counts.hw], ['result', TAGS.result, counts.result], ['progress', TAGS.progress, counts.progress], ['files', '📎 Files', counts.files]].map(([v, label, n]) => (
            <button
              key={v}
              type="button"
              aria-pressed={filter === v}
              onClick={() => setFilter(v)}
              className={`shrink-0 rounded-full px-3 py-1 font-medium transition ${
                filter === v ? 'bg-navy text-white' : 'bg-surface-2 text-ink hover:bg-[var(--navy-soft)]'
              }`}
            >
              {label} {n}
            </button>
          ))}
          {filter !== 'all' && shown.length > 0 && (
            <button type="button" className="ml-auto shrink-0 font-semibold text-navy underline" onClick={downloadRecord}>Download record</button>
          )}
        </div>
      )}

      <div className="my-3 flex-1 space-y-2.5 overflow-y-auto pr-1" aria-live="polite">
        {shown.map((m) => (
          <Bubble
            key={m.id}
            m={m}
            mine={m.sender_id === me.id}
            name={name}
            onReply={(x) => { setReplyTo(x); document.getElementById('msg')?.focus() }}
            jump={jump}
            threadKey={key.current}
            threadId={id}
          />
        ))}
        {key.current && !shown.length && (
          <p className="py-6 text-center text-sm text-muted">
            {msgs.length ? 'Nothing in this filter yet.' : 'No messages yet. Say hello.'}
          </p>
        )}
        <div ref={end} />
      </div>

      {err && <Alert className="mb-2" msg={{ err: true, text: err }} />}
      {replyTo && (
        <div className="flex items-center gap-2 rounded-t-xl border-l-4 border-navy bg-[var(--navy-soft)] px-3 py-1.5 text-xs">
          <p className="min-w-0 flex-1">
            <b>Replying to {replyTo.sender_id === me.id ? 'yourself' : name(replyTo.sender_id)}</b>
            <span className="block truncate text-muted">{replyTo.text || (replyTo.f ? `📎 ${replyTo.f.name}` : '')}</span>
          </p>
          <button type="button" aria-label="Cancel reply" className="px-1.5 text-base font-bold" onClick={() => setReplyTo(null)}>×</button>
        </div>
      )}
      {file && (
        <p className="mb-1.5 flex items-center gap-2 rounded-lg bg-[var(--navy-soft)] px-3 py-1.5 text-xs">
          📎 <span className="min-w-0 flex-1 truncate">{file.name} ({kb(file.size)})</span>
          <button type="button" aria-label="Remove attachment" className="px-1.5 text-base font-bold" onClick={() => setFile(null)}>×</button>
        </p>
      )}

      <form onSubmit={send} className="space-y-1.5 sm:flex sm:items-center sm:gap-2 sm:space-y-0">
        {me.role !== 'student' && (
          <div className="flex items-center gap-2 sm:contents">
            <select aria-label="Message type" title="Message type (Auto guesses from the words)" className="inp !min-h-9 w-auto shrink-0 px-2.5 text-xs sm:!min-h-11 sm:text-sm" value={tag} onChange={(e) => setTag(e.target.value)} disabled={!key.current}>
              <option value="auto">Tag: Auto</option>
              <option value="hw">Homework</option>
              <option value="result">Test/exam</option>
              <option value="progress">Progress</option>
              <option value="none">General</option>
            </select>
          </div>
        )}
        <div className="flex items-center gap-1.5 sm:flex-1 sm:gap-2">
          <label htmlFor="msg" className="sr-only">Message</label>
          <label
            className={`btn btn-alt shrink-0 cursor-pointer !px-3 ${key.current ? '' : 'pointer-events-none opacity-50'}`}
            title="Attach a photo or document (max 5 MB)"
            aria-label="Attach file"
          >
            📎
            <input type="file" className="sr-only" onChange={pick} accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv" disabled={!key.current} />
          </label>
          <input id="msg" className="inp min-w-0 flex-1" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="Write a message…" disabled={!key.current} autoComplete="off" />
          <button className="btn btn-saf shrink-0 !px-3.5 sm:!px-4" disabled={!key.current || busy || (!text.trim() && !file)}>{busy ? '…' : 'Send'}</button>
        </div>
      </form>

      <ConfirmModal
        open={!!reshareTarget}
        onClose={() => setReshareTarget(null)}
        onConfirm={confirmReshare}
        title={`Re-share chat key with ${reshareTarget?.name}`}
        message={reshareTarget ? `Their new security code is: ${codes[reshareTarget.id]}. Only continue if ${reshareTarget.name} reads you the same code.` : ''}
        confirmLabel="Re-share key"
      />

      {me.role !== 'student' && (
        <Modal open={aiOpen} onClose={() => setAiOpen(false)} title="AI Progress Analysis (NVIDIA)" maxWidth="max-w-lg">
          <div className="space-y-4">
            <p className="rounded-xl bg-surface-2 p-3 text-xs text-muted">
              <strong className="text-ink">Privacy:</strong> Your chat stays end-to-end encrypted. Only the currently visible messages ({shown.filter((m) => m.text).length}) and selected attachments ({shown.filter((m) => m.f).length}) are sent once to NVIDIA AI when you click Analyze — nothing is saved on the server.
            </p>
            <label className="flex items-center gap-2 text-sm font-medium text-ink">
              <input type="checkbox" checked={aiDocs} onChange={(e) => setAiDocs(e.target.checked)} />
              Include attached documents &amp; images (PDF, Word, Excel, CSV, photos — latest 5)
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="ai-focus" label="Analysis focus">
                <select id="ai-focus" className="inp" value={aiFocus} onChange={(e) => setAiFocus(e.target.value)}>
                  <option value="summary">Overall progress summary</option>
                  <option value="homework">Homework &amp; pending tasks</option>
                  <option value="progress">Test / exam performance</option>
                  {me.role === 'teacher' && <option value="reply">Suggest polite reply</option>}
                </select>
              </Field>
              <Field id="ai-lang" label="Output language">
                <select id="ai-lang" className="inp" value={aiLang} onChange={(e) => setAiLang(e.target.value)}>
                  <option value="en">English</option>
                  <option value="hi">हिंदी (Hindi)</option>
                </select>
              </Field>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-saf" disabled={aiBusy} onClick={runAi}>
                {aiBusy ? (aiStatus || 'Analyzing…') : 'Analyze conversation'}
              </button>
              {aiOut?.summary && (
                <button
                  type="button"
                  className="btn btn-alt"
                  onClick={() => navigator.clipboard?.writeText(aiOut.summary)}
                >
                  Copy
                </button>
              )}
            </div>

            {aiErr && <Alert msg={{ err: true, text: aiErr }} />}
            {aiOut?.summary && (
              <div className="max-h-72 overflow-y-auto rounded-xl border border-[var(--navy-border)] bg-surface-2/60 p-3.5 text-sm whitespace-pre-wrap text-ink">
                {aiOut.summary}
                <p className="mt-2 text-[11px] text-muted">Model: {aiOut.model}</p>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}

function NewChat({ me, onOpen }) {
  const [list, setList] = useState(null), [msg, setMsg] = useState(''), [pick, setPick] = useState({}), [busy, setBusy] = useState(false)
  useEffect(() => { api('/chat/candidates').then(setList).catch((x) => setMsg(x.message)) }, [])
  async function start(s) {
    setBusy(true); setMsg('')
    try {
      const d = await api(`/chat/candidates/${s.id}`)
      const parent = d.parents.find((p) => p.id === (pick[s.id] || s.parents[0]?.id))
      if (!parent?.pub || !d.studentLogin?.pub) throw new Error('Parent and student must both open Chat once and set a chat passphrase first.')
      const key = await C.newThreadKey()
      const wraps = { [me.id]: await C.wrapFor(key, d.me.pub), [parent.id]: await C.wrapFor(key, parent.pub), [d.studentLogin.id]: await C.wrapFor(key, d.studentLogin.pub) }
      const r = await api('/chat/threads', { method: 'POST', body: { studentId: s.id, parentId: parent.id, wraps } })
      onOpen(r.id)
    } catch (x) { setMsg(x.message) } finally { setBusy(false) }
  }
  if (!list) return <p className="text-sm text-muted">{msg || 'Loading…'}</p>
  return (
    <div className="space-y-2">
      {msg && <Alert msg={{ err: true, text: msg }} />}
      {list.map((s) => {
        const why = !s.parents.length ? 'No parent login' : !s.student_login ? 'No student login' : (!s.student_login.has_keys || !s.parents.some((p) => p.has_keys)) ? 'Waiting for parent/student to set up chat' : null
        return (
          <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--navy-border)] bg-white p-2.5 text-sm">
            <span className="flex-1 font-medium">{s.name} <span className="text-xs text-muted">{s.class_name} {s.section}</span></span>
            {s.thread_id ? <button type="button" className="btn btn-alt !min-h-9 !text-xs" onClick={() => onOpen(s.thread_id)}>Open</button> : (
              <>
                {s.parents.length > 1 && <select className="inp w-auto" aria-label={`Parent for ${s.name}`} value={pick[s.id] || s.parents[0].id} onChange={(e) => setPick({ ...pick, [s.id]: Number(e.target.value) })}>{s.parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
                {why ? <span className="text-xs text-muted">{why}</span> : <button type="button" className="btn btn-saf !min-h-9 !text-xs" disabled={busy} onClick={() => start(s)}>Start chat</button>}
              </>
            )}
          </div>
        )
      })}
      {!list.length && <p className="text-sm text-muted">No students in your classes yet.</p>}
    </div>
  )
}

export default function Chat() {
  const { user } = useAuth()
  const [keys, setKeys] = useState(null), [ok, setOk] = useState(unlocked?.userId === user.id)
  const [threads, setThreads] = useState([]), [open, setOpen] = useState(null), [adding, setAdding] = useState(false), [err, setErr] = useState('')

  const loadKeys = useCallback(() => api('/chat/keys/me').then(setKeys).catch((x) => setErr(x.message)), [])
  useEffect(() => { loadKeys() }, [loadKeys])
  const loadThreads = useCallback(() => api('/chat/threads').then(setThreads).catch(() => {}), [])
  useEffect(() => { if (!ok) return; loadThreads(); const t = setInterval(loadThreads, 15000); return () => clearInterval(t) }, [ok, loadThreads])

  if (!globalThis.crypto?.subtle) return <Alert msg={{ err: true, text: 'Private chat needs a secure connection (HTTPS). Open the site using its https address.' }} />
  if (err) return <Alert msg={{ err: true, text: err }} />
  if (!keys) return <Skeleton rows={4} />
  if (!ok) return <Setup me={user} keys={keys} onDone={(reset) => { loadKeys(); if (!reset) setOk(true) }} />

  const who = (t) => user.role === 'teacher' ? `${t.parent_name} · ${t.student_login_name}` : `Teacher ${t.teacher_name}`
  return (
    <div className="grid gap-4 md:grid-cols-[19rem_1fr]">
      <aside className={`card p-3.5 ${open ? 'hidden md:block' : ''}`}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-navy">Chats</h2>
          {user.role === 'teacher' && (
            <button type="button" className="btn btn-alt !min-h-9 !px-3 !text-xs" onClick={() => setAdding(!adding)}>
              {adding ? 'Close' : 'New chat'}
            </button>
          )}
        </div>
        {adding && <div className="mb-3"><NewChat me={user} onOpen={(id) => { setAdding(false); setOpen(id); loadThreads() }} /></div>}
        <ul className="space-y-1.5">
          {threads.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className={`w-full rounded-xl px-3.5 py-2.5 text-left text-sm transition ${
                  open === t.id ? 'bg-navy text-white' : 'bg-surface-2/60 text-ink hover:bg-[var(--navy-soft)]'
                }`}
                onClick={() => setOpen(t.id)}
              >
                <div className="flex items-center justify-between gap-2">
                  <b className="truncate">{t.student_name}</b>
                  <span className="shrink-0 text-xs opacity-75">{t.class_name} {t.section}</span>
                </div>
                <span className="mt-0.5 block truncate text-xs opacity-75">
                  {who(t)}{t.last_at ? ` · ${when(t.last_at)}` : ''}{t.has_key ? '' : ' · key needed'}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!threads.length && (
          <p className="py-4 text-center text-sm text-muted">
            {user.role === 'teacher' ? 'No chats yet. Tap "New chat".' : 'No chats yet. A teacher will start one about your progress.'}
          </p>
        )}
      </aside>

      <section className={open ? '' : 'hidden md:block'}>
        {open ? <Thread key={open} id={open} me={user} onBack={() => setOpen(null)} /> : (
          <EmptyState title="Select a chat" body="End-to-end encrypted: only the teacher, parent, and student in a chat can read it." />
        )}
      </section>
    </div>
  )
}
