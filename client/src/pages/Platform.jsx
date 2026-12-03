import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'

const PLANS = [['trial', 'Free Trial'], ['starter', 'Starter'], ['standard', 'Standard'], ['unlimited', 'Unlimited']]
const when = (d) => (d ? new Date(d).toLocaleDateString('en-IN') : 'No expiry')

export default function Platform() {
  const [schools, setSchools] = useState([])
  const [msg, setMsg] = useState(null)
  const load = useCallback(() => api('/platform/schools').then(setSchools).catch((e) => setMsg({ err: true, text: e.message })), [])
  useEffect(() => { load() }, [load])

  async function patch(id, body, ok) {
    try { await api(`/platform/schools/${id}`, { method: 'PATCH', body }); setMsg({ text: ok }); load() } catch (e) { setMsg({ err: true, text: e.message }) }
  }

  const blank = { schoolName: '', slug: '', adminName: '', username: '', password: '', email: '', planId: 'trial', days: '' }
  const [form, setForm] = useState(blank)
  const f = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) })
  async function createSchool(e) {
    e.preventDefault()
    try {
      const r = await api('/platform/schools', { method: 'POST', body: form })
      setForm(blank); setMsg({ text: `School created. Admin logs in with school code "${r.school}" and the username/password you set.` }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  const [plans, setPlans] = useState([])
  const [history, setHistory] = useState(null)
  useEffect(() => { api('/platform/plans').then(setPlans) }, [])

  const [errors, setErrors] = useState([])
  const loadErrors = useCallback(() => api('/platform/errors').then(setErrors).catch(() => {}), [])
  useEffect(() => { loadErrors() }, [loadErrors])
  async function resolveError(id) {
    try { await api(`/platform/errors/${id}/resolve`, { method: 'POST' }); loadErrors() } catch (e) { setMsg({ err: true, text: e.message }) }
  }
  const open = errors.filter((e) => !e.resolved_at)
  const [backup, setBackup] = useState(undefined) // undefined = loading, null = never recorded
  useEffect(() => { api('/platform/backup').then(setBackup).catch(() => setBackup(undefined)) }, [])
  const ageH = backup ? (Date.now() - new Date(backup.last_ok_at)) / 3600000 : null

  async function setPrice(p, value) {
    const priceMonthly = value === '' ? null : Number(value)
    try { await api(`/platform/plans/${p.id}`, { method: 'PATCH', body: { priceMonthly } }); setMsg({ text: `${p.name} price saved.` }) } catch (e) { setMsg({ err: true, text: e.message }) }
  }
  async function recordPayment(s) {
    const amount = prompt(`Amount received from ${s.name} (rupees):`)
    if (!amount) return
    const months = prompt('Months paid for:', '12')
    if (!months) return
    const note = prompt('Note (UPI/cheque reference, optional):') || ''
    try {
      await api(`/platform/schools/${s.id}/payments`, { method: 'POST', body: { amount: Number(amount), months: Number(months), planId: s.plan_id, note } })
      setMsg({ text: 'Payment recorded, access extended.' }); load(); setHistory(null)
    } catch (e) { setMsg({ err: true, text: e.message }) }
  }
  async function toggleHistory(id) {
    if (history?.id === id) return setHistory(null)
    setHistory({ id, rows: await api(`/platform/schools/${id}/payments`) })
  }

  // Reset a school admin's password: panel lists that school's admins; owner types a password or generates one (shown once)
  const [rp, setRp] = useState(null) // { schoolId, admins, userId, password, done }
  async function openReset(s) {
    if (rp?.schoolId === s.id) return setRp(null)
    try {
      const admins = await api(`/platform/schools/${s.id}/admins`)
      setRp({ schoolId: s.id, admins, userId: admins[0]?.id ?? '', password: '', done: null })
    } catch (e) { setMsg({ err: true, text: e.message }) }
  }
  function genPassword() {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    const b = crypto.getRandomValues(new Uint8Array(12))
    setRp((r) => ({ ...r, password: Array.from(b, (x) => chars[x % chars.length]).join('') }))
  }
  async function submitReset(e) {
    e.preventDefault()
    try {
      await api(`/platform/schools/${rp.schoolId}/admins/${rp.userId}/password`, { method: 'POST', body: { password: rp.password } })
      setRp((r) => ({ ...r, done: r.password, password: '' }))
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <h2 className="font-serif text-lg text-navy">Plan prices (₹ per month)</h2>
        <div className="mt-2 flex flex-wrap gap-4 text-sm">{plans.map((p) => (
          <div key={p.id}><label htmlFor={`pr-${p.id}`} className="font-semibold">{p.name} ({p.max_students ?? 'unlimited'} students)</label>
            <input id={`pr-${p.id}`} type="number" min="0" className="inp mt-1 w-32" defaultValue={p.price_monthly ?? ''} placeholder="not set" onBlur={(e) => setPrice(p, e.target.value)} /></div>
        ))}</div>
      </div>
      {backup !== undefined && (
        <p role={backup && ageH <= 36 ? 'status' : 'alert'} className={`card text-sm ${backup && ageH <= 36 ? '' : 'text-red-700'}`}>
          {backup ? <>Last off-site backup: <strong>{new Date(backup.last_ok_at).toLocaleString('en-IN')}</strong> ({Math.round(backup.size_bytes / 1024)} KB, encrypted){ageH > 36 && ' — more than 36 hours ago, check the schedule'}</> : 'No off-site backup has been recorded yet. Set it up (see DEPLOY.md) before you sell.'}
        </p>
      )}
      <div className="card space-y-2" aria-label="Errors">
        <h2 className="font-serif text-lg text-navy">Errors ({open.length} open)</h2>
        {open.length === 0 ? <p className="text-sm text-navy/70">Nothing broken right now.</p> : open.map((e) => (
          <details key={e.id} className="rounded border border-navy/15 p-2 text-sm">
            <summary className="cursor-pointer"><span className="font-medium">{e.message}</span> <span className="text-navy/60">· {e.source} · {e.count}× · last {new Date(e.last_at).toLocaleString('en-IN')}{e.path ? ` · ${e.path}` : ''}</span></summary>
            {e.stack && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs text-navy/80">{e.stack}</pre>}
            <button className="btn btn-alt mt-2" onClick={() => resolveError(e.id)}>Mark resolved</button>
          </details>
        ))}
      </div>
      <form onSubmit={createSchool} className="card grid gap-3 sm:grid-cols-2" aria-label="Create school">
        <h2 className="font-serif text-lg text-navy sm:col-span-2">Create a school</h2>
        <div><label htmlFor="ns" className="text-sm font-semibold">School name *</label><input id="ns" className="inp mt-1" required {...f('schoolName')} /></div>
        <div><label htmlFor="nc" className="text-sm font-semibold">School code * (3-30 letters, numbers, hyphens)</label><input id="nc" className="inp mt-1" required autoComplete="off" {...f('slug')} /></div>
        <div><label htmlFor="na" className="text-sm font-semibold">Admin name *</label><input id="na" className="inp mt-1" required {...f('adminName')} /></div>
        <div><label htmlFor="nu" className="text-sm font-semibold">Admin username *</label><input id="nu" className="inp mt-1" required autoComplete="off" {...f('username')} /></div>
        <div><label htmlFor="np" className="text-sm font-semibold">Admin password * (8+ chars)</label><input id="np" type="password" minLength={8} className="inp mt-1" required autoComplete="new-password" {...f('password')} /></div>
        <div><label htmlFor="ne" className="text-sm font-semibold">Admin email (for password reset)</label><input id="ne" type="email" className="inp mt-1" {...f('email')} /></div>
        <div><label htmlFor="nl" className="text-sm font-semibold">Plan</label><select id="nl" className="inp mt-1" {...f('planId')}>{PLANS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div><label htmlFor="nd" className="text-sm font-semibold">Access days (empty = no expiry)</label><input id="nd" type="number" min="1" className="inp mt-1" {...f('days')} /></div>
        <button className="btn btn-saf sm:col-span-2 sm:w-fit">Create school</button>
      </form>
      <h2 className="font-serif text-xl text-navy">Schools on the platform ({schools.length})</h2>
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}
      {schools.map((s) => (
        <div key={s.id} className={`card space-y-2 ${s.status === 'suspended' ? 'opacity-70' : ''}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p><span className="font-medium">{s.name}</span> <span className="text-sm text-navy/60">code: {s.slug}</span></p>
            <span className="text-sm">{s.students} students · {s.users} logins</span>
          </div>
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <div>
              <label htmlFor={`p${s.id}`} className="font-semibold">Plan</label>
              <select id={`p${s.id}`} className="inp mt-1" value={s.plan_id} onChange={(e) => patch(s.id, { planId: e.target.value }, 'Plan changed.')}>
                {PLANS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <p>Access until: <strong>{when(s.valid_until)}</strong></p>
            <button className="btn btn-alt" onClick={() => patch(s.id, { extendDays: 30 }, 'Extended by 30 days.')}>+30 days</button>
            <button className="btn btn-alt" onClick={() => patch(s.id, { status: s.status === 'active' ? 'suspended' : 'active' }, s.status === 'active' ? 'School suspended.' : 'School activated.')}>
              {s.status === 'active' ? 'Suspend' : 'Activate'}
            </button>
            <button className="btn btn-saf" onClick={() => recordPayment(s)}>Record payment</button>
            <button className="btn btn-alt" onClick={() => toggleHistory(s.id)}>{history?.id === s.id ? 'Hide payments' : 'Payments'}</button>
            <button className="btn btn-alt" onClick={() => openReset(s)}>{rp?.schoolId === s.id ? 'Close reset' : 'Reset admin password'}</button>
          </div>
          {rp?.schoolId === s.id && (rp.admins.length ? (
            <form onSubmit={submitReset} className="flex flex-wrap items-end gap-3 rounded border border-navy/15 p-3 text-sm" aria-label={`Reset admin password for ${s.name}`}>
              <div><label htmlFor={`ra${s.id}`} className="font-semibold">Admin</label>
                <select id={`ra${s.id}`} className="inp mt-1" value={rp.userId} onChange={(e) => setRp({ ...rp, userId: Number(e.target.value), done: null })}>
                  {rp.admins.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.username}){a.active ? '' : ' - disabled'}</option>)}
                </select></div>
              <div><label htmlFor={`rn${s.id}`} className="font-semibold">New password (8+ chars)</label>
                <input id={`rn${s.id}`} className="inp mt-1" minLength={8} required autoComplete="off" value={rp.password} onChange={(e) => setRp({ ...rp, password: e.target.value })} /></div>
              <button type="button" className="btn btn-alt" onClick={genPassword}>Generate</button>
              <button className="btn btn-saf">Set password</button>
              {rp.done && <p role="status" className="w-full text-forest">Password changed; that admin is signed out everywhere. New password (shown once, share it safely): <strong className="select-all font-mono">{rp.done}</strong></p>}
            </form>
          ) : <p className="text-sm text-navy/70">This school has no admin login.</p>)}
          {history?.id === s.id && (history.rows.length ? (
            <table className="w-full text-sm"><tbody>{history.rows.map((p) => (
              <tr key={p.id}><td>{p.paid_on}</td><td>₹{p.amount.toLocaleString('en-IN')}</td><td>{p.months} mo · {p.plan_id}</td><td>until {when(p.valid_to)}</td><td className="text-navy/60">{p.note}</td></tr>
            ))}</tbody></table>
          ) : <p className="text-sm text-navy/70">No payments recorded.</p>)}
        </div>
      ))}
      {!schools.length && <p className="card">No schools yet.</p>}
    </div>
  )
}
