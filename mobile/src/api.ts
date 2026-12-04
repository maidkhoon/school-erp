import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import { createErpClient } from '../../shared/apiClient'

const TOKEN_KEY = 'ftas_erp_token'

const API_URL =
  process.env.EXPO_PUBLIC_API_URL ||
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ||
  'http://10.0.2.2:4000/api'

let unauthorizedCb: (() => void) | null = null
export const setOnUnauthorized = (fn: (() => void) | null) => {
  unauthorizedCb = fn
}

export const erpApi = createErpClient({
  baseUrl: API_URL,
  getToken: () => AsyncStorage.getItem(TOKEN_KEY),
  setToken: (t) => (t ? AsyncStorage.setItem(TOKEN_KEY, t) : AsyncStorage.removeItem(TOKEN_KEY)),
  onUnauthorized: () => unauthorizedCb?.(),
})

export const getStoredToken = () => AsyncStorage.getItem(TOKEN_KEY)
export const clearStoredToken = () => AsyncStorage.removeItem(TOKEN_KEY)
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
