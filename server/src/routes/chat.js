import express, { Router } from 'express'
import crypto from 'node:crypto'
import { q, tx, audit } from '../db.js'
import { requireAuth, requireSchool, requireRole } from '../auth.js'
import { extractDocumentText } from '../docExtract.js'

// Private chat: one teacher + one parent + the student, about that one student's progress.
// END-TO-END ENCRYPTED. The browser encrypts every message with a per-thread AES key; that key is stored here only
// RSA-wrapped to each member's public key, and each private key is stored only encrypted with a chat passphrase the
// server never sees. So this file (and the database, and backups) handle ciphertext only. No admin/owner route exists.
// What the server DOES see: who talks to whom, when, and message sizes.
// Access is re-checked on every request against the live links (teacher still teaches the class, parent still linked, ...).

const r = Router()
r.use(requireAuth, requireSchool, requireRole('teacher', 'parent', 'student'))

const b64 = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[A-Za-z0-9+/]+={0,2}$/.test(v)
export const fingerprint = (pub) => crypto.createHash('sha256').update(Buffer.from(pub, 'base64')).digest('hex')
const validPub = (pub) => {
  if (!b64(pub, 1500)) return false
  try { const k = crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }); return k.asymmetricKeyType === 'rsa' && k.asymmetricKeyDetails.modulusLength >= 2048 } catch { return false }
}
const notFound = (res) => res.status(404).json({ error: 'Chat not found' })

// A thread is usable only while ALL its links still hold (alias t = chat_threads).
const VALID = `
  EXISTS (SELECT 1 FROM users tu JOIN students s ON s.id=t.student_id AND s.active JOIN teacher_classes tc ON tc.class_id=s.class_id AND tc.user_id=tu.id WHERE tu.id=t.teacher_id AND tu.active AND tu.role='teacher')
  AND EXISTS (SELECT 1 FROM users pu JOIN parent_students ps ON ps.user_id=pu.id AND ps.student_id=t.student_id WHERE pu.id=t.parent_id AND pu.active AND pu.role='parent')
  AND EXISTS (SELECT 1 FROM users su WHERE su.id=t.student_user_id AND su.active AND su.role='student' AND su.student_id=t.student_id)`

// ---- my chat identity ----
r.get('/keys/me', async (req, res) => {
  const { rows } = await q('SELECT chat_pub, chat_priv_wrapped, chat_salt FROM users WHERE id=$1', [req.user.id])
  const u = rows[0]
  res.json(u.chat_pub ? { hasKeys: true, pub: u.chat_pub, wrapped: u.chat_priv_wrapped, salt: u.chat_salt } : { hasKeys: false })
})

// Write-once: a key can only be replaced through /keys/reset, which also revokes the user's access to every thread key.
r.put('/keys', async (req, res) => {
  const { pub, wrapped, salt } = req.body || {}
  if (!validPub(pub) || !b64(wrapped, 4000) || !b64(salt, 64)) return res.status(400).json({ error: 'Invalid chat keys' })
  const out = await q('UPDATE users SET chat_pub=$1, chat_priv_wrapped=$2, chat_salt=$3 WHERE id=$4 AND chat_pub IS NULL', [pub, wrapped, salt, req.user.id])
  if (!out.rowCount) return res.status(409).json({ error: 'Chat keys already exist. Unlock them with your chat passphrase.' })
  audit(req, 'chat.keys_create', 'user', req.user.id)
  res.status(201).json({ ok: true })
})

// Forgotten passphrase (or distrusted keys): old messages become unreadable for this user until another member re-shares the thread key.
r.post('/keys/reset', async (req, res) => {
  await q('UPDATE users SET chat_pub=NULL, chat_priv_wrapped=NULL, chat_salt=NULL WHERE id=$1', [req.user.id])
  await q('UPDATE chat_members SET wrapped_key=NULL WHERE user_id=$1', [req.user.id])
  audit(req, 'chat.keys_reset', 'user', req.user.id)
  res.json({ ok: true })
})

// ---- teacher: students they can start a chat with ----
const teaches = async (teacherId, schoolId, studentId) => (await q(
  `SELECT s.id, s.name, s.admission_no, c.name AS class_name, c.section FROM students s JOIN classes c ON c.id=s.class_id JOIN teacher_classes tc ON tc.class_id=c.id
   WHERE s.id=$1 AND s.school_id=$2 AND s.active AND tc.user_id=$3`, [studentId, schoolId, teacherId])).rows[0]

r.get('/candidates', requireRole('teacher'), async (req, res) => {
  const { rows: students } = await q(
    `SELECT s.id, s.name, s.admission_no, c.name AS class_name, c.section,
            (SELECT t.id FROM chat_threads t WHERE t.teacher_id=$1 AND t.student_id=s.id) AS thread_id
     FROM students s JOIN classes c ON c.id=s.class_id JOIN teacher_classes tc ON tc.class_id=c.id
     WHERE s.school_id=$2 AND s.active AND tc.user_id=$1 ORDER BY c.name, c.section, s.roll_no NULLS LAST, s.name`, [req.user.id, req.user.school_id])
  const ids = students.map((s) => s.id)
  const parents = (await q(`SELECT ps.student_id, u.id, u.name, (u.chat_pub IS NOT NULL) AS has_keys FROM parent_students ps JOIN users u ON u.id=ps.user_id WHERE u.active AND u.role='parent' AND ps.student_id = ANY($1::int[]) ORDER BY u.name`, [ids])).rows
  const logins = (await q(`SELECT u.student_id, u.id, (u.chat_pub IS NOT NULL) AS has_keys FROM users u WHERE u.active AND u.role='student' AND u.student_id = ANY($1::int[])`, [ids])).rows
  res.json(students.map((s) => ({ ...s,
    parents: parents.filter((p) => p.student_id === s.id).map(({ id, name, has_keys }) => ({ id, name, has_keys })),
    student_login: logins.filter((l) => l.student_id === s.id).map(({ id, has_keys }) => ({ id, has_keys }))[0] || null })))
})

// Public keys of the three people a new thread is for (the browser wraps the new thread key to them)
r.get('/candidates/:studentId', requireRole('teacher'), async (req, res) => {
  const st = await teaches(req.user.id, req.user.school_id, Number(req.params.studentId))
  if (!st) return res.status(404).json({ error: 'Student not found' })
  const parents = (await q(`SELECT u.id, u.name, u.chat_pub AS pub FROM parent_students ps JOIN users u ON u.id=ps.user_id WHERE u.active AND u.role='parent' AND ps.student_id=$1 ORDER BY u.name`, [st.id])).rows
  const login = (await q(`SELECT u.id, u.name, u.chat_pub AS pub FROM users u WHERE u.active AND u.role='student' AND u.student_id=$1`, [st.id])).rows[0] || null
  const me = (await q('SELECT chat_pub AS pub FROM users WHERE id=$1', [req.user.id])).rows[0]
  res.json({ student: st, parents, studentLogin: login, me: { id: req.user.id, pub: me.pub } })
})

// ---- threads ----
r.post('/threads', requireRole('teacher'), async (req, res) => {
  const { studentId, parentId, wraps } = req.body || {}
  const st = await teaches(req.user.id, req.user.school_id, Number(studentId))
  if (!st) return res.status(403).json({ error: 'You can only chat about students of your own classes' })
  const par = (await q(`SELECT u.id FROM parent_students ps JOIN users u ON u.id=ps.user_id WHERE u.active AND u.role='parent' AND ps.student_id=$1 AND u.id=$2`, [st.id, Number(parentId)])).rows[0]
  if (!par) return res.status(400).json({ error: 'Choose a parent linked to this student' })
  const stu = (await q(`SELECT u.id FROM users u WHERE u.active AND u.role='student' AND u.student_id=$1`, [st.id])).rows[0]
  if (!stu) return res.status(400).json({ error: 'This student has no login yet. Ask the school admin to create one.' })
  const ids = [req.user.id, par.id, stu.id]
  const have = (await q('SELECT id FROM users WHERE id = ANY($1::int[]) AND chat_pub IS NOT NULL', [ids])).rows.length
  if (have !== 3) return res.status(409).json({ error: 'Everyone must open Chat once and set a chat passphrase before a thread can start' })
  if (!wraps || ids.some((id) => !b64(wraps[id], 700))) return res.status(400).json({ error: 'Missing encrypted keys' })
  const c = await tx()
  try {
    const t = await c.query('INSERT INTO chat_threads (school_id, student_id, teacher_id, parent_id, student_user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id', [req.user.school_id, st.id, req.user.id, par.id, stu.id])
    for (const id of ids) await c.query('INSERT INTO chat_members (thread_id, user_id, school_id, wrapped_key) VALUES ($1,$2,$3,$4)', [t.rows[0].id, id, req.user.school_id, wraps[id]])
    await c.query('COMMIT')
    audit(req, 'chat.thread_create', 'chat_thread', t.rows[0].id, { student: st.id })
    res.status(201).json({ id: t.rows[0].id })
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    if (e.code === '23505') return res.status(409).json({ error: 'A chat with this student already exists' })
    throw e
  } finally { c.release() }
})

r.get('/threads', async (req, res) => {
  const { rows } = await q(
    `SELECT t.id, s.name AS student_name, c.name AS class_name, c.section, tu.name AS teacher_name, pu.name AS parent_name, su.name AS student_login_name,
            (SELECT max(m.created_at) FROM chat_messages m WHERE m.thread_id=t.id) AS last_at,
            (SELECT cm.wrapped_key IS NOT NULL FROM chat_members cm WHERE cm.thread_id=t.id AND cm.user_id=$1) AS has_key
     FROM chat_threads t JOIN students s ON s.id=t.student_id LEFT JOIN classes c ON c.id=s.class_id
       JOIN users tu ON tu.id=t.teacher_id JOIN users pu ON pu.id=t.parent_id JOIN users su ON su.id=t.student_user_id
     WHERE t.school_id=$2 AND $1 IN (t.teacher_id, t.parent_id, t.student_user_id) AND ${VALID}
     ORDER BY last_at DESC NULLS LAST, t.id DESC`, [req.user.id, req.user.school_id])
  res.json(rows)
})

// Loads a thread only for one of its three members while every link still holds. Same 404 for "not yours" and "gone".
async function mine(req, res) {
  const id = Number(req.params.id)
  if (!Number.isInteger(id)) { notFound(res); return null }
  const { rows } = await q(`SELECT t.* FROM chat_threads t WHERE t.id=$1 AND t.school_id=$2 AND $3 IN (t.teacher_id, t.parent_id, t.student_user_id) AND ${VALID}`, [id, req.user.school_id, req.user.id])
  if (!rows[0]) { notFound(res); return null }
  return rows[0]
}

r.get('/threads/:id', async (req, res) => {
  const t = await mine(req, res); if (!t) return
  const members = (await q(
    `SELECT u.id, u.name, u.role, u.chat_pub AS pub, (m.wrapped_key IS NOT NULL) AS has_key, CASE WHEN u.id=$2 THEN m.wrapped_key END AS wrapped_key
     FROM chat_members m JOIN users u ON u.id=m.user_id WHERE m.thread_id=$1 ORDER BY u.role DESC`, [t.id, req.user.id])).rows
  const st = (await q('SELECT s.name, c.name AS class_name, c.section FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=$1', [t.student_id])).rows[0]
  res.json({ id: t.id, student: st, members })
})

// Give a member who lost their key (reset) the thread key again. Only a member who holds the key can do it, and only for a
// key whose fingerprint the sender has just seen (fp), so a swapped key cannot slip in between "looked at" and "clicked".
r.put('/threads/:id/members/:userId/key', async (req, res) => {
  const t = await mine(req, res); if (!t) return
  const { wrapped, fp } = req.body || {}
  const target = Number(req.params.userId)
  const me = (await q('SELECT wrapped_key FROM chat_members WHERE thread_id=$1 AND user_id=$2', [t.id, req.user.id])).rows[0]
  if (!me?.wrapped_key) return res.status(409).json({ error: 'You do not hold this chat key yourself' })
  const tm = (await q('SELECT m.wrapped_key, u.chat_pub FROM chat_members m JOIN users u ON u.id=m.user_id WHERE m.thread_id=$1 AND m.user_id=$2', [t.id, target])).rows[0]
  if (!tm || target === req.user.id) return res.status(404).json({ error: 'Member not found' })
  if (tm.wrapped_key) return res.status(409).json({ error: 'That member already has the key' })
  if (!tm.chat_pub) return res.status(409).json({ error: 'That member has not set up new chat keys yet' })
  if (!b64(wrapped, 700) || fp !== fingerprint(tm.chat_pub)) return res.status(409).json({ error: 'Their keys changed again. Reload and check the new security code.' })
  await q('UPDATE chat_members SET wrapped_key=$1 WHERE thread_id=$2 AND user_id=$3 AND wrapped_key IS NULL', [wrapped, t.id, target])
  audit(req, 'chat.key_reshare', 'chat_thread', t.id, { to: target })
  res.json({ ok: true })
})

r.get('/threads/:id/messages', async (req, res) => {
  const t = await mine(req, res); if (!t) return
  const after = Number(req.query.after)
  const { rows } = Number.isInteger(after) && after >= 0
    ? await q('SELECT id, sender_id, iv, ciphertext, created_at FROM chat_messages WHERE thread_id=$1 AND id>$2 ORDER BY id LIMIT 200', [t.id, after])
    : await q('SELECT * FROM (SELECT id, sender_id, iv, ciphertext, created_at FROM chat_messages WHERE thread_id=$1 ORDER BY id DESC LIMIT 200) x ORDER BY id', [t.id])
  res.json(rows)
})

r.post('/threads/:id/messages', async (req, res) => {
  const t = await mine(req, res); if (!t) return
  const { iv, ciphertext } = req.body || {}
  if (!b64(iv, 24) || !b64(ciphertext, 24000)) return res.status(400).json({ error: 'Invalid message' })
  const has = (await q('SELECT 1 FROM chat_members WHERE thread_id=$1 AND user_id=$2 AND wrapped_key IS NOT NULL', [t.id, req.user.id])).rows.length
  if (!has) return res.status(409).json({ error: 'You do not have this chat key. Ask another member to re-share it.' })
  const { rows } = await q('INSERT INTO chat_messages (thread_id, school_id, sender_id, iv, ciphertext) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at', [t.id, req.user.school_id, req.user.id, iv, ciphertext])
  res.status(201).json(rows[0])
})

// ---- attachments (photos, documents): ciphertext blobs, max 5 MB of file ----
// Body = iv(12) + AES-GCM ciphertext made in the browser. The message that references the file id carries name/type/size encrypted.
const MAX_FILE = 5 * 1024 * 1024 + 64
r.post('/threads/:id/files', express.raw({ type: 'application/octet-stream', limit: MAX_FILE }), async (req, res) => {
  const t = await mine(req, res); if (!t) return
  const body = req.body
  if (!Buffer.isBuffer(body) || body.length < 29) return res.status(400).json({ error: 'Invalid file' })
  const has = (await q('SELECT 1 FROM chat_members WHERE thread_id=$1 AND user_id=$2 AND wrapped_key IS NOT NULL', [t.id, req.user.id])).rows.length
  if (!has) return res.status(409).json({ error: 'You do not have this chat key. Ask another member to re-share it.' })
  const { rows } = await q('INSERT INTO chat_files (thread_id, school_id, sender_id, data) VALUES ($1,$2,$3,$4) RETURNING id', [t.id, req.user.school_id, req.user.id, body])
  res.status(201).json({ id: Number(rows[0].id) })
})

r.get('/threads/:id/files/:fid', async (req, res) => {
  const t = await mine(req, res); if (!t) return
  const fid = Number(req.params.fid)
  const row = Number.isInteger(fid) ? (await q('SELECT data, sender_id FROM chat_files WHERE id=$1 AND thread_id=$2', [fid, t.id])).rows[0] : null
  if (!row) return res.status(404).json({ error: 'File not found' })
  res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Sender-Id': String(row.sender_id) }).send(row.data)
})

// ---- Opt-in NVIDIA NIM AI analysis of decrypted thread messages (teachers & parents only; students blocked) ----
// The server never reads stored ciphertext; the browser sends decrypted text only when a teacher/parent clicks "AI Analyze",
// and nothing is persisted after the NVIDIA NIM request completes.
const nvidiaKey = () => process.env.NVIDIA_API_KEY
const nvidiaUrl = () => process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1/chat/completions'
const nvidiaModel = () => process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-bolt-e4b'

// Extracts text from a decrypted attachment (PDF, DOCX, XLSX, PPTX, CSV/TXT, or image) without storing anything.
r.post('/threads/:id/extract-doc', requireRole('teacher', 'parent'), express.raw({ type: 'application/octet-stream', limit: '6mb' }), async (req, res) => {
  const t = await mine(req, res); if (!t) return
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Empty document' })
  const name = decodeURIComponent(String(req.get('x-file-name') || 'file')).slice(0, 120)
  const type = String(req.get('x-file-type') || '').slice(0, 100)
  try {
    const out = await extractDocumentText(req.body, { name, type })
    res.json(out)
  } catch {
    res.json({ text: '', note: 'Could not read this document' })
  }
})

r.post('/threads/:id/analyze', requireRole('teacher', 'parent'), async (req, res) => {
  const t = await mine(req, res); if (!t) return
  if (!nvidiaKey()) {
    return res.status(503).json({ error: 'NVIDIA AI is not configured yet. Set NVIDIA_API_KEY on the server.' })
  }
  const { messages, lang = 'en', focus = 'summary' } = req.body || {}
  if (!Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ error: 'No messages to analyze yet.' })
  }
  const cleanMsgs = messages
    .slice(-120)
    .map((m) => ({
      sender: String(m?.sender || 'Member').slice(0, 60),
      tag: m?.tag ? String(m.tag).slice(0, 30) : '',
      time: String(m?.time || '').slice(0, 30),
      text: String(m?.text || '').trim().slice(0, 1000),
      fileName: m?.fileName ? String(m.fileName).slice(0, 120) : '',
      fileText: m?.fileText ? String(m.fileText).trim().slice(0, 6000) : '',
    }))
    .filter((m) => m.text || m.fileText)
  if (!cleanMsgs.length) return res.status(400).json({ error: 'No readable text or documents found to analyze.' })

  const st = (await q('SELECT s.name, c.name AS class_name, c.section FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=$1', [t.student_id])).rows[0]
  const studentLabel = st ? `${st.name} (${[st.class_name, st.section].filter(Boolean).join(' ')})` : 'this student'
  const outLang = lang === 'hi' ? 'Hindi (simple Devanagari)' : 'clear, simple English'
  const focusHint =
    focus === 'homework' ? 'Focus specifically on homework, assignments, pending tasks, and submission consistency.' :
    focus === 'progress' ? 'Focus specifically on test/exam scores, academic progress, strengths, and weak areas.' :
    focus === 'reply' && req.user.role === 'teacher' ? 'Summarize the current situation briefly and draft a warm, constructive reply the teacher can send to the parent.' :
    'Provide a balanced analysis covering: 1) Overall Summary, 2) Strengths & Progress, 3) Areas Needing Attention / Homework, and 4) Suggested Next Steps.'

  const transcript = cleanMsgs
    .map((m) => {
      const head = `[${m.time}] ${m.sender}${m.tag ? ` (${m.tag})` : ''}`
      const doc = m.fileText ? `\n  [Attachment ${m.fileName || 'document'}]:\n${m.fileText}` : ''
      return `${head}: ${m.text || '(attachment)'}${doc}`
    })
    .join('\n')

  try {
    const resp = await fetch(nvidiaUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${nvidiaKey()}`,
      },
      body: JSON.stringify({
        model: nvidiaModel(),
        temperature: 0.3,
        max_tokens: 700,
        messages: [
          {
            role: 'system',
            content: `You are a helpful school academic counselor assisting a ${req.user.role} in an Indian school. Analyze the conversation about ${studentLabel}. Respond in ${outLang}. Be concise, respectful, factual, and never invent marks or facts not present in the messages.`,
          },
          {
            role: 'user',
            content: `${focusHint}\n\nConversation:\n${transcript}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    })
    const data = await resp.json().catch(() => ({}))
    const summary = data?.choices?.[0]?.message?.content?.trim()
    if (!resp.ok || !summary) {
      return res.status(502).json({ error: data?.error?.message || 'NVIDIA AI could not analyze right now. Try again.' })
    }
    audit(req, 'chat.ai_analyze', 'chat_thread', t.id, { count: cleanMsgs.length, focus, lang })
    res.json({ summary, model: data.model || nvidiaModel() })
  } catch (e) {
    res.status(502).json({ error: e.name === 'TimeoutError' ? 'NVIDIA AI took too long to respond. Try again.' : 'Could not reach NVIDIA AI service.' })
  }
})

export default r
