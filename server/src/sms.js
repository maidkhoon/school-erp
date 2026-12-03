// Pluggable SMS / WhatsApp provider webhook.
// Configure SMS_WEBHOOK_URL (and optional SMS_WEBHOOK_TOKEN) in server/.env to deliver real OTPs and absent alerts.
// Without SMS_WEBHOOK_URL, messages are printed to the server console (safe for local development and tests).

export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '')
  if (digits.length === 10) return digits
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return digits.length >= 10 && digits.length <= 15 ? digits : null
}

export async function sendSms({ to, message, type = 'general' }) {
  const url = process.env.SMS_WEBHOOK_URL
  if (!url) {
    console.log(`\n--- sms (${type}, not sent: no SMS_WEBHOOK_URL) ---\nTo: ${to}\n${message}\n---`)
    return { delivered: false, simulated: true }
  }
  const headers = { 'Content-Type': 'application/json' }
  if (process.env.SMS_WEBHOOK_TOKEN) headers.Authorization = `Bearer ${process.env.SMS_WEBHOOK_TOKEN}`
  const r = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ to, message, type }),
  })
  if (!r.ok) throw new Error(`SMS provider failed (${r.status})`)
  return { delivered: true }
}
