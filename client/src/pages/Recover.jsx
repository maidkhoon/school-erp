import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'

const Shell = ({ title, children }) => (
  <main className="mx-auto mt-16 max-w-sm px-4"><div className="card space-y-4"><h1 className="font-serif text-2xl text-navy">{title}</h1>{children}</div></main>
)

// Step 1: ask for a reset link
export function Forgot() {
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault(); setBusy(true); setMsg(null)
    const f = new FormData(e.currentTarget)
    try { const d = await api('/auth/forgot', { method: 'POST', body: { school: String(f.get('school') || '').trim(), username: f.get('username') } }); setMsg({ text: d.message }) }
    catch (x) { setMsg({ err: true, text: x.message }) } finally { setBusy(false) }
  }
  return (
    <Shell title="Forgot password">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-navy/70">We email a reset link to the address saved on your login. No email on file? Ask your school admin to reset it for you.</p>
        <div><label htmlFor="school" className="text-sm font-semibold">School code</label><input id="school" name="school" className="inp mt-1" autoCapitalize="none" placeholder="Platform owner: leave empty" /></div>
        <div><label htmlFor="username" className="text-sm font-semibold">Username</label><input id="username" name="username" className="inp mt-1" autoComplete="username" required /></div>
        {msg && <p role={msg.err ? 'alert' : 'status'} className={`rounded-lg p-3 text-sm ${msg.err ? 'bg-red-50 text-red-800' : 'bg-green-50 text-forest'}`}>{msg.text}</p>}
        <button className="btn w-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        <p className="text-center text-sm"><Link to="/login" className="underline">Back to login</Link></p>
      </form>
    </Shell>
  )
}

// Step 2: the emailed link lands here with ?token=
export function Reset() {
  const [params] = useSearchParams()
  const [msg, setMsg] = useState(null)
  const [done, setDone] = useState(false)
  async function submit(e) {
    e.preventDefault(); setMsg(null)
    const f = new FormData(e.currentTarget)
    if (f.get('password') !== f.get('again')) return setMsg({ err: true, text: 'The two passwords do not match' })
    try { await api('/auth/reset', { method: 'POST', body: { token: params.get('token') || '', password: f.get('password') } }); setDone(true) }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  if (done) return <Shell title="Password changed"><p className="text-sm">You can log in with your new password now.</p><Link to="/login" className="btn block text-center">Go to login</Link></Shell>
  return (
    <Shell title="Choose a new password">
      <form onSubmit={submit} className="space-y-4">
        <div><label htmlFor="password" className="text-sm font-semibold">New password (8+ characters)</label><input id="password" name="password" type="password" minLength={8} className="inp mt-1" autoComplete="new-password" required /></div>
        <div><label htmlFor="again" className="text-sm font-semibold">Type it again</label><input id="again" name="again" type="password" minLength={8} className="inp mt-1" autoComplete="new-password" required /></div>
        {msg && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{msg.text}</p>}
        <button className="btn w-full">Change password</button>
        <p className="text-center text-sm"><Link to="/forgot" className="underline">Need a new link?</Link></p>
      </form>
    </Shell>
  )
}
