/**
 * Minimal Web Push sender (RFC 8291 aes128gcm + VAPID RFC 8292), hand-rolled
 * on WebCrypto (no Node-only deps in Edge). Payload encryption:
 *   salt(16) || rs(4B BE=4096) || idlen(1)=65 || senderPublic(65) || AES-128-GCM(record)
 * with CEK/nonce derived via HKDF from the ECDH shared secret + auth secret.
 * Receiver-side reference: RFC 8291 §3.3.
 */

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

/** Single-block HKDF-Expand (all our outputs are ≤ 32 bytes). */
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
 * Encrypt one push payload for a subscription (single record, no padding
 * beyond the 0x02 delimiter). Returns the full aes128gcm body.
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

  const prkKey = await hkdfExtract(authSecret, sharedSecret)
  const keyInfo = concatBytes([
    textEncoder.encode('WebPushInfo\0'),
    subscriberPublic,
    senderPublic,
  ])
  const contentKey = await hkdfExpand(prkKey, keyInfo, 32)

  const prkNonce = await hkdfExtract(salt, contentKey)
  const nonceInfo = textEncoder.encode('Content-Encoding: aes128gcm\0')
  const nonce = await hkdfExpand(prkNonce, nonceInfo, 12)

  const cekKey = await crypto.subtle.importKey(
    'raw',
    contentKey as BufferSource,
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

/** Build the VAPID Authorization header value (`WebPush <jwt>`). */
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
  return `WebPush ${signingInput}.${bytesToB64url(signature)}`
}

export interface PushSubscription {
  endpoint: string
  keys: PushSubscriptionKeys
}

/** Send one encrypted push. Returns the push service HTTP status.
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
      'Crypto-Key': `p256ecdsa=${vapid.publicKeyB64}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/json',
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
