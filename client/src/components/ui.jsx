import { useEffect, useState } from 'react'
import { IconAlert, IconCheck, IconClose } from './Icons'

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-navy sm:text-2xl">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Alert({ msg, className = '' }) {
  if (!msg) return null
  const err = typeof msg === 'string' ? false : !!msg.err
  const text = typeof msg === 'string' ? msg : msg.text
  if (!text) return null
  return (
    <div
      role={err ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm ${
        err
          ? 'border-red-200 bg-red-50 text-danger'
          : 'border-emerald-200 bg-emerald-50 text-forest'
      } ${className}`}
    >
      {err ? <IconAlert className="mt-0.5 h-4 w-4 shrink-0" /> : <IconCheck className="mt-0.5 h-4 w-4 shrink-0" />}
      <span className="min-w-0 flex-1">{text}</span>
    </div>
  )
}

const TONES = {
  neutral: 'bg-surface-2 text-ink border-navy/10',
  brand: 'bg-[var(--navy-soft)] text-navy border-[var(--navy-border)]',
  success: 'bg-emerald-50 text-forest border-emerald-200',
  danger: 'bg-red-50 text-danger border-red-200',
  warn: 'bg-amber-50 text-warn border-amber-200',
}

export function Badge({ tone = 'neutral', children, className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONES[tone] || TONES.neutral} ${className}`}>
      {children}
    </span>
  )
}

export function StatCard({ label, value, tone = 'brand', hint }) {
  const valCls =
    tone === 'success' ? 'text-forest' :
    tone === 'danger' ? 'text-danger' :
    tone === 'warn' ? 'text-warn' :
    'text-navy'
  return (
    <div className="card flex flex-col justify-between p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-bold tracking-tight sm:text-3xl ${valCls}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

export function Tabs({ items, value, onChange, label }) {
  return (
    <div
      className="flex gap-2 overflow-x-auto pb-1"
      role="tablist"
      aria-label={label}
    >
      {items.map(([k, text, count]) => {
        const active = value === k
        return (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(k)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-semibold transition ${
              active
                ? 'border-saffron bg-saffron text-[#1b1305] shadow-xs'
                : 'border-navy/15 bg-white text-navy hover:bg-[var(--navy-soft)]'
            }`}
          >
            <span>{text}</span>
            {count !== undefined && (
              <span className={`rounded-full px-1.5 py-0.5 text-xs ${active ? 'bg-black/10' : 'bg-surface-2 text-muted'}`}>
                {count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function Field({ id, label, hint, children, className = '' }) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="block text-sm font-semibold text-ink">
          {label}
        </label>
      )}
      <div className="mt-1">{children}</div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

export function EmptyState({ title, body, action }) {
  return (
    <div className="card py-8 text-center">
      <p className="text-base font-semibold text-navy">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-md text-sm text-muted">{body}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

export function Skeleton({ rows = 3 }) {
  return (
    <div className="card space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-4 animate-pulse rounded-lg bg-surface-2" style={{ width: `${88 - (i % 3) * 14}%` }} />
      ))}
    </div>
  )
}

export function Modal({ open, onClose, title, children, maxWidth = 'max-w-md' }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className={`w-full ${maxWidth} rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl`}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-lg font-bold text-navy">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-surface-2"
          >
            <IconClose />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function ConfirmModal({ open, onClose, onConfirm, title, message, confirmLabel = 'Confirm', danger = false, busy = false }) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-sm">
      <p className="text-sm text-muted">{message}</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-alt" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-saf'}`} onClick={onConfirm} disabled={busy}>
          {busy ? 'Please wait…' : confirmLabel}
        </button>
      </div>
    </Modal>
  )
}

export function PromptModal({
  open,
  onClose,
  onSubmit,
  title,
  label,
  hint,
  placeholder,
  defaultValue = '',
  type = 'text',
  minLength,
  required = true,
  submitLabel = 'Save',
}) {
  const [val, setVal] = useState(defaultValue)
  useEffect(() => { if (open) setVal(defaultValue) }, [open, defaultValue])

  function handle(e) {
    e.preventDefault()
    onSubmit(val)
  }

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-sm">
      <form onSubmit={handle} className="space-y-4">
        <Field id="prompt-inp" label={label} hint={hint}>
          <input
            id="prompt-inp"
            type={type}
            className="inp"
            value={val}
            onChange={(e) => setVal(e.target.value)}
            placeholder={placeholder}
            minLength={minLength}
            required={required}
            autoFocus
          />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-alt" onClick={onClose}>Cancel</button>
          <button className="btn btn-saf">{submitLabel}</button>
        </div>
      </form>
    </Modal>
  )
}
