import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

export function QrCode({ value, size = 88, className = '' }) {
  const [svg, setSvg] = useState('')
  useEffect(() => {
    if (!value) return
    let dead = false
    QRCode.toString(String(value), { type: 'svg', margin: 1, width: size })
      .then((s) => { if (!dead) setSvg(s) })
      .catch(() => {})
    return () => { dead = true }
  }, [value, size])

  if (!svg) return null
  return (
    <span
      className={`inline-block shrink-0 bg-white p-0.5 ${className}`}
      style={{ width: size, height: size }}
      aria-label={`QR code for ${value}`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

// Pure-JS Code-39 SVG barcode (supports 0-9, A-Z, -, ., space, $, /, +, %)
const C39 = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn',
  F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn',
  P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn',
  '$': 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn',
}

export function Barcode({ value, height = 26, className = '' }) {
  const clean = String(value || '').toUpperCase().replace(/[^0-9A-Z\-. $/+%]/g, '')
  if (!clean) return null
  const text = `*${clean}*`
  const bars = []
  let x = 0
  for (const ch of text) {
    const pat = C39[ch] || C39[' ']
    for (let i = 0; i < 9; i++) {
      const w = pat[i] === 'w' ? 3 : 1
      if (i % 2 === 0) bars.push(<rect key={`${x}`} x={x} y={0} width={w} height={height} fill="#000" />)
      x += w
    }
    x += 1 // inter-character narrow space
  }
  return (
    <svg
      viewBox={`0 0 ${x} ${height}`}
      height={height}
      className={`max-w-full bg-white ${className}`}
      aria-label={`Barcode ${clean}`}
    >
      {bars}
    </svg>
  )
}
