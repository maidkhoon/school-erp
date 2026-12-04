import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { Alert, Badge, EmptyState, Field, PageHeader, PromptModal } from '../components/ui'

const label = (s) => `${s.name} (${s.admission_no}${s.class_name ? `, ${s.class_name} ${s.section || ''}` : ''})`

function Picker({ list, set, id }) {
  const [search, setSearch] = useState('')
  const [found, setFound] = useState([])
  useEffect(() => {
    if (search.trim().length < 2) { setFound([]); return }
    const t = setTimeout(() => api(`/parents/students?search=${encodeURIComponent(search.trim())}`).then(setFound).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [search])
  return (
    <div className="sm:col-span-2">
      <Field id={id} label="Find student (name or admission no.) *">
        <input id={id} className="inp" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" placeholder="Type at least 2 characters…" />
      </Field>
      {found.length > 0 && (
        <ul className="mt-1.5 divide-y divide-[var(--navy-border)] rounded-xl border border-[var(--navy-border)] bg-surface shadow-sm">
          {found.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="w-full px-3.5 py-2.5 text-left text-sm hover:bg-[var(--navy-soft)]"
                onClick={() => { if (!list.some((x) => x.id === s.id)) set([...list, s]); setSearch('') }}
              >
                {label(s)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {list.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--navy-soft)] px-3 py-1 text-sm font-medium text-navy">
            {s.class_name ? label(s) : s.name}
            <button type="button" aria-label={`Remove ${s.name}`} className="ml-1 font-bold hover:text-danger" onClick={() => set(list.filter((x) => x.id !== s.id))}>×</button>
          </span>
        ))}
      </div>
    </div>
  )
}

function StudentLogins() {
  const [list, setList] = useState([])
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({ username: '', password: '', email: '', phone: '' })
  const [picked, setPicked] = useState([])
  const [pwUser, setPwUser] = useState(null)

  const load = useCallback(() => api('/parents/student-logins').then(setList), [])
  useEffect(() => { load() }, [load])

  async function create(e) {
    e.preventDefault()
    try {
      await api('/parents/student-logins', { method: 'POST', body: { ...form, studentId: picked[0].id } })
      setForm({ username: '', password: '', email: '', phone: '' }); setPicked([]); setMsg({ text: 'Student login created.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function patch(id, body, ok) {
    try { await api(`/auth/users/${id}`, { method: 'PUT', body }); setMsg({ text: ok }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <section className="space-y-4 pt-2" aria-labelledby="sl-h">
      <h3 id="sl-h" className="text-lg font-bold text-navy">Student logins (for private chat &amp; progress)</h3>
      <Alert msg={msg} />
      <form onSubmit={create} className="card grid gap-4 sm:grid-cols-2" aria-label="Create student login">
        <Picker id="sl" list={picked} set={(l) => setPicked(l.slice(-1))} />
        <Field id="su" label="Username *"><input id="su" className="inp" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required autoComplete="off" /></Field>
        <Field id="sp" label="Password * (8+ chars)"><input id="sp" type="password" minLength={8} className="inp" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" /></Field>
        <Field id="se" label="Email (for password reset)"><input id="se" type="email" className="inp" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field id="sph" label="Mobile (for OTP login)"><input id="sph" type="tel" className="inp" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        <div className="sm:col-span-2"><button className="btn btn-saf" disabled={!picked.length}>Create student login</button></div>
      </form>

      {list.map((s) => (
        <div key={s.id} className={`card flex flex-wrap items-center justify-between gap-3 ${s.active ? '' : 'opacity-65'}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">{s.student_name}</span>
            <span className="text-sm text-muted">({s.admission_no}) @{s.username}</span>
            {s.phone && <span className="text-xs text-muted">· {s.phone}</span>}
            {!s.active && <Badge tone="danger">Disabled</Badge>}
          </div>
          <div className="flex flex-wrap gap-2 text-xs sm:gap-3 sm:text-sm">
            <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => setPwUser(s)}>Reset password</button>
            <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => patch(s.id, { active: !s.active }, s.active ? 'Login disabled.' : 'Login enabled.')}>
              {s.active ? 'Disable' : 'Enable'}
            </button>
          </div>
        </div>
      ))}

      <PromptModal
        open={!!pwUser}
        onClose={() => setPwUser(null)}
        title={`Reset password for ${pwUser?.username}`}
        label="New password (8+ characters)"
        type="password"
        minLength={8}
        onSubmit={(pw) => {
          const u = pwUser
          setPwUser(null)
          patch(u.id, { password: pw }, 'Password changed.')
        }}
      />
    </section>
  )
}

export default function Parents() {
  const [parents, setParents] = useState([])
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({ name: '', username: '', password: '', email: '', phone: '' })
  const [picked, setPicked] = useState([])
  const [relink, setRelink] = useState(null)
  const [pwUser, setPwUser] = useState(null)

  const load = useCallback(() => api('/parents').then(setParents), [])
  useEffect(() => { load() }, [load])

  async function create(e) {
    e.preventDefault()
    try {
      await api('/parents', { method: 'POST', body: { ...form, studentIds: picked.map((s) => s.id) } })
      setForm({ name: '', username: '', password: '', email: '', phone: '' }); setPicked([])
      setMsg({ text: 'Parent login created.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function saveRelink() {
    try {
      await api(`/parents/${relink.id}/students`, { method: 'PUT', body: { studentIds: relink.picked.map((s) => s.id) } })
      setRelink(null); setMsg({ text: 'Linked students updated.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function patch(id, body, ok) {
    try { await api(`/auth/users/${id}`, { method: 'PUT', body }); setMsg({ text: ok }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Parent & student logins" subtitle="Create parent portal logins (with optional email/mobile for OTP & password reset) and link children." />
      <Alert msg={msg} />

      <form onSubmit={create} className="card grid gap-4 sm:grid-cols-2" aria-label="Create parent login">
        <h3 className="text-lg font-bold text-navy sm:col-span-2">Create a parent login</h3>
        <Field id="pn" label="Parent name *"><input id="pn" className="inp" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
        <Field id="pu" label="Username *"><input id="pu" className="inp" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required autoComplete="off" /></Field>
        <Field id="pp" label="Password * (8+ chars)"><input id="pp" type="password" minLength={8} className="inp" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" /></Field>
        <Field id="pe" label="Email (for self-service password reset)"><input id="pe" type="email" className="inp" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field id="pph" label="Mobile (for OTP login)"><input id="pph" type="tel" className="inp" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="10-digit mobile" /></Field>
        <Picker id="ps" list={picked} set={setPicked} />
        <div className="sm:col-span-2"><button className="btn btn-saf" disabled={!picked.length}>Create parent login</button></div>
      </form>

      <div className="space-y-3">
        {parents.map((p) => (
          <div key={p.id} className={`card space-y-2 ${p.active ? '' : 'opacity-65'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">{p.name}</span>
                <span className="text-sm text-muted">@{p.username}</span>
                <span className="text-xs text-muted">{p.email || 'no email'} · {p.phone || 'no mobile'}</span>
                {!p.active && <Badge tone="danger">Disabled</Badge>}
              </div>
              <div className="flex flex-wrap gap-2 text-xs sm:gap-3 sm:text-sm">
                <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => setPwUser(p)}>Reset password</button>
                <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => patch(p.id, { active: !p.active }, p.active ? 'Login disabled.' : 'Login enabled.')}>
                  {p.active ? 'Disable' : 'Enable'}
                </button>
                <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-medium text-navy underline sm:bg-transparent sm:p-0" onClick={() => setRelink({ id: p.id, picked: p.students })}>Change students</button>
              </div>
            </div>
            <p className="text-sm text-muted">Children: <strong className="font-medium text-ink">{p.students.map((s) => s.name).join(', ') || 'none'}</strong></p>
            {relink?.id === p.id && (
              <div className="mt-3 grid gap-3 rounded-xl border border-[var(--navy-border)] bg-surface-2/50 p-3.5">
                <Picker id={`pr${p.id}`} list={relink.picked} set={(l) => setRelink({ ...relink, picked: l })} />
                <div className="flex gap-2">
                  <button type="button" className="btn btn-saf" disabled={!relink.picked.length} onClick={saveRelink}>Save</button>
                  <button type="button" className="btn btn-alt" onClick={() => setRelink(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        ))}
        {!parents.length && <EmptyState title="No parent logins yet" body="Create a parent login above and link one or more students." />}
      </div>

      <PromptModal
        open={!!pwUser}
        onClose={() => setPwUser(null)}
        title={`Reset password for ${pwUser?.username}`}
        label="New password (8+ characters)"
        type="password"
        minLength={8}
        onSubmit={(pw) => {
          const u = pwUser
          setPwUser(null)
          patch(u.id, { password: pw }, 'Password changed.')
        }}
      />

      <StudentLogins />
    </div>
  )
}
