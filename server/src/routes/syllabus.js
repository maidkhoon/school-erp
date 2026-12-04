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

  const rawText = String(text || '').trim().slice(0, 12000)
  if (!rawText) return res.status(400).json({ error: 'No readable syllabus text found.' })
  if (!nvidiaKey()) {
    return res.status(503).json({ error: 'NVIDIA AI is not configured yet. Set NVIDIA_API_KEY on the server.' })
  }

  const cls = (await q('SELECT name, section FROM classes WHERE id=$1 AND school_id=$2', [cid, req.user.school_id])).rows[0]
  const classLabel = cls ? `${cls.name} ${cls.section || ''}`.trim() : 'this class'
  const subHint = String(defaultSubject || '').trim().slice(0, 80)

  let items
  let usedModel = nvidiaModel()
  try {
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
            content: `Target class: ${classLabel}${subHint ? `\nDefault subject (use if subject is not explicitly stated): ${subHint}` : ''}\n\nSyllabus content:\n${rawText}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(30000),
    })
    const data = await resp.json().catch(() => ({}))
    const content = data?.choices?.[0]?.message?.content?.trim()
    if (!resp.ok || !content) {
      return res.status(502).json({ error: data?.error?.message || 'NVIDIA AI could not read this syllabus right now. Try again.' })
    }
    usedModel = data.model || usedModel
    items = parseAiSyllabusItems(content, subHint)
  } catch (e) {
    if (e instanceof SyntaxError) {
      return res.status(502).json({ error: 'AI returned an unreadable format. Try pasting clearer syllabus text.' })
    }
    return res.status(502).json({ error: e.name === 'TimeoutError' ? 'NVIDIA AI took too long to respond. Try again.' : 'Could not reach NVIDIA AI service.' })
  }

  if (!items.length) {
    return res.status(422).json({ error: 'AI could not find clear subjects and chapters in this syllabus.' })
  }

  let added = 0
  let skipped = 0
  if (autoAdd) {
    for (const it of items) {
      const { rowCount } = await q(
        `INSERT INTO syllabus_topics (school_id, class_id, subject, chapter_name, status, completed_on, updated_by)
         VALUES ($1,$2,$3,$4,'pending',NULL,$5)
         ON CONFLICT (class_id, subject, chapter_name) DO NOTHING`,
        [req.user.school_id, cid, it.subject, it.chapterName, req.user.id],
      )
      if (rowCount > 0) added++
      else skipped++
    }
  }

  audit(req, autoAdd ? 'syllabus.ai_import' : 'syllabus.ai_parse', 'syllabus_topic', null, {
    classId: cid,
    extracted: items.length,
    added,
    skipped,
  })
  res.json({ items, added, skipped, model: usedModel })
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
