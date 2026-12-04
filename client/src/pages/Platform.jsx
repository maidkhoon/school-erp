import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { Alert, Badge, EmptyState, Field, Modal, PageHeader, StatCard } from '../components/ui'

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
      setForm(blank); setMsg({ text: `School created. Admin signs in with school code "${r.school}" and the username/password you set.` }); load()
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
  const [backup, setBackup] = useState(undefined)
  useEffect(() => { api('/platform/backup').then(setBackup).catch(() => setBackup(undefined)) }, [])
  const ageH = backup ? (Date.now() - new Date(backup.last_ok_at)) / 3600000 : null

  async function setPrice(p, value) {
    const priceMonthly = value === '' ? null : Number(value)
    try { await api(`/platform/plans/${p.id}`, { method: 'PATCH', body: { priceMonthly } }); setMsg({ text: `${p.name} price saved.` }) } catch (e) { setMsg({ err: true, text: e.message }) }
  }

  // Record payment modal
  const [payTarget, setPayTarget] = useState(null)
  const [payForm, setPayForm] = useState({ amount: '', months: '12', note: '' })
  async function submitPayment(e) {
    e.preventDefault()
    const s = payTarget
    try {
      await api(`/platform/schools/${s.id}/payments`, {
        method: 'POST',
        body: { amount: Number(payForm.amount), months: Number(payForm.months), planId: s.plan_id, note: payForm.note },
      })
      setPayTarget(null)
      setPayForm({ amount: '', months: '12', note: '' })
      setMsg({ text: 'Payment recorded, access extended.' })
      load()
      setHistory(null)
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function toggleHistory(id) {
    if (history?.id === id) return setHistory(null)
    setHistory({ id, rows: await api(`/platform/schools/${id}/payments`) })
  }

  // Reset school admin password
  const [rp, setRp] = useState(null)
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
    <div className="space-y-6">
      <PageHeader title="Platform console" subtitle="Manage schools, plans, payments, system errors, and off-site backups." />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Schools" value={schools.length} tone="brand" />
        <StatCard label="Open errors" value={open.length} tone={open.length ? 'danger' : 'success'} />
        <StatCard
          label="Off-site backup"
          value={backup === undefined ? '…' : backup ? (ageH <= 36 ? 'Healthy' : 'Stale') : 'Not set'}
          tone={backup && ageH <= 36 ? 'success' : 'danger'}
          hint={backup ? new Date(backup.last_ok_at).toLocaleString('en-IN') : 'See DEPLOY.md'}
        />
      </div>

      {backup !== undefined && (!backup || ageH > 36) && (
        <Alert msg={{ err: true, text: backup ? `Last off-site backup was ${Math.round(ageH)} hours ago. Check the backup schedule.` : 'No off-site backup has been recorded yet. Set it up (see DEPLOY.md) before onboarding schools.' }} />
      )}

      <div className="card space-y-3">
        <h3 className="text-base font-bold text-navy">Plan prices (₹ per month)</h3>
        <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:gap-4">
          {plans.map((p) => (
            <Field key={p.id} id={`pr-${p.id}`} label={`${p.name} (${p.max_students ?? 'unlimited'})`} className="sm:w-40">
              <input id={`pr-${p.id}`} type="number" min="0" className="inp" defaultValue={p.price_monthly ?? ''} placeholder="not set" onBlur={(e) => setPrice(p, e.target.value)} />
            </Field>
          ))}
        </div>
      </div>

      <div className="card space-y-2" aria-label="Errors">
        <h3 className="text-base font-bold text-navy">System errors ({open.length} open)</h3>
        {open.length === 0 ? (
          <p className="text-sm text-muted">Nothing broken right now.</p>
        ) : (
          open.map((e) => (
            <details key={e.id} className="rounded-xl border border-[var(--navy-border)] bg-surface-2/40 p-3 text-sm">
              <summary className="cursor-pointer">
                <span className="font-semibold text-ink">{e.message}</span>{' '}
                <span className="text-xs text-muted">· {e.source} · {e.count}× · last {new Date(e.last_at).toLocaleString('en-IN')}{e.path ? ` · ${e.path}` : ''}</span>
              </summary>
              {e.stack && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-2 text-xs text-ink">{e.stack}</pre>}
              <button type="button" className="btn btn-alt mt-2 !min-h-9 !text-xs" onClick={() => resolveError(e.id)}>Mark resolved</button>
            </details>
          ))
        )}
      </div>

      <form onSubmit={createSchool} className="card grid gap-4 sm:grid-cols-2" aria-label="Create school">
        <h3 className="text-base font-bold text-navy sm:col-span-2">Create a school</h3>
        <Field id="ns" label="School name *"><input id="ns" className="inp" required {...f('schoolName')} /></Field>
        <Field id="nc" label="School code *" hint="3–30 letters, numbers, hyphens"><input id="nc" className="inp" required autoComplete="off" {...f('slug')} /></Field>
        <Field id="na" label="Admin name *"><input id="na" className="inp" required {...f('adminName')} /></Field>
        <Field id="nu" label="Admin username *"><input id="nu" className="inp" required autoComplete="off" {...f('username')} /></Field>
        <Field id="np" label="Admin password * (8+ chars)"><input id="np" type="password" minLength={8} className="inp" required autoComplete="new-password" {...f('password')} /></Field>
        <Field id="ne" label="Admin email (for password reset)"><input id="ne" type="email" className="inp" {...f('email')} /></Field>
        <Field id="nl" label="Plan"><select id="nl" className="inp" {...f('planId')}>{PLANS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field id="nd" label="Access days" hint="Leave empty for no expiry"><input id="nd" type="number" min="1" className="inp" {...f('days')} /></Field>
        <div className="sm:col-span-2"><button className="btn btn-saf">Create school</button></div>
      </form>

      <div className="space-y-3">
        <h3 className="text-lg font-bold text-navy">Schools on the platform ({schools.length})</h3>
        <Alert msg={msg} />
        {schools.map((s) => (
          <div key={s.id} className={`card space-y-3 ${s.status === 'suspended' ? 'opacity-70' : ''}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-navy">{s.name}</span>
                <span className="rounded bg-surface-2 px-2 py-0.5 font-mono text-xs text-muted">{s.slug}</span>
                <Badge tone={s.status === 'active' ? 'success' : 'danger'}>{s.status}</Badge>
              </div>
              <span className="text-xs font-medium text-muted">{s.students} students · {s.users} logins</span>
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex flex-wrap items-end justify-between gap-2.5">
                <Field id={`p${s.id}`} label="Plan" className="w-36">
                  <select id={`p${s.id}`} className="inp" value={s.plan_id} onChange={(e) => patch(s.id, { planId: e.target.value }, 'Plan changed.')}>
                    {PLANS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <div className="pb-1 text-xs text-muted">Access until: <strong className="text-ink">{when(s.valid_until)}</strong></div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <button type="button" className="btn btn-alt !min-h-10 !text-xs" onClick={() => patch(s.id, { extendDays: 30 }, 'Extended by 30 days.')}>+30 days</button>
                <button type="button" className="btn btn-alt !min-h-10 !text-xs" onClick={() => patch(s.id, { status: s.status === 'active' ? 'suspended' : 'active' }, s.status === 'active' ? 'School suspended.' : 'School activated.')}>
                  {s.status === 'active' ? 'Suspend' : 'Activate'}
                </button>
                <button type="button" className="btn btn-saf col-span-2 !min-h-10 !text-xs sm:col-span-1" onClick={() => { setPayTarget(s); setPayForm({ amount: '', months: '12', note: '' }) }}>
                  Record payment
                </button>
                <button type="button" className="btn btn-alt !min-h-10 !text-xs" onClick={() => toggleHistory(s.id)}>
                  {history?.id === s.id ? 'Hide payments' : 'Payments'}
                </button>
                <button type="button" className="btn btn-alt !min-h-10 !text-xs" onClick={() => openReset(s)}>
                  {rp?.schoolId === s.id ? 'Close reset' : 'Reset password'}
                </button>
              </div>
            </div>

            {rp?.schoolId === s.id && (rp.admins.length ? (
              <form onSubmit={submitReset} className="flex flex-wrap items-end gap-3 rounded-xl border border-[var(--navy-border)] bg-surface-2/50 p-3.5 text-sm" aria-label={`Reset admin password for ${s.name}`}>
                <Field id={`ra${s.id}`} label="Admin">
                  <select id={`ra${s.id}`} className="inp" value={rp.userId} onChange={(e) => setRp({ ...rp, userId: Number(e.target.value), done: null })}>
                    {rp.admins.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.username}){a.active ? '' : ' - disabled'}</option>)}
                  </select>
                </Field>
                <Field id={`rn${s.id}`} label="New password (8+ chars)">
                  <input id={`rn${s.id}`} className="inp" minLength={8} required autoComplete="off" value={rp.password} onChange={(e) => setRp({ ...rp, password: e.target.value })} />
                </Field>
                <button type="button" className="btn btn-alt" onClick={genPassword}>Generate</button>
                <button className="btn btn-saf">Set password</button>
                {rp.done && (
                  <p role="status" className="w-full text-sm text-forest">
                    Password changed; that admin is signed out everywhere. New password (shown once):{' '}
                    <strong className="select-all rounded bg-white px-1.5 py-0.5 font-mono">{rp.done}</strong>
                  </p>
                )}
              </form>
            ) : <p className="text-sm text-muted">This school has no admin login.</p>)}

            {history?.id === s.id && (history.rows.length ? (
              <div className="overflow-x-auto rounded-xl border border-[var(--navy-border)]">
                <table className="w-full text-sm">
                  <tbody>
                    {history.rows.map((p) => (
                      <tr key={p.id}>
                        <td>{p.paid_on}</td>
                        <td className="font-semibold">₹{p.amount.toLocaleString('en-IN')}</td>
                        <td>{p.months} mo · {p.plan_id}</td>
                        <td>until {when(p.valid_to)}</td>
                        <td className="text-muted">{p.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="text-sm text-muted">No payments recorded.</p>)}
          </div>
        ))}
        {!schools.length && <EmptyState title="No schools yet" body="Use the form above to create the first school." />}
      </div>

      <Modal open={!!payTarget} onClose={() => setPayTarget(null)} title={`Record payment · ${payTarget?.name || ''}`} maxWidth="max-w-sm">
        <form onSubmit={submitPayment} className="space-y-4">
          <Field id="pay-amt" label="Amount received (₹) *">
            <input id="pay-amt" type="number" min="1" className="inp" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} required autoFocus />
          </Field>
          <Field id="pay-mo" label="Months paid for *">
            <input id="pay-mo" type="number" min="1" className="inp" value={payForm.months} onChange={(e) => setPayForm({ ...payForm, months: e.target.value })} required />
          </Field>
          <Field id="pay-note" label="Note (UPI / cheque ref, optional)">
            <input id="pay-note" className="inp" value={payForm.note} onChange={(e) => setPayForm({ ...payForm, note: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-alt" onClick={() => setPayTarget(null)}>Cancel</button>
            <button className="btn btn-saf">Record payment</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
