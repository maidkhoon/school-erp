import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, downloadCsv, todayIST, waLink } from '../api'

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
const TABS = [['collect', 'Collect fee'], ['dues', 'Dues'], ['setup', 'Fee setup'], ['report', 'Collection report']]

function Notice({ msg }) {
  return msg ? <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p> : null
}

function Collect() {
  const [term, setTerm] = useState('')
  const [found, setFound] = useState([])
  const [led, setLed] = useState(null)
  const [msg, setMsg] = useState(null)
  const [pay, setPay] = useState({ amount: '', mode: 'cash', paidOn: todayIST(), note: '' })
  const [chg, setChg] = useState({ label: '', amount: '' })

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
  async function voidPay(p) {
    const reason = prompt(`Void receipt #${p.receipt_no}? Enter the reason:`)
    if (!reason?.trim()) return
    try { await api(`/fees/payments/${p.id}/void`, { method: 'POST', body: { reason } }); setMsg({ text: 'Receipt voided.' }); open(led.student.id) }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-4">
      <Notice msg={msg} />
      <div className="card">
        <label htmlFor="fs" className="text-sm font-semibold">Find student (name or admission no.)</label>
        <input id="fs" className="inp mt-1" value={term} onChange={(e) => setTerm(e.target.value)} autoComplete="off" />
        {found.length > 0 && (
          <ul className="mt-2 divide-y divide-navy/10 rounded-xl border border-navy/20">
            {found.map((s) => (
              <li key={s.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-navy/5" onClick={() => open(s.id)}>
                <span className="font-medium">{s.name}</span> <span className="text-navy/60">· {s.admission_no} · {s.class_name} {s.section}</span>
              </button></li>
            ))}
          </ul>
        )}
      </div>

      {led && (
        <>
          <div className="card flex flex-wrap items-center justify-between gap-3">
            <p><span className="font-serif text-lg text-navy">{led.student.name}</span> <span className="text-sm text-navy/60">{led.student.admission_no} · {led.student.class_name} {led.student.section}</span></p>
            <p className="text-lg"><span className="text-sm text-navy/60">{led.balance < 0 ? 'Advance' : 'Due'}: </span><strong className={led.balance > 0 ? 'text-red-700' : 'text-forest'}>{inr(Math.abs(led.balance))}</strong></p>
          </div>

          <form onSubmit={takePayment} className="card flex flex-wrap items-end gap-3" aria-label="Take payment">
            <div><label htmlFor="pa" className="text-sm font-semibold">Amount (₹)</label><input id="pa" type="number" min="0.01" step="0.01" className="inp mt-1 w-32" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required /></div>
            <div><label htmlFor="pm" className="text-sm font-semibold">Mode</label>
              <select id="pm" className="inp mt-1" value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>{['cash', 'upi', 'cheque', 'bank', 'online'].map((m) => <option key={m}>{m}</option>)}</select></div>
            <div><label htmlFor="pd" className="text-sm font-semibold">Date</label><input id="pd" type="date" className="inp mt-1" max={todayIST()} value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} required /></div>
            <div className="grow"><label htmlFor="pn" className="text-sm font-semibold">Note</label><input id="pn" className="inp mt-1" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} placeholder="cheque no., UPI ref…" /></div>
            <button className="btn btn-saf">Save receipt</button>
          </form>

          <div className="card overflow-x-auto">
            <h3 className="font-serif text-lg text-navy">Receipts</h3>
            <table className="mt-2 w-full text-sm">
              <thead><tr><th>No.</th><th>Date</th><th>Amount</th><th>Mode</th><th>Note</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {led.payments.map((p) => (
                  <tr key={p.id} className={p.voided_at ? 'text-navy/40 line-through' : ''}>
                    <td>#{p.receipt_no}</td><td>{p.paid_on}</td><td>{inr(p.amount)}</td><td>{p.mode}</td><td>{p.voided_at ? `VOID: ${p.void_reason}` : p.note}</td>
                    <td className="whitespace-nowrap">{!p.voided_at && <><Link to={`/receipt/${p.id}`} className="mr-3 underline" target="_blank">Print</Link><button className="text-red-700 underline" onClick={() => voidPay(p)}>Void</button></>}</td>
                  </tr>
                ))}
                {!led.payments.length && <tr><td colSpan="6" className="text-navy/60">No payments yet.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="card overflow-x-auto">
            <h3 className="font-serif text-lg text-navy">Charges</h3>
            <table className="mt-2 w-full text-sm">
              <thead><tr><th>Charge</th><th>Due date</th><th>Amount</th></tr></thead>
              <tbody>
                {led.charges.map((c) => <tr key={c.id}><td>{c.label}</td><td>{c.due_date || ''}</td><td className={c.amount < 0 ? 'text-forest' : ''}>{inr(c.amount)}</td></tr>)}
                {!led.charges.length && <tr><td colSpan="3" className="text-navy/60">No charges yet. Set up fees and generate charges first.</td></tr>}
              </tbody>
            </table>
            <form onSubmit={addCharge} className="mt-3 flex flex-wrap items-end gap-3" aria-label="Add one-off charge">
              <div><label htmlFor="cl" className="text-sm font-semibold">One-off charge or concession</label><input id="cl" className="inp mt-1" value={chg.label} onChange={(e) => setChg({ ...chg, label: e.target.value })} placeholder="e.g. Exam fee / Sibling concession" required /></div>
              <div><label htmlFor="ca" className="text-sm font-semibold">Amount (− for concession)</label><input id="ca" type="number" step="0.01" className="inp mt-1 w-36" value={chg.amount} onChange={(e) => setChg({ ...chg, amount: e.target.value })} required /></div>
              <button className="btn btn-alt">Add</button>
            </form>
          </div>
        </>
      )}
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
      <div className="card flex flex-wrap items-end justify-between gap-3">
        <div><label htmlFor="dc" className="text-sm font-semibold">Class</label>
          <select id="dc" className="inp mt-1" value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">All classes</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}</select></div>
        <p>Total due: <strong className="text-red-700">{inr(data.total)}</strong> · {data.students.length} students</p>
        <button className="btn btn-alt" disabled={!data.students.length} onClick={() => downloadCsv('fee-dues.csv', [['Adm no', 'Name', 'Class', 'Guardian', 'Phone', 'Due'], ...data.students.map((s) => [s.admission_no, s.name, `${s.class_name || ''} ${s.section || ''}`, s.guardian_name, s.guardian_phone, s.balance])])}>Download CSV</button>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th>Student</th><th>Class</th><th>Guardian</th><th>Due</th><th><span className="sr-only">Remind</span></th></tr></thead>
          <tbody>
            {data.students.map((s) => { const href = waLink(s.guardian_phone, note(s)); return (
              <tr key={s.id}><td className="font-medium">{s.name} <span className="text-navy/60">{s.admission_no}</span></td><td>{s.class_name} {s.section}</td><td>{s.guardian_name} {s.guardian_phone}</td>
                <td className="font-semibold text-red-700">{inr(s.balance)}</td>
                <td>{href ? <a className="underline" href={href} target="_blank" rel="noreferrer">WhatsApp reminder</a> : <span className="text-navy/40">no phone</span>}</td></tr>) })}
            {!data.students.length && <tr><td colSpan="5" className="text-navy/60">No dues.</td></tr>}
          </tbody>
        </table>
      </div>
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
  const [msg, setMsg] = useState(null)

  const loadHeads = useCallback(() => api('/fees/heads').then(setHeads), [])
  useEffect(() => { loadHeads(); api('/fees/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) }) }, [loadHeads])
  useEffect(() => { if (classId) api(`/fees/structure?classId=${classId}`).then((rows) => setAmounts(Object.fromEntries(rows.map((r) => [r.head_id, String(r.amount)])))) }, [classId])

  const run = async (fn, ok) => { try { const r = await fn(); setMsg({ text: typeof ok === 'function' ? ok(r) : ok }) } catch (e) { setMsg({ err: true, text: e.message }) } }

  return (
    <div className="space-y-5">
      <Notice msg={msg} />
      <form className="card flex flex-wrap items-end gap-3" aria-label="Add fee head" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/fees/heads', { method: 'POST', body: { name } }); setName(''); loadHeads() }, 'Fee head added.') }}>
        <div><label htmlFor="hn" className="text-sm font-semibold">New fee head</label><input id="hn" className="inp mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tuition, Bus, Exam" required /></div>
        <button className="btn">Add head</button>
        <p className="w-full text-sm text-navy/70">{heads.length ? `Heads: ${heads.map((h) => h.name).join(', ')}` : 'No fee heads yet.'}</p>
      </form>

      <div className="card space-y-3">
        <h3 className="font-serif text-lg text-navy">Fee structure (amount per class)</h3>
        <div><label htmlFor="sc" className="text-sm font-semibold">Class</label>
          <select id="sc" className="inp mt-1" value={classId} onChange={(e) => setClassId(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}</select></div>
        <div className="grid gap-3 sm:grid-cols-3">
          {heads.filter((h) => h.active).map((h) => (
            <div key={h.id}><label htmlFor={`h${h.id}`} className="text-sm font-semibold">{h.name} (₹)</label>
              <input id={`h${h.id}`} type="number" min="0" step="0.01" className="inp mt-1" value={amounts[h.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [h.id]: e.target.value })} placeholder="not charged" /></div>
          ))}
        </div>
        <button className="btn btn-saf" disabled={!classId || !heads.length} onClick={() => run(() => api('/fees/structure', { method: 'PUT', body: { classId: Number(classId), items: Object.entries(amounts).filter(([, v]) => v !== '').map(([headId, amount]) => ({ headId: Number(headId), amount })) } }), 'Structure saved.')}>Save structure</button>
      </div>

      <form className="card flex flex-wrap items-end gap-3" aria-label="Generate charges" onSubmit={(e) => { e.preventDefault(); run(() => api('/fees/charges/generate', { method: 'POST', body: { classId: Number(classId), period: gen.period, dueDate: gen.dueDate || undefined } }), (r) => `${r.created} charges created${r.created ? '' : ' (already generated for this period)'}.`) }}>
        <div className="w-full"><h3 className="font-serif text-lg text-navy">Generate charges for the selected class</h3><p className="text-sm text-navy/70">Creates one charge per fee head for every active student. Running it again for the same period never double-charges.</p></div>
        <div><label htmlFor="gp" className="text-sm font-semibold">Period</label><input id="gp" className="inp mt-1 w-36" value={gen.period} onChange={(e) => setGen({ ...gen, period: e.target.value })} maxLength={20} placeholder="2026-04" required /></div>
        <div><label htmlFor="gd" className="text-sm font-semibold">Due date</label><input id="gd" type="date" className="inp mt-1" value={gen.dueDate} onChange={(e) => setGen({ ...gen, dueDate: e.target.value })} /></div>
        <button className="btn" disabled={!classId}>Generate</button>
      </form>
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
      <div className="card flex flex-wrap items-end gap-3">
        <div><label htmlFor="rf" className="text-sm font-semibold">From</label><input id="rf" type="date" className="inp mt-1" max={todayIST()} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label htmlFor="rt" className="text-sm font-semibold">To</label><input id="rt" type="date" className="inp mt-1" max={todayIST()} value={to} onChange={(e) => setTo(e.target.value)} /></div>
        {d && <button className="btn btn-alt" onClick={() => downloadCsv(`collection-${from}-${to}.csv`, [['Date', 'Receipts', 'Total'], ...d.byDay.map((x) => [x.date, x.receipts, x.total])])}>Download CSV</button>}
      </div>
      {err && <p role="alert" className="card text-sm text-red-700">{err}</p>}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="card text-center"><p className="font-serif text-2xl text-navy">{inr(d.total)}</p><p className="text-xs uppercase tracking-wider text-navy/60">Collected</p></div>
            {d.byMode.map((m) => <div key={m.mode} className="card text-center"><p className="font-serif text-2xl text-navy">{inr(m.total)}</p><p className="text-xs uppercase tracking-wider text-navy/60">{m.mode} · {m.receipts}</p></div>)}
          </div>
          <div className="card overflow-x-auto">
            <table className="w-full text-sm"><thead><tr><th>Date</th><th>Receipts</th><th>Total</th></tr></thead>
              <tbody>{d.byDay.map((x) => <tr key={x.date}><td>{x.date}</td><td>{x.receipts}</td><td>{inr(x.total)}</td></tr>)}{!d.byDay.length && <tr><td colSpan="3" className="text-navy/60">No collection in this range.</td></tr>}</tbody></table>
            {d.voided > 0 && <p className="mt-2 text-xs text-navy/60">{d.voided} voided receipt(s) in this range are not counted.</p>}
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
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Fees sections">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-full border border-navy/30 px-3 py-1.5 text-sm font-medium ${tab === k ? 'bg-saffron text-black' : 'bg-white'}`}>{l}</button>
        ))}
      </div>
      {tab === 'collect' && <Collect />}
      {tab === 'dues' && <Dues />}
      {tab === 'setup' && <Setup />}
      {tab === 'report' && <Report />}
    </div>
  )
}
