import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, downloadCsv, todayIST, waLink } from '../api'
import { Alert, Badge, EmptyState, Field, PageHeader, PromptModal, StatCard, Tabs } from '../components/ui'

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
const TABS = [['collect', 'Collect fee'], ['dues', 'Dues'], ['setup', 'Fee setup'], ['report', 'Collection report']]

function Collect() {
  const [term, setTerm] = useState('')
  const [found, setFound] = useState([])
  const [led, setLed] = useState(null)
  const [msg, setMsg] = useState(null)
  const [pay, setPay] = useState({ amount: '', mode: 'cash', paidOn: todayIST(), note: '' })
  const [chg, setChg] = useState({ label: '', amount: '' })
  const [voidTarget, setVoidTarget] = useState(null)

  useEffect(() => {
    if (term.trim().length < 2) { setFound([]); return }
    const t = setTimeout(() => api(`/fees/students?search=${encodeURIComponent(term.trim())}`).then(setFound).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [term])

  const open = useCallback(async (id) => {
    try {
      const d = await api(`/fees/ledger/${id}`)
      setLed(d); setFound([]); setTerm('')
      setPay((p) => ({ ...p, amount: d.balance > 0 ? String(d.balance) : '', note: '' }))
    } catch (e) { setMsg({ err: true, text: e.message }) }
  }, [])

  async function takePayment(e) {
    e.preventDefault()
    try {
      const r = await api('/fees/payments', { method: 'POST', body: { studentId: led.student.id, ...pay } })
      setMsg({ text: `Receipt #${r.receipt_no} saved.` }); open(led.student.id)
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function addCharge(e) {
    e.preventDefault()
    try {
      await api('/fees/charges', { method: 'POST', body: { studentId: led.student.id, ...chg } })
      setChg({ label: '', amount: '' }); setMsg({ text: 'Charge added.' }); open(led.student.id)
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function confirmVoid(reason) {
    if (!voidTarget || !reason.trim()) return
    const p = voidTarget
    setVoidTarget(null)
    try {
      await api(`/fees/payments/${p.id}/void`, { method: 'POST', body: { reason } })
      setMsg({ text: `Receipt #${p.receipt_no} voided.` })
      open(led.student.id)
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-4">
      <Alert msg={msg} />

      <div className="card">
        <Field id="fs" label="Find student (name or admission no.)">
          <input id="fs" className="inp" value={term} onChange={(e) => setTerm(e.target.value)} autoComplete="off" placeholder="Type at least 2 characters…" />
        </Field>
        {found.length > 0 && (
          <ul className="mt-2 divide-y divide-[var(--navy-border)] rounded-xl border border-[var(--navy-border)] bg-surface">
            {found.map((s) => (
              <li key={s.id}>
                <button type="button" className="w-full px-3.5 py-2.5 text-left text-sm hover:bg-[var(--navy-soft)]" onClick={() => open(s.id)}>
                  <span className="font-semibold text-ink">{s.name}</span>{' '}
                  <span className="text-muted">· {s.admission_no} · {s.class_name} {s.section}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {led && (
        <>
          <div className="card flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-lg font-bold text-navy">{led.student.name}</p>
              <p className="text-xs text-muted">{led.student.admission_no} · {led.student.class_name} {led.student.section}</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">{led.balance < 0 ? 'Advance' : 'Balance due'}</p>
              <p className={`text-xl font-bold ${led.balance > 0 ? 'text-danger' : 'text-forest'}`}>{inr(Math.abs(led.balance))}</p>
            </div>
          </div>

          {led.headSummary?.length > 0 && (
            <div className="card flex flex-wrap gap-2 !py-3">
              {led.headSummary.map((h) => (
                <Badge key={h.head} tone="neutral">{h.head}: {inr(h.total)}</Badge>
              ))}
            </div>
          )}

          <form onSubmit={takePayment} className="card grid grid-cols-2 gap-3 lg:grid-cols-5 lg:items-end" aria-label="Take payment">
            <Field id="pa" label="Amount (₹)"><input id="pa" type="number" min="0.01" step="0.01" className="inp" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required /></Field>
            <Field id="pm" label="Mode">
              <select id="pm" className="inp" value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>
                {['cash', 'upi', 'cheque', 'bank', 'online'].map((m) => <option key={m}>{m}</option>)}
              </select>
            </Field>
            <Field id="pd" label="Date"><input id="pd" type="date" className="inp" max={todayIST()} value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} required /></Field>
            <Field id="pn" label="Note"><input id="pn" className="inp" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} placeholder="cheque no., UPI ref…" /></Field>
            <button className="btn btn-saf col-span-2 w-full lg:col-span-1">Save receipt</button>
          </form>

          <div className="card space-y-3 md:hidden">
            <h3 className="text-base font-bold text-navy">Receipts</h3>
            {!led.payments.length ? (
              <p className="py-2 text-sm text-muted">No payments yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--navy-border)]">
                {led.payments.map((p) => (
                  <li key={p.id} className={`flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 ${p.voided_at ? 'text-muted line-through' : ''}`}>
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">#{p.receipt_no} · {inr(p.amount)}</p>
                      <p className="text-xs text-muted">{p.paid_on} · <span className="uppercase">{p.mode}</span>{p.voided_at ? ` · VOID: ${p.void_reason}` : p.note ? ` · ${p.note}` : ''}</p>
                    </div>
                    {!p.voided_at && (
                      <div className="flex items-center gap-2 text-xs">
                        <Link to={`/receipt/${p.id}`} className="btn btn-alt !min-h-9 !px-3 !text-xs" target="_blank">Print</Link>
                        <button type="button" className="btn btn-danger !min-h-9 !px-3 !text-xs" onClick={() => setVoidTarget(p)}>Void</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card hidden overflow-x-auto p-0 md:block">
            <h3 className="px-4 pt-4 text-base font-bold text-navy">Receipts</h3>
            <table className="mt-2 w-full text-sm">
              <thead><tr><th>No.</th><th>Date</th><th>Amount</th><th>Mode</th><th>Note</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {led.payments.map((p) => (
                  <tr key={p.id} className={p.voided_at ? 'text-muted line-through' : ''}>
                    <td className="font-medium">#{p.receipt_no}</td>
                    <td>{p.paid_on}</td>
                    <td className="font-semibold">{inr(p.amount)}</td>
                    <td className="text-xs uppercase">{p.mode}</td>
                    <td className="text-muted">{p.voided_at ? `VOID: ${p.void_reason}` : p.note}</td>
                    <td className="whitespace-nowrap text-right">
                      {!p.voided_at && (
                        <>
                          <Link to={`/receipt/${p.id}`} className="mr-3 font-medium text-navy underline" target="_blank">Print</Link>
                          <button type="button" className="font-medium text-danger underline" onClick={() => setVoidTarget(p)}>Void</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {!led.payments.length && <tr><td colSpan="6" className="py-5 text-center text-muted">No payments yet.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="card space-y-3">
            <h3 className="text-base font-bold text-navy">Charges &amp; concessions</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr><th>Charge</th><th>Due date</th><th className="text-right">Amount</th></tr></thead>
                <tbody>
                  {led.charges.map((c) => (
                    <tr key={c.id}>
                      <td>{c.label}</td>
                      <td className="text-muted">{c.due_date || ''}</td>
                      <td className={`whitespace-nowrap text-right font-medium ${c.amount < 0 ? 'text-forest' : ''}`}>{inr(c.amount)}</td>
                    </tr>
                  ))}
                  {!led.charges.length && <tr><td colSpan="3" className="py-5 text-center text-muted">No charges yet. Set up fees and generate charges first.</td></tr>}
                </tbody>
              </table>
            </div>
            <form onSubmit={addCharge} className="grid gap-3 border-t border-[var(--navy-border)] pt-3 sm:flex sm:flex-wrap sm:items-end" aria-label="Add one-off charge">
              <Field id="cl" label="One-off charge or concession" className="w-full sm:min-w-48 sm:flex-1">
                <input id="cl" className="inp" value={chg.label} onChange={(e) => setChg({ ...chg, label: e.target.value })} placeholder="e.g. Exam fee / Sibling concession" required />
              </Field>
              <Field id="ca" label="Amount (− for concession)" className="w-full sm:w-40">
                <input id="ca" type="number" step="0.01" className="inp" value={chg.amount} onChange={(e) => setChg({ ...chg, amount: e.target.value })} required />
              </Field>
              <button className="btn btn-alt w-full sm:w-auto">Add</button>
            </form>
          </div>
        </>
      )}

      <PromptModal
        open={!!voidTarget}
        onClose={() => setVoidTarget(null)}
        title={`Void receipt #${voidTarget?.receipt_no}`}
        label="Reason for voiding *"
        placeholder="e.g. Wrong amount entered"
        submitLabel="Void receipt"
        onSubmit={confirmVoid}
      />
    </div>
  )
}

function Dues() {
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [data, setData] = useState({ students: [], total: 0 })
  useEffect(() => { api('/fees/classes').then(setClasses) }, [])
  useEffect(() => { api(`/fees/dues${classId ? `?classId=${classId}` : ''}`).then(setData) }, [classId])
  const note = (s) => `Namaste ${s.guardian_name || ''}, ${s.name} ki school fees ${inr(s.balance)} baaki hai. Kripya jama karwayein.`

  return (
    <div className="space-y-4">
      <div className="card flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <Field id="dc" label="Class" className="w-full sm:w-auto sm:min-w-44">
          <select id="dc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">All classes</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
          </select>
        </Field>
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <Badge tone="danger">Total due: {inr(data.total)} · {data.students.length} students</Badge>
          <button
            type="button"
            className="btn btn-alt w-full sm:w-auto"
            disabled={!data.students.length}
            onClick={() => downloadCsv(
              'fee-dues.csv',
              [['Adm no', 'Name', 'Class', 'Guardian', 'Phone', 'Due'], ...data.students.map((s) => [s.admission_no, s.name, `${s.class_name || ''} ${s.section || ''}`, s.guardian_name, s.guardian_phone, s.balance])],
            )}
          >
            Download CSV
          </button>
        </div>
      </div>

      {!data.students.length ? (
        <EmptyState title="No pending dues" body="All students in this selection are up to date." />
      ) : (
        <>
          <ul className="space-y-2.5 md:hidden">
            {data.students.map((s) => {
              const href = waLink(s.guardian_phone, note(s))
              return (
                <li key={s.id} className="card space-y-2 !p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">{s.name}</p>
                      <p className="text-xs text-muted">Adm. {s.admission_no} · {s.class_name} {s.section}</p>
                    </div>
                    <span className="shrink-0 text-base font-bold text-danger">{inr(s.balance)}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-muted">{[s.guardian_name, s.guardian_phone].filter(Boolean).join(' · ') || 'No guardian phone'}</span>
                    {href && (
                      <a className="btn btn-saf !min-h-9 !px-3 !text-xs" href={href} target="_blank" rel="noreferrer">
                        WhatsApp reminder
                      </a>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>

          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-sm">
              <thead><tr><th>Student</th><th>Class</th><th>Guardian</th><th>Due</th><th><span className="sr-only">Remind</span></th></tr></thead>
              <tbody>
                {data.students.map((s) => {
                  const href = waLink(s.guardian_phone, note(s))
                  return (
                    <tr key={s.id}>
                      <td className="font-semibold text-ink">{s.name} <span className="font-normal text-muted">· {s.admission_no}</span></td>
                      <td>{s.class_name} {s.section}</td>
                      <td className="text-muted">{s.guardian_name} {s.guardian_phone}</td>
                      <td className="font-bold text-danger">{inr(s.balance)}</td>
                      <td className="text-right">
                        {href ? <a className="font-medium text-navy underline" href={href} target="_blank" rel="noreferrer">WhatsApp reminder</a> : <span className="text-muted">No phone</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function Setup() {
  const [heads, setHeads] = useState([])
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [amounts, setAmounts] = useState({})
  const [name, setName] = useState('')
  const [gen, setGen] = useState({ period: todayIST().slice(0, 7), dueDate: '' })
  const [inst, setInst] = useState({ label: 'Annual Fee', totalAmount: '', count: '4', firstDueDate: todayIST() })
  const [late, setLate] = useState({ period: todayIST().slice(0, 7), amount: '100' })
  const [msg, setMsg] = useState(null)

  const loadHeads = useCallback(() => api('/fees/heads').then(setHeads), [])
  useEffect(() => { loadHeads(); api('/fees/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) }) }, [loadHeads])
  useEffect(() => { if (classId) api(`/fees/structure?classId=${classId}`).then((rows) => setAmounts(Object.fromEntries(rows.map((r) => [r.head_id, String(r.amount)])))) }, [classId])

  const run = async (fn, ok) => { try { const r = await fn(); setMsg({ text: typeof ok === 'function' ? ok(r) : ok }) } catch (e) { setMsg({ err: true, text: e.message }) } }

  return (
    <div className="space-y-5">
      <Alert msg={msg} />
      <form className="card flex flex-wrap items-end gap-3" aria-label="Add fee head" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/fees/heads', { method: 'POST', body: { name } }); setName(''); loadHeads() }, 'Fee head added.') }}>
        <Field id="hn" label="New fee head" className="min-w-48 flex-1">
          <input id="hn" className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tuition, Bus, Exam" required />
        </Field>
        <button className="btn">Add head</button>
        <p className="w-full text-xs text-muted">{heads.length ? `Active heads: ${heads.map((h) => h.name).join(', ')}` : 'No fee heads yet.'}</p>
      </form>

      <div className="card space-y-4">
        <h3 className="text-base font-bold text-navy">Fee structure (amount per class)</h3>
        <Field id="sc" label="Class" className="max-w-xs">
          <select id="sc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          {heads.filter((h) => h.active).map((h) => (
            <Field key={h.id} id={`h${h.id}`} label={`${h.name} (₹)`}>
              <input id={`h${h.id}`} type="number" min="0" step="0.01" className="inp" value={amounts[h.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [h.id]: e.target.value })} placeholder="not charged" />
            </Field>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-saf"
          disabled={!classId || !heads.length}
          onClick={() => run(() => api('/fees/structure', { method: 'PUT', body: { classId: Number(classId), items: Object.entries(amounts).filter(([, v]) => v !== '').map(([headId, amount]) => ({ headId: Number(headId), amount })) } }), 'Structure saved.')}
        >
          Save structure
        </button>
      </div>

      <form className="card grid gap-3 sm:grid-cols-3 sm:items-end" aria-label="Generate charges" onSubmit={(e) => { e.preventDefault(); run(() => api('/fees/charges/generate', { method: 'POST', body: { classId: Number(classId), period: gen.period, dueDate: gen.dueDate || undefined } }), (r) => `${r.created} charges created${r.created ? '' : ' (already generated for this period)'}.`) }}>
        <div className="sm:col-span-3">
          <h3 className="text-base font-bold text-navy">Generate monthly/periodic charges for selected class</h3>
          <p className="text-xs text-muted">Creates one charge per fee head for every active student. Running it again for the same period never double-charges.</p>
        </div>
        <Field id="gp" label="Period"><input id="gp" className="inp" value={gen.period} onChange={(e) => setGen({ ...gen, period: e.target.value })} maxLength={20} placeholder="2026-04" required /></Field>
        <Field id="gd" label="Due date"><input id="gd" type="date" className="inp" value={gen.dueDate} onChange={(e) => setGen({ ...gen, dueDate: e.target.value })} /></Field>
        <button className="btn w-full sm:w-auto" disabled={!classId}>Generate</button>
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        <form
          className="card grid gap-3 sm:grid-cols-2"
          aria-label="Generate installments"
          onSubmit={(e) => {
            e.preventDefault()
            run(() => api('/fees/charges/installments', { method: 'POST', body: { classId: Number(classId), ...inst } }), (r) => `${r.created} installment charges created.`)
          }}
        >
          <h3 className="text-base font-bold text-navy sm:col-span-2">Create installment schedule (selected class)</h3>
          <Field id="il" label="Label"><input id="il" className="inp" value={inst.label} onChange={(e) => setInst({ ...inst, label: e.target.value })} required /></Field>
          <Field id="ia" label="Total amount (₹)"><input id="ia" type="number" min="1" step="0.01" className="inp" value={inst.totalAmount} onChange={(e) => setInst({ ...inst, totalAmount: e.target.value })} required /></Field>
          <Field id="ic" label="Installments (2–12)"><input id="ic" type="number" min="2" max="12" className="inp" value={inst.count} onChange={(e) => setInst({ ...inst, count: e.target.value })} required /></Field>
          <Field id="idue" label="First due date"><input id="idue" type="date" className="inp" value={inst.firstDueDate} onChange={(e) => setInst({ ...inst, firstDueDate: e.target.value })} required /></Field>
          <div className="sm:col-span-2"><button className="btn btn-alt" disabled={!classId}>Create installments</button></div>
        </form>

        <form
          className="card flex flex-col justify-between gap-3"
          aria-label="Apply late fees"
          onSubmit={(e) => {
            e.preventDefault()
            run(() => api('/fees/charges/late-fee', { method: 'POST', body: { classId: classId ? Number(classId) : undefined, ...late } }), (r) => `Late fee applied to ${r.applied} overdue student(s).`)
          }}
        >
          <div>
            <h3 className="text-base font-bold text-navy">Apply late fee to overdue students</h3>
            <p className="mt-0.5 text-xs text-muted">Applies once per period to students in the selected class with unpaid past-due charges.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="lp" label="Period"><input id="lp" className="inp" value={late.period} onChange={(e) => setLate({ ...late, period: e.target.value })} maxLength={20} required /></Field>
            <Field id="la" label="Late fee (₹)"><input id="la" type="number" min="1" step="0.01" className="inp" value={late.amount} onChange={(e) => setLate({ ...late, amount: e.target.value })} required /></Field>
          </div>
          <div><button className="btn btn-alt">Apply late fee</button></div>
        </form>
      </div>
    </div>
  )
}

function Report() {
  const [from, setFrom] = useState(todayIST())
  const [to, setTo] = useState(todayIST())
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { setErr(''); api(`/fees/reports/collection?from=${from}&to=${to}`).then(setD).catch((e) => { setD(null); setErr(e.message) }) }, [from, to])
  return (
    <div className="space-y-4">
      <div className="card grid gap-3 sm:grid-cols-3 sm:items-end">
        <Field id="rf" label="From"><input id="rf" type="date" className="inp" max={todayIST()} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field id="rt" label="To"><input id="rt" type="date" className="inp" max={todayIST()} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        {d && (
          <button
            type="button"
            className="btn btn-alt w-full sm:w-auto"
            onClick={() => downloadCsv(`collection-${from}-${to}.csv`, [['Date', 'Receipts', 'Total'], ...d.byDay.map((x) => [x.date, x.receipts, x.total])])}
          >
            Download CSV
          </button>
        )}
      </div>
      {err && <Alert msg={{ err: true, text: err }} />}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Total collected" value={inr(d.total)} tone="success" />
            {d.byMode.map((m) => <StatCard key={m.mode} label={m.mode} value={inr(m.total)} hint={`${m.receipts} receipt(s)`} />)}
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead><tr><th>Date</th><th>Receipts</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {d.byDay.map((x) => <tr key={x.date}><td>{x.date}</td><td>{x.receipts}</td><td className="text-right font-semibold">{inr(x.total)}</td></tr>)}
                {!d.byDay.length && <tr><td colSpan="3" className="py-6 text-center text-muted">No collection in this range.</td></tr>}
              </tbody>
            </table>
            {d.voided > 0 && <p className="px-4 py-2.5 text-xs text-muted">{d.voided} voided receipt(s) in this range are not counted.</p>}
          </div>
        </>
      )}
    </div>
  )
}

export default function Fees() {
  const [tab, setTab] = useState('collect')
  return (
    <div className="space-y-5">
      <PageHeader title="Fees & receipts" subtitle="Collect payments, track dues, configure installments & late fees, and view collection reports." />
      <Tabs items={TABS} value={tab} onChange={setTab} label="Fees sections" />
      {tab === 'collect' && <Collect />}
      {tab === 'dues' && <Dues />}
      {tab === 'setup' && <Setup />}
      {tab === 'report' && <Report />}
    </div>
  )
}
