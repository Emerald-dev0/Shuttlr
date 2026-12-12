/**
 * Minimal Web Push sender (RFC 8291 aes128gcm + VAPID RFC 8292), hand-rolled
 * on WebCrypto (no Node-only deps in Edge), plus SSRF-safe endpoint validation
 * and cron bearer parsing.
 *
 * Payload encryption (RFC 8291 §3.3–3.4 / RFC 8188 §2.2–2.3):
 *   salt(16) || rs(4B BE=4096) || idlen(1)=65 || senderPublic(65) || AES-128-GCM(record)
 *   PRK_key = HKDF-Extract(auth_secret, ecdh_secret)
 *   IKM     = HKDF-Expand(PRK_key, "WebPush: info\0" || ua_public || as_public, 32)
 *   PRK     = HKDF-Extract(salt, IKM)
 *   CEK     = HKDF-Expand(PRK, "Content-Encoding: aes128gcm\0", 16)
 *   NONCE   = HKDF-Expand(PRK, "Content-Encoding: nonce\0", 12)
 */
import { ApiError } from './errors.ts'

/**
 * Allowlisted Web Push service host suffixes (SSRF guard for `push-subscribe`).
 * To support an additional browser push provider, append its canonical public
 * host suffix here (lowercase, no leading dot).
 */
export const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
] as const

const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/

/**
 * Validate a browser push subscription endpoint URL against SSRF vectors:
 *  - HTTPS only, default port (443) only, no embedded userinfo (`user@host`)
 *  - No IP literals (IPv4/IPv6), localhost, or local/internal hostnames
 *  - Hostname must match or be a subdomain of `ALLOWED_PUSH_HOST_SUFFIXES`
 */
export function validatePushEndpoint(endpoint: string): URL {
  let parsed: URL
  try {
    parsed = new URL(endpoint)
  } catch {
    throw new ApiError('INVALID', 'endpoint must be a URL')
  }
  if (parsed.protocol !== 'https:') {
    throw new ApiError('INVALID', 'endpoint must be https')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new ApiError('INVALID', 'endpoint must not contain credentials')
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new ApiError('INVALID', 'endpoint must use standard HTTPS port')
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('[') ||
    host.includes(':') ||
    IPV4_LITERAL.test(host) ||
    /^\d+$/.test(host)
  ) {
    throw new ApiError('INVALID', 'endpoint host is not an allowed push service')
  }

  const allowed = ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  )
  if (!allowed) {
    throw new ApiError('INVALID', 'endpoint host is not an allowed push service')
  }
  return parsed
}

/**
 * Defence-in-depth check for `push-dispatch`: after Supabase's Edge gateway
 * signature-verifies the Bearer JWT (`verify_jwt=true` in `config.jsonc`),
 * verify that the JWT payload carries `role === 'service_role'`.
 */
export function isServiceRoleDispatchBearer(authHeader: string | null): boolean {
  const bearer = authHeader?.replace(/^Bearer\s+/i, '')
  if (!bearer || bearer.split('.').length !== 3) return false
  try {
    const payloadB64 = bearer.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = payloadB64 + '='.repeat((4 - (payloadB64.length % 4)) % 4)
    const payload = JSON.parse(atob(padded)) as Record<string, unknown>
    return payload.role === 'service_role'
  } catch {
    return false
  }
}

function b64urlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const bin = atob(padded)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function bytesToB64url(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

const textEncoder = new TextEncoder()

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, data as BufferSource))
}

/** HKDF-Extract(salt, IKM) with SHA-256. */
function hkdfExtract(salt: Uint8Array, ikm: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return hmacSha256(salt, ikm)
}

/** Single-block HKDF-Expand (all outputs <= 32 bytes). */
async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const out = await hmacSha256(prk, concatBytes([info, new Uint8Array([1])]))
  return out.slice(0, length)
}

export interface PushSubscriptionKeys {
  p256dh: string
  auth: string
}

/** Subscription keys are unusable (bad point/length) — prune, don't retry. */
export class InvalidSubscriptionError extends Error {}

/**
 * Encrypt one push payload for a subscription per RFC 8291 (`aes128gcm`,
 * single record with 0x02 delimiter). Returns the full encrypted body.
 */
export async function encryptPushMessage(
  payload: string,
  subscriberPublicB64: string,
  authSecretB64: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const subscriberPublic = b64urlToBytes(subscriberPublicB64)
  const authSecret = b64urlToBytes(authSecretB64)
  const salt = crypto.getRandomValues(new Uint8Array(16))

  const senderPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair
  const senderPublic = new Uint8Array(
    await crypto.subtle.exportKey('raw', senderPair.publicKey),
  )
  let sharedSecret: Uint8Array
  try {
    const subscriberKey = await crypto.subtle.importKey(
      'raw',
      subscriberPublic as BufferSource,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    )
    sharedSecret = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: 'ECDH', public: subscriberKey },
        senderPair.privateKey,
        256,
      ),
    )
  } catch {
    throw new InvalidSubscriptionError('subscription p256dh is not a valid P-256 point')
  }

  // RFC 8291 §3.3: IKM = HKDF-Expand(HKDF-Extract(auth_secret, ecdh_secret), "WebPush: info\0" || ua_pub || as_pub, 32)
  const prkKey = await hkdfExtract(authSecret, sharedSecret)
  const keyInfo = concatBytes([
    textEncoder.encode('WebPush: info\0'),
    subscriberPublic,
    senderPublic,
  ])
  const ikm = await hkdfExpand(prkKey, keyInfo, 32)

  // RFC 8291 §3.4 / RFC 8188 §2.2–2.3: PRK = HKDF-Extract(salt, IKM); CEK = 16 bytes (AES-128-GCM); NONCE = 12 bytes
  const prk = await hkdfExtract(salt, ikm)
  const cek = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: nonce\0'), 12)

  const cekKey = await crypto.subtle.importKey(
    'raw',
    cek as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  )
  const plaintext = concatBytes([textEncoder.encode(payload), new Uint8Array([2])])
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource },
      cekKey,
      plaintext as BufferSource,
    ),
  )

  const header = concatBytes([
    salt,
    new Uint8Array([0, 0, 16, 0]), // rs = 4096, big-endian
    new Uint8Array([senderPublic.length]),
    senderPublic,
  ])
  return concatBytes([header, ciphertext])
}

export interface VapidKeys {
  /** base64url uncompressed public key (65 bytes). */
  publicKeyB64: string
  /** base64url private scalar d (32 bytes). */
  privateKeyB64: string
  subject: string
}

function publicKeyCoords(publicKeyB64: string): { x: string; y: string } {
  const raw = b64urlToBytes(publicKeyB64)
  if (raw.length !== 65 || raw[0] !== 4) {
    throw new Error('VAPID public key must be a 65-byte uncompressed P-256 point')
  }
  return { x: bytesToB64url(raw.subarray(1, 33)), y: bytesToB64url(raw.subarray(33, 65)) }
}

/** Build the RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<pub>`). */
export async function vapidAuthorization(
  endpoint: string,
  vapid: VapidKeys,
): Promise<string> {
  const { x, y } = publicKeyCoords(vapid.publicKeyB64)
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', d: vapid.privateKeyB64, x, y },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
  const header = { typ: 'JWT', alg: 'ES256' }
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: vapid.subject,
  }
  const signingInput =
    `${bytesToB64url(textEncoder.encode(JSON.stringify(header)))}.` +
    bytesToB64url(textEncoder.encode(JSON.stringify(claims)))
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      textEncoder.encode(signingInput),
    ),
  )
  return `vapid t=${signingInput}.${bytesToB64url(signature)}, k=${vapid.publicKeyB64}`
}

export interface PushSubscription {
  endpoint: string
  keys: PushSubscriptionKeys
}

/** Send one RFC 8291/8292 encrypted push. Returns the push service HTTP status.
 *  Throws InvalidSubscriptionError when the subscription keys are unusable. */
export async function sendPush(
  subscription: PushSubscription,
  payload: string,
  vapid: VapidKeys,
): Promise<number> {
  let body: Uint8Array<ArrayBuffer>
  try {
    body = await encryptPushMessage(
      payload,
      subscription.keys.p256dh,
      subscription.keys.auth,
    )
  } catch (err) {
    if (err instanceof InvalidSubscriptionError) throw err
    throw new InvalidSubscriptionError('subscription encryption failed')
  }
  const authorization = await vapidAuthorization(subscription.endpoint, vapid)
  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
    },
    body: body as BufferSource,
  })
  return res.status
}

export function resolveVapidKeys(env: {
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
}): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return null
  return {
    publicKeyB64: env.VAPID_PUBLIC_KEY,
    privateKeyB64: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  }
}
