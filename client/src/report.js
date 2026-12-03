// Sends uncaught browser errors to the server's error log (visible to the platform owner).
// At most 5 per page load, and only the page path is sent (never the query string, which can hold tokens).
let sent = 0
function send(message, stack) {
  if (!message || message === 'Script error.' || /ResizeObserver loop/.test(message) || sent >= 5) return // cross-origin / extension noise
  sent++
  try {
    fetch('/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: String(message), stack: stack ? String(stack) : undefined, url: window.location.pathname }), keepalive: true }).catch(() => {})
  } catch { /* reporting must never break the page */ }
}
window.addEventListener('error', (e) => send(e.message, e.error?.stack))
window.addEventListener('unhandledrejection', (e) => send(e.reason?.message || e.reason, e.reason?.stack))
