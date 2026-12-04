const KEY = 'svm_token'
export const getToken = () => { try { return localStorage.getItem(KEY) } catch { return null } }
export const setToken = (t) => { try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY) } catch { /* ignore */ } }

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && path !== '/auth/login') { setToken(null); window.location.assign('/login') }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data
}

/** Subscribe to an authenticated Server-Sent Events endpoint; returns an unsubscribe fn. */
export function streamSse(path, onMessage) {
  const ctrl = new AbortController()
  ;(async () => {
    try {
      const res = await fetch(`/api${path}`, {
        headers: { Accept: 'text/event-stream', ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
        signal: ctrl.signal,
      })
      if (!res.ok || !res.body) return
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const parts = buf.split('\n\n')
        buf = parts.pop() || ''
        for (const chunk of parts) {
          const line = chunk.split('\n').find((l) => l.startsWith('data: '))
          if (line) try { onMessage(JSON.parse(line.slice(6))) } catch { /* ignore */ }
        }
      }
    } catch { /* aborted or offline */ }
  })()
  return () => ctrl.abort()
}

export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** Indian number -> wa.me digits */
export function waNumber(p) {
  let d = String(p || '').replace(/\D/g, '')
  if (d.startsWith('0')) d = d.slice(1)
  if (d.length === 10) d = '91' + d
  return d.length >= 11 ? d : null
}
export function waLink(phone, text) {
  const n = waNumber(phone)
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null
}
// Set from the logged-in user's school so every school's alerts carry its own name
let schoolName = ''
export const setSchoolName = (n) => { schoolName = n || '' }
export const absentMessage = (s, date) =>
  `Namaste ${s.guardian_name || ''}, aaj (${date}) ${s.name} school me anupasthit (absent) tha. Kripya karan batayein.${schoolName ? ` - ${schoolName}` : ''}`

export function downloadCsv(name, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = name
  a.click()
}

// Logged-in school's look: logo, colour, address. The colour re-themes the app (navy is the main colour).
let branding = {}
export const getBranding = () => branding
export function setBranding(s) {
  branding = s || {}
  document.documentElement.style.setProperty('--color-navy', branding.brandColor || '#0f2742')
}
