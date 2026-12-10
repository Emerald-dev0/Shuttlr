/*
 * Ticket credential security, implemented exactly as a production backend
 * would hold it — but confined to the mock server module so the browser
 * bundle never *acts* as a signer. In production, services/tickets.ts
 * calls the real Shuttle Authority API; only the public key ships.
 *
 * The QR contains a compact signed credential: base64url(JSON payload) + "."
 * + base64url(ECDSA-P256 signature). Any tampering invalidates it.
 */

import type { SignedCredential, TicketCredential } from '@/types'

const KEY_LABEL = 'shuttlr:mock:ticket-key'

declare const __SHUTTLR_PRIVATE_KEY__: CryptoKey | undefined

interface KeyPair {
  publicKey: CryptoKey
  privateKey: CryptoKey
}

let cachedKeyPair: KeyPair | null = null

async function getOrCreateMockKeyPair(): Promise<KeyPair> {
  if (cachedKeyPair) return cachedKeyPair

  // Reuse across refreshes so offline credentials issued before a reload
  // still verify. This stands in for the authority's KMS-held key pair.
  try {
    const stored = sessionStorage.getItem(KEY_LABEL)
    if (stored) {
      const jwk = JSON.parse(stored) as { public: JsonWebKey; private: JsonWebKey }
      const [publicKey, privateKey] = await Promise.all([
        crypto.subtle.importKey('jwk', jwk.public, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']),
        crypto.subtle.importKey('jwk', jwk.private, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']),
      ])
      cachedKeyPair = { publicKey, privateKey }
      return cachedKeyPair
    }
  } catch {
    /* fall through to fresh keys */
  }

  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair

  try {
    const [pub, priv] = await Promise.all([
      crypto.subtle.exportKey('jwk', pair.publicKey),
      crypto.subtle.exportKey('jwk', pair.privateKey),
    ])
    sessionStorage.setItem(KEY_LABEL, JSON.stringify({ public: pub, private: priv }))
  } catch {
    /* non-persistent environment — keys live for this session only */
  }

  cachedKeyPair = pair
  return cachedKeyPair
}

/* ------------------------------------------------------------------ */
/* Base64url helpers                                                   */
/* ------------------------------------------------------------------ */

function bytesToB64Url(bytes: Uint8Array<ArrayBuffer> | Uint8Array<ArrayBufferLike>): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const bin = atob(padded)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

/**
 * Canonical JSON (sorted keys, recursive): the signed bytes must be
 * reproducible by any client re-serializing a parsed payload — databases
 * (jsonb) and object stores do not preserve key order, so plain
 * JSON.stringify order is not a wire format. Keep in sync with
 * supabase/functions/_shared/crypto.ts (Edge signer).
 */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

function encodeJsonB64Url(value: unknown): string {
  return bytesToB64Url(new TextEncoder().encode(canonicalJson(value)))
}

function decodeJsonB64Url<T>(b64url: string): T {
  return JSON.parse(new TextDecoder().decode(b64UrlToBytes(b64url))) as T
}

function nonce(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return bytesToB64Url(bytes)
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export async function issueCredential(
  credential: Omit<TicketCredential, 'version' | 'iat' | 'exp' | 'nonce'> & { ttlMs: number },
): Promise<SignedCredential> {
  const keyPair = await getOrCreateMockKeyPair()
  const { ttlMs, ...rest } = credential
  const payload: TicketCredential = {
    ...rest,
    version: 1,
    iat: Date.now(),
    exp: Date.now() + ttlMs,
    nonce: nonce(),
  }
  const payloadB64 = encodeJsonB64Url(payload)
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    keyPair.privateKey,
    new TextEncoder().encode(payloadB64),
  )
  return {
    payload,
    signature: bytesToB64Url(new Uint8Array(signature)),
    algorithm: 'ECDSA-P256',
    issuedAt: payload.iat,
  }
}

export interface VerificationResult {
  ok: boolean
  reason?: 'bad-signature' | 'expired' | 'malformed'
  payload?: TicketCredential
}

/**
 * Driver-side verification. Works offline against an embedded public key:
 * this module re-derives the same key from sessionStorage in the demo,
 * which stands in for shipping the authority public key with the app.
 */
export async function verifyCredential(serializedQr: string): Promise<VerificationResult> {
  const parts = serializedQr.split('.')
  if (parts.length !== 2) return { ok: false, reason: 'malformed' }
  const [payloadB64, signatureB64] = parts

  let payload: TicketCredential
  try {
    payload = decodeJsonB64Url<TicketCredential>(payloadB64)
  } catch {
    return { ok: false, reason: 'malformed' }
  }

  try {
    const keyPair = await getOrCreateMockKeyPair()
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      keyPair.publicKey,
      b64UrlToBytes(signatureB64),
      new TextEncoder().encode(payloadB64),
    )
    if (!valid) return { ok: false, reason: 'bad-signature' }
  } catch {
    return { ok: false, reason: 'bad-signature' }
  }

  if (payload.exp < Date.now()) return { ok: false, reason: 'expired', payload }
  return { ok: true, payload }
}

/**
 * Verify a server-signed (v2) credential against published public keys —
 * used by the supabase transport's offline redemption. Mirrors
 * supabase/functions/_shared/crypto.ts verifySerializedCredential.
 */
export interface ServerCredentialPayload {
  version: number
  kid?: string
  tid: string
  sub: string
  rid: string
  from: string
  to: string
  pax: number
  scope: 'online' | 'offline'
  iat: number
  exp: number
  nonce: string
}

export async function verifySerializedCredentialWithKeys(
  serializedQr: string,
  publicKeysByKid: Record<string, JsonWebKey>,
): Promise<{
  ok: boolean
  reason?: 'bad-signature' | 'expired' | 'malformed' | 'unknown-kid'
  payload?: ServerCredentialPayload
}> {
  const parts = serializedQr.split('.')
  if (parts.length !== 2) return { ok: false, reason: 'malformed' }
  const [payloadB64, signatureB64] = parts

  let payload: ServerCredentialPayload
  try {
    payload = decodeJsonB64Url<ServerCredentialPayload>(payloadB64)
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (payload.version !== 2) return { ok: false, reason: 'malformed' }

  const publicKeyJwk = payload.kid ? publicKeysByKid[payload.kid] : undefined
  if (!publicKeyJwk) return { ok: false, reason: 'unknown-kid', payload }

  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      publicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['verify'],
    )
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      b64UrlToBytes(signatureB64),
      new TextEncoder().encode(payloadB64),
    )
    if (!valid) return { ok: false, reason: 'bad-signature' }
  } catch {
    return { ok: false, reason: 'bad-signature' }
  }

  if (payload.exp < Date.now()) return { ok: false, reason: 'expired', payload }
  return { ok: true, payload }
}

export function serializeCredential(credential: SignedCredential): string {
  return `${encodeJsonB64Url(credential.payload)}.${credential.signature}`
}

export { decodeJsonB64Url }
