import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'

const KEY = 'erp_school_code'
const saved = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }

export default function Login({ onLogin }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const f = new FormData(e.currentTarget)
    try {
      const school = String(f.get('school') || '').trim().toLowerCase()
      const d = await api('/auth/login', { method: 'POST', body: { school, username: f.get('username'), password: f.get('password') } })
      try { localStorage.setItem(KEY, school) } catch { /* ignore */ }
      onLogin(d.token, d.user)
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto mt-16 max-w-sm px-4">
      <form onSubmit={submit} className="card space-y-4" aria-labelledby="t">
        <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="mx-auto h-14 w-auto" />
        <h1 id="t" className="text-center font-serif text-2xl text-navy">{PLATFORM.product}</h1>
        <p className="text-sm text-navy/70">Login (staff and parents)</p>
        <div>
          <label htmlFor="school" className="text-sm font-semibold">School code</label>
          <input id="school" name="school" className="inp mt-1" defaultValue={saved()} autoCapitalize="none" autoComplete="organization" placeholder="e.g. greenvalley" />
          <p className="mt-1 text-xs text-navy/60">Platform owner: leave empty.</p>
        </div>
        <div>
          <label htmlFor="username" className="text-sm font-semibold">Username</label>
          <input id="username" name="username" className="inp mt-1" autoComplete="username" required />
        </div>
        <div>
          <label htmlFor="password" className="text-sm font-semibold">Password</label>
          <input id="password" name="password" type="password" className="inp mt-1" autoComplete="current-password" required />
        </div>
        {err && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{err}</p>}
        <button className="btn w-full" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        <p className="text-center text-sm"><Link to="/forgot" className="underline">Forgot password?</Link></p>
        <p className="text-center text-sm">New school? <Link to="/signup" className="underline">Start a free trial</Link></p>
      </form>
      <PoweredBy />
    </main>
  )
}
