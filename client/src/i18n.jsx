import { createContext, useContext, useEffect, useState } from 'react'

const LANG_KEY = 'erp_lang'
const THEME_KEY = 'erp_theme'

const HI = {
  // Nav
  'Schools': 'स्कूल',
  'My children': 'मेरे बच्चे',
  'Private chat': 'निजी चैट',
  'Chat': 'चैट',
  'Progress card': 'प्रगति कार्ड',
  'Fees & receipts': 'फ़ीस और रसीद',
  'Attendance': 'उपस्थिति',
  'Exams': 'परीक्षाएं',
  'Progress': 'प्रगति',
  'Notices': 'सूचनाएं',
  'Reports': 'रिपोर्ट',
  'Fees': 'फ़ीस',
  'Students': 'छात्र',
  'Staff': 'स्टाफ़',
  'Parents & students': 'अभिभावक व छात्र',
  'Teachers & logins': 'शिक्षक व लॉगिन',
  'School profile': 'स्कूल प्रोफ़ाइल',
  'Subscription': 'सब्सक्रिप्शन',
  'Admissions': 'प्रवेश',
  'Timetable': 'समय-सारणी',
  'Library': 'पुस्तकालय',
  'Transport': 'परिवहन',
  'Payroll': 'वेतन',
  'Certificates & IDs': 'प्रमाणपत्र व आईडी कार्ड',
  'Certificates': 'प्रमाणपत्र',
  'PTM': 'पीटीएम (PTM)',
  'Expenses & cashbook': 'खर्च व कैशबुक',
  'Syllabus': 'पाठ्यक्रम',
  'More': 'और',
  'All sections': 'सभी अनुभाग',
  'Log out': 'लॉग आउट',
  // Auth
  'Sign in': 'साइन इन करें',
  'Signing in…': 'साइन इन हो रहा है…',
  'School code': 'स्कूल कोड',
  'Username': 'यूज़रनेम',
  'Password': 'पासवर्ड',
  'Forgot password?': 'पासवर्ड भूल गए?',
  'Start free trial': 'मुफ़्त ट्रायल शुरू करें',
  'Mobile OTP': 'मोबाइल OTP',
  'Send OTP': 'OTP भेजें',
  'Verify & sign in': 'सत्यापित करें',
  'Mobile number': 'मोबाइल नंबर',
  '6-digit OTP': '6 अंकों का OTP',
  // Common actions & Attendance
  'Save attendance': 'उपस्थिति सहेजें',
  'Mark all present': 'सभी को उपस्थित चिह्नित करें',
  'Present': 'उपस्थित',
  'Absent': 'अनुपस्थित',
  'Leave': 'अवकाश',
  'Save': 'सहेजें',
  'Cancel': 'रद्द करें',
  'Add': 'जोड़ें',
  'Print': 'प्रिंट करें',
  'Download CSV': 'CSV डाउनलोड करें',
  'Results': 'परिणाम',
  'Enter marks': 'अंक दर्ज करें',
  'Exam setup': 'परीक्षा सेटअप',
  'Collect fee': 'फ़ीस जमा करें',
  'Dues': 'बकाया',
  'Fee setup': 'फ़ीस सेटअप',
  'Collection report': 'संग्रह रिपोर्ट',
}

const Ctx = createContext({
  lang: 'en',
  setLang: () => {},
  t: (s) => s,
  theme: 'light',
  toggleTheme: () => {},
})

export const useI18n = () => useContext(Ctx)

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    try { return localStorage.getItem(LANG_KEY) === 'hi' ? 'hi' : 'en' } catch { return 'en' }
  })
  const [theme, setThemeState] = useState(() => {
    try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' }
  })

  useEffect(() => {
    document.documentElement.lang = lang
    try { localStorage.setItem(LANG_KEY, lang) } catch { /* ignore */ }
  }, [lang])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem(THEME_KEY, theme) } catch { /* ignore */ }
  }, [theme])

  const setLang = (l) => setLangState(l === 'hi' ? 'hi' : 'en')
  const toggleTheme = () => setThemeState((cur) => (cur === 'dark' ? 'light' : 'dark'))
  const t = (text) => (lang === 'hi' && HI[text] ? HI[text] : text)

  return <Ctx.Provider value={{ lang, setLang, t, theme, toggleTheme }}>{children}</Ctx.Provider>
}
