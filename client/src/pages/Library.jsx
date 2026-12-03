import { useCallback, useEffect, useState } from 'react'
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
  const [nb, setNb] = useState({ title: '', author: '', isbn: '', copies: '1' })
  const [ni, setNi] = useState({ bookId: '', studentId: '', dueOn: todayIST() })

  const load = useCallback(() => {
    api('/library/books').then((b) => { setBooks(b); if (b[0] && !ni.bookId) setNi((x) => ({ ...x, bookId: String(b[0].id) })) })
    api('/library/issues').then(setIssues)
    api('/students').then((s) => { setStudents(s); if (s[0] && !ni.studentId) setNi((x) => ({ ...x, studentId: String(s[0].id) })) })
  }, [ni.bookId, ni.studentId])
  useEffect(() => { load() }, [load])

  async function addBook(e) {
    e.preventDefault()
    try { await api('/library/books', { method: 'POST', body: nb }); setNb({ title: '', author: '', isbn: '', copies: '1' }); setMsg({ text: 'Book added.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function issueBook(e) {
    e.preventDefault()
    try { await api('/library/issues', { method: 'POST', body: ni }); setMsg({ text: 'Book issued.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function returnBook(id) {
    try { await api(`/library/issues/${id}/return`, { method: 'PUT' }); setMsg({ text: 'Marked returned.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function delBook(id) {
    try { await api(`/library/books/${id}`, { method: 'DELETE' }); setMsg({ text: 'Book removed.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Library" subtitle="Manage school book catalog, issue books to students, and track returns." />
      <Alert msg={msg} />
      <Tabs items={[['issues', 'Issue & return'], ['books', 'Book catalog']]} value={tab} onChange={setTab} label="Library sections" />

      {tab === 'issues' && (
        <div className="space-y-4">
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
                <thead><tr><th>Book</th><th>Student</th><th>Issued</th><th>Due</th><th>Status</th><th><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {issues.map((i) => {
                    const overdue = !i.returned_on && i.due_on < todayIST()
                    return (
                      <tr key={i.id}>
                        <td className="font-semibold text-ink">{i.book_title}</td>
                        <td>{i.student_name} <span className="text-xs text-muted">({i.admission_no})</span></td>
                        <td>{i.issued_on}</td>
                        <td>{i.due_on}</td>
                        <td>
                          {i.returned_on ? <Badge tone="success">Returned {i.returned_on}</Badge>
                            : overdue ? <Badge tone="danger">Overdue</Badge>
                            : <Badge tone="warn">Issued</Badge>}
                        </td>
                        <td className="text-right">
                          {!i.returned_on && <button type="button" className="font-medium text-navy underline" onClick={() => returnBook(i.id)}>Return</button>}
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
            <form onSubmit={addBook} className="card grid gap-3 sm:grid-cols-5 sm:items-end" aria-label="Add book">
              <Field id="bt" label="Title *" className="sm:col-span-2"><input id="bt" className="inp" value={nb.title} onChange={(e) => setNb({ ...nb, title: e.target.value })} required /></Field>
              <Field id="ba" label="Author"><input id="ba" className="inp" value={nb.author} onChange={(e) => setNb({ ...nb, author: e.target.value })} /></Field>
              <Field id="bcop" label="Copies"><input id="bcop" type="number" min="1" className="inp" value={nb.copies} onChange={(e) => setNb({ ...nb, copies: e.target.value })} required /></Field>
              <button className="btn btn-saf">Add book</button>
            </form>
          )}

          {!books.length ? <EmptyState title="Catalog is empty" body="Add books to the school library catalog." /> : (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead><tr><th>Title</th><th>Author</th><th>Copies</th><th>Available</th><th><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {books.map((b) => (
                    <tr key={b.id}>
                      <td className="font-semibold text-ink">{b.title}</td>
                      <td className="text-muted">{b.author || '—'}</td>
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
