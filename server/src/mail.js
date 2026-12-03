import nodemailer from 'nodemailer'

// SMTP_URL like smtps://user:password@smtp.example.com:465 . MAIL_FROM is the sender address.
// With no SMTP_URL the mail is printed to the server console instead (fine for local development, never for production).
const transport = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null
if (!transport) console.warn('WARNING: SMTP_URL not set, emails are only printed to this console (see DEPLOY.md)')

export async function sendMail({ to, subject, text }) {
  if (!transport) return console.log(`\n--- email (not sent: no SMTP_URL) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---`)
  await transport.sendMail({ from: process.env.MAIL_FROM || 'no-reply@localhost', to, subject, text })
}
