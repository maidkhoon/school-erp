import { useEffect, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, Field, PageHeader } from '../components/ui'

function toLogo(file) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const k = Math.min(1, 256 / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k))
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(url)
      resolve(c.toDataURL('image/png'))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not an image the browser can read')) }
    img.src = url
  })
}

export default function Settings() {
  const { user, reload } = useAuth()
  const s = user.school
  const [color, setColor] = useState(s.brandColor || '#0f2742')
  const [address, setAddress] = useState(s.address || '')
  const [phone, setPhone] = useState(s.phone || '')
  const [msg, setMsg] = useState(null)

  async function save(body, ok) {
    try { await api('/auth/branding', { method: 'PUT', body }); await reload(); setMsg({ text: ok }) } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function pickLogo(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try { await save({ logo: await toLogo(f) }, 'Logo saved.') } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="School profile & branding" subtitle="Customize your school logo, accent color, and contact details for receipts and report cards." />
      <Alert msg={msg} />

      <section className="card space-y-4" aria-label="Logo">
        <h3 className="text-base font-bold text-navy">School logo</h3>
        <div className="flex flex-wrap items-center gap-4">
          {s.logo ? (
            <img src={s.logo} alt="Current school logo" className="h-20 w-20 rounded-xl border border-[var(--navy-border)] bg-white object-contain p-1" />
          ) : (
            <div className="flex h-20 w-20 items-center justify-center rounded-xl border border-dashed border-[var(--navy-border)] bg-surface-2 text-xs text-muted">No logo</div>
          )}
          <div className="space-y-2 text-sm">
            <label htmlFor="logo" className="btn btn-alt cursor-pointer">
              Upload logo (PNG, JPEG, WebP)
              <input id="logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={pickLogo} className="sr-only" />
            </label>
            {s.logo && (
              <div>
                <button type="button" className="text-xs font-semibold text-danger underline" onClick={() => save({ logo: null }, 'Logo removed.')}>
                  Remove logo
                </button>
              </div>
            )}
          </div>
        </div>
        <p className="text-xs text-muted">Shown in the app header, on fee receipts, and on report cards.</p>
      </section>

      <form
        className="card grid gap-4 sm:grid-cols-2"
        aria-label="School details"
        onSubmit={(e) => { e.preventDefault(); save({ brandColor: color, address: address.trim() || null, phone: phone.trim() || null }, 'Saved.') }}
      >
        <h3 className="text-base font-bold text-navy sm:col-span-2">Accent colour &amp; contact details</h3>
        <Field id="bc" label="Main colour" hint="Dark colours keep text readable and contrast accessible.">
          <div className="flex items-center gap-3">
            <input id="bc" type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-11 w-16 cursor-pointer rounded-lg border border-[var(--navy-border)] bg-white p-1" />
            <span className="font-mono text-sm text-ink">{color}</span>
            {s.brandColor && (
              <button type="button" className="text-sm font-medium text-navy underline" onClick={() => { setColor('#0f2742'); save({ brandColor: null }, 'Colour reset.') }}>
                Reset
              </button>
            )}
          </div>
        </Field>
        <Field id="ph" label="Phone"><input id="ph" className="inp" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} /></Field>
        <Field id="ad" label="Address (printed on receipts and report cards)" className="sm:col-span-2">
          <input id="ad" className="inp" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} />
        </Field>
        <div className="sm:col-span-2"><button className="btn btn-saf">Save changes</button></div>
      </form>

      <BiometricDevices setMsg={setMsg} />
    </div>
  )
}

function BiometricDevices({ setMsg }) {
  const [devices, setDevices] = useState([])
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [newKey, setNewKey] = useState(null)

  async function load() {
    api('/biometric/devices').then(setDevices).catch(() => {})
  }
  useEffect(() => { load() }, [])

  async function addDevice(e) {
    e.preventDefault()
    try {
      const d = await api('/biometric/devices', { method: 'POST', body: { name, deviceCode: code } })
      setNewKey(d)
      setName(''); setCode('')
      setMsg({ text: `Device "${d.name}" registered. Copy the API key now — it is shown once.` })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function delDevice(id) {
    try { await api(`/biometric/devices/${id}`, { method: 'DELETE' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <section className="card space-y-4" aria-label="Biometric and RFID devices">
      <div>
        <h3 className="text-base font-bold text-navy">Biometric / RFID attendance readers</h3>
        <p className="text-xs text-muted">
          Register school gate scanners to auto-mark daily student &amp; staff attendance via <code className="font-mono">POST /api/integrations/biometric/punch</code>.
        </p>
      </div>

      {newKey && (
        <div className="rounded-xl border border-forest bg-forest-soft p-3 text-xs space-y-1">
          <p className="font-bold text-navy">New device credentials (shown once):</p>
          <p>Device code: <code className="font-mono font-semibold">{newKey.device_code}</code></p>
          <p>Header <code className="font-mono">X-Device-Key</code>: <code className="font-mono font-semibold select-all">{newKey.apiKey}</code></p>
        </div>
      )}

      <form onSubmit={addDevice} className="grid gap-3 sm:grid-cols-3 sm:items-end">
        <Field id="bdn" label="Device name *"><input id="bdn" className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="Main Gate RFID" required /></Field>
        <Field id="bdc" label="Device code *"><input id="bdc" className="inp font-mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="gate-1" minLength={3} required /></Field>
        <button className="btn">Register device</button>
      </form>

      {devices.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><th>Name</th><th>Code</th><th>Status</th><th>Last seen</th><th><span className="sr-only">Action</span></th></tr></thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id}>
                  <td className="font-semibold text-ink">{d.name}</td>
                  <td className="font-mono text-xs">{d.device_code}</td>
                  <td><Badge tone={d.active ? 'success' : 'danger'}>{d.active ? 'Active' : 'Disabled'}</Badge></td>
                  <td className="text-xs text-muted">{d.last_seen_at ? new Date(d.last_seen_at).toLocaleString('en-IN') : 'Never'}</td>
                  <td className="text-right"><button type="button" className="text-xs text-danger underline" onClick={() => delDevice(d.id)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
