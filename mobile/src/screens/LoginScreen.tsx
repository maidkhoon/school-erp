import React, { useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import type { ErpUser } from '../../../shared/types'
import { erpApi } from '../api'

interface Props {
  onSuccess: (user: ErpUser) => void
}

export function LoginScreen({ onSuccess }: Props) {
  const [school, setSchool] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!school.trim() || !username.trim() || !password) {
      setError('Enter school code, username, and password.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await erpApi.login(school.trim().toLowerCase(), username.trim(), password)
      onSuccess(res.user)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.root}
    >
      <View style={styles.card}>
        <Text style={styles.brand}>FTAS School ERP</Text>
        <Text style={styles.subtitle}>Teacher &amp; Parent Mobile Portal</Text>

        {error && (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{error}</Text>
          </View>
        )}

        <Text style={styles.label}>School code</Text>
        <TextInput
          style={styles.input}
          autoCapitalize="none"
          placeholder="e.g. svm-karsog"
          value={school}
          onChangeText={setSchool}
        />

        <Text style={styles.label}>Username</Text>
        <TextInput
          style={styles.input}
          autoCapitalize="none"
          placeholder="teacher or parent username"
          value={username}
          onChangeText={setUsername}
        />

        <Text style={styles.label}>Password</Text>
        <TextInput
          style={styles.input}
          secureTextEntry
          placeholder="Password"
          value={password}
          onChangeText={setPassword}
        />

        <TouchableOpacity style={styles.btn} onPress={submit} disabled={busy}>
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.btnText}>Sign in</Text>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: '#f5f6f8',
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 22,
    borderWidth: 1,
    borderColor: '#e2e6ee',
  },
  brand: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0f2742',
  },
  subtitle: {
    fontSize: 13,
    color: '#5a6577',
    marginTop: 4,
    marginBottom: 16,
  },
  errBox: {
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  errText: {
    color: '#b91c1c',
    fontSize: 13,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f2742',
    marginBottom: 4,
    marginTop: 10,
  },
  input: {
    borderWidth: 1,
    borderColor: '#cfd6e2',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: '#fff',
  },
  btn: {
    backgroundColor: '#0f2742',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 18,
  },
  btnText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
})
