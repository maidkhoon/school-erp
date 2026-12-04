import { useCallback, useEffect, useState } from 'react'
import { api, todayIST } from '../api'
import { Alert, Badge, EmptyState, Field, PageHeader, Tabs } from '../components/ui'

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

export default function Payroll() {
  const [tab, setTab] = useState('payslips')
  const [month, setMonth] = useState(todayIST().slice(0, 7))
  const [salaries, setSalaries] = useState([])
  const [slips, setSlips] = useState([])
  const [msg, setMsg] = useState(null)

  const loadSalaries = useCallback(() => api('/payroll/salaries').then(setSalaries), [])
  const loadSlips = useCallback(() => api(`/payroll/payslips?month=${month}`).then(setSlips), [month])
  useEffect(() => { loadSalaries() }, [loadSalaries])
  useEffect(() => { loadSlips() }, [loadSlips])

  async function saveSalary(s) {
    try {
      await api(`/payroll/salaries/${s.staff_id}`, { method: 'PUT', body: { basic: s.basic, allowances: s.allowances, deductions: s.deductions } })
      setMsg({ text: `Salary saved for ${s.name}.` })
      loadSalaries()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function generate() {
    try {
      const r = await api('/payroll/payslips/generate', { method: 'POST', body: { month } })
      setMsg({ text: `${r.created} payslip(s) generated for ${month}.` })
      loadSlips()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function markPaid(id) {
    try {
      await api(`/payroll/payslips/${id}/pay`, { method: 'PUT', body: { paidOn: todayIST() } })
      setMsg({ text: 'Marked paid.' })
      loadSlips()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  const updateSal = (id, key, val) => setSalaries((list) => list.map((s) => (s.staff_id === id ? { ...s, [key]: val } : s)))

  return (
    <div className="space-y-5">
      <PageHeader title="HR & payroll" subtitle="Configure staff salary structures, generate monthly payslips, and track payouts." />
      <Alert msg={msg} />
      <Tabs items={[['payslips', 'Monthly payslips'], ['salaries', 'Salary structure']]} value={tab} onChange={setTab} label="Payroll sections" />

      {tab === 'payslips' && (
        <div className="space-y-4">
          <div className="card flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
            <Field id="pmo" label="Month" className="w-full sm:w-44">
              <input id="pmo" type="month" className="inp" value={month} onChange={(e) => setMonth(e.target.value)} />
            </Field>
            <button type="button" className="btn btn-saf w-full sm:w-auto" onClick={generate}>Generate payslips for {month}</button>
          </div>

          {!slips.length ? (
            <EmptyState title="No payslips for this month" body="Configure staff salaries first, then click Generate payslips." />
          ) : (
            <>
              <ul className="space-y-2.5 md:hidden">
                {slips.map((p) => (
                  <li key={p.id} className="card space-y-2 !p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">{p.name}</p>
                        {p.designation && <p className="text-xs text-muted">{p.designation}</p>}
                      </div>
                      {p.paid_on ? <Badge tone="success">Paid {p.paid_on}</Badge> : <Badge tone="warn">Pending</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <span>Basic {inr(p.basic)} · Allow {inr(p.allowances)} · Ded {inr(p.deductions)}</span>
                      <span className="text-sm font-bold text-navy">Net {inr(p.net_pay)}</span>
                    </div>
                    {!p.paid_on && (
                      <button type="button" className="btn btn-alt !min-h-9 w-full !text-xs" onClick={() => markPaid(p.id)}>Mark paid</button>
                    )}
                  </li>
                ))}
              </ul>

              <div className="card hidden overflow-x-auto p-0 md:block">
                <table className="w-full text-sm">
                  <thead><tr><th>Staff</th><th>Basic</th><th>Allowances</th><th>Deductions</th><th>Net pay</th><th>Status</th><th><span className="sr-only">Action</span></th></tr></thead>
                  <tbody>
                    {slips.map((p) => (
                      <tr key={p.id}>
                        <td className="font-semibold text-ink">{p.name}<br /><span className="text-xs font-normal text-muted">{p.designation}</span></td>
                        <td>{inr(p.basic)}</td>
                        <td>{inr(p.allowances)}</td>
                        <td>{inr(p.deductions)}</td>
                        <td className="font-bold text-navy">{inr(p.net_pay)}</td>
                        <td>{p.paid_on ? <Badge tone="success">Paid {p.paid_on}</Badge> : <Badge tone="warn">Pending</Badge>}</td>
                        <td className="text-right">
                          {!p.paid_on && <button type="button" className="font-medium text-navy underline" onClick={() => markPaid(p.id)}>Mark paid</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'salaries' && (
        !salaries.length ? <EmptyState title="No active staff" body="Add staff members in the Staff tab first." /> : (
          <div className="space-y-3">
            {salaries.map((s) => (
              <div key={s.staff_id} className="card grid grid-cols-2 gap-3 sm:grid-cols-5 sm:items-end">
                <div className="col-span-2 sm:col-span-1">
                  <p className="font-bold text-navy">{s.name}</p>
                  <p className="text-xs text-muted">{s.designation || 'Staff'}</p>
                </div>
                <Field id={`sb-${s.staff_id}`} label="Basic (₹)">
                  <input id={`sb-${s.staff_id}`} type="number" min="0" className="inp" value={s.basic} onChange={(e) => updateSal(s.staff_id, 'basic', e.target.value)} />
                </Field>
                <Field id={`sa-${s.staff_id}`} label="Allowances (₹)">
                  <input id={`sa-${s.staff_id}`} type="number" min="0" className="inp" value={s.allowances} onChange={(e) => updateSal(s.staff_id, 'allowances', e.target.value)} />
                </Field>
                <Field id={`sd-${s.staff_id}`} label="Deductions (₹)" className="col-span-2 sm:col-span-1">
                  <input id={`sd-${s.staff_id}`} type="number" min="0" className="inp" value={s.deductions} onChange={(e) => updateSal(s.staff_id, 'deductions', e.target.value)} />
                </Field>
                <button type="button" className="btn btn-alt col-span-2 sm:col-span-1" onClick={() => saveSalary(s)}>Save</button>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  )
}
