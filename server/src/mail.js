import nodemailer from 'nodemailer'
import { MAIL_SENDER_NAME, MAIL_SIGNATURE } from './brand.js'

// SMTP_URL like smtps://user:password@smtp.example.com:465 . MAIL_FROM is the sender address.
// With no SMTP_URL the mail is printed to the server console instead (fine for local development, never for production).
const transport = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null
if (!transport) console.warn('WARNING: SMTP_URL not set, emails are only printed to this console (see DEPLOY.md)')

export async function sendMail({ to, subject, text }) {
  if (!transport) return console.log(`\n--- email (not sent: no SMTP_URL) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---`)
  // MAIL_FROM may be a bare address or already "Name <addr>"; a bare one gets the platform sender name
  const addr = process.env.MAIL_FROM || 'no-reply@localhost'
  const from = addr.includes('<') ? addr : `"${MAIL_SENDER_NAME}" <${addr}>`
  await transport.sendMail({ from, to, subject, text: text + MAIL_SIGNATURE })
}
