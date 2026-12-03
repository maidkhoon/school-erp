import AdmZip from 'adm-zip'
import { extractText } from 'unpdf'

const MAX_CHARS = 8000
const decodeEntities = (s) => s
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))

const stripXml = (xml) => decodeEntities(
  String(xml || '')
    .replace(/<\/(w:p|w:tr|a:p|row|p|li|tr)>/gi, '\n')
    .replace(/<\/(w:tc|c|td|th)>/gi, '\t')
    .replace(/<[^>]+>/g, ' '),
)
  .replace(/[ \t]+\n/g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .replace(/[ \t]{2,}/g, ' ')
  .trim()

const extOf = (name) => String(name || '').toLowerCase().split('.').pop()

async function ocrImageWithNvidia(buf, mime) {
  const key = process.env.NVIDIA_API_KEY
  if (!key) return { text: '', note: 'NVIDIA_API_KEY not set for image reading' }
  const url = process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1/chat/completions'
  const model = process.env.NVIDIA_PARSE_MODEL || 'nvidia/nemotron-3.5-parse'
  const safeMime = /^image\/(png|jpeg|webp|gif)$/.test(mime) ? mime : 'image/png'
  const b64 = buf.toString('base64')
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Extract all readable text, questions, marks, or tables from this image accurately.' },
            { type: 'image_url', image_url: { url: `data:${safeMime};base64,${b64}` } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(25000),
  }).catch(() => null)
  const data = resp?.ok ? await resp.json().catch(() => null) : null
  const text = data?.choices?.[0]?.message?.content?.trim() || ''
  return text ? { text: text.slice(0, MAX_CHARS) } : { text: '', note: 'Could not read text from image' }
}

/** Extracts readable text from decrypted chat attachments (PDF, DOCX, XLSX, PPTX, TXT/CSV, or images). */
export async function extractDocumentText(buf, { name = '', type = '' } = {}) {
  const ext = extOf(name)
  const mime = String(type || '').toLowerCase()

  if (mime.startsWith('text/') || ['txt', 'csv', 'md', 'json', 'log'].includes(ext)) {
    return { text: buf.toString('utf8').trim().slice(0, MAX_CHARS) }
  }

  if (mime === 'application/pdf' || ext === 'pdf') {
    const out = await extractText(new Uint8Array(buf), { mergePages: true })
    const text = String(out?.text || '').trim().slice(0, MAX_CHARS)
    return text ? { text } : { text: '', note: 'No selectable text in PDF (may be scanned)' }
  }

  if (ext === 'docx' || mime.includes('wordprocessingml')) {
    const zip = new AdmZip(buf)
    const parts = zip.getEntries()
      .filter((e) => /^word\/(document|header\d+|footer\d+)\.xml$/i.test(e.entryName))
      .map((e) => stripXml(e.getData().toString('utf8')))
    const text = parts.filter(Boolean).join('\n\n').slice(0, MAX_CHARS)
    return { text }
  }

  if (ext === 'pptx' || mime.includes('presentationml')) {
    const zip = new AdmZip(buf)
    const slides = zip.getEntries()
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
      .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }))
      .map((e, i) => `Slide ${i + 1}:\n${stripXml(e.getData().toString('utf8'))}`)
    return { text: slides.join('\n\n').slice(0, MAX_CHARS) }
  }

  if (ext === 'xlsx' || mime.includes('spreadsheetml')) {
    const zip = new AdmZip(buf)
    const parts = []
    const shared = zip.getEntry('xl/sharedStrings.xml')
    if (shared) parts.push(stripXml(shared.getData().toString('utf8')))
    for (const e of zip.getEntries().filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(x.entryName))) {
      parts.push(stripXml(e.getData().toString('utf8')))
    }
    return { text: parts.filter(Boolean).join('\n').slice(0, MAX_CHARS) }
  }

  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return ocrImageWithNvidia(buf, mime || `image/${ext === 'jpg' ? 'jpeg' : ext}`)
  }

  return { text: '', note: 'Unsupported document format' }
}
