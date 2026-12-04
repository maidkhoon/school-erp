import React, { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import type { ErpUser } from '../shared/types'
import { clearStoredToken, erpApi, getStoredToken, setOnUnauthorized } from './src/api'
import { registerForPushNotifications } from './src/notifications'
import { LoginScreen } from './src/screens/LoginScreen'
import { ParentFeesScreen } from './src/screens/ParentFeesScreen'
import { TeacherAttendanceScreen } from './src/screens/TeacherAttendanceScreen'

export default function App() {
  const [user, setUser] = useState<ErpUser | null>(null)
  const [booting, setBooting] = useState(true)
  const [pushToken, setPushToken] = useState<string | null>(null)

  useEffect(() => {
    setOnUnauthorized(() => setUser(null))
    ;(async () => {
      try {
        const tok = await getStoredToken()
        if (tok) {
          const me = await erpApi.me()
          setUser(me.user)
          const pt = await registerForPushNotifications().catch(() => null)
          if (pt) setPushToken(pt)
        }
      } catch {
        await clearStoredToken()
      } finally {
        setBooting(false)
      }
    })()
    return () => setOnUnauthorized(null)
  }, [])

  async function handleSignedIn(nextUser: ErpUser) {
    setUser(nextUser)
    const pt = await registerForPushNotifications().catch(() => null)
    if (pt) setPushToken(pt)
  }

  async function logout() {
    if (pushToken) await erpApi.removePushToken(pushToken).catch(() => {})
    await clearStoredToken()
    setUser(null)
  }

  if (booting) {
    return (
      <SafeAreaProvider>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#0f2742" />
        </View>
      </SafeAreaProvider>
    )
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe}>
        <StatusBar style="dark" />
        {!user ? (
          <LoginScreen onSuccess={handleSignedIn} />
        ) : (
          <>
            <View style={styles.header}>
              <View>
                <Text style={styles.schoolName}>{user.school.name || 'FTAS School ERP'}</Text>
                <Text style={styles.userSub}>
                  {user.name} · {user.role.toUpperCase()}
                </Text>
              </View>
              <TouchableOpacity onPress={logout} style={styles.logoutBtn}>
                <Text style={styles.logoutText}>Log out</Text>
              </TouchableOpacity>
            </View>
            {user.role === 'parent' ? (
              <ParentFeesScreen user={user} />
            ) : (
              <TeacherAttendanceScreen />
            )}
          </>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f6f8' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f6f8' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#0f2742',
  },
  schoolName: { color: '#fff', fontSize: 16, fontWeight: '700' },
  userSub: { color: '#cbd5e1', fontSize: 12, marginTop: 2 },
  logoutBtn: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  logoutText: { color: '#fff', fontSize: 12, fontWeight: '600' },
})
