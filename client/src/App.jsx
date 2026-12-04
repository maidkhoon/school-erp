import { createContext, useContext, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { PLATFORM } from './brand'
import { api, getToken, setToken, setSchoolName, setBranding } from './api'
import Shell from './components/Shell'
import { Skeleton } from './components/ui'
import Login from './pages/Login'
import Signup from './pages/Signup'
import { Privacy, Terms } from './pages/Legal'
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
import Admissions from './pages/Admissions'
import Timetable from './pages/Timetable'
import Library from './pages/Library'
import Transport from './pages/Transport'
import Payroll from './pages/Payroll'
import Certificates from './pages/Certificates'
import CertificatePrint, { VerifyCertificate } from './pages/CertificatePrint'
import Ptm from './pages/Ptm'
import Expenses from './pages/Expenses'
import Syllabus from './pages/Syllabus'
import Homework from './pages/Homework'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export default function App() {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(!getToken())
  const nav = useNavigate()
  const { pathname } = useLocation()

  const adopt = (u) => {
    document.title = u.school?.name ? `${u.school.name} · ${PLATFORM.product}` : `${PLATFORM.product} by ${PLATFORM.vendor}`
    setSchoolName(u.school?.name)
    setBranding(u.school)
    setUser(u)
  }
  const reload = () => api('/auth/me').then((d) => adopt(d.user))

  useEffect(() => {
    if (!getToken()) return
    api('/auth/me').then((d) => adopt(d.user)).catch(() => setToken(null)).finally(() => setReady(true))
  }, [])

  const login = (token, u) => { setToken(token); adopt(u); nav('/') }
  const logout = () => { lockChat(); setToken(null); setUser(null); setBranding(null); nav('/login') }

  if (!ready) {
    return (
      <div className="mx-auto mt-16 max-w-md px-4">
        <Skeleton rows={4} />
      </div>
    )
  }
  if (pathname.startsWith('/verify/certificate/')) {
    return <Routes><Route path="/verify/certificate/:qrHash" element={<VerifyCertificate />} /></Routes>
  }
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login onLogin={login} />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot" element={<Forgot />} />
        <Route path="/reset" element={<Reset />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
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
  // Printable pages have no app chrome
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
  if (pathname.startsWith('/certificate/')) {
    return <Routes><Route path="/certificate/:id" element={admin || user.role === 'teacher' ? <CertificatePrint /> : <Navigate to="/" replace />} /></Routes>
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
          <Route path="/admissions" element={adminOnly(<Admissions />)} />
          <Route path="/timetable" element={accountant || user.role === 'parent' ? <Navigate to="/" replace /> : <Timetable />} />
          <Route path="/library" element={admin || user.role === 'teacher' ? <Library /> : <Navigate to="/" replace />} />
          <Route path="/transport" element={adminOnly(<Transport />)} />
          <Route path="/payroll" element={adminOnly(<Payroll />)} />
          <Route path="/certificates" element={admin || user.role === 'teacher' ? <Certificates /> : <Navigate to="/" replace />} />
          <Route path="/ptm" element={admin || user.role === 'teacher' ? <Ptm /> : <Navigate to="/" replace />} />
          <Route path="/expenses" element={admin || accountant ? <Expenses /> : <Navigate to="/" replace />} />
          <Route path="/syllabus" element={accountant || user.role === 'parent' ? <Navigate to="/" replace /> : <Syllabus />} />
          <Route path="/homework" element={['admin', 'teacher', 'student'].includes(user.role) ? <Homework /> : <Navigate to="/" replace />} />
          <Route path="/settings" element={adminOnly(<Settings />)} />
          <Route path="/billing" element={adminOnly(<Billing />)} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Shell>
    </AuthCtx.Provider>
  )
}
