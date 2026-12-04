import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { WebView } from 'react-native-webview'
import type {
  ChildFeesResponse,
  ChildTransportResponse,
  ErpUser,
  ParentChild,
  RazorpayOrderResponse,
  RazorpayVerifyPayload,
} from '../../../shared/types'
import { erpApi } from '../api'

interface Props {
  user: ErpUser
}

function buildCheckoutHtml(order: RazorpayOrderResponse, schoolName: string, studentName: string) {
  const esc = (s: string) => s.replace(/["<>\\]/g, '')
  return `<!DOCTYPE html>
<html>
  <head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
  <body style="font-family:system-ui;padding:24px;text-align:center;">
    <h3>Opening Razorpay UPI / Fee Checkout…</h3>
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <script>
      var rzp = new Razorpay({
        key: "${esc(order.keyId)}",
        amount: ${Number(order.amount)},
        currency: "${esc(order.currency)}",
        order_id: "${esc(order.orderId)}",
        name: "${esc(schoolName || 'FTAS School ERP')}",
        description: "School fee payment - ${esc(studentName)}",
        method: { upi: true },
        handler: function (res) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'paid', payload: res }));
        },
        modal: {
          ondismiss: function () {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'closed' }));
          }
        }
      });
      rzp.open();
    </script>
  </body>
</html>`
}

export function ParentFeesScreen({ user }: Props) {
  const [children, setChildren] = useState<ParentChild[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [fees, setFees] = useState<ChildFeesResponse | null>(null)
  const [transport, setTransport] = useState<ChildTransportResponse | null>(null)
  const [checkoutOrder, setCheckoutOrder] = useState<RazorpayOrderResponse | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)

  const currentChild = useMemo(
    () => children.find((c) => c.id === selectedId) || null,
    [children, selectedId],
  )

  const loadChild = useCallback(async (id: number) => {
    setBusy(true)
    try {
      const [f, t] = await Promise.all([
        erpApi.getChildFees(id),
        erpApi.getChildTransport(id),
      ])
      setFees(f)
      setTransport(t)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Failed to load student details')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    erpApi
      .getParentChildren()
      .then((list) => {
        setChildren(list)
        if (list[0]) {
          setSelectedId(list[0].id)
          loadChild(list[0].id)
        } else {
          setBusy(false)
        }
      })
      .catch((e) => {
        setMsg(e instanceof Error ? e.message : 'Could not fetch children')
        setBusy(false)
      })
  }, [loadChild])

  async function startUpiPayment() {
    if (!selectedId || !fees || fees.balance <= 0) return
    setMsg(null)
    try {
      const order = await erpApi.createFeeOrder(selectedId, fees.balance)
      setCheckoutOrder(order)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not start UPI payment')
    }
  }

  async function handleCheckoutMessage(raw: string) {
    try {
      const parsed = JSON.parse(raw) as
        | { type: 'closed' }
        | { type: 'paid'; payload: RazorpayVerifyPayload }
      if (parsed.type === 'closed') {
        setCheckoutOrder(null)
        return
      }
      if (parsed.type === 'paid' && selectedId) {
        await erpApi.verifyFeePayment(selectedId, parsed.payload)
        setCheckoutOrder(null)
        setMsg('Payment verified & receipt generated.')
        await loadChild(selectedId)
      }
    } catch (e) {
      setCheckoutOrder(null)
      setMsg(e instanceof Error ? e.message : 'Payment verification failed')
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
        {children.map((c) => {
          const active = c.id === selectedId
          return (
            <TouchableOpacity
              key={c.id}
              style={[styles.pill, active && styles.pillActive]}
              onPress={() => {
                setSelectedId(c.id)
                loadChild(c.id)
              }}
            >
              <Text style={[styles.pillText, active && styles.pillTextActive]}>{c.name}</Text>
            </TouchableOpacity>
          )
        })}
      </ScrollView>

      {msg && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{msg}</Text>
        </View>
      )}

      {busy ? (
        <ActivityIndicator size="large" color="#0f2742" style={{ marginTop: 24 }} />
      ) : (
        <>
          {fees && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Fee Summary</Text>
              <Text style={styles.balance}>₹{fees.balance.toFixed(2)} due</Text>
              {fees.balance > 0 && fees.online && (
                <TouchableOpacity style={styles.payBtn} onPress={startUpiPayment}>
                  <Text style={styles.payBtnText}>Pay via UPI / Razorpay</Text>
                </TouchableOpacity>
              )}
              {fees.balance > 0 && !fees.online && (
                <Text style={styles.muted}>Online payment is not enabled for this school yet.</Text>
              )}
              {fees.balance <= 0 && (
                <Text style={[styles.muted, { color: '#15803d', fontWeight: '600' }]}>
                  All dues cleared.
                </Text>
              )}

              <Text style={styles.sectionSub}>Recent Receipts</Text>
              {fees.payments.length === 0 ? (
                <Text style={styles.muted}>No receipts yet.</Text>
              ) : (
                fees.payments.slice(-5).map((p) => (
                  <View key={p.id} style={styles.receiptRow}>
                    <Text style={styles.receiptLeft}>
                      Receipt #{p.receipt_no} ({p.mode.toUpperCase()})
                    </Text>
                    <Text style={styles.receiptRight}>
                      ₹{p.amount} · {p.paid_on}
                    </Text>
                  </View>
                ))
              )}
            </View>
          )}

          {transport?.assigned && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>School Bus · {transport.route_name}</Text>
              <Text style={styles.muted}>
                Stop: {transport.stop_name || '—'} · Vehicle: {transport.vehicle_no || '—'}
              </Text>
              {transport.latest ? (
                <TouchableOpacity
                  style={styles.mapBtn}
                  onPress={() =>
                    Linking.openURL(
                      `https://www.openstreetmap.org/?mlat=${transport.latest!.lat}&mlon=${transport.latest!.lng}#map=16/${transport.latest!.lat}/${transport.latest!.lng}`,
                    )
                  }
                >
                  <Text style={styles.mapBtnText}>
                    Track Live Bus ({transport.latest.lat.toFixed(4)}, {transport.latest.lng.toFixed(4)}) ↗
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={[styles.muted, { marginTop: 6 }]}>Waiting for bus GPS ping.</Text>
              )}
            </View>
          )}
        </>
      )}

      <Modal visible={!!checkoutOrder} animationType="slide" onRequestClose={() => setCheckoutOrder(null)}>
        <SafeAreaView style={{ flex: 1 }}>
          <View style={styles.modalHeader}>
            <Text style={styles.cardTitle}>Complete UPI Fee Payment</Text>
            <TouchableOpacity onPress={() => setCheckoutOrder(null)}>
              <Text style={{ color: '#b91c1c', fontWeight: '600' }}>Close</Text>
            </TouchableOpacity>
          </View>
          {checkoutOrder && (
            <WebView
              originWhitelist={['*']}
              source={{
                html: buildCheckoutHtml(
                  checkoutOrder,
                  user.school.name || 'FTAS School ERP',
                  currentChild?.name || '',
                ),
              }}
              onMessage={(e) => handleCheckoutMessage(e.nativeEvent.data)}
            />
          )}
        </SafeAreaView>
      </Modal>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 32 },
  pill: {
    borderWidth: 1,
    borderColor: '#cfd6e2',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginRight: 8,
    backgroundColor: '#fff',
  },
  pillActive: { backgroundColor: '#0f2742', borderColor: '#0f2742' },
  pillText: { color: '#0f2742', fontWeight: '600' },
  pillTextActive: { color: '#fff' },
  banner: { backgroundColor: '#e0f2fe', padding: 10, borderRadius: 10, marginBottom: 12 },
  bannerText: { color: '#075985', fontSize: 13, fontWeight: '600' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#e2e6ee',
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#0f2742' },
  balance: { fontSize: 26, fontWeight: '800', color: '#0f2742', marginVertical: 8 },
  payBtn: {
    backgroundColor: '#15803d',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  payBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  muted: { color: '#5a6577', fontSize: 13, marginTop: 4 },
  sectionSub: { fontSize: 13, fontWeight: '700', color: '#0f2742', marginTop: 14, marginBottom: 6 },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  receiptLeft: { fontSize: 13, fontWeight: '600', color: '#111827' },
  receiptRight: { fontSize: 12, color: '#5a6577' },
  mapBtn: {
    marginTop: 10,
    backgroundColor: '#0f2742',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  mapBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
})
