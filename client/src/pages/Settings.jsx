import { useState } from 'react'
import { api } from '../api'
import { useAuth } from '../App'

// Shrinks any picked image to at most 256px so the stored logo stays small (well under the 100 KB server limit)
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
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}

      <section className="card space-y-3" aria-label="Logo">
        <h2 className="font-serif text-lg text-navy">Logo</h2>
        <div className="flex items-center gap-4">
          {s.logo ? <img src={s.logo} alt="Current school logo" className="h-20 w-20 rounded border border-navy/20 object-contain" /> : <p className="text-sm text-navy/60">No logo yet.</p>}
          <div className="space-y-2 text-sm">
            <label htmlFor="logo" className="text-sm font-semibold">Upload logo (PNG, JPEG or WebP)</label>
            <input id="logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={pickLogo} className="block" />
            {s.logo && <button type="button" className="underline" onClick={() => save({ logo: null }, 'Logo removed.')}>Remove logo</button>}
          </div>
        </div>
        <p className="text-xs text-navy/60">Shown in the page header, on fee receipts and on report cards.</p>
      </section>

      <form className="card grid gap-3 sm:grid-cols-2" aria-label="School details" onSubmit={(e) => { e.preventDefault(); save({ brandColor: color, address: address.trim() || null, phone: phone.trim() || null }, 'Saved.') }}>
        <h2 className="font-serif text-lg text-navy sm:col-span-2">Colour and contact details</h2>
        <div>
          <label htmlFor="bc" className="text-sm font-semibold">Main colour (dark colours work best)</label>
          <div className="mt-1 flex items-center gap-3">
            <input id="bc" type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-10 w-16 cursor-pointer" />
            <span className="text-sm">{color}</span>
            {s.brandColor && <button type="button" className="text-sm underline" onClick={() => { setColor('#0f2742'); save({ brandColor: null }, 'Colour reset.') }}>Reset</button>}
          </div>
        </div>
        <div><label htmlFor="ph" className="text-sm font-semibold">Phone</label><input id="ph" className="inp mt-1" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} /></div>
        <div className="sm:col-span-2"><label htmlFor="ad" className="text-sm font-semibold">Address (printed on receipts and report cards)</label><input id="ad" className="inp mt-1" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} /></div>
        <button className="btn btn-saf sm:col-span-2 sm:w-fit">Save</button>
      </form>
    </div>
  )
}
