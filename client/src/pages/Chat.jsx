import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getToken } from '../api'
import { useAuth } from '../App'
import * as C from '../chatCrypto'

// Private chat: teacher + parent + student, end-to-end encrypted in this browser (see chatCrypto.js).
// The unlocked private key lives only in this variable (memory): a page reload asks for the chat passphrase again.
let unlocked = null // { userId, privateKey }
export const lockChat = () => { unlocked = null }

const when = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// Replies and attachments are sent as encrypted JSON {v:1,t:text,re:{id,n,q},f:{id,name,type,size}} so the server never sees
// what was quoted or what the file is called. Plain messages stay plain text.
const pack = (text, re, f, k) => (re || f || k ? JSON.stringify({ v: 1, t: text, ...(re ? { re } : {}), ...(f ? { f } : {}), ...(k ? { k } : {}) }) : text)

// Progress record: study/progress messages are tagged and filtered in the browser (the server cannot read them).
// The sender can pick a tag (stored inside the encrypted message); "Auto" guesses it from the words used. Untagged messages are guessed on display.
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
    } catch { /* plain text that merely looks like JSON */ }
  }
  return { text: plain, re: null, f: null, k: null }
}
const MAX_FILE = 5 * 1024 * 1024
const IMG = /^image\/(png|jpeg|webp|gif)$/ // only these are shown inline; everything else is a download
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

// Downloads + decrypts an attachment in the browser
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
  if (image) return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={f.name} className="mb-1 max-h-60 rounded" /></a> : <p className="mb-1 text-xs opacity-70">Loading image…</p>
  return <button type="button" onClick={save} className="mb-1 flex w-full items-center gap-2 rounded bg-white/30 px-2 py-1 text-left text-xs underline">📎 <span className="min-w-0 flex-1 truncate">{f.name}</span><span>{kb(f.size)}</span></button>
}

// Swipe a bubble to the right (touch) to reply; the ↩ button does the same with a mouse.
function Bubble({ m, mine, name, onReply, jump, threadKey, threadId }) {
  const [dx, setDx] = useState(0), start = useRef(null)
  const down = (e) => { start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: false } }
  const move = (e) => {
    const s0 = start.current; if (!s0) return
    const x = e.touches[0].clientX - s0.x, y = Math.abs(e.touches[0].clientY - s0.y)
    if (!s0.lock && y > 12 && y > Math.abs(x)) { start.current = null; setDx(0); return } // scrolling, not swiping
    if (x > 8) { s0.lock = true; setDx(Math.min(x, 90)) }
  }
  const up = () => { if (dx > 60 && m.text != null) { onReply(m); navigator.vibrate?.(10) } start.current = null; setDx(0) }
  return (
    <div id={`m-${m.id}`} className={`group flex items-center gap-1 rounded ${mine ? 'flex-row-reverse' : ''}`} onTouchStart={down} onTouchMove={move} onTouchEnd={up} onTouchCancel={up}>
      <div className={`max-w-[85%] rounded-xl px-3 py-1.5 text-sm ${mine ? 'bg-navy text-white' : 'bg-navy/10'}`} style={{ transform: `translateX(${dx}px)`, transition: dx ? 'none' : 'transform .15s' }}>
        {!mine && <p className="text-xs font-semibold">{name(m.sender_id)}</p>}
        {m.re && <button type="button" onClick={() => jump(m.re.id)} className={`mb-1 block w-full rounded border-l-4 px-2 py-0.5 text-left text-xs ${mine ? 'border-white/60 bg-white/15' : 'border-navy/50 bg-white/60'}`}><b>{m.re.n}</b><span className="block truncate opacity-80">{m.re.q}</span></button>}
        {tagOf(m) && <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-80">{TAGS[tagOf(m)]}</p>}
        {m.f && <Attachment f={m.f} threadKey={threadKey} threadId={threadId} />}
        {(m.text || m.text == null) && <p className="whitespace-pre-wrap break-words">{m.text ?? '⚠ Could not decrypt this message'}</p>}
        <p className="text-right text-[10px] opacity-70">{when(m.created_at)}</p>
      </div>
      {m.text != null && <button type="button" aria-label="Reply" title="Reply" onClick={() => onReply(m)} className="px-1 text-navy/50 opacity-0 hover:text-navy focus:opacity-100 group-hover:opacity-100">↩</button>}
    </div>
  )
}

function Setup({ me, keys, onDone }) {
  const [pass, setPass] = useState(''), [again, setAgain] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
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
    if (!confirm('Reset chat keys? You will NOT be able to read old messages until another person in the chat re-shares the key with you. Nobody can recover your passphrase.')) return
    await api('/chat/keys/reset', { method: 'POST' }); onDone(true)
  }
  return (
    <form onSubmit={submit} className="card mx-auto max-w-md space-y-3" aria-label="Chat passphrase">
      <h2 className="font-serif text-lg text-navy">{first ? 'Set up private chat' : 'Unlock private chat'}</h2>
      <p className="text-sm text-navy/70">{first
        ? 'Messages are locked with a key that only exists on your devices. Choose a chat passphrase (different from your login password). Nobody, not even the school or the software owner, can recover it or read your chats.'
        : 'Enter your chat passphrase to read your messages.'}</p>
      <div><label htmlFor="cp" className="text-sm font-semibold">Chat passphrase</label><input id="cp" type="password" className="inp mt-1" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete={first ? 'new-password' : 'current-password'} required /></div>
      {first && <div><label htmlFor="cp2" className="text-sm font-semibold">Type it again</label><input id="cp2" type="password" className="inp mt-1" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></div>}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <div className="flex flex-wrap items-center gap-3"><button className="btn btn-saf" disabled={busy}>{busy ? 'Please wait…' : first ? 'Create' : 'Unlock'}</button>
        {!first && <button type="button" className="text-sm underline" onClick={forgot}>Forgot passphrase?</button>}</div>
    </form>
  )
}

function Thread({ id, me, onBack }) {
  const [info, setInfo] = useState(null), [msgs, setMsgs] = useState([]), [text, setText] = useState(''), [err, setErr] = useState(''), [replyTo, setReplyTo] = useState(null), [file, setFile] = useState(null), [busy, setBusy] = useState(false)
  const [tag, setTag] = useState(me.role === 'student' ? 'none' : 'auto'), [filter, setFilter] = useState('all')
  const [codes, setCodes] = useState({}) // userId -> short fingerprint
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
      } catch { /* transient: next poll retries */ }
    }
    pull(); const t = setInterval(pull, 4000)
    return () => { stop = true; clearInterval(t) }
  }, [info, id])

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs.length])

  // the poll picks the new message up (and shows it for everyone the same way)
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

  // Another member lost their key (reset). Re-share only after checking their security code with them.
  async function reshare(m) {
    const code = codes[m.id]
    if (!confirm(`${m.name} set up new chat keys.\n\nTheir new security code is:\n${code}\n\nOnly continue if ${m.name} reads you the same code (call or meet them). If you are not sure, press Cancel.`)) return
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

  if (!info) return <p className="card text-sm">{err || 'Loading…'}</p>
  const lost = info.members.filter((m) => !m.has_key)
  return (
    <div className="card flex h-[70vh] flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy/10 pb-2">
        <div><button className="mr-2 underline md:hidden" onClick={onBack}>← Back</button><b>{info.student.name}</b> <span className="text-sm text-navy/60">{info.student.class_name} {info.student.section}</span>
          <p className="text-xs text-navy/60">🔒 End-to-end encrypted · {info.members.map((m) => m.name).join(', ')}</p></div>
        <details className="text-xs text-navy/70"><summary className="cursor-pointer">Security codes</summary>
          <ul className="mt-1">{info.members.map((m) => <li key={m.id}>{m.name}: <code>{codes[m.id] || 'no keys'}</code></li>)}</ul>
          <p className="max-w-xs">Compare these with the other person by phone to be sure nobody swapped a key.</p></details>
      </div>
      {!key.current && <p className="mt-2 rounded bg-amber-50 p-2 text-sm">You do not have the key for this chat (your chat keys were reset). Ask another member to open this chat and re-share it with you.</p>}
      {key.current && lost.map((m) => (
        <p key={m.id} className="mt-2 rounded bg-amber-50 p-2 text-sm">{m.name} has no key for this chat. {m.pub
          ? <>They set up new keys. <button className="underline" onClick={() => reshare(m)}>Check code &amp; re-share</button></>
          : 'They need to open Chat and set a new passphrase first.'}</p>
      ))}
      {me.role !== 'student' && <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Filter messages">
        {[['all', 'All', msgs.length], ['hw', TAGS.hw, counts.hw], ['result', TAGS.result, counts.result], ['progress', TAGS.progress, counts.progress], ['files', '📎 Files', counts.files]].map(([v, label, n]) => (
          <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)} className={`rounded-full px-2.5 py-1 ${filter === v ? 'bg-navy text-white' : 'bg-navy/10'}`}>{label} {n}</button>
        ))}
        {filter !== 'all' && shown.length > 0 && <button type="button" className="ml-auto underline" onClick={downloadRecord}>Download record</button>}
      </div>}
      <div className="my-2 flex-1 space-y-2 overflow-y-auto" aria-live="polite">
        {shown.map((m) => <Bubble key={m.id} m={m} mine={m.sender_id === me.id} name={name} onReply={(x) => { setReplyTo(x); document.getElementById('msg')?.focus() }} jump={jump} threadKey={key.current} threadId={id} />)}
        {key.current && !shown.length && <p className="text-sm text-navy/60">{msgs.length ? 'Nothing in this filter yet.' : 'No messages yet. Say hello.'}</p>}
        <div ref={end} />
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {replyTo && <div className="flex items-center gap-2 rounded-t-xl border-l-4 border-navy/50 bg-navy/5 px-3 py-1 text-xs"><p className="min-w-0 flex-1"><b>Replying to {replyTo.sender_id === me.id ? 'yourself' : name(replyTo.sender_id)}</b><span className="block truncate opacity-80">{replyTo.text || (replyTo.f ? `📎 ${replyTo.f.name}` : '')}</span></p><button type="button" aria-label="Cancel reply" className="px-1 text-base" onClick={() => setReplyTo(null)}>×</button></div>}
      {file && <p className="flex items-center gap-2 rounded bg-navy/5 px-3 py-1 text-xs">📎 <span className="min-w-0 flex-1 truncate">{file.name} ({kb(file.size)})</span><button type="button" aria-label="Remove attachment" className="px-1 text-base" onClick={() => setFile(null)}>×</button></p>}
      <form onSubmit={send} className="flex gap-2">
        <label htmlFor="msg" className="sr-only">Message</label>
        <label className={`btn btn-alt cursor-pointer ${key.current ? '' : 'pointer-events-none opacity-50'}`} title="Attach a photo or document (max 5 MB)" aria-label="Attach file">📎<input type="file" className="sr-only" onChange={pick} accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv" disabled={!key.current} /></label>
        {me.role !== 'student' && <select aria-label="Message type" title="Message type (Auto guesses from the words)" className="inp w-auto px-1" value={tag} onChange={(e) => setTag(e.target.value)} disabled={!key.current}><option value="auto">Auto</option><option value="hw">Homework</option><option value="result">Test/exam</option><option value="progress">Progress</option><option value="none">General</option></select>}
        <input id="msg" className="inp flex-1" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="Write a message…" disabled={!key.current} autoComplete="off" />
        <button className="btn btn-saf" disabled={!key.current || busy || (!text.trim() && !file)}>{busy ? '…' : 'Send'}</button>
      </form>
    </div>
  )
}

// Teacher: pick one of the students they teach and start the 3-person chat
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
  if (!list) return <p className="text-sm">{msg || 'Loading…'}</p>
  return (
    <div className="space-y-2">
      {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
      {list.map((s) => {
        const why = !s.parents.length ? 'No parent login' : !s.student_login ? 'No student login' : (!s.student_login.has_keys || !s.parents.some((p) => p.has_keys)) ? 'Waiting for parent/student to set up chat' : null
        return (
          <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-navy/15 p-2 text-sm">
            <span className="flex-1">{s.name} <span className="text-navy/60">{s.class_name} {s.section}</span></span>
            {s.thread_id ? <button className="btn btn-alt" onClick={() => onOpen(s.thread_id)}>Open</button> : (<>
              {s.parents.length > 1 && <select className="inp w-auto" aria-label={`Parent for ${s.name}`} value={pick[s.id] || s.parents[0].id} onChange={(e) => setPick({ ...pick, [s.id]: Number(e.target.value) })}>{s.parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
              {why ? <span className="text-xs text-navy/60">{why}</span> : <button className="btn btn-saf" disabled={busy} onClick={() => start(s)}>Start chat</button>}</>)}
          </div>
        )
      })}
      {!list.length && <p className="text-sm text-navy/70">No students in your classes yet.</p>}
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

  if (!globalThis.crypto?.subtle) return <p className="card text-sm text-red-700" role="alert">Private chat needs a secure connection (https). Open the site using its https address.</p>
  if (err) return <p className="card text-sm text-red-700" role="alert">{err}</p>
  if (!keys) return <p className="card text-sm">Loading…</p>
  if (!ok) return <Setup me={user} keys={keys} onDone={(reset) => { loadKeys(); if (!reset) setOk(true) }} />

  const who = (t) => user.role === 'teacher' ? `${t.parent_name} · ${t.student_login_name}` : `Teacher ${t.teacher_name}`
  return (
    <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
      <aside className={open ? 'hidden md:block' : ''}>
        <div className="mb-2 flex items-center justify-between"><h2 className="font-serif text-lg text-navy">Chats</h2>
          {user.role === 'teacher' && <button className="btn btn-alt" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'New chat'}</button>}</div>
        {adding && <div className="mb-3"><NewChat me={user} onOpen={(id) => { setAdding(false); setOpen(id); loadThreads() }} /></div>}
        <ul className="space-y-1">{threads.map((t) => (
          <li key={t.id}><button className={`w-full rounded-xl px-3 py-2 text-left text-sm ${open === t.id ? 'bg-navy text-white' : 'bg-navy/5 hover:bg-navy/10'}`} onClick={() => setOpen(t.id)}>
            <b>{t.student_name}</b> <span className="opacity-70">{t.class_name} {t.section}</span>
            <span className="block text-xs opacity-70">{who(t)}{t.last_at ? ` · ${when(t.last_at)}` : ''}{t.has_key ? '' : ' · key needed'}</span></button></li>
        ))}</ul>
        {!threads.length && <p className="text-sm text-navy/70">{user.role === 'teacher' ? 'No chats yet. Tap "New chat".' : 'No chats yet. A teacher will start one about your progress.'}</p>}
      </aside>
      <section className={open ? '' : 'hidden md:block'}>
        {open ? <Thread key={open} id={open} me={user} onBack={() => setOpen(null)} /> : <p className="card text-sm text-navy/70">Select a chat. 🔒 Only the teacher, parent and student in a chat can read it.</p>}
      </section>
    </div>
  )
}
