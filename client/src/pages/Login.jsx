import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'
import { useI18n } from '../i18n'
import { Alert, Field, Tabs } from '../components/ui'

const KEY = 'erp_school_code'
const saved = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }

export default function Login({ onLogin }) {
  const { lang, setLang, t } = useI18n()
  const [mode, setMode] = useState('password') // 'password' | 'otp'
  const [err, setErr] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [school, setSchool] = useState(saved())
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [otpSent, setOtpSent] = useState(false)

  async function submitPassword(e) {
    e.preventDefault()
    setBusy(true); setErr(''); setInfo('')
    const f = new FormData(e.currentTarget)
    try {
      const sc = String(f.get('school') || '').trim().toLowerCase()
      const d = await api('/auth/login', { method: 'POST', body: { school: sc, username: f.get('username'), password: f.get('password') } })
      try { localStorage.setItem(KEY, sc) } catch { /* ignore */ }
      onLogin(d.token, d.user)
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  async function requestOtp(e) {
    e.preventDefault()
    setBusy(true); setErr(''); setInfo('')
    try {
      const sc = school.trim().toLowerCase()
      const d = await api('/auth/otp/request', { method: 'POST', body: { school: sc, phone } })
      setOtpSent(true)
      setInfo(d.devCode ? `${d.message} (Dev OTP: ${d.devCode})` : d.message)
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  async function verifyOtp(e) {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      const sc = school.trim().toLowerCase()
      const d = await api('/auth/otp/verify', { method: 'POST', body: { school: sc, phone, code } })
      try { localStorage.setItem(KEY, sc) } catch { /* ignore */ }
      onLogin(d.token, d.user)
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-5">
        <div className="flex justify-end">
          <button
            type="button"
            className="rounded-full border border-[var(--navy-border)] bg-surface px-3 py-1 text-xs font-semibold text-navy"
            onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
          >
            {lang === 'en' ? 'हिंदी' : 'English'}
          </button>
        </div>

        <div className="text-center">
          <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="mx-auto h-14 w-auto object-contain" />
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-navy">{PLATFORM.product}</h1>
          <p className="mt-1 text-sm text-muted">Sign in for staff, parents, and students</p>
        </div>

        <div className="card space-y-4 p-5 sm:p-6">
          <Tabs
            items={[['password', t('Password')], ['otp', t('Mobile OTP')]]}
            value={mode}
            onChange={(m) => { setMode(m); setErr(''); setInfo('') }}
            label="Sign in method"
          />

          {mode === 'password' ? (
            <form onSubmit={submitPassword} className="space-y-4" aria-label="Password login form">
              <Field id="school" label={t('School code')} hint="Platform owner: leave this empty.">
                <input
                  id="school"
                  name="school"
                  className="inp"
                  value={school}
                  onChange={(e) => setSchool(e.target.value)}
                  autoCapitalize="none"
                  autoComplete="organization"
                  placeholder="e.g. greenvalley"
                />
              </Field>
              <Field id="username" label={t('Username')}>
                <input id="username" name="username" className="inp" autoComplete="username" required />
              </Field>
              <Field id="password" label={t('Password')}>
                <input id="password" name="password" type="password" className="inp" autoComplete="current-password" required />
              </Field>
              {err && <Alert msg={{ err: true, text: err }} />}
              <button className="btn w-full" disabled={busy}>{busy ? t('Signing in…') : t('Sign in')}</button>
            </form>
          ) : (
            <form onSubmit={otpSent ? verifyOtp : requestOtp} className="space-y-4" aria-label="OTP login form">
              <Field id="otp-school" label={t('School code')}>
                <input
                  id="otp-school"
                  className="inp"
                  value={school}
                  onChange={(e) => setSchool(e.target.value)}
                  autoCapitalize="none"
                  placeholder="e.g. greenvalley"
                />
              </Field>
              <Field id="otp-phone" label={t('Mobile number')}>
                <input
                  id="otp-phone"
                  type="tel"
                  className="inp"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  required
                />
              </Field>
              {otpSent && (
                <Field id="otp-code" label={t('6-digit OTP')}>
                  <input
                    id="otp-code"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    className="inp font-mono tracking-widest"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="123456"
                    required
                  />
                </Field>
              )}
              {err && <Alert msg={{ err: true, text: err }} />}
              {info && <Alert msg={{ err: false, text: info }} />}
              <button className="btn w-full" disabled={busy}>
                {busy ? 'Please wait…' : otpSent ? t('Verify & sign in') : t('Send OTP')}
              </button>
              {otpSent && (
                <button type="button" className="w-full text-center text-xs font-medium text-navy underline" onClick={() => setOtpSent(false)}>
                  Change number or resend OTP
                </button>
              )}
            </form>
          )}

          <div className="flex items-center justify-between pt-1 text-sm">
            <Link to="/forgot" className="font-medium text-navy underline underline-offset-2">{t('Forgot password?')}</Link>
            <Link to="/signup" className="font-medium text-navy underline underline-offset-2">{t('Start free trial')}</Link>
          </div>
        </div>

        <p className="flex justify-center gap-4 text-xs text-muted">
          <Link to="/privacy" className="underline">Privacy Policy</Link>
          <Link to="/terms" className="underline">Terms of Service</Link>
        </p>
        <PoweredBy />
      </div>
    </main>
  )
}
