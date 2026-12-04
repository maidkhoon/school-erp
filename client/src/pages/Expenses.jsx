import { useCallback, useEffect, useState } from 'react'
import { api, downloadCsv, todayIST } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader, StatCard, Tabs } from '../components/ui'

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
const CATEGORIES = ['Utilities', 'Maintenance', 'Supplies', 'Events', 'Transport', 'Salary', 'Other']

function toBill(file) {
  return new Promise((resolve, reject) => {
    if (file.size > 240000) return reject(new Error('Bill file must be under 240 KB'))
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(new Error('Could not read file'))
    r.readAsDataURL(file)
  })
}

function Cashbook() {
  const today = todayIST()
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    setErr('')
    api(`/expenses/cashbook?from=${from}&to=${to}`).then(setD).catch((e) => { setD(null); setErr(e.message) })
  }, [from, to])

  return (
    <div className="space-y-4">
      <div className="card grid gap-3 sm:grid-cols-3 sm:items-end">
        <Field id="cbf" label="From"><input id="cbf" type="date" className="inp" max={today} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field id="cbt" label="To"><input id="cbt" type="date" className="inp" max={today} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        {d && (
          <button
            type="button"
            className="btn btn-alt w-full sm:w-auto"
            disabled={!d.ledger.length}
            onClick={() => downloadCsv(
              `cashbook-${from}-${to}.csv`,
              [['Type', 'Date', 'Title', 'Detail', 'Amount'], ...d.ledger.map((x) => [x.kind, x.date, x.title, x.detail, x.amount])],
            )}
          >
            Download CSV
          </button>
        )}
      </div>

      {err && <Alert msg={{ err: true, text: err }} />}
      {d && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatCard label="Fee income" value={inr(d.incomeTotal)} tone="success" />
            <StatCard label="Total expenses" value={inr(d.expenseTotal)} tone="danger" />
            <StatCard label="Net cashflow" value={inr(d.netBalance)} tone={d.netBalance >= 0 ? 'brand' : 'danger'} />
          </div>

          {d.expenseByCategory.length > 0 && (
            <div className="card flex flex-wrap gap-2 !py-3">
              {d.expenseByCategory.map((c) => (
                <Badge key={c.category} tone="neutral">{c.category}: {inr(c.total)}</Badge>
              ))}
            </div>
          )}

          {!d.ledger.length ? (
            <EmptyState title="No cashbook entries" body="Fee receipts and recorded expenses in this date range appear here." />
          ) : (
            <>
              <ul className="space-y-2 md:hidden">
                {d.ledger.map((x, idx) => (
                  <li key={idx} className="card flex items-start justify-between gap-3 !p-3.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <Badge tone={x.kind === 'income' ? 'success' : 'danger'}>{x.kind === 'income' ? 'Income' : 'Expense'}</Badge>
                        <span className="text-xs text-muted">{x.date}</span>
                      </div>
                      <p className="font-medium text-ink">{x.title}</p>
                      {x.detail && <p className="text-xs text-muted">{x.detail}</p>}
                    </div>
                    <span className={`shrink-0 font-bold ${x.kind === 'income' ? 'text-forest' : 'text-danger'}`}>
                      {x.kind === 'income' ? '+' : '−'}{inr(x.amount)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="card hidden overflow-x-auto p-0 md:block">
                <table className="w-full text-sm">
                  <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Details</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>
                    {d.ledger.map((x, idx) => (
                      <tr key={idx}>
                        <td>{x.date}</td>
                        <td><Badge tone={x.kind === 'income' ? 'success' : 'danger'}>{x.kind === 'income' ? 'Income' : 'Expense'}</Badge></td>
                        <td className="font-medium text-ink">{x.title}</td>
                        <td className="text-muted">{x.detail || '—'}</td>
                        <td className={`text-right font-semibold ${x.kind === 'income' ? 'text-forest' : 'text-danger'}`}>
                          {x.kind === 'income' ? '+' : '−'}{inr(x.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

function ExpenseList() {
  const admin = useAuth().user.role === 'admin'
  const [list, setList] = useState([])
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({ category: 'Utilities', amount: '', expenseDate: todayIST(), vendor: '', notes: '', billData: '' })

  const load = useCallback(() => api('/expenses').then(setList).catch(() => {}), [])
  useEffect(() => { load() }, [load])

  async function submit(e) {
    e.preventDefault()
    setMsg(null)
    try {
      await api('/expenses', { method: 'POST', body: form })
      setForm({ category: 'Utilities', amount: '', expenseDate: todayIST(), vendor: '', notes: '', billData: '' })
      setMsg({ text: 'Expense recorded.' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function del(id) {
    try { await api(`/expenses/${id}`, { method: 'DELETE' }); setMsg({ text: 'Expense deleted.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <Alert msg={msg} />
      <form onSubmit={submit} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Record expense">
        <h3 className="text-base font-bold text-navy sm:col-span-2 lg:col-span-3">Record expense</h3>
        <Field id="ec" label="Category">
          <select id="ec" className="inp" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field id="ea" label="Amount (₹) *"><input id="ea" type="number" min="0.01" step="0.01" className="inp" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required /></Field>
        <Field id="ed" label="Date *"><input id="ed" type="date" className="inp" max={todayIST()} value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} required /></Field>
        <Field id="ev" label="Vendor / Payee"><input id="ev" className="inp" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="e.g. HPSEB / Stationery Mart" /></Field>
        <Field id="en" label="Notes"><input id="en" className="inp" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <Field id="eb" label="Bill / receipt (image or PDF, <240 KB)">
          <input
            id="eb"
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf"
            onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = ''
              if (f) toBill(f).then((b) => setForm((c) => ({ ...c, billData: b }))).catch((err) => setMsg({ err: true, text: err.message }))
            }}
          />
        </Field>
        <div className="sm:col-span-2 lg:col-span-3">
          <button className="btn btn-saf">Save expense</button>
        </div>
      </form>

      {!list.length ? <EmptyState title="No expenses recorded" body="Recorded school expenses appear here." /> : (
        <>
          <ul className="space-y-2.5 md:hidden">
            {list.map((e) => (
              <li key={e.id} className="card space-y-2 !p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge tone="neutral">{e.category}</Badge>
                      <span className="text-xs text-muted">{e.expense_date}</span>
                    </div>
                    <p className="mt-1 font-semibold text-ink">{e.vendor || '—'}</p>
                    {e.notes && <p className="text-xs text-muted">{e.notes}</p>}
                  </div>
                  <span className="shrink-0 text-base font-bold text-danger">{inr(e.amount)}</span>
                </div>
                {(e.bill_data || admin) && (
                  <div className="flex justify-end gap-2">
                    {e.bill_data && <a href={e.bill_data} download={`bill-${e.id}`} className="btn btn-alt !min-h-9 !text-xs">Bill</a>}
                    {admin && <button type="button" className="btn btn-danger !min-h-9 !text-xs" onClick={() => del(e.id)}>Delete</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>

          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-sm">
              <thead><tr><th>Date</th><th>Category</th><th>Vendor</th><th>Notes</th><th className="text-right">Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {list.map((e) => (
                  <tr key={e.id}>
                    <td>{e.expense_date}</td>
                    <td><Badge tone="neutral">{e.category}</Badge></td>
                    <td className="font-medium text-ink">{e.vendor || '—'}</td>
                    <td className="text-muted">{e.notes || '—'}</td>
                    <td className="text-right font-semibold text-danger">{inr(e.amount)}</td>
                    <td className="whitespace-nowrap text-right">
                      {e.bill_data && <a href={e.bill_data} download={`bill-${e.id}`} className="mr-3 font-medium text-navy underline">Bill</a>}
                      {admin && <button type="button" className="font-medium text-danger underline" onClick={() => del(e.id)}>Delete</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

export default function Expenses() {
  const [tab, setTab] = useState('cashbook')
  return (
    <div className="space-y-5">
      <PageHeader title="Expenses & cashbook" subtitle="Track school operational expenses and review income vs. expense cashflow." />
      <Tabs items={[['cashbook', 'Cashbook (Income vs Expense)'], ['expenses', 'Manage expenses']]} value={tab} onChange={setTab} label="Accounting sections" />
      {tab === 'cashbook' && <Cashbook />}
      {tab === 'expenses' && <ExpenseList />}
    </div>
  )
}
