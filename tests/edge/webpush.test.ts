/**
 * Independent RFC 8291 (aes128gcm) and RFC 8292 (VAPID) verification tests
 * for `supabase/functions/_shared/webpush.ts`.
 *
 * Note: Rather than reproducing RFC 8291 Appendix A hex vectors from memory
 * (which must never be fabricated), this suite implements an independent
 * RFC 8291 §3.3-3.4 / RFC 8188 §2.2-2.3 WebCrypto reference receiver + reference
 * encryptor sanity check, and asserts production output against it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_PUSH_HOST_SUFFIXES,
  InvalidSubscriptionError,
  encryptPushMessage,
  isServiceRoleDispatchBearer,
  resolveVapidKeys,
  sendPush,
  validatePushEndpoint,
  vapidAuthorization,
  type VapidKeys,
} from '../../supabase/functions/_shared/webpush.ts'

const enc = new TextEncoder()
const dec = new TextDecoder()

function bytesToB64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data as BufferSource))
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array<ArrayBuffer>> {
  const block = await hmacSha256(prk, concatBytes([info, new Uint8Array([1])]))
  return block.slice(0, len)
}

/**
 * Independent RFC 8291 (aes128gcm) reference receiver:
 *  - Header: salt(16) || rs(4 BE) || idlen(1)=65 || as_public(65) || ciphertext
 *  - PRK_key = HMAC-SHA-256(auth_secret, ecdh_secret)
 *  - IKM = HKDF-Expand(PRK_key, "WebPush: info\0" || ua_public || as_public, 32)
 *  - PRK = HMAC-SHA-256(salt, IKM)
 *  - CEK = HKDF-Expand(PRK, "Content-Encoding: aes128gcm\0", 16)  [AES-128-GCM]
 *  - NONCE = HKDF-Expand(PRK, "Content-Encoding: nonce\0", 12)
 */
async function rfc8291ReferenceDecrypt(
  body: Uint8Array,
  uaPrivateKey: CryptoKey,
  uaPublicRaw: Uint8Array,
  authSecret: Uint8Array,
): Promise<string> {
  const salt = body.subarray(0, 16)
  const idlen = body[20]
  if (idlen !== 65) throw new Error(`Unexpected as_public length: ${idlen}`)
  const asPublicRaw = body.subarray(21, 21 + idlen)
  const ciphertext = body.subarray(21 + idlen)

  const asPublicKey = await crypto.subtle.importKey(
    'raw',
    asPublicRaw as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, uaPrivateKey, 256),
  )

  const prkKey = await hmacSha256(authSecret, ecdhSecret)
  const keyInfo = concatBytes([enc.encode('WebPush: info\0'), uaPublicRaw, asPublicRaw])
  const ikm = await hkdfExpand(prkKey, keyInfo, 32)

  const prk = await hmacSha256(salt, ikm)
  const cek = await hkdfExpand(prk, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdfExpand(prk, enc.encode('Content-Encoding: nonce\0'), 12)

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt'])
  const paddedPlaintext = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext),
  )
  // Strip trailing 0x00 padding then 0x02 final-record delimiter
  let end = paddedPlaintext.length - 1
  while (end >= 0 && paddedPlaintext[end] === 0) end -= 1
  if (end < 0 || paddedPlaintext[end] !== 2) {
    throw new Error('Missing RFC 8291 0x02 record delimiter')
  }
  return dec.decode(paddedPlaintext.subarray(0, end))
}

async function rfc8291ReferenceEncrypt(
  plaintext: string,
  uaPublicRaw: Uint8Array,
  authSecret: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const asPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asPair.publicKey))
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicRaw as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asPair.privateKey, 256),
  )
  const prkKey = await hmacSha256(authSecret, ecdhSecret)
  const ikm = await hkdfExpand(
    prkKey,
    concatBytes([enc.encode('WebPush: info\0'), uaPublicRaw, asPublicRaw]),
    32,
  )
  const prk = await hmacSha256(salt, ikm)
  const cek = await hkdfExpand(prk, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdfExpand(prk, enc.encode('Content-Encoding: nonce\0'), 12)
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt'])
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      concatBytes([enc.encode(plaintext), new Uint8Array([2])]),
    ),
  )
  return concatBytes([salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPublicRaw, ciphertext])
}

async function generateTestVapidKeys(): Promise<{ vapid: VapidKeys; publicKey: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return {
    vapid: {
      publicKeyB64: bytesToB64Url(rawPub),
      privateKeyB64: privJwk.d!,
      subject: 'mailto:ops@shuttlr.ng',
    },
    publicKey: pair.publicKey,
  }
}

async function generateTestSubscriber() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair
  const uaPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const authSecret = crypto.getRandomValues(new Uint8Array(16))
  return {
    uaPrivateKey: pair.privateKey,
    uaPublicRaw,
    uaPublicB64: bytesToB64Url(uaPublicRaw),
    authSecret,
    authSecretB64: bytesToB64Url(authSecret),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('supabase/functions/_shared/webpush.ts', () => {
  it('reference RFC 8291 encryptor/receiver round-trips cleanly (test harness sanity)', async () => {
    const sub = await generateTestSubscriber()
    const payload = JSON.stringify({ title: 'Shuttlr', body: 'Ride receipt ready' })
    const encrypted = await rfc8291ReferenceEncrypt(payload, sub.uaPublicRaw, sub.authSecret)
    const decrypted = await rfc8291ReferenceDecrypt(
      encrypted,
      sub.uaPrivateKey,
      sub.uaPublicRaw,
      sub.authSecret,
    )
    expect(decrypted).toBe(payload)
  })

  it('resolveVapidKeys returns null unless all three env values are provided', () => {
    expect(resolveVapidKeys({})).toBeNull()
    expect(resolveVapidKeys({ VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b' })).toBeNull()
    expect(
      resolveVapidKeys({
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        VAPID_SUBJECT: 'mailto:ops@shuttlr.ng',
      }),
    ).toEqual({ publicKeyB64: 'pub', privateKeyB64: 'priv', subject: 'mailto:ops@shuttlr.ng' })
  })

  it('throws InvalidSubscriptionError when subscriber p256dh is invalid', async () => {
    await expect(
      encryptPushMessage('hello', bytesToB64Url(new Uint8Array(10)), bytesToB64Url(new Uint8Array(16))),
    ).rejects.toBeInstanceOf(InvalidSubscriptionError)
  })

  it('encryptPushMessage output is decryptable by an independent RFC 8291 aes128gcm receiver', async () => {
    const sub = await generateTestSubscriber()
    const payload = JSON.stringify({ title: 'Ticket issued', body: 'Main Gate -> Campus Core' })
    const encrypted = await encryptPushMessage(payload, sub.uaPublicB64, sub.authSecretB64)

    const decrypted = await rfc8291ReferenceDecrypt(
      encrypted,
      sub.uaPrivateKey,
      sub.uaPublicRaw,
      sub.authSecret,
    )
    expect(decrypted).toBe(payload)
  })

  it('vapidAuthorization emits an RFC 8292 `vapid t=<jwt>, k=<key>` header with verifiable ES256 JWT', async () => {
    const { vapid, publicKey } = await generateTestVapidKeys()
    const endpoint = 'https://fcm.googleapis.com/fcm/send/example-subscription'
    const header = await vapidAuthorization(endpoint, vapid)

    const match = header.match(/^vapid t=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+), k=([A-Za-z0-9_-]+)$/)
    expect(match).not.toBeNull()
    const [, jwt, keyParam] = match!
    expect(keyParam).toBe(vapid.publicKeyB64)

    const [hB64, pB64, sigB64] = jwt.split('.')
    const claims = JSON.parse(Buffer.from(pB64, 'base64url').toString('utf8')) as {
      aud: string
      exp: number
      sub: string
    }
    expect(claims.aud).toBe('https://fcm.googleapis.com')
    expect(claims.sub).toBe('mailto:ops@shuttlr.ng')
    expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1000))

    const validSig = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      Buffer.from(sigB64, 'base64url'),
      enc.encode(`${hB64}.${pB64}`),
    )
    expect(validSig).toBe(true)
  })

  it('sendPush sends RFC 8291/8292 headers (application/octet-stream, aes128gcm, vapid auth)', async () => {
    const sub = await generateTestSubscriber()
    const { vapid } = await generateTestVapidKeys()
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    const status = await sendPush(
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/sub-1',
        keys: { p256dh: sub.uaPublicB64, auth: sub.authSecretB64 },
      },
      '{"title":"Test"}',
      vapid,
    )
    expect(status).toBe(201)

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const headers = init.headers as Record<string, string>
    expect(headers['Content-Encoding']).toBe('aes128gcm')
    expect(headers['Content-Type']).toBe('application/octet-stream')
    expect(headers.Authorization).toMatch(/^vapid t=/)
    expect(headers['Crypto-Key']).toBeUndefined()
  })

  it('validatePushEndpoint allows known push services and blocks SSRF vectors', () => {
    expect(ALLOWED_PUSH_HOST_SUFFIXES.length).toBeGreaterThanOrEqual(5)
    expect(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/abc').hostname).toBe('fcm.googleapis.com')
    expect(validatePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc').hostname).toBe(
      'updates.push.services.mozilla.com',
    )
    expect(validatePushEndpoint('https://wns2-bl2p.notify.windows.com/?token=1').hostname).toBe(
      'wns2-bl2p.notify.windows.com',
    )
    expect(validatePushEndpoint('https://web.push.apple.com/Qxyz').hostname).toBe('web.push.apple.com')

    const blocked = [
      'http://fcm.googleapis.com/fcm/send/abc', // non-https
      'https://localhost/push', // localhost
      'https://127.0.0.1/push', // IPv4 loopback
      'https://169.254.169.254/latest/meta-data/', // link-local metadata
      'https://10.0.0.1/internal', // private RFC1918
      'https://192.168.1.5/internal', // private RFC1918
      'https://[::1]/push', // IPv6 loopback
      'https://fcm.googleapis.com@127.0.0.1/push', // userinfo SSRF trick
      'https://user:pass@fcm.googleapis.com/push', // embedded credentials
      'https://fcm.googleapis.com:8443/push', // non-standard port
      'https://evil.example/push', // non-allowlisted domain
      'https://notfcm.googleapis.com/push', // suffix spoofing without dot boundary
    ]
    for (const url of blocked) {
      expect(() => validatePushEndpoint(url), `expected blocked: ${url}`).toThrow()
    }
  })

  it('isServiceRoleDispatchBearer accepts only JWT payloads carrying role=service_role', () => {
    const makeJwt = (payload: Record<string, unknown>) =>
      `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`

    expect(isServiceRoleDispatchBearer(`Bearer ${makeJwt({ role: 'service_role' })}`)).toBe(true)
    expect(isServiceRoleDispatchBearer(`Bearer ${makeJwt({ role: 'authenticated' })}`)).toBe(false)
    expect(isServiceRoleDispatchBearer(`Bearer ${makeJwt({ role: 'anon' })}`)).toBe(false)
    expect(isServiceRoleDispatchBearer('Bearer not-a-jwt')).toBe(false)
    expect(isServiceRoleDispatchBearer(null)).toBe(false)
  })
})
