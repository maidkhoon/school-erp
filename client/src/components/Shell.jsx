import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'
import { useAuth } from '../App'
import { useI18n } from '../i18n'
import {
  IconAcademic,
  IconBell,
  IconCalendarCheck,
  IconChart,
  IconChat,
  IconClose,
  IconMenu,
  IconRupee,
  IconSettings,
  IconUsers,
} from './Icons'

function buildNav(user) {
  const r = user.role
  if (r === 'super_admin') {
    return [
      { to: '/', label: 'Schools', icon: IconAcademic, end: true, group: 'Platform' },
    ]
  }
  if (r === 'parent') {
    return [
      { to: '/', label: 'My children', icon: IconUsers, end: true, group: 'Portal' },
      { to: '/chat', label: 'Private chat', icon: IconChat, group: 'Portal' },
    ]
  }
  if (r === 'student') {
    return [
      { to: '/', label: 'Chat', icon: IconChat, end: true, group: 'Student' },
      { to: '/progress', label: 'Progress card', icon: IconChart, group: 'Student' },
      { to: '/timetable', label: 'Timetable', icon: IconCalendarCheck, group: 'Student' },
      { to: '/homework', label: 'Homework', icon: IconAcademic, group: 'Student' },
      { to: '/syllabus', label: 'Syllabus', icon: IconAcademic, group: 'Student' },
    ]
  }
  if (r === 'accountant') {
    return [
      { to: '/fees', label: 'Fees & receipts', icon: IconRupee, group: 'Finance' },
      { to: '/expenses', label: 'Expenses & cashbook', icon: IconChart, group: 'Finance' },
    ]
  }
  if (r === 'teacher') {
    return [
      { to: '/', label: 'Attendance', icon: IconCalendarCheck, end: true, group: 'Daily', pin: true },
      { to: '/exams', label: 'Exams', icon: IconAcademic, group: 'Academics', pin: true },
      { to: '/homework', label: 'Homework', icon: IconAcademic, group: 'Academics', pin: true },
      { to: '/progress', label: 'Progress', icon: IconChart, group: 'Academics' },
      { to: '/syllabus', label: 'Syllabus', icon: IconAcademic, group: 'Academics' },
      { to: '/timetable', label: 'Timetable', icon: IconCalendarCheck, group: 'Academics' },
      { to: '/library', label: 'Library', icon: IconAcademic, group: 'Operations' },
      { to: '/certificates', label: 'Certificates', icon: IconAcademic, group: 'Academics' },
      { to: '/ptm', label: 'PTM', icon: IconCalendarCheck, group: 'Connect' },
      { to: '/chat', label: 'Private chat', icon: IconChat, group: 'Connect', pin: true },
      { to: '/notices', label: 'Notices', icon: IconBell, group: 'Connect', pin: true },
    ]
  }
  // School admin
  return [
    { to: '/', label: 'Attendance', icon: IconCalendarCheck, end: true, group: 'Daily', pin: true },
    { to: '/reports', label: 'Reports', icon: IconChart, group: 'Daily' },
    { to: '/notices', label: 'Notices', icon: IconBell, group: 'Daily', pin: true },
    { to: '/ptm', label: 'PTM', icon: IconCalendarCheck, group: 'Daily' },
    { to: '/fees', label: 'Fees', icon: IconRupee, group: 'Finance', pin: true },
    { to: '/expenses', label: 'Expenses & cashbook', icon: IconChart, group: 'Finance' },
    { to: '/payroll', label: 'Payroll', icon: IconRupee, group: 'Finance' },
    { to: '/exams', label: 'Exams', icon: IconAcademic, group: 'Academics' },
    { to: '/homework', label: 'Homework', icon: IconAcademic, group: 'Academics' },
    { to: '/progress', label: 'Progress card', icon: IconChart, group: 'Academics' },
    { to: '/syllabus', label: 'Syllabus', icon: IconAcademic, group: 'Academics' },
    { to: '/timetable', label: 'Timetable', icon: IconCalendarCheck, group: 'Academics' },
    { to: '/admissions', label: 'Admissions', icon: IconUsers, group: 'Directory' },
    { to: '/certificates', label: 'Certificates & IDs', icon: IconAcademic, group: 'Directory' },
    { to: '/students', label: 'Students', icon: IconUsers, group: 'Directory', pin: true },
    { to: '/staff', label: 'Staff', icon: IconUsers, group: 'Directory' },
    { to: '/parents', label: 'Parents & students', icon: IconUsers, group: 'Directory' },
    { to: '/users', label: 'Teachers & logins', icon: IconUsers, group: 'Directory' },
    { to: '/library', label: 'Library', icon: IconAcademic, group: 'Operations' },
    { to: '/transport', label: 'Transport', icon: IconCalendarCheck, group: 'Operations' },
    { to: '/settings', label: 'School profile', icon: IconSettings, group: 'School' },
    { to: '/billing', label: 'Subscription', icon: IconRupee, group: 'School' },
  ]
}

export default function Shell({ children }) {
  const { user, logout } = useAuth()
  const { lang, setLang, t, theme, toggleTheme } = useI18n()
  const [drawer, setDrawer] = useState(false)
  const items = buildNav(user)

  useEffect(() => {
    if (!drawer) return
    const onKey = (e) => { if (e.key === 'Escape') setDrawer(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer])

  const hasMore = items.length > 4
  const pinned = items.filter((it) => it.pin)
  const bottomItems = hasMore ? (pinned.length >= 4 ? pinned.slice(0, 4) : items.slice(0, 4)) : items
  const groups = items.reduce((acc, item) => {
    const g = item.group || 'Menu'
    ;(acc[g] ||= []).push(item)
    return acc
  }, {})

  const schoolTitle = user.school ? user.school.name : `${PLATFORM.product} · Platform`
  const roleLabel = user.role.replace('_', ' ')

  const sideLink = ({ isActive }) =>
    `flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
      isActive
        ? 'bg-navy text-white shadow-xs'
        : 'text-ink hover:bg-[var(--navy-soft)]'
    }`

  return (
    <div className="min-h-screen md:flex">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex md:w-64 md:shrink-0 md:flex-col md:border-r md:border-[var(--navy-border)] md:bg-surface">
        <div className="flex items-center gap-3 border-b border-[var(--navy-border)] px-4 py-4">
          {user.school?.logo ? (
            <img src={user.school.logo} alt="" className="h-10 w-10 rounded-lg object-contain" />
          ) : (
            <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="h-9 w-auto object-contain" />
          )}
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold text-navy">{schoolTitle}</h1>
            <p className="truncate text-xs capitalize text-muted">{user.name} · {roleLabel}</p>
          </div>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4" aria-label="Main">
          {Object.entries(groups).map(([group, list]) => (
            <div key={group}>
              <p className="mb-1 px-3 text-[11px] font-bold uppercase tracking-wider text-muted">{group}</p>
              <div className="space-y-0.5">
                {list.map((it) => {
                  const Icon = it.icon
                  return (
                    <NavLink key={it.to} to={it.to} end={it.end} className={sideLink}>
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{t(it.label)}</span>
                    </NavLink>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="space-y-2.5 border-t border-[var(--navy-border)] p-3">
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-alt flex-1 !min-h-9 !px-2 !text-xs"
              onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
            >
              {lang === 'en' ? 'हिंदी' : 'English'}
            </button>
            <button
              type="button"
              className="btn btn-alt flex-1 !min-h-9 !px-2 !text-xs"
              onClick={toggleTheme}
            >
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
          <button type="button" className="btn btn-alt w-full" onClick={logout}>{t('Log out')}</button>
          <PoweredBy compact />
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile sticky top bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2.5 border-b border-[var(--navy-border)] bg-white/95 px-3.5 py-2.5 backdrop-blur md:hidden">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {user.school?.logo ? (
              <img src={user.school.logo} alt="" className="h-9 w-9 shrink-0 rounded-xl object-contain" />
            ) : (
              <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="h-7 w-auto shrink-0 object-contain" />
            )}
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold leading-tight text-navy">{schoolTitle}</h1>
              <p className="truncate text-[11px] capitalize leading-tight text-muted">{user.name} · {roleLabel}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              className="btn btn-alt !min-h-9 !rounded-lg !px-2.5 !text-xs"
              onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
              aria-label="Toggle language"
            >
              {lang === 'en' ? 'हिं' : 'EN'}
            </button>
            <button
              type="button"
              className="btn btn-alt !min-h-9 !w-9 !rounded-lg !p-0"
              onClick={() => setDrawer(true)}
              aria-label="Open menu and account"
              aria-expanded={drawer}
            >
              <IconMenu className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-3.5 py-4 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:px-6 md:py-7 md:pb-12">
          {children}
          <div className="mt-8 md:hidden">
            <PoweredBy />
          </div>
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-[var(--navy-border)] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        style={{ boxShadow: 'var(--shadow-bar)' }}
        aria-label="Bottom navigation"
      >
        {bottomItems.map((it) => {
          const Icon = it.icon
          return (
            <NavLink
              key={it.to}
              to={it.to}
              end={it.end}
              className={({ isActive }) =>
                `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[10.5px] font-semibold leading-tight ${
                  isActive ? 'text-navy' : 'text-muted'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className={`rounded-full px-3 py-0.5 transition ${isActive ? 'bg-[var(--navy-tint)] text-navy' : ''}`}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="max-w-full truncate">{t(it.label)}</span>
                </>
              )}
            </NavLink>
          )
        })}
        {hasMore && (
          <button
            type="button"
            onClick={() => setDrawer(true)}
            className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[10.5px] font-semibold leading-tight text-muted"
            aria-expanded={drawer}
          >
            <span className="rounded-full px-3 py-0.5">
              <IconMenu className="h-5 w-5" />
            </span>
            <span>{t('More')}</span>
          </button>
        )}
      </nav>

      {/* Mobile "More" & account slide-up drawer */}
      {drawer && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/45 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={t('All sections')}
          onClick={(e) => { if (e.target === e.currentTarget) setDrawer(false) }}
        >
          <div className="max-h-[86dvh] w-full overflow-y-auto rounded-t-2xl bg-surface p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-xl">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-navy/20" aria-hidden="true" />
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-navy">{schoolTitle}</h2>
                <p className="truncate text-xs capitalize text-muted">{user.name} · {roleLabel}</p>
              </div>
              <button
                type="button"
                onClick={() => setDrawer(false)}
                aria-label="Close menu"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2"
              >
                <IconClose />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-3 gap-2 rounded-xl border border-[var(--navy-border)] bg-surface-2/50 p-2">
              <button
                type="button"
                className="btn btn-alt !min-h-10 !px-2 !text-xs"
                onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
              >
                {lang === 'en' ? 'हिंदी' : 'English'}
              </button>
              <button
                type="button"
                className="btn btn-alt !min-h-10 !px-2 !text-xs"
                onClick={toggleTheme}
              >
                {theme === 'dark' ? '☀ Light' : '☾ Dark'}
              </button>
              <button
                type="button"
                className="btn btn-danger !min-h-10 !px-2 !text-xs"
                onClick={() => { setDrawer(false); logout() }}
              >
                {t('Log out')}
              </button>
            </div>

            <div className="space-y-4">
              {Object.entries(groups).map(([group, list]) => (
                <div key={group}>
                  <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">{group}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {list.map((it) => {
                      const Icon = it.icon
                      return (
                        <NavLink
                          key={it.to}
                          to={it.to}
                          end={it.end}
                          onClick={() => setDrawer(false)}
                          className={({ isActive }) =>
                            `flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold sm:text-sm ${
                              isActive
                                ? 'border-navy bg-navy text-white'
                                : 'border-[var(--navy-border)] bg-surface text-ink'
                            }`
                          }
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="truncate">{t(it.label)}</span>
                        </NavLink>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
