import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, downloadCsv } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader, Tabs } from '../components/ui'

const CO_AREAS = ['Discipline', 'Art', 'Sports', 'Work Habits']

function usePickers() {
  const [exams, setExams] = useState([])
  const [classes, setClasses] = useState([])
  const [examId, setExamId] = useState('')
  const [classId, setClassId] = useState('')
  const reload = useCallback(() => api('/exams').then((e) => { setExams(e); setExamId((cur) => cur || (e[0] ? String(e[0].id) : '')) }), [])
  useEffect(() => { reload(); api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) }) }, [reload])
  const exam = exams.find((e) => String(e.id) === examId)
  const pickers = (
    <div className="card grid gap-3 sm:grid-cols-2">
      <Field id="ex" label="Exam">
        <select id="ex" className="inp" value={examId} onChange={(e) => setExamId(e.target.value)}>
          {exams.map((e) => <option key={e.id} value={e.id}>{e.name}{e.published ? ' (published)' : ''}</option>)}
        </select>
      </Field>
      <Field id="cx" label="Class">
        <select id="cx" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
        </select>
      </Field>
    </div>
  )
  return { exams, classes, exam, examId, classId, pickers, reload }
}

function Marks() {
  const { exam, examId, classId, pickers } = usePickers()
  const [subjects, setSubjects] = useState([])
  const [subjectId, setSubjectId] = useState('')
  const [data, setData] = useState(null)
  const [vals, setVals] = useState({})
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    setSubjects([]); setSubjectId(''); setData(null)
    if (examId && classId) api(`/exams/${examId}/subjects?classId=${classId}`).then((s) => { setSubjects(s); if (s[0]) setSubjectId(String(s[0].id)) }).catch(() => {})
  }, [examId, classId])
  const load = useCallback(() => {
    if (!subjectId) return
    api(`/exams/${examId}/marks?classId=${classId}&subjectId=${subjectId}`).then((d) => {
      setData(d)
      setVals(Object.fromEntries(d.students.map((s) => [s.id, {
        marks: s.marks ?? '',
        theoryMarks: s.theory_marks ?? '',
        internalMarks: s.internal_marks ?? '',
        absent: s.absent,
      }])))
    }).catch((e) => setMsg({ err: true, text: e.message }))
  }, [examId, classId, subjectId])
  useEffect(() => { load() }, [load])

  const split = data?.subject?.theory_max != null

  async function save() {
    const records = data.students
      .filter((s) => {
        const v = vals[s.id]
        if (!v) return false
        if (v.absent) return true
        return split ? (v.theoryMarks !== '' || v.internalMarks !== '') : v.marks !== ''
      })
      .map((s) => {
        const v = vals[s.id]
        return split
          ? { studentId: s.id, absent: v.absent, theoryMarks: v.theoryMarks, internalMarks: v.internalMarks }
          : { studentId: s.id, absent: v.absent, marks: v.marks }
      })
    if (!records.length) return setMsg({ err: true, text: 'Nothing to save yet.' })
    try { const r = await api(`/exams/${examId}/marks`, { method: 'PUT', body: { classId: Number(classId), subjectId: Number(subjectId), records } }); setMsg({ text: `Saved ${r.saved} students.` }); load() }
    catch (e) { setMsg({ err: true, text: e.message }) }
  }

  const locked = exam?.published
  return (
    <div className="space-y-4">
      {pickers}
      <Alert msg={msg} />
      {locked && <Alert msg={{ err: false, text: 'This exam is published, so marks are locked. Ask the admin to unpublish to make corrections.' }} />}
      {!subjects.length && examId && (
        <EmptyState title="No subjects set" body='No subjects are configured for this exam and class yet. The admin can add them in "Exam setup".' />
      )}
      {subjects.length > 0 && (
        <div className="card flex flex-wrap items-end justify-between gap-3">
          <Field id="sb" label="Subject" className="w-full sm:w-auto sm:min-w-52">
            <select id="sb" className="inp" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.subject} (max {s.max_marks})</option>)}
            </select>
          </Field>
          {data && (
            <div className="flex flex-wrap gap-2">
              <Badge tone="brand">Pass marks: {data.subject.pass_marks} / {data.subject.max_marks}</Badge>
              {split && <Badge tone="neutral">Theory /{data.subject.theory_max} + Internal /{data.subject.internal_max}</Badge>}
            </div>
          )}
        </div>
      )}
      {data && (
        <div className="space-y-4">
          {/* Mobile stacked marks entry */}
          <div className="space-y-2.5 md:hidden">
            {!data.students.length ? (
              <EmptyState title="No students in this class" body="Add students to this class to enter marks." />
            ) : (
              data.students.map((s) => (
                <div key={s.id} className="card space-y-2.5 !p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-baseline gap-2">
                      <span className="inline-flex min-w-7 shrink-0 justify-center rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-semibold text-muted">
                        {s.roll_no ?? '-'}
                      </span>
                      <span className="truncate font-semibold text-ink">{s.name}</span>
                    </div>
                    <label className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--navy-border)] px-2.5 text-xs font-semibold text-ink">
                      <input
                        aria-label={`${s.name} absent`}
                        type="checkbox"
                        className="h-4 w-4"
                        disabled={locked}
                        checked={!!vals[s.id]?.absent}
                        onChange={(e) => setVals({ ...vals, [s.id]: { marks: '', theoryMarks: '', internalMarks: '', absent: e.target.checked } })}
                      />
                      Absent
                    </label>
                  </div>
                  {split ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      <Field id={`m-th-${s.id}`} label={`Theory /${data.subject.theory_max}`}>
                        <input
                          id={`m-th-${s.id}`}
                          type="number" min="0" max={data.subject.theory_max} step="0.5" className="inp"
                          disabled={locked || vals[s.id]?.absent}
                          value={vals[s.id]?.theoryMarks ?? ''}
                          onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], theoryMarks: e.target.value } })}
                        />
                      </Field>
                      <Field id={`m-in-${s.id}`} label={`Internal /${data.subject.internal_max}`}>
                        <input
                          id={`m-in-${s.id}`}
                          type="number" min="0" max={data.subject.internal_max} step="0.5" className="inp"
                          disabled={locked || vals[s.id]?.absent}
                          value={vals[s.id]?.internalMarks ?? ''}
                          onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], internalMarks: e.target.value } })}
                        />
                      </Field>
                    </div>
                  ) : (
                    <input
                      aria-label={`Marks for ${s.name}`}
                      type="number" min="0" max={data.subject.max_marks} step="0.5" className="inp"
                      placeholder={`Marks out of ${data.subject.max_marks}`}
                      disabled={locked || vals[s.id]?.absent}
                      value={vals[s.id]?.marks ?? ''}
                      onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], marks: e.target.value } })}
                    />
                  )}
                </div>
              ))
            )}
          </div>

          {/* Desktop marks table */}
          <div className="card hidden space-y-4 md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th>Roll</th><th>Name</th>
                    {split ? (<><th>Theory /{data.subject.theory_max}</th><th>Internal /{data.subject.internal_max}</th></>) : <th>Marks</th>}
                    <th>Absent</th>
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((s) => (
                    <tr key={s.id}>
                      <td className="text-muted">{s.roll_no ?? ''}</td>
                      <td className="font-semibold text-ink">{s.name}</td>
                      {split ? (
                        <>
                          <td>
                            <input
                              aria-label={`Theory marks for ${s.name}`}
                              type="number" min="0" max={data.subject.theory_max} step="0.5" className="inp w-24"
                              disabled={locked || vals[s.id]?.absent}
                              value={vals[s.id]?.theoryMarks ?? ''}
                              onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], theoryMarks: e.target.value } })}
                            />
                          </td>
                          <td>
                            <input
                              aria-label={`Internal marks for ${s.name}`}
                              type="number" min="0" max={data.subject.internal_max} step="0.5" className="inp w-24"
                              disabled={locked || vals[s.id]?.absent}
                              value={vals[s.id]?.internalMarks ?? ''}
                              onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], internalMarks: e.target.value } })}
                            />
                          </td>
                        </>
                      ) : (
                        <td>
                          <input
                            aria-label={`Marks for ${s.name}`}
                            type="number" min="0" max={data.subject.max_marks} step="0.5" className="inp w-24"
                            disabled={locked || vals[s.id]?.absent}
                            value={vals[s.id]?.marks ?? ''}
                            onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], marks: e.target.value } })}
                          />
                        </td>
                      )}
                      <td>
                        <input
                          aria-label={`${s.name} absent`}
                          type="checkbox"
                          className="h-4 w-4"
                          disabled={locked}
                          checked={!!vals[s.id]?.absent}
                          onChange={(e) => setVals({ ...vals, [s.id]: { marks: '', theoryMarks: '', internalMarks: '', absent: e.target.checked } })}
                        />
                      </td>
                    </tr>
                  ))}
                  {!data.students.length && <tr><td colSpan={split ? 5 : 4} className="py-5 text-center text-muted">No students in this class.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {!locked && data.students.length > 0 && (
            <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 -mx-3.5 border-t border-[var(--navy-border)] bg-cream/95 px-3.5 py-2.5 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0">
              <button type="button" className="btn btn-saf w-full sm:w-auto" onClick={save}>Save marks</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Remarks() {
  const { exam, examId, classId, pickers } = usePickers()
  const [rows, setRows] = useState([])
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    setRows([])
    if (examId && classId) api(`/exams/${examId}/remarks?classId=${classId}`).then(setRows).catch((e) => setMsg({ err: true, text: e.message }))
  }, [examId, classId])

  const locked = exam?.published
  const setField = (id, key, val) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [key]: val } : r)))
  const setCo = (id, area, val) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, co_grades: { ...r.co_grades, [area]: val } } : r)))

  async function save() {
    try {
      await api(`/exams/${examId}/remarks`, {
        method: 'PUT',
        body: { classId: Number(classId), records: rows.map((r) => ({ studentId: r.id, remark: r.remark, coGrades: r.co_grades })) },
      })
      setMsg({ text: 'Remarks and co-scholastic grades saved.' })
    } catch (e) { setMsg({ err: true, text: e.message }) }
  }

  return (
    <div className="space-y-4">
      {pickers}
      <Alert msg={msg} />
      {locked && <Alert msg={{ err: false, text: 'Exam is published; remarks are locked.' }} />}
      {!rows.length ? <EmptyState title="No students" body="Select an exam and class with active students." /> : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="card space-y-3">
              <p className="font-bold text-navy">{r.roll_no ? `${r.roll_no}. ` : ''}{r.name}</p>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
                {CO_AREAS.map((area) => (
                  <Field key={area} id={`co-${r.id}-${area}`} label={area}>
                    <select
                      id={`co-${r.id}-${area}`}
                      className="inp"
                      disabled={locked}
                      value={r.co_grades?.[area] || ''}
                      onChange={(e) => setCo(r.id, area, e.target.value)}
                    >
                      <option value="">-</option>
                      {['A', 'B', 'C'].map((g) => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
              <Field id={`rem-${r.id}`} label="Teacher remark">
                <input
                  id={`rem-${r.id}`}
                  className="inp"
                  maxLength={300}
                  disabled={locked}
                  placeholder="e.g. Consistent effort in Mathematics."
                  value={r.remark || ''}
                  onChange={(e) => setField(r.id, 'remark', e.target.value)}
                />
              </Field>
            </div>
          ))}
          {!locked && <button type="button" className="btn btn-saf" onClick={save}>Save remarks &amp; grades</button>}
        </div>
      )}
    </div>
  )
}

function Results() {
  const { examId, classId, pickers } = usePickers()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { setD(null); setErr(''); if (examId && classId) api(`/exams/${examId}/results?classId=${classId}`).then(setD).catch((e) => setErr(e.message)) }, [examId, classId])
  return (
    <div className="space-y-4">
      {pickers}
      {err && <Alert msg={{ err: true, text: err }} />}
      {d && (
        <div className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">{d.subjects.length ? `Total out of ${d.maxTotal}` : 'No subjects set for this class yet.'}</p>
            <button
              type="button"
              className="btn btn-alt w-full sm:w-auto"
              disabled={!d.rows.length}
              onClick={() => downloadCsv(
                `results-${d.exam.name}.csv`.replace(/\s+/g, '_'),
                [['Roll', 'Adm no', 'Name', ...d.subjects.map((s) => s.subject), 'Total', '%', 'Grade', 'Result', 'Rank'], ...d.rows.map((r) => [r.roll_no, r.admission_no, r.name, ...r.cells.map((c) => (c ? (c.absent ? 'AB' : c.marks) : '')), r.total, r.percent ?? '', r.grade ?? '', r.result, r.rank ?? ''])],
              )}
            >
              Download CSV
            </button>
          </div>
          <ul className="space-y-2.5 md:hidden">
            {d.rows.map((r) => (
              <li key={r.id} className="rounded-xl border border-[var(--navy-border)] bg-surface p-3 text-sm space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{r.roll_no ? `${r.roll_no}. ` : ''}{r.name}</p>
                    <p className="text-xs text-muted">
                      Total {r.total}/{d.maxTotal} · {r.percent ?? '-'}% · Grade {r.grade ?? '-'}{r.rank ? ` · Rank ${r.rank}` : ''}
                    </p>
                  </div>
                  <Badge tone={r.result === 'FAIL' ? 'danger' : r.result === 'PASS' ? 'success' : 'neutral'}>{r.result}</Badge>
                </div>
                {d.subjects.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {d.subjects.map((s, i) => {
                      const c = r.cells[i]
                      return (
                        <span key={s.id} className={`rounded-lg border px-2 py-0.5 ${c?.failed ? 'border-red-200 bg-red-50 font-semibold text-danger' : 'border-[var(--navy-border)] bg-surface-2/60 text-ink'}`}>
                          {s.subject}: <b>{c ? (c.absent ? 'AB' : c.marks) : '-'}</b>/{s.max_marks}
                        </span>
                      )
                    })}
                  </div>
                )}
                {r.result !== 'PENDING' && (
                  <div>
                    <Link className="btn btn-alt !min-h-9 w-full !text-xs" to={`/reportcard/${d.exam.id}/${r.id}`} target="_blank">View report card</Link>
                  </div>
                )}
              </li>
            ))}
            {!d.rows.length && <li className="py-5 text-center text-sm text-muted">No students in this class.</li>}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th>Roll</th><th>Name</th>
                  {d.subjects.map((s) => <th key={s.id}>{s.subject}<br /><span className="font-normal text-muted">/{s.max_marks}</span></th>)}
                  <th>Total</th><th>%</th><th>Grade</th><th>Result</th><th>Rank</th><th><span className="sr-only">Report card</span></th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="text-muted">{r.roll_no ?? ''}</td>
                    <td className="font-semibold text-ink">{r.name}</td>
                    {r.cells.map((c, i) => <td key={i} className={c?.failed ? 'font-semibold text-danger' : ''}>{c ? (c.absent ? 'AB' : c.marks) : '-'}</td>)}
                    <td className="font-semibold">{r.total}</td>
                    <td>{r.percent ?? '-'}</td>
                    <td>{r.grade ?? '-'}</td>
                    <td><Badge tone={r.result === 'FAIL' ? 'danger' : r.result === 'PASS' ? 'success' : 'neutral'}>{r.result}</Badge></td>
                    <td>{r.rank ?? '-'}</td>
                    <td className="whitespace-nowrap">
                      {r.result !== 'PENDING' && <Link className="font-medium text-navy underline" to={`/reportcard/${d.exam.id}/${r.id}`} target="_blank">Report card</Link>}
                    </td>
                  </tr>
                ))}
                {!d.rows.length && <tr><td colSpan={d.subjects.length + 8} className="py-5 text-center text-muted">No students in this class.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">AB = absent. Red marks are below pass marks. PENDING = some subjects still have no marks.</p>
        </div>
      )}
    </div>
  )
}

function Combined() {
  const { exams, classes, classId } = usePickers()
  const [cid, setCid] = useState('')
  const [selected, setSelected] = useState({}) // examId -> weight
  const [res, setRes] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { if (!cid && classes[0]) setCid(String(classes[0].id)) }, [classes, cid])

  const pickedIds = Object.keys(selected).filter((k) => selected[k] !== '' && Number(selected[k]) > 0)

  async function compute() {
    setErr('')
    try {
      const weights = pickedIds.map((id) => selected[id]).join(',')
      setRes(await api(`/exams/combined?classId=${cid || classId}&examIds=${pickedIds.join(',')}&weights=${weights}`))
    } catch (e) { setErr(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4">
        <Field id="cc" label="Class" className="max-w-xs">
          <select id="cc" className="inp" value={cid} onChange={(e) => setCid(e.target.value)}>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
          </select>
        </Field>
        <div>
          <p className="mb-2 text-sm font-semibold text-ink">Select 2+ exams and set weightage</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {exams.map((ex) => {
              const active = selected[ex.id] !== undefined
              return (
                <div key={ex.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--navy-border)] px-3 py-2 text-sm">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(e) => {
                        const next = { ...selected }
                        if (e.target.checked) next[ex.id] = '50'
                        else delete next[ex.id]
                        setSelected(next)
                      }}
                    />
                    {ex.name}
                  </label>
                  {active && (
                    <input
                      type="number" min="1" className="inp w-20" aria-label={`Weight for ${ex.name}`}
                      value={selected[ex.id]} onChange={(e) => setSelected({ ...selected, [ex.id]: e.target.value })}
                    />
                  )}
                </div>
              )
            })}
          </div>
        </div>
        <button type="button" className="btn btn-saf" disabled={pickedIds.length < 2 || !cid} onClick={compute}>
          Calculate combined result
        </button>
      </div>

      {err && <Alert msg={{ err: true, text: err }} />}
      {res && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th>Roll</th><th>Name</th>
                {res.exams.map((e) => <th key={e.id}>{e.name} ({e.weight}%)</th>)}
                <th>Combined %</th><th>Grade</th><th>Result</th><th>Rank</th>
              </tr>
            </thead>
            <tbody>
              {res.rows.map((r) => (
                <tr key={r.id}>
                  <td className="text-muted">{r.roll_no ?? ''}</td>
                  <td className="font-semibold text-ink">{r.name}</td>
                  {r.exams.map((x, i) => <td key={i}>{x?.percent != null ? `${x.percent}%` : '-'}</td>)}
                  <td className="font-bold text-navy">{r.percent != null ? `${r.percent}%` : '-'}</td>
                  <td>{r.grade ?? '-'}</td>
                  <td><Badge tone={r.result === 'FAIL' ? 'danger' : r.result === 'PASS' ? 'success' : 'neutral'}>{r.result}</Badge></td>
                  <td>{r.rank ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Setup() {
  const { exams, examId, classId, pickers, reload } = usePickers()
  const [name, setName] = useState('')
  const [rows, setRows] = useState([])
  const [scale, setScale] = useState([])
  const [msg, setMsg] = useState(null)
  const exam = exams.find((e) => String(e.id) === examId)

  useEffect(() => { api('/exams/grade-scale').then(setScale).catch(() => {}) }, [])
  useEffect(() => {
    setRows([])
    if (examId && classId) {
      api(`/exams/${examId}/subjects?classId=${classId}`)
        .then((s) => setRows(s.map((x) => ({
          subject: x.subject,
          maxMarks: String(x.max_marks),
          passMarks: String(x.pass_marks),
          theoryMax: x.theory_max != null ? String(x.theory_max) : '',
          internalMax: x.internal_max != null ? String(x.internal_max) : '',
        }))))
        .catch(() => {})
    }
  }, [examId, classId])

  const run = async (fn, ok) => { try { await fn(); setMsg({ text: ok }); reload() } catch (e) { setMsg({ err: true, text: e.message }) } }
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))

  return (
    <div className="space-y-5">
      <Alert msg={msg} />
      <form className="card flex flex-wrap items-end gap-3" aria-label="Create exam" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/exams', { method: 'POST', body: { name } }); setName('') }, 'Exam created.') }}>
        <Field id="en" label="New exam" className="min-w-52 flex-1">
          <input id="en" className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Half Yearly 2026" required />
        </Field>
        <button className="btn">Create exam</button>
      </form>
      {pickers}
      {exam && (
        <div className="card flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Badge tone={exam.published ? 'success' : 'warn'}>{exam.published ? 'Published & locked' : 'Draft'}</Badge>
            <p className="text-sm text-muted">{exam.published ? 'Marks and subjects are locked.' : 'Teachers can enter marks.'}</p>
          </div>
          <button
            type="button"
            className="btn btn-alt"
            onClick={() => run(() => api(`/exams/${exam.id}/publish`, { method: 'PUT', body: { published: !exam.published } }), exam.published ? 'Unpublished.' : 'Published and locked.')}
          >
            {exam.published ? 'Unpublish' : 'Publish & lock'}
          </button>
        </div>
      )}
      {exam && (
        <div className="card space-y-3">
          <h3 className="text-base font-bold text-navy">Subjects for this exam and class</h3>
          <p className="text-xs text-muted">Leave Theory/Internal blank for a single total mark, or fill both to split Theory + Internal.</p>
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2.5 border-b border-[var(--navy-border)] pb-3 sm:flex sm:flex-wrap sm:items-end sm:gap-2 sm:border-0 sm:pb-0">
              <Field id={`s${i}`} label="Subject" className="col-span-2 sm:min-w-36 sm:flex-1">
                <input id={`s${i}`} className="inp" value={r.subject} onChange={(e) => set(i, 'subject', e.target.value)} disabled={exam.published} />
              </Field>
              <Field id={`m${i}`} label="Max" className="sm:w-20">
                <input id={`m${i}`} type="number" min="1" className="inp" value={r.theoryMax !== '' ? Number(r.theoryMax) + Number(r.internalMax || 0) : r.maxMarks} onChange={(e) => set(i, 'maxMarks', e.target.value)} disabled={exam.published || r.theoryMax !== ''} />
              </Field>
              <Field id={`p${i}`} label="Pass" className="sm:w-20">
                <input id={`p${i}`} type="number" min="0" className="inp" value={r.passMarks} onChange={(e) => set(i, 'passMarks', e.target.value)} disabled={exam.published} />
              </Field>
              <Field id={`t${i}`} label="Theory" className="sm:w-20">
                <input id={`t${i}`} type="number" min="0" className="inp" placeholder="-" value={r.theoryMax} onChange={(e) => set(i, 'theoryMax', e.target.value)} disabled={exam.published} />
              </Field>
              <Field id={`in${i}`} label="Internal" className="sm:w-20">
                <input id={`in${i}`} type="number" min="0" className="inp" placeholder="-" value={r.internalMax} onChange={(e) => set(i, 'internalMax', e.target.value)} disabled={exam.published} />
              </Field>
              {!exam.published && (
                <button type="button" className="col-span-2 text-left text-sm font-medium text-danger underline sm:mb-2 sm:text-center" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove subject</button>
              )}
            </div>
          ))}
          {!exam.published && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" className="btn btn-alt" onClick={() => setRows([...rows, { subject: '', maxMarks: '100', passMarks: '33', theoryMax: '', internalMax: '' }])}>Add subject</button>
              <button type="button" className="btn btn-saf" onClick={() => run(() => api(`/exams/${examId}/subjects`, { method: 'PUT', body: { classId: Number(classId), items: rows } }), 'Subjects saved.')}>Save subjects</button>
            </div>
          )}
        </div>
      )}

      {scale.length > 0 && (
        <div className="card space-y-3">
          <h3 className="text-base font-bold text-navy">School grade scale</h3>
          <p className="text-xs text-muted">Minimum percentage required for each grade (must include a 0% floor).</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {scale.map(([min, grade], idx) => (
              <div key={idx} className="flex items-center gap-1.5 rounded-xl border border-[var(--navy-border)] p-2">
                <input
                  type="number" min="0" max="100" className="inp min-w-0 flex-1 !px-2" aria-label={`Min % row ${idx + 1}`}
                  value={min} onChange={(e) => setScale(scale.map((x, j) => (j === idx ? [Number(e.target.value), x[1]] : x)))}
                />
                <input
                  className="inp w-14 shrink-0 !px-2 text-center" maxLength={8} aria-label={`Grade row ${idx + 1}`}
                  value={grade} onChange={(e) => setScale(scale.map((x, j) => (j === idx ? [x[0], e.target.value] : x)))}
                />
                <button type="button" className="px-1 text-base text-danger underline" aria-label="Remove grade" onClick={() => setScale(scale.filter((_, j) => j !== idx))}>×</button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-alt" onClick={() => setScale([...scale, [0, 'F']])}>Add grade</button>
            <button type="button" className="btn btn-saf" onClick={() => run(async () => setScale(await api('/exams/grade-scale', { method: 'PUT', body: { scale } })), 'Grade scale saved.')}>Save grade scale</button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Exams() {
  const { user } = useAuth()
  const tabs = [
    ['marks', 'Enter marks'],
    ['remarks', 'Remarks & Co-scholastic'],
    ['results', 'Results'],
    ['combined', 'Combined result'],
    ...(user.role === 'admin' ? [['setup', 'Exam setup']] : []),
  ]
  const [tab, setTab] = useState('marks')
  return (
    <div className="space-y-5">
      <PageHeader title="Exams & report cards" subtitle="Enter subject marks, remarks, combined results, and configure grading." />
      <Tabs items={tabs} value={tab} onChange={setTab} label="Exam sections" />
      {tab === 'marks' && <Marks />}
      {tab === 'remarks' && <Remarks />}
      {tab === 'results' && <Results />}
      {tab === 'combined' && <Combined />}
      {tab === 'setup' && <Setup />}
    </div>
  )
}
