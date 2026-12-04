import express, { Router } from 'express'
import { q, audit, todayIST } from '../db.js'
import { requireAuth, requireSchool, requireRole, canAccessClass } from '../auth.js'
import { extractDocumentText } from '../docExtract.js'

const nvidiaKey = () => process.env.NVIDIA_API_KEY
const nvidiaUrl = () => process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1/chat/completions'
const nvidiaModel = () => process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-bolt-e4b'

const r = Router()
r.use(requireAuth, requireSchool)

r.get('/', async (req, res) => {
  let classId = req.query.classId ? Number(req.query.classId) : null
  if (req.user.role === 'student') {
    const st = (await q('SELECT s.class_id FROM users u JOIN students s ON s.id=u.student_id WHERE u.id=$1', [req.user.id])).rows[0]
    classId = st?.class_id || null
    if (!classId) return res.json({ topics: [], summary: [] })
  } else if (req.user.role === 'parent') {
    if (!classId) return res.status(400).json({ error: 'classId required' })
    const own = await q('SELECT 1 FROM parent_students ps JOIN students s ON s.id=ps.student_id WHERE ps.user_id=$1 AND s.class_id=$2 AND s.school_id=$3', [req.user.id, classId, req.user.school_id])
    if (!own.rows.length) return res.status(403).json({ error: 'Not allowed' })
  } else if (['admin', 'teacher'].includes(req.user.role)) {
    if (!classId || !(await canAccessClass(req.user, classId))) return res.status(403).json({ error: 'Not your class' })
  } else {
    return res.status(403).json({ error: 'Not allowed' })
  }

  const topics = (await q(
    `SELECT t.*, u.name AS updated_by_name
     FROM syllabus_topics t LEFT JOIN users u ON u.id=t.updated_by
     WHERE t.school_id=$1 AND t.class_id=$2
     ORDER BY t.subject, t.id`,
    [req.user.school_id, classId],
  )).rows

  const bySubj = new Map()
  for (const t of topics) {
    const cur = bySubj.get(t.subject) || { subject: t.subject, total: 0, completed: 0, in_progress: 0 }
    cur.total++
    if (t.status === 'completed') cur.completed++
    else if (t.status === 'in_progress') cur.in_progress++
    bySubj.set(t.subject, cur)
  }
  const summary = [...bySubj.values()].map((s) => ({
    ...s,
    percent: s.total ? Math.round((s.completed / s.total) * 100) : 0,
  }))
  res.json({ topics, summary })
})

const VALID_STATUS = ['pending', 'in_progress', 'completed']

function normalizeStatus(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!s) return 'pending'
  if (s === 'done' || s === 'complete') return 'completed'
  if (s === 'ongoing') return 'in_progress'
  return VALID_STATUS.includes(s) ? s : null
}

r.post('/', requireRole('admin', 'teacher'), async (req, res) => {
  const { classId, subject, chapterName, status = 'pending' } = req.body || {}
  const cid = Number(classId)
  const sub = String(subject || '').trim().slice(0, 80)
  const chap = String(chapterName || '').trim().slice(0, 140)
  if (!cid || !sub || !chap) return res.status(400).json({ error: 'Class, subject, and chapter name required' })
  if (!VALID_STATUS.includes(status)) return res.status(400).json({ error: 'Invalid status' })
  if (!(await canAccessClass(req.user, cid))) return res.status(403).json({ error: 'Not your class' })

  try {
    const { rows } = await q(
      `INSERT INTO syllabus_topics (school_id, class_id, subject, chapter_name, status, completed_on, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.school_id, cid, sub, chap, status, status === 'completed' ? todayIST() : null, req.user.id],
    )
    audit(req, 'syllabus.create', 'syllabus_topic', rows[0].id, { subject: sub })
    res.status(201).json(rows[0])
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Chapter already exists for this subject' })
    throw e
  }
})

r.post('/import', requireRole('admin', 'teacher'), async (req, res) => {
  const rawRows = Array.isArray(req.body?.rows)
    ? req.body.rows
    : Array.isArray(req.body?.items)
      ? req.body.items
      : null
  if (!rawRows) return res.status(400).json({ error: 'rows array required' })
  if (rawRows.length > 500) return res.status(400).json({ error: 'Import at most 500 chapters at a time' })

  const defaultCid = req.body?.classId ? Number(req.body.classId) : null
  if (defaultCid && !(await canAccessClass(req.user, defaultCid))) {
    return res.status(403).json({ error: 'Not your class' })
  }

  const sid = req.user.school_id
  const classCache = new Map()
  const accessCache = new Map()
  const checkAccess = async (cid) => {
    if (accessCache.has(cid)) return accessCache.get(cid)
    const ok = await canAccessClass(req.user, cid)
    accessCache.set(cid, ok)
    return ok
  }
  const resolveClass = async (name, section) => {
    const key = `${name.toLowerCase()}::${section.toLowerCase()}`
    if (classCache.has(key)) return classCache.get(key)
    const { rows } = await q(
      'SELECT id FROM classes WHERE school_id=$1 AND LOWER(TRIM(name))=LOWER($2) AND LOWER(TRIM(section))=LOWER($3)',
      [sid, name, section],
    )
    const cid = rows[0]?.id || null
    classCache.set(key, cid)
    return cid
  }

  let added = 0
  let skipped = 0
  const errors = []
  const today = todayIST()

  for (const [i, raw] of rawRows.entries()) {
    if (!raw || typeof raw !== 'object') {
      errors.push(`Row ${i + 1}: Invalid row`)
      continue
    }
    const rowClass = String(raw.class ?? raw.class_name ?? '').trim()
    const rowSection = String(raw.section ?? '').trim()
    let cid = defaultCid
    if (rowClass) {
      cid = await resolveClass(rowClass, rowSection)
      if (!cid) {
        errors.push(`Row ${i + 1}: Class "${rowClass}${rowSection ? ` ${rowSection}` : ''}" not found`)
        continue
      }
      if (!(await checkAccess(cid))) {
        errors.push(`Row ${i + 1}: Not allowed for class "${rowClass}${rowSection ? ` ${rowSection}` : ''}"`)
        continue
      }
    }
    if (!cid) {
      errors.push(`Row ${i + 1}: Class is required`)
      continue
    }

    const sub = String(raw.subject ?? '').trim().slice(0, 80)
    const chap = String(raw.chapterName ?? raw.chapter_name ?? raw.chapter ?? raw.topic ?? raw.title ?? '').trim().slice(0, 140)
    if (!sub || !chap) {
      errors.push(`Row ${i + 1}: Subject and chapter name are required`)
      continue
    }

    const status = normalizeStatus(raw.status)
    if (!status) {
      errors.push(`Row ${i + 1}: Invalid status "${raw.status}"`)
      continue
    }

    const { rowCount } = await q(
      `INSERT INTO syllabus_topics (school_id, class_id, subject, chapter_name, status, completed_on, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (class_id, subject, chapter_name) DO NOTHING`,
      [sid, cid, sub, chap, status, status === 'completed' ? today : null, req.user.id],
    )
    if (rowCount > 0) added++
    else skipped++
  }

  audit(req, 'syllabus.import', 'syllabus_topic', null, { classId: defaultCid, added, skipped, errors: errors.length })
  res.json({ added, skipped, errors })
})

function parseAiSyllabusItems(rawText, defaultSubject = '') {
  let s = String(rawText || '').trim()
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) s = fenced[1].trim()

  const startObj = s.indexOf('{')
  const startArr = s.indexOf('[')
  const start = startObj === -1 ? startArr : startArr === -1 ? startObj : Math.min(startObj, startArr)
  if (start > 0) s = s.slice(start)
  const endObj = s.lastIndexOf('}')
  const endArr = s.lastIndexOf(']')
  const end = Math.max(endObj, endArr)
  if (end > 0) s = s.slice(0, end + 1)

  const parsed = JSON.parse(s)
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed?.chapters) ? parsed.chapters : []
  const fallbackSub = String(defaultSubject || '').trim().slice(0, 80)
  const seen = new Set()
  const out = []

  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    const subject = String(it.subject || fallbackSub).trim().slice(0, 80)
    const chapterName = String(it.chapterName ?? it.chapter_name ?? it.chapter ?? it.topic ?? it.title ?? '').trim().slice(0, 140)
    if (!subject || !chapterName) continue
    const key = `${subject.toLowerCase()}::${chapterName.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ subject, chapterName })
    if (out.length >= 300) break
  }
  return out
}

function trimSyllabusPreamble(rawText) {
  const s = String(rawText || '').trim()
  if (s.length <= 8000) return s
  const idx = s.search(/Courses?\s+of\s+Study|COURSE\s+STRUCTURE|CONTENTS|SYLLABUS\s+AND\s+WEIGHTAGE/i)
  return idx > 200 && idx < s.length - 400 ? s.slice(Math.max(0, idx - 60), idx + 11940) : s.slice(0, 12000)
}

function fallbackExtractChapters(rawText, defaultSubject = '') {
  const sub = String(defaultSubject || '').trim().slice(0, 80)
  if (!sub) return []
  let s = String(rawText || '')
  const idx = s.search(/Courses?\s+of\s+Study|COURSE\s+STRUCTURE|CONTENTS/i)
  if (idx > 0) s = s.slice(idx)
  const stopIdx = s.search(/\n\s*(Unit\s+No\.|Unit[-\s]+I\b|Detailed\s+Syllabus|Practical|Prescribed\s+Books|SCHEME\s+OF\s+ASSESSMENT)/i)
  const scan = stopIdx > 120 ? s.slice(0, stopIdx) : s.slice(0, 7000)
  const seen = new Set()
  const out = []

  for (const rawLine of scan.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/\s+/g, ' ')
    if (!line || line.length < 4 || line.length > 130) continue
    if (/^(Unit|Questions?|Marks?|Total|Time|One Paper|No\.|S\.?\s*No|Courses? of Study|COURSE STRUCTURE)/i.test(line)) continue
    if (/^\d+\s+Questions?\b|\b\d+\s+Marks?\b/i.test(line)) continue
    const ch = line.match(/^(?:Chapter|Ch|Unit)[-\s.]*([0-9IVX]+)\s*[:.\-–]?\s*(.+)$/i)
      || line.match(/^(\d{1,2})\s*[.)]?\s+([A-Z][A-Za-z0-9\s,&'’\-–():/.?!+"]{2,})$/)
    if (!ch) continue
    const cleaned = line.replace(/[:\-\s]+$/, '').replace(/\s+\d{1,3}$/, '').trim()
    if (cleaned.length < 4) continue
    const normKey = cleaned.replace(/^(?:Chapter|Ch)[-\s.]*\d+\s*[:.\-–]?\s*|^\d{1,2}[.)]?\s+/i, '').toLowerCase()
    if (seen.has(normKey)) continue
    seen.add(normKey)
    out.push({ subject: sub, chapterName: cleaned.slice(0, 140) })
    if (out.length >= 200) break
  }
  return out
}

async function extractSyllabusWithAi({ rawText, classLabel, defaultSubject = '' }) {
  const subHint = String(defaultSubject || '').trim().slice(0, 80)
  const textSlice = trimSyllabusPreamble(rawText)
  const resp = await fetch(nvidiaUrl(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${nvidiaKey()}`,
    },
    body: JSON.stringify({
      model: nvidiaModel(),
      temperature: 0.1,
      max_tokens: 2000,
      messages: [
        {
          role: 'system',
          content:
            'You extract school syllabus chapters into strict JSON. Return ONLY valid JSON in the exact format {"items":[{"subject":"Subject Name","chapterName":"Chapter / Topic Name"}]} with no markdown or extra commentary. Rules: (1) Include only real academic subjects and chapters/units/topics. (2) Ignore school names, dates, page numbers, exam rules, marks weightage totals, and signatures. (3) Split multiple chapters on the same line into separate items. (4) Keep chapterName concise (<= 140 chars), preserving chapter number if given. (5) Never invent chapters not in the source text.',
        },
        {
          role: 'user',
          content: `Target class: ${classLabel}${subHint ? `\nDefault subject (use if subject is not explicitly stated): ${subHint}` : ''}\n\nSyllabus content:\n${textSlice}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  })
  const data = await resp.json().catch(() => ({}))
  const content = data?.choices?.[0]?.message?.content?.trim()
  if (!resp.ok || !content) {
    const err = new Error(data?.error?.message || 'NVIDIA AI could not read this syllabus right now. Try again.')
    err.status = 502
    throw err
  }
  return {
    items: parseAiSyllabusItems(content, subHint),
    model: data.model || nvidiaModel(),
  }
}

async function insertBulkTopics({ schoolId, classId, items, userId }) {
  let added = 0
  let skipped = 0
  for (const it of items) {
    const { rowCount } = await q(
      `INSERT INTO syllabus_topics (school_id, class_id, subject, chapter_name, status, completed_on, updated_by)
       VALUES ($1,$2,$3,$4,'pending',NULL,$5)
       ON CONFLICT (class_id, subject, chapter_name) DO NOTHING`,
      [schoolId, classId, it.subject, it.chapterName, userId],
    )
    if (rowCount > 0) added++
    else skipped++
  }
  return { added, skipped }
}

function isSafePublicHttpsUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim())
    if (u.protocol !== 'https:') return null
    const host = u.hostname.toLowerCase()
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return null
    if (host === '::1' || host.startsWith('[::1]') || host.startsWith('[fe80:') || host.startsWith('[fc') || host.startsWith('[fd')) return null
    return u.toString()
  } catch {
    return null
  }
}

const HPBOSE_URL = 'https://hpbose.org/Syllabus.aspx'
let hpboseCache = { at: 0, data: null }

const FETCH_HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; SchoolERP/1.0)' }

async function loadHpboseCatalog() {
  if (hpboseCache.data && Date.now() - hpboseCache.at < 3600_000) return hpboseCache.data
  const resp = await fetch(HPBOSE_URL, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(30000) })
  if (!resp.ok) throw new Error(`Could not load HPBOSE website (${resp.status})`)
  const html = await resp.text()
  const secs = [...html.matchAll(/<div class="act-regulation-page-hdr">[\s\S]*?<h4>([\s\S]*?)<\/h4>[\s\S]*?<ul>([\s\S]*?)<\/ul>/gi)]
  const classes = []
  for (const [, rawHeading, ul] of secs) {
    const name = rawHeading.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    if (!name || /other links|vocational/i.test(name)) continue
    const subjects = []
    for (const [, href, rawLabel] of ul.matchAll(/<a[^>]+href=["']([^"']+\.pdf)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const title = rawLabel.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      const subject = title.replace(/^Syllabus\s+for\s+/i, '').trim() || title
      const url = new URL(href, HPBOSE_URL).toString()
      subjects.push({ subject, title, url })
    }
    if (subjects.length) classes.push({ name, subjects })
  }
  const data = { source: HPBOSE_URL, classes }
  if (classes.length) hpboseCache = { at: Date.now(), data }
  return data
}

// Lists class-wise subject syllabus PDFs directly from HPBOSE (https://hpbose.org/Syllabus.aspx).
r.get('/hpbose', requireRole('admin', 'teacher'), async (_req, res) => {
  try {
    res.json(await loadHpboseCatalog())
  } catch (e) {
    res.status(502).json({ error: e.message || 'Could not reach hpbose.org right now.' })
  }
})

// Extracts readable text from an uploaded syllabus document (PDF, DOCX, XLSX, PPTX, TXT/CSV, or image) without storing the file.
r.post('/extract-doc', requireRole('admin', 'teacher'), express.raw({ type: 'application/octet-stream', limit: '6mb' }), async (req, res) => {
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

// Uses NVIDIA NIM AI to structure raw syllabus text into subjects + chapters, and optionally auto-adds them to the class.
r.post('/ai-parse', requireRole('admin', 'teacher'), async (req, res) => {
  const { classId, text, defaultSubject = '', autoAdd = true } = req.body || {}
  const cid = Number(classId)
  if (!cid || !(await canAccessClass(req.user, cid))) return res.status(403).json({ error: 'Not your class' })

  const rawText = String(text || '').trim().slice(0, 16000)
  if (!rawText) return res.status(400).json({ error: 'No readable syllabus text found.' })
  if (!nvidiaKey()) {
    return res.status(503).json({ error: 'NVIDIA AI is not configured yet. Set NVIDIA_API_KEY on the server.' })
  }

  const cls = (await q('SELECT name, section FROM classes WHERE id=$1 AND school_id=$2', [cid, req.user.school_id])).rows[0]
  const classLabel = cls ? `${cls.name} ${cls.section || ''}`.trim() : 'this class'

  let items
  let usedModel = nvidiaModel()
  try {
    const out = await extractSyllabusWithAi({ rawText, classLabel, defaultSubject })
    items = out.items
    usedModel = out.model
  } catch (e) {
    if (e instanceof SyntaxError) {
      return res.status(502).json({ error: 'AI returned an unreadable format. Try pasting clearer syllabus text.' })
    }
    return res.status(e.status || 502).json({ error: e.name === 'TimeoutError' ? 'NVIDIA AI took too long to respond. Try again.' : (e.message || 'Could not reach NVIDIA AI service.') })
  }

  if (!items.length) {
    return res.status(422).json({ error: 'AI could not find clear subjects and chapters in this syllabus.' })
  }

  const counts = autoAdd ? await insertBulkTopics({ schoolId: req.user.school_id, classId: cid, items, userId: req.user.id }) : { added: 0, skipped: 0 }

  audit(req, autoAdd ? 'syllabus.ai_import' : 'syllabus.ai_parse', 'syllabus_topic', null, {
    classId: cid,
    extracted: items.length,
    ...counts,
  })
  res.json({ items, ...counts, model: usedModel })
})

// Fetches syllabus PDF(s) or page(s) from HPBOSE / public HTTPS URL, extracts chapters (via AI or structured fallback), and adds to class.
r.post('/import-url', requireRole('admin', 'teacher'), async (req, res) => {
  const { classId, urls, url, subject = '' } = req.body || {}
  const cid = Number(classId)
  if (!cid || !(await canAccessClass(req.user, cid))) return res.status(403).json({ error: 'Not your class' })

  const list = Array.isArray(urls) ? urls : url ? [{ url, subject }] : []
  if (!list.length) return res.status(400).json({ error: 'At least one URL is required' })
  if (list.length > 15) return res.status(400).json({ error: 'Import at most 15 syllabus links at a time' })

  const cls = (await q('SELECT name, section FROM classes WHERE id=$1 AND school_id=$2', [cid, req.user.school_id])).rows[0]
  const classLabel = cls ? `${cls.name} ${cls.section || ''}`.trim() : 'this class'

  let totalAdded = 0
  let totalSkipped = 0
  let usedAi = false
  const allItems = []
  const results = []

  for (const entry of list) {
    const rawUrl = typeof entry === 'string' ? entry : entry?.url
    const subj = String((typeof entry === 'object' ? entry?.subject : '') || subject || '').trim().slice(0, 80)
    const safeUrl = isSafePublicHttpsUrl(rawUrl)
    if (!safeUrl) {
      results.push({ url: String(rawUrl || ''), subject: subj, added: 0, skipped: 0, error: 'Only valid public HTTPS URLs are allowed' })
      continue
    }

    try {
      const rFetch = await fetch(safeUrl, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(30000) })
      if (!rFetch.ok) throw new Error(`HTTP ${rFetch.status}`)
      const contentType = String(rFetch.headers.get('content-type') || '').toLowerCase()
      const buf = Buffer.from(await rFetch.arrayBuffer())
      if (!buf.length) throw new Error('Empty file')
      if (buf.length > 6 * 1024 * 1024) throw new Error('File larger than 6 MB')

      let text = ''
      if (contentType.includes('text/html')) {
        text = buf.toString('utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ').replace(/\s+/g, ' ').trim()
      } else {
        const fileName = new URL(safeUrl).pathname.split('/').pop() || 'syllabus.pdf'
        const out = await extractDocumentText(buf, { name: fileName, type: contentType.split(';')[0] })
        text = out.text || ''
        if (!text && out.note) throw new Error(out.note)
      }
      if (!text.trim()) throw new Error('No readable text found in document')

      let items = []
      if (nvidiaKey()) {
        try {
          const aiOut = await extractSyllabusWithAi({ rawText: text, classLabel, defaultSubject: subj })
          items = aiOut.items
          usedAi = true
        } catch {
          items = fallbackExtractChapters(text, subj)
        }
      } else {
        items = fallbackExtractChapters(text, subj)
      }

      if (!items.length) throw new Error('Could not detect chapters in this file')
      const counts = await insertBulkTopics({ schoolId: req.user.school_id, classId: cid, items, userId: req.user.id })
      totalAdded += counts.added
      totalSkipped += counts.skipped
      allItems.push(...items)
      results.push({ url: safeUrl, subject: subj || items[0]?.subject || '', extracted: items.length, ...counts })
    } catch (e) {
      results.push({ url: safeUrl, subject: subj, added: 0, skipped: 0, error: e.message || 'Failed to import URL' })
    }
  }

  audit(req, 'syllabus.import_url', 'syllabus_topic', null, { classId: cid, links: list.length, added: totalAdded, skipped: totalSkipped, usedAi })
  res.json({ added: totalAdded, skipped: totalSkipped, usedAi, items: allItems, results })
})

r.put('/:id', requireRole('admin', 'teacher'), async (req, res) => {
  const id = Number(req.params.id)
  const cur = (await q('SELECT * FROM syllabus_topics WHERE id=$1 AND school_id=$2', [id, req.user.school_id])).rows[0]
  if (!cur) return res.status(404).json({ error: 'Topic not found' })
  if (!(await canAccessClass(req.user, cur.class_id))) return res.status(403).json({ error: 'Not your class' })

  const status = req.body?.status
  if (!['pending', 'in_progress', 'completed'].includes(status)) return res.status(400).json({ error: 'Invalid status' })
  const completedOn = status === 'completed' ? (cur.completed_on || todayIST()) : null
  const { rows } = await q(
    'UPDATE syllabus_topics SET status=$1, completed_on=$2, updated_by=$3, updated_at=now() WHERE id=$4 AND school_id=$5 RETURNING *',
    [status, completedOn, req.user.id, id, req.user.school_id],
  )
  res.json(rows[0])
})

r.delete('/:id', requireRole('admin', 'teacher'), async (req, res) => {
  const id = Number(req.params.id)
  const cur = (await q('SELECT class_id FROM syllabus_topics WHERE id=$1 AND school_id=$2', [id, req.user.school_id])).rows[0]
  if (!cur) return res.status(404).json({ error: 'Topic not found' })
  if (!(await canAccessClass(req.user, cur.class_id))) return res.status(403).json({ error: 'Not your class' })
  await q('DELETE FROM syllabus_topics WHERE id=$1 AND school_id=$2', [id, req.user.school_id])
  res.json({ ok: true })
})

export default r
