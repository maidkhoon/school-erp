import { createContext, useContext, useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { PLATFORM } from './brand'
import PoweredBy from './PoweredBy'
import { api, getToken, setToken, setSchoolName, setBranding } from './api'
import Login from './pages/Login'
import Signup from './pages/Signup'
import Platform from './pages/Platform'
import Mark from './pages/Mark'
import Students from './pages/Students'
import Reports from './pages/Reports'
import Staff from './pages/Staff'
import Users from './pages/Users'
import Fees from './pages/Fees'
import Receipt from './pages/Receipt'
import Exams from './pages/Exams'
import ReportCard from './pages/ReportCard'
import Parent from './pages/Parent'
import Parents from './pages/Parents'
import Notices from './pages/Notices'
import Chat, { lockChat } from './pages/Chat'
import Progress, { StudentProgress, ProgressPrint } from './pages/Progress'
import Settings from './pages/Settings'
import Billing, { BillingReceipt } from './pages/Billing'
import { Forgot, Reset } from './pages/Recover'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

function Shell({ children }) {
  const { user, logout } = useAuth()
  const admin = user.role === 'admin'
  const link = ({ isActive }) => `rounded-full px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-navy text-white' : 'text-navy hover:bg-navy/10'}`
  return (
    <div className="mx-auto max-w-5xl px-4 pb-16">
      <header className="flex flex-wrap items-center justify-between gap-3 py-4">
        <div className="flex items-center gap-3">
          {user.school?.logo ? <img src={user.school.logo} alt="" className="h-12 w-12 rounded object-contain" /> : !user.school && <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="h-10 w-auto" />}
          <div>
          <h1 className="font-serif text-xl font-semibold text-navy">{user.school ? `${user.school.name} · Attendance` : `${PLATFORM.product} · Platform`}</h1>
          <p className="text-xs text-navy/60">{user.name} ({user.role.replace('_', ' ')})</p>
          </div>
        </div>
        <button className="btn btn-alt" onClick={logout}>Log out</button>
      </header>
      <nav className="mb-6 flex flex-wrap gap-2" aria-label="Main">
        {user.role === 'super_admin' && <NavLink to="/" end className={link}>Schools</NavLink>}
        {user.role === 'parent' && <NavLink to="/" end className={link}>My children</NavLink>}
        {user.school && !['accountant', 'parent', 'student'].includes(user.role) && <NavLink to="/" end className={link}>Mark attendance</NavLink>}
        {['teacher', 'parent', 'student'].includes(user.role) && <NavLink to="/chat" className={link}>{user.role === 'student' ? 'Chat' : 'Private chat'}</NavLink>}
        {(admin || user.role === 'accountant') && <NavLink to="/fees" className={link}>Fees</NavLink>}
        {(admin || user.role === 'teacher' || user.role === 'student') && <NavLink to="/progress" className={link}>Progress card</NavLink>}
        {(admin || user.role === 'teacher') && <NavLink to="/exams" className={link}>Exams</NavLink>}
        {admin && <NavLink to="/reports" className={link}>Reports</NavLink>}
        {admin && <NavLink to="/students" className={link}>Students</NavLink>}
        {admin && <NavLink to="/staff" className={link}>Staff</NavLink>}
        {admin && <NavLink to="/parents" className={link}>Parents</NavLink>}
        {(admin || user.role === 'teacher') && <NavLink to="/notices" className={link}>Notices</NavLink>}
        {admin && <NavLink to="/users" className={link}>Teachers &amp; logins</NavLink>}
        {admin && <NavLink to="/settings" className={link}>School profile</NavLink>}
        {admin && <NavLink to="/billing" className={link}>Subscription</NavLink>}
      </nav>
      {children}
      <PoweredBy />
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(!getToken())
  const nav = useNavigate()
  const { pathname } = useLocation()

  const adopt = (u) => { document.title = u.school?.name ? `${u.school.name} · ${PLATFORM.product}` : `${PLATFORM.product} by ${PLATFORM.vendor}`; setSchoolName(u.school?.name); setBranding(u.school); setUser(u) }
  const reload = () => api('/auth/me').then((d) => adopt(d.user))

  useEffect(() => {
    if (!getToken()) return
    api('/auth/me').then((d) => adopt(d.user)).catch(() => setToken(null)).finally(() => setReady(true))
  }, [])

  const login = (token, u) => { setToken(token); adopt(u); nav('/') }
  const logout = () => { lockChat(); setToken(null); setUser(null); setBranding(null); nav('/login') }

  if (!ready) return <p className="p-8 text-center">Loading…</p>
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login onLogin={login} />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot" element={<Forgot />} />
        <Route path="/reset" element={<Reset />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }
  if (user.role === 'super_admin') {
    return (
      <AuthCtx.Provider value={{ user, logout, reload }}>
        <Shell>
          <Routes>
            <Route path="/" element={<Platform />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
      </AuthCtx.Provider>
    )
  }
  const admin = user.role === 'admin'
  const accountant = user.role === 'accountant'
  const adminOnly = (el) => (admin ? el : <Navigate to="/" replace />)
  // the printable receipt has no app chrome
  if (pathname.startsWith('/receipt/')) {
    return <Routes><Route path="/receipt/:id" element={admin || accountant ? <Receipt /> : <Navigate to="/" replace />} /></Routes>
  }
  if (pathname.startsWith('/billing-receipt/')) {
    return <Routes><Route path="/billing-receipt/:id" element={admin ? <BillingReceipt /> : <Navigate to="/" replace />} /></Routes>
  }
  if (pathname.startsWith('/reportcard/')) {
    return <Routes><Route path="/reportcard/:examId/:studentId" element={admin || user.role === 'teacher' ? <ReportCard /> : <Navigate to="/" replace />} /></Routes>
  }
  if (pathname.startsWith('/progress-card/')) {
    return <Routes><Route path="/progress-card/:studentId" element={accountant ? <Navigate to="/" replace /> : <ProgressPrint />} /></Routes>
  }
  return (
    <AuthCtx.Provider value={{ user, logout, reload }}>
      <Shell>
        <Routes>
          <Route path="/" element={accountant ? <Navigate to="/fees" replace /> : user.role === 'parent' ? <Parent /> : user.role === 'student' ? <Chat /> : <Mark />} />
          <Route path="/chat" element={['teacher', 'parent', 'student'].includes(user.role) ? <Chat /> : <Navigate to="/" replace />} />
          <Route path="/progress" element={admin || user.role === 'teacher' ? <Progress /> : user.role === 'student' ? <StudentProgress /> : <Navigate to="/" replace />} />
          <Route path="/parents" element={adminOnly(<Parents />)} />
          <Route path="/notices" element={admin || user.role === 'teacher' ? <Notices /> : <Navigate to="/" replace />} />
          <Route path="/exams" element={admin || user.role === 'teacher' ? <Exams /> : <Navigate to="/" replace />} />
          <Route path="/fees" element={admin || accountant ? <Fees /> : <Navigate to="/" replace />} />
          <Route path="/reports" element={adminOnly(<Reports />)} />
          <Route path="/students" element={adminOnly(<Students />)} />
          <Route path="/staff" element={adminOnly(<Staff />)} />
          <Route path="/users" element={adminOnly(<Users />)} />
          <Route path="/settings" element={adminOnly(<Settings />)} />
          <Route path="/billing" element={adminOnly(<Billing />)} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Shell>
    </AuthCtx.Provider>
  )
}
