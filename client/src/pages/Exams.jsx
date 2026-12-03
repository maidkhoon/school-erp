import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, downloadCsv } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader, Tabs } from '../components/ui'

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
  return { exams, exam, examId, classId, pickers, reload }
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
      setData(d); setVals(Object.fromEntries(d.students.map((s) => [s.id, { marks: s.marks ?? '', absent: s.absent }])))
    }).catch((e) => setMsg({ err: true, text: e.message }))
  }, [examId, classId, subjectId])
  useEffect(() => { load() }, [load])

  async function save() {
    const records = data.students.filter((s) => vals[s.id].absent || vals[s.id].marks !== '').map((s) => ({ studentId: s.id, absent: vals[s.id].absent, marks: vals[s.id].marks }))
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
          <Field id="sb" label="Subject" className="min-w-52">
            <select id="sb" className="inp" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.subject} (max {s.max_marks})</option>)}
            </select>
          </Field>
          {data && <Badge tone="brand">Pass marks: {data.subject.pass_marks} / {data.subject.max_marks}</Badge>}
        </div>
      )}
      {data && (
        <div className="card space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th>Roll</th><th>Name</th><th>Marks</th><th>Absent</th></tr></thead>
              <tbody>
                {data.students.map((s) => (
                  <tr key={s.id}>
                    <td className="text-muted">{s.roll_no ?? ''}</td>
                    <td className="font-semibold text-ink">{s.name}</td>
                    <td>
                      <input
                        aria-label={`Marks for ${s.name}`}
                        type="number"
                        min="0"
                        max={data.subject.max_marks}
                        step="0.5"
                        className="inp w-24"
                        disabled={locked || vals[s.id]?.absent}
                        value={vals[s.id]?.marks ?? ''}
                        onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], marks: e.target.value } })}
                      />
                    </td>
                    <td>
                      <label className="inline-flex min-h-10 items-center gap-2">
                        <input
                          aria-label={`${s.name} absent`}
                          type="checkbox"
                          className="h-4 w-4"
                          disabled={locked}
                          checked={!!vals[s.id]?.absent}
                          onChange={(e) => setVals({ ...vals, [s.id]: { marks: '', absent: e.target.checked } })}
                        />
                        <span className="text-xs text-muted sm:hidden">AB</span>
                      </label>
                    </td>
                  </tr>
                ))}
                {!data.students.length && <tr><td colSpan="4" className="py-5 text-center text-muted">No students in this class.</td></tr>}
              </tbody>
            </table>
          </div>
          {!locked && data.students.length > 0 && (
            <button type="button" className="btn btn-saf" onClick={save}>Save marks</button>
          )}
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
              className="btn btn-alt"
              disabled={!d.rows.length}
              onClick={() => downloadCsv(
                `results-${d.exam.name}.csv`.replace(/\s+/g, '_'),
                [['Roll', 'Adm no', 'Name', ...d.subjects.map((s) => s.subject), 'Total', '%', 'Grade', 'Result', 'Rank'], ...d.rows.map((r) => [r.roll_no, r.admission_no, r.name, ...r.cells.map((c) => (c ? (c.absent ? 'AB' : c.marks) : '')), r.total, r.percent ?? '', r.grade ?? '', r.result, r.rank ?? ''])],
              )}
            >
              Download CSV
            </button>
          </div>
          <div className="overflow-x-auto">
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
                    <td>
                      <Badge tone={r.result === 'FAIL' ? 'danger' : r.result === 'PASS' ? 'success' : 'neutral'}>
                        {r.result}
                      </Badge>
                    </td>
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

function Setup() {
  const { exams, examId, classId, pickers, reload } = usePickers()
  const [name, setName] = useState('')
  const [rows, setRows] = useState([])
  const [msg, setMsg] = useState(null)
  const exam = exams.find((e) => String(e.id) === examId)

  useEffect(() => {
    setRows([])
    if (examId && classId) api(`/exams/${examId}/subjects?classId=${classId}`).then((s) => setRows(s.map((x) => ({ subject: x.subject, maxMarks: String(x.max_marks), passMarks: String(x.pass_marks) })))).catch(() => {})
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
          {rows.map((r, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <Field id={`s${i}`} label="Subject" className="min-w-40 flex-1">
                <input id={`s${i}`} className="inp" value={r.subject} onChange={(e) => set(i, 'subject', e.target.value)} disabled={exam.published} />
              </Field>
              <Field id={`m${i}`} label="Max marks" className="w-24">
                <input id={`m${i}`} type="number" min="1" className="inp" value={r.maxMarks} onChange={(e) => set(i, 'maxMarks', e.target.value)} disabled={exam.published} />
              </Field>
              <Field id={`p${i}`} label="Pass marks" className="w-24">
                <input id={`p${i}`} type="number" min="0" className="inp" value={r.passMarks} onChange={(e) => set(i, 'passMarks', e.target.value)} disabled={exam.published} />
              </Field>
              {!exam.published && (
                <button type="button" className="mb-2 text-sm font-medium text-danger underline" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>
              )}
            </div>
          ))}
          {!exam.published && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" className="btn btn-alt" onClick={() => setRows([...rows, { subject: '', maxMarks: '100', passMarks: '33' }])}>Add subject</button>
              <button type="button" className="btn btn-saf" onClick={() => run(() => api(`/exams/${examId}/subjects`, { method: 'PUT', body: { classId: Number(classId), items: rows } }), 'Subjects saved.')}>Save subjects</button>
            </div>
          )}
          <p className="text-xs text-muted">Removing a subject deletes the marks already entered for it.</p>
        </div>
      )}
    </div>
  )
}

export default function Exams() {
  const { user } = useAuth()
  const tabs = [['marks', 'Enter marks'], ['results', 'Results'], ...(user.role === 'admin' ? [['setup', 'Exam setup']] : [])]
  const [tab, setTab] = useState('marks')
  return (
    <div className="space-y-5">
      <PageHeader title="Exams & report cards" subtitle="Enter subject marks, review class results, and publish report cards." />
      <Tabs items={tabs} value={tab} onChange={setTab} label="Exam sections" />
      {tab === 'marks' && <Marks />}
      {tab === 'results' && <Results />}
      {tab === 'setup' && <Setup />}
    </div>
  )
}
