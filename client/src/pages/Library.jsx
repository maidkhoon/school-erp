import { useCallback, useEffect, useRef, useState } from 'react'
import { api, todayIST } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader, Tabs } from '../components/ui'

export default function Library() {
  const admin = useAuth().user.role === 'admin'
  const [tab, setTab] = useState('issues')
  const [books, setBooks] = useState([])
  const [issues, setIssues] = useState([])
  const [students, setStudents] = useState([])
  const [msg, setMsg] = useState(null)
  const [nb, setNb] = useState({ title: '', author: '', isbn: '', barcode: '', copies: '1' })
  const [ni, setNi] = useState({ bookId: '', studentId: '', dueOn: todayIST() })
  const [finePerDay, setFinePerDay] = useState('5')
  const [scanCode, setScanCode] = useState('')
  const [scanResult, setScanResult] = useState(null)
  const [camOpen, setCamOpen] = useState(false)
  const videoRef = useRef(null)

  const load = useCallback(() => {
    api('/library/books').then((b) => { setBooks(b); if (b[0] && !ni.bookId) setNi((x) => ({ ...x, bookId: String(b[0].id) })) })
    api('/library/issues').then(setIssues)
    api('/students').then((s) => { setStudents(s); if (s[0] && !ni.studentId) setNi((x) => ({ ...x, studentId: String(s[0].id) })) })
  }, [ni.bookId, ni.studentId])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!camOpen) return undefined
    let stream
    let timer
    let active = true
    ;(async () => {
      try {
        if (!('BarcodeDetector' in window)) {
          setMsg({ err: true, text: 'Camera barcode scanner is not supported in this browser. Use a USB scanner or type the code.' })
          setCamOpen(false)
          return
        }
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (!active || !videoRef.current) return
        videoRef.current.srcObject = stream
        await videoRef.current.play()
        const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code'] })
        const tick = async () => {
          if (!active || !videoRef.current) return
          try {
            const codes = await detector.detect(videoRef.current)
            if (codes[0]?.rawValue) {
              setCamOpen(false)
              setScanCode(codes[0].rawValue)
              await runLookup(codes[0].rawValue)
              return
            }
          } catch { /* retry next frame */ }
          timer = setTimeout(tick, 300)
        }
        timer = setTimeout(tick, 300)
      } catch (e) {
        setMsg({ err: true, text: e.message || 'Could not access camera.' })
        setCamOpen(false)
      }
    })()
    return () => {
      active = false
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [camOpen])

  async function runLookup(raw) {
    const code = String(raw || scanCode).trim()
    if (!code) return
    try {
      const res = await api(`/library/lookup?code=${encodeURIComponent(code)}`)
      setScanResult(res)
      if (res.openIssue) {
        setMsg({ text: `Scanned "${res.book.title}" — issued to ${res.openIssue.student_name}. Click Return below to complete.` })
      } else if (res.book) {
        setNi((x) => ({ ...x, bookId: String(res.book.id) }))
        setMsg({ text: `Book selected: ${res.book.title} (${res.book.available} available).` })
      } else if (res.student) {
        setNi((x) => ({ ...x, studentId: String(res.student.id) }))
        setMsg({ text: `Student selected: ${res.student.name} (${res.student.admission_no}).` })
      } else {
        setMsg({ err: true, text: `No book or student matched code "${code}".` })
      }
    } catch (x) {
      setMsg({ err: true, text: x.message })
    }
  }

  async function addBook(e) {
    e.preventDefault()
    try { await api('/library/books', { method: 'POST', body: nb }); setNb({ title: '', author: '', isbn: '', barcode: '', copies: '1' }); setMsg({ text: 'Book added.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function issueBook(e) {
    e.preventDefault()
    try { await api('/library/issues', { method: 'POST', body: ni }); setScanResult(null); setScanCode(''); setMsg({ text: 'Book issued.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function returnBook(id) {
    try {
      const res = await api(`/library/issues/${id}/return`, { method: 'PUT', body: { finePerDay: Number(finePerDay || 0) } })
      setScanResult(null)
      setScanCode('')
      setMsg({ text: res.fine_amount > 0 ? `Marked returned. Overdue fine: ₹${res.fine_amount}.` : 'Marked returned.' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function payFine(id) {
    try { await api(`/library/issues/${id}/pay-fine`, { method: 'PUT' }); setMsg({ text: 'Fine marked paid.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function delBook(id) {
    try { await api(`/library/books/${id}`, { method: 'DELETE' }); setMsg({ text: 'Book removed.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Library" subtitle="Manage school book catalog, scan barcodes for issue/return, and track overdue fines." />
      <Alert msg={msg} />
      <Tabs items={[['issues', 'Issue & return'], ['books', 'Book catalog']]} value={tab} onChange={setTab} label="Library sections" />

      {tab === 'issues' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => { e.preventDefault(); runLookup() }}
            className="card flex flex-wrap items-end gap-3"
            aria-label="Barcode scanner"
          >
            <Field id="lscan" label="Barcode / ISBN / Student ID scan" className="min-w-52 flex-1" hint="Works with USB barcode scanners or camera.">
              <input id="lscan" className="inp font-mono" value={scanCode} onChange={(e) => setScanCode(e.target.value)} placeholder="Scan or type barcode / admission no." />
            </Field>
            <Field id="lfine" label="Fine / day (₹)" className="w-28">
              <input id="lfine" type="number" min="0" className="inp" value={finePerDay} onChange={(e) => setFinePerDay(e.target.value)} />
            </Field>
            <button type="submit" className="btn">Lookup</button>
            <button type="button" className="btn btn-alt" onClick={() => setCamOpen((v) => !v)}>
              {camOpen ? 'Close camera' : 'Camera scan'}
            </button>
          </form>

          {camOpen && (
            <div className="card space-y-2">
              <video ref={videoRef} className="max-h-64 w-full rounded-lg bg-black object-cover" muted playsInline />
              <p className="text-xs text-muted">Point camera at a book barcode or student ID QR/barcode.</p>
            </div>
          )}

          {scanResult?.openIssue && (
            <div className="card flex flex-wrap items-center justify-between gap-3 border-saffron bg-saffron-soft">
              <div className="text-sm">
                <p className="font-bold text-navy">{scanResult.book.title}</p>
                <p className="text-muted">Issued to {scanResult.openIssue.student_name} ({scanResult.openIssue.admission_no}) · Due {scanResult.openIssue.due_on}</p>
              </div>
              <button type="button" className="btn btn-saf" onClick={() => returnBook(scanResult.openIssue.id)}>Return scanned book</button>
            </div>
          )}

          <form onSubmit={issueBook} className="card grid gap-3 sm:grid-cols-4 sm:items-end" aria-label="Issue book">
            <Field id="lb" label="Book">
              <select id="lb" className="inp" value={ni.bookId} onChange={(e) => setNi({ ...ni, bookId: e.target.value })}>
                {books.map((b) => <option key={b.id} value={b.id}>{b.title} ({b.available} avail.)</option>)}
              </select>
            </Field>
            <Field id="ls" label="Student">
              <select id="ls" className="inp" value={ni.studentId} onChange={(e) => setNi({ ...ni, studentId: e.target.value })}>
                {students.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.admission_no})</option>)}
              </select>
            </Field>
            <Field id="ld" label="Due date">
              <input id="ld" type="date" className="inp" value={ni.dueOn} onChange={(e) => setNi({ ...ni, dueOn: e.target.value })} required />
            </Field>
            <button className="btn btn-saf" disabled={!books.length || !students.length}>Issue book</button>
          </form>

          {!issues.length ? <EmptyState title="No books issued" body="Issued books will appear here." /> : (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead><tr><th>Book</th><th>Student</th><th>Issued</th><th>Due</th><th>Status</th><th>Fine</th><th><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {issues.map((i) => {
                    const overdue = !i.returned_on && i.due_on < todayIST()
                    return (
                      <tr key={i.id}>
                        <td className="font-semibold text-ink">
                          {i.book_title}
                          {i.barcode && <div className="font-mono text-xs text-muted">{i.barcode}</div>}
                        </td>
                        <td>{i.student_name} <span className="text-xs text-muted">({i.admission_no})</span></td>
                        <td>{i.issued_on}</td>
                        <td>{i.due_on}</td>
                        <td>
                          {i.returned_on ? <Badge tone="success">Returned {i.returned_on}</Badge>
                            : overdue ? <Badge tone="danger">Overdue</Badge>
                            : <Badge tone="warn">Issued</Badge>}
                        </td>
                        <td>
                          {Number(i.fine_amount) > 0 ? (
                            <Badge tone={i.fine_paid ? 'success' : 'danger'}>
                              ₹{i.fine_amount} {i.fine_paid ? 'Paid' : 'Due'}
                            </Badge>
                          ) : '—'}
                        </td>
                        <td className="space-x-2 text-right">
                          {!i.returned_on && <button type="button" className="font-medium text-navy underline" onClick={() => returnBook(i.id)}>Return</button>}
                          {Number(i.fine_amount) > 0 && !i.fine_paid && (
                            <button type="button" className="font-medium text-forest underline" onClick={() => payFine(i.id)}>Mark fine paid</button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'books' && (
        <div className="space-y-4">
          {admin && (
            <form onSubmit={addBook} className="card grid gap-3 sm:grid-cols-6 sm:items-end" aria-label="Add book">
              <Field id="bt" label="Title *" className="sm:col-span-2"><input id="bt" className="inp" value={nb.title} onChange={(e) => setNb({ ...nb, title: e.target.value })} required /></Field>
              <Field id="ba" label="Author"><input id="ba" className="inp" value={nb.author} onChange={(e) => setNb({ ...nb, author: e.target.value })} /></Field>
              <Field id="bbcode" label="Barcode / ISBN"><input id="bbcode" className="inp font-mono" value={nb.barcode} onChange={(e) => setNb({ ...nb, barcode: e.target.value })} placeholder="Scan or type" /></Field>
              <Field id="bcop" label="Copies"><input id="bcop" type="number" min="1" className="inp" value={nb.copies} onChange={(e) => setNb({ ...nb, copies: e.target.value })} required /></Field>
              <button className="btn btn-saf">Add book</button>
            </form>
          )}

          {!books.length ? <EmptyState title="Catalog is empty" body="Add books to the school library catalog." /> : (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead><tr><th>Title</th><th>Author</th><th>Barcode / ISBN</th><th>Copies</th><th>Available</th><th><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {books.map((b) => (
                    <tr key={b.id}>
                      <td className="font-semibold text-ink">{b.title}</td>
                      <td className="text-muted">{b.author || '—'}</td>
                      <td className="font-mono text-xs text-muted">{b.barcode || b.isbn || '—'}</td>
                      <td>{b.copies}</td>
                      <td><Badge tone={b.available > 0 ? 'success' : 'danger'}>{b.available}</Badge></td>
                      <td className="text-right">
                        {admin && <button type="button" className="text-xs font-medium text-danger underline" onClick={() => delBook(b.id)}>Delete</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
