import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, downloadCsv } from '../api'
import { useAuth } from '../App'

function Notice({ msg }) {
  return msg ? <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p> : null
}

// exam + class pickers shared by the tabs
function usePickers() {
  const [exams, setExams] = useState([])
  const [classes, setClasses] = useState([])
  const [examId, setExamId] = useState('')
  const [classId, setClassId] = useState('')
  const reload = useCallback(() => api('/exams').then((e) => { setExams(e); setExamId((cur) => cur || (e[0] ? String(e[0].id) : '')) }), [])
  useEffect(() => { reload(); api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) }) }, [reload])
  const exam = exams.find((e) => String(e.id) === examId)
  const pickers = (
    <div className="card flex flex-wrap items-end gap-3">
      <div><label htmlFor="ex" className="text-sm font-semibold">Exam</label>
        <select id="ex" className="inp mt-1" value={examId} onChange={(e) => setExamId(e.target.value)}>{exams.map((e) => <option key={e.id} value={e.id}>{e.name}{e.published ? ' (published)' : ''}</option>)}</select></div>
      <div><label htmlFor="cx" className="text-sm font-semibold">Class</label>
        <select id="cx" className="inp mt-1" value={classId} onChange={(e) => setClassId(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}</select></div>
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
      <Notice msg={msg} />
      {locked && <p className="card text-sm text-saffron">This exam is published, so marks are locked. Ask the admin to unpublish to make corrections.</p>}
      {!subjects.length && examId && <p className="card text-sm text-navy/70">No subjects set for this exam and class yet. The admin adds them in "Exam setup".</p>}
      {subjects.length > 0 && (
        <div className="card flex flex-wrap items-end gap-3">
          <div><label htmlFor="sb" className="text-sm font-semibold">Subject</label>
            <select id="sb" className="inp mt-1" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.subject} (max {s.max_marks})</option>)}</select></div>
          {data && <p className="text-sm text-navy/70">Pass marks: {data.subject.pass_marks} of {data.subject.max_marks}</p>}
        </div>
      )}
      {data && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><th>Roll</th><th>Name</th><th>Marks</th><th>Absent</th></tr></thead>
            <tbody>
              {data.students.map((s) => (
                <tr key={s.id}>
                  <td>{s.roll_no ?? ''}</td><td className="font-medium">{s.name}</td>
                  <td><input aria-label={`Marks for ${s.name}`} type="number" min="0" max={data.subject.max_marks} step="0.5" className="inp w-24" disabled={locked || vals[s.id]?.absent}
                    value={vals[s.id]?.marks ?? ''} onChange={(e) => setVals({ ...vals, [s.id]: { ...vals[s.id], marks: e.target.value } })} /></td>
                  <td><input aria-label={`${s.name} absent`} type="checkbox" disabled={locked} checked={!!vals[s.id]?.absent} onChange={(e) => setVals({ ...vals, [s.id]: { marks: '', absent: e.target.checked } })} /></td>
                </tr>
              ))}
              {!data.students.length && <tr><td colSpan="4" className="text-navy/60">No students in this class.</td></tr>}
            </tbody>
          </table>
          {!locked && data.students.length > 0 && <button className="btn btn-saf mt-3" onClick={save}>Save marks</button>}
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
      {err && <p role="alert" className="card text-sm text-red-700">{err}</p>}
      {d && (
        <div className="card overflow-x-auto">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-sm text-navy/70">{d.subjects.length ? `Total out of ${d.maxTotal}` : 'No subjects set for this class yet.'}</p>
            <button className="btn btn-alt" disabled={!d.rows.length} onClick={() => downloadCsv(`results-${d.exam.name}.csv`.replace(/\s+/g, '_'), [['Roll', 'Adm no', 'Name', ...d.subjects.map((s) => s.subject), 'Total', '%', 'Grade', 'Result', 'Rank'], ...d.rows.map((r) => [r.roll_no, r.admission_no, r.name, ...r.cells.map((c) => (c ? (c.absent ? 'AB' : c.marks) : '')), r.total, r.percent ?? '', r.grade ?? '', r.result, r.rank ?? ''])])}>Download CSV</button>
          </div>
          <table className="w-full text-sm">
            <thead><tr><th>Roll</th><th>Name</th>{d.subjects.map((s) => <th key={s.id}>{s.subject}<br /><span className="font-normal text-navy/60">/{s.max_marks}</span></th>)}<th>Total</th><th>%</th><th>Grade</th><th>Result</th><th>Rank</th><th><span className="sr-only">Report card</span></th></tr></thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.roll_no ?? ''}</td><td className="font-medium">{r.name}</td>
                  {r.cells.map((c, i) => <td key={i} className={c?.failed ? 'font-semibold text-red-700' : ''}>{c ? (c.absent ? 'AB' : c.marks) : '-'}</td>)}
                  <td>{r.total}</td><td>{r.percent ?? '-'}</td><td>{r.grade ?? '-'}</td>
                  <td className={r.result === 'FAIL' ? 'font-semibold text-red-700' : r.result === 'PASS' ? 'text-forest' : 'text-navy/50'}>{r.result}</td>
                  <td>{r.rank ?? '-'}</td>
                  <td>{r.result !== 'PENDING' && <Link className="underline" to={`/reportcard/${d.exam.id}/${r.id}`} target="_blank">Report card</Link>}</td>
                </tr>
              ))}
              {!d.rows.length && <tr><td colSpan={d.subjects.length + 8} className="text-navy/60">No students in this class.</td></tr>}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-navy/60">AB = absent. Red marks are below pass marks. PENDING = some subjects still have no marks.</p>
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
      <Notice msg={msg} />
      <form className="card flex flex-wrap items-end gap-3" aria-label="Create exam" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/exams', { method: 'POST', body: { name } }); setName('') }, 'Exam created.') }}>
        <div><label htmlFor="en" className="text-sm font-semibold">New exam</label><input id="en" className="inp mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Half Yearly 2026" required /></div>
        <button className="btn">Create exam</button>
      </form>
      {pickers}
      {exam && (
        <div className="card flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">{exam.published ? 'Published: marks and subjects are locked.' : 'Not published: teachers can enter marks.'}</p>
          <button className="btn btn-alt" onClick={() => run(() => api(`/exams/${exam.id}/publish`, { method: 'PUT', body: { published: !exam.published } }), exam.published ? 'Unpublished.' : 'Published and locked.')}>{exam.published ? 'Unpublish' : 'Publish & lock'}</button>
        </div>
      )}
      {exam && (
        <div className="card space-y-3">
          <h3 className="font-serif text-lg text-navy">Subjects for this exam and class</h3>
          {rows.map((r, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <div><label className="text-xs font-semibold" htmlFor={`s${i}`}>Subject</label><input id={`s${i}`} className="inp mt-1" value={r.subject} onChange={(e) => set(i, 'subject', e.target.value)} disabled={exam.published} /></div>
              <div><label className="text-xs font-semibold" htmlFor={`m${i}`}>Max marks</label><input id={`m${i}`} type="number" min="1" className="inp mt-1 w-24" value={r.maxMarks} onChange={(e) => set(i, 'maxMarks', e.target.value)} disabled={exam.published} /></div>
              <div><label className="text-xs font-semibold" htmlFor={`p${i}`}>Pass marks</label><input id={`p${i}`} type="number" min="0" className="inp mt-1 w-24" value={r.passMarks} onChange={(e) => set(i, 'passMarks', e.target.value)} disabled={exam.published} /></div>
              {!exam.published && <button type="button" className="text-sm text-red-700 underline" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          ))}
          {!exam.published && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-alt" onClick={() => setRows([...rows, { subject: '', maxMarks: '100', passMarks: '33' }])}>Add subject</button>
              <button type="button" className="btn btn-saf" onClick={() => run(() => api(`/exams/${examId}/subjects`, { method: 'PUT', body: { classId: Number(classId), items: rows } }), 'Subjects saved.')}>Save subjects</button>
            </div>
          )}
          <p className="text-xs text-navy/60">Removing a subject deletes the marks already entered for it.</p>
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
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Exam sections">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-full border border-navy/30 px-3 py-1.5 text-sm font-medium ${tab === k ? 'bg-saffron text-black' : 'bg-white'}`}>{l}</button>)}
      </div>
      {tab === 'marks' && <Marks />}
      {tab === 'results' && <Results />}
      {tab === 'setup' && <Setup />}
    </div>
  )
}
