import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { Alert, Badge, EmptyState, Field, PageHeader, PromptModal } from '../components/ui'

export default function Users() {
  const [users, setUsers] = useState([])
  const [classes, setClasses] = useState([])
  const [msg, setMsg] = useState(null)
  const [modal, setModal] = useState(null) // { kind: 'email' | 'phone' | 'pw', user }
  const blank = { name: '', username: '', password: '', email: '', phone: '', role: 'teacher', classIds: [] }
  const [nu, setNu] = useState(blank)

  const load = useCallback(() => { api('/auth/users').then(setUsers); api('/classes').then(setClasses) }, [])
  useEffect(() => { load() }, [load])

  const toggle = (arr, id) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id])

  async function add(e) {
    e.preventDefault()
    try { await api('/auth/users', { method: 'POST', body: nu }); setNu(blank); setMsg({ text: 'Login created.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function patch(id, body, ok) {
    try { await api(`/auth/users/${id}`, { method: 'PUT', body }); setMsg({ text: ok }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function exportAll() {
    try {
      const data = await api('/export')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      a.download = `school-export-${new Date().toISOString().slice(0, 10)}.json`
      a.click(); URL.revokeObjectURL(a.href)
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Teachers & staff logins"
        subtitle="Create accounts for teachers, accountants, and admins, and assign classes."
        actions={<button type="button" className="btn btn-alt" onClick={exportAll}>Download all school data</button>}
      />

      <Alert msg={msg} />

      <form onSubmit={add} className="card grid gap-4 sm:grid-cols-2" aria-label="Create login">
        <h3 className="text-lg font-bold text-navy sm:col-span-2">Create a staff login</h3>
        <Field id="un" label="Name *"><input id="un" className="inp" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} required /></Field>
        <Field id="uu" label="Username *"><input id="uu" className="inp" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} required autoComplete="off" /></Field>
        <Field id="up" label="Password * (8+ chars)"><input id="up" type="password" minLength={8} className="inp" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} required autoComplete="new-password" /></Field>
        <Field id="ue" label="Email (for password reset)"><input id="ue" type="email" className="inp" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} autoComplete="off" /></Field>
        <Field id="uph" label="Mobile (for OTP login)"><input id="uph" type="tel" className="inp" value={nu.phone} onChange={(e) => setNu({ ...nu, phone: e.target.value })} placeholder="10-digit mobile" /></Field>
        <Field id="ur" label="Role">
          <select id="ur" className="inp" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
            <option value="teacher">Teacher</option>
            <option value="accountant">Accountant (fees)</option>
            <option value="admin">Admin</option>
          </select>
        </Field>
        {nu.role === 'teacher' && (
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-semibold text-ink">Classes this teacher can mark</legend>
            <div className="mt-2 flex flex-wrap gap-3">
              {classes.map((c) => (
                <label key={c.id} className="flex min-h-10 items-center gap-2 rounded-lg border border-[var(--navy-border)] bg-surface-2/60 px-3 py-1.5 text-sm">
                  <input type="checkbox" checked={nu.classIds.includes(c.id)} onChange={() => setNu({ ...nu, classIds: toggle(nu.classIds, c.id) })} />
                  {c.name} {c.section}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="sm:col-span-2"><button className="btn btn-saf">Create login</button></div>
      </form>

      {!users.length ? (
        <EmptyState title="No staff logins yet" body="Create a teacher or accountant login above." />
      ) : (
        <div className="space-y-3">
          {users.map((u) => (
            <div key={u.id} className={`card space-y-3 ${u.active ? '' : 'opacity-65'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">{u.name}</span>
                  <span className="text-sm text-muted">@{u.username}</span>
                  <Badge tone="brand">{u.role}</Badge>
                  {!u.active && <Badge tone="danger">Disabled</Badge>}
                  <span className="text-xs text-muted">{u.email || 'no email'} · {u.phone || 'no mobile'}</span>
                </div>
                <div className="flex flex-wrap gap-2 text-xs sm:gap-3 sm:text-sm">
                  <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => setModal({ kind: 'email', user: u })}>Email</button>
                  <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => setModal({ kind: 'phone', user: u })}>Mobile</button>
                  <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => setModal({ kind: 'pw', user: u })}>Reset password</button>
                  <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => patch(u.id, { active: !u.active }, u.active ? 'Login disabled.' : 'Login enabled.')}>
                    {u.active ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>
              {u.role === 'teacher' && (
                <div className="flex flex-wrap gap-2 text-sm">
                  {classes.map((c) => (
                    <label key={c.id} className="flex items-center gap-1.5 rounded-lg border border-[var(--navy-border)] px-2.5 py-1">
                      <input type="checkbox" checked={u.class_ids.includes(c.id)} onChange={() => patch(u.id, { classIds: toggle(u.class_ids, c.id) }, 'Classes updated.')} />
                      {c.name} {c.section}
                    </label>
                  ))}
                  {!classes.length && <span className="text-muted">No classes yet.</span>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <PromptModal
        open={modal?.kind === 'email'}
        onClose={() => setModal(null)}
        title={`Email for ${modal?.user?.username}`}
        label="Email address"
        hint="Leave empty to remove."
        type="email"
        required={false}
        defaultValue={modal?.user?.email || ''}
        onSubmit={(val) => {
          const u = modal.user
          setModal(null)
          patch(u.id, { email: val.trim() }, 'Email saved.')
        }}
      />

      <PromptModal
        open={modal?.kind === 'phone'}
        onClose={() => setModal(null)}
        title={`Mobile for ${modal?.user?.username}`}
        label="10-digit mobile number"
        hint="Used for OTP sign in. Leave empty to remove."
        type="tel"
        required={false}
        defaultValue={modal?.user?.phone || ''}
        onSubmit={(val) => {
          const u = modal.user
          setModal(null)
          patch(u.id, { phone: val.trim() }, 'Mobile number saved.')
        }}
      />

      <PromptModal
        open={modal?.kind === 'pw'}
        onClose={() => setModal(null)}
        title={`Reset password for ${modal?.user?.username}`}
        label="New password (8+ characters)"
        type="password"
        minLength={8}
        onSubmit={(val) => {
          const u = modal.user
          setModal(null)
          patch(u.id, { password: val }, 'Password changed.')
        }}
      />
    </div>
  )
}
