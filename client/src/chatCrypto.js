// End-to-end encryption for the teacher-parent-student chat. WebCrypto only (no dependencies); also imported by server/scripts/test-chat.js.
//  - identity: RSA-OAEP 2048 keypair per user. The private key is stored on the server only AES-GCM-encrypted with a key
//    derived (PBKDF2, 600k rounds) from a chat passphrase that never leaves the browser.
//  - thread key: random AES-256-GCM key, RSA-wrapped to each of the 3 members' public keys.
//  - message: AES-GCM with the thread key; AAD binds it to the thread and the sender, so the server cannot move or re-attribute it.
const subtle = globalThis.crypto.subtle
const enc = new TextEncoder(), dec = new TextDecoder()
const RSA = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
export const KDF_ROUNDS = 600_000

export const toB64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s) }
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))

async function passKey(pass, salt, usage) {
  const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey'])
  return subtle.deriveKey({ name: 'PBKDF2', salt, iterations: KDF_ROUNDS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, usage)
}

/** New identity for first-time setup: { pub, wrapped, salt } (all base64) to send to the server, plus the unlocked privateKey. */
export async function createIdentity(passphrase) {
  const pair = await subtle.generateKey(RSA, true, ['wrapKey', 'unwrapKey'])
  const pub = toB64(await subtle.exportKey('spki', pair.publicKey))
  const pkcs8 = await subtle.exportKey('pkcs8', pair.privateKey)
  const salt = rand(16), iv = rand(12)
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await passKey(passphrase, salt, ['encrypt']), pkcs8)
  const privateKey = await subtle.importKey('pkcs8', pkcs8, RSA, false, ['unwrapKey'])
  return { pub, wrapped: toB64(new Uint8Array([...iv, ...new Uint8Array(ct)])), salt: toB64(salt), privateKey }
}

/** Decrypts the stored private key with the passphrase. Throws on a wrong passphrase. */
export async function unlockIdentity({ wrapped, salt }, passphrase) {
  const raw = fromB64(wrapped)
  let pkcs8
  try { pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await passKey(passphrase, fromB64(salt), ['decrypt']), raw.slice(12)) } catch { throw new Error('Wrong chat passphrase') }
  return subtle.importKey('pkcs8', pkcs8, RSA, false, ['unwrapKey'])
}

export const newThreadKey = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])

export async function wrapFor(threadKey, pubB64) {
  const pub = await subtle.importKey('spki', fromB64(pubB64), RSA, false, ['wrapKey'])
  return toB64(await subtle.wrapKey('raw', threadKey, pub, { name: 'RSA-OAEP' }))
}
export const unwrapThreadKey = (wrappedB64, privateKey) =>
  subtle.unwrapKey('raw', fromB64(wrappedB64), privateKey, { name: 'RSA-OAEP' }, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']) // extractable so this member can re-share it to a member who lost their key

const aad = (threadId, senderId) => enc.encode(`chat:${threadId}:${senderId}`)
export async function encryptMessage(threadKey, threadId, senderId, text) {
  const iv = rand(12)
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(threadId, senderId) }, threadKey, enc.encode(text))
  return { iv: toB64(iv), ciphertext: toB64(ct) }
}
export async function decryptMessage(threadKey, threadId, senderId, { iv, ciphertext }) {
  return dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: aad(threadId, senderId) }, threadKey, fromB64(ciphertext)))
}

// Attachments: bytes in, iv(12)+ciphertext out. AAD binds the file to the thread and sender like a message.
const fileAad = (threadId, senderId) => enc.encode(`chatfile:${threadId}:${senderId}`)
export async function encryptFile(threadKey, threadId, senderId, bytes) {
  const iv = rand(12)
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: fileAad(threadId, senderId) }, threadKey, bytes))
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12)
  return out
}
export async function decryptFile(threadKey, threadId, senderId, blob) {
  const b = new Uint8Array(blob)
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: fileAad(threadId, senderId) }, threadKey, b.slice(12)))
}

/** Short code two people can compare (e.g. over the phone) to be sure a public key is the real one. SHA-256 of the SPKI bytes. */
export async function fingerprint(pubB64) {
  const hex = [...new Uint8Array(await subtle.digest('SHA-256', fromB64(pubB64)))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return { full: hex, short: hex.slice(0, 20).match(/.{4}/g).join(' ') }
}
