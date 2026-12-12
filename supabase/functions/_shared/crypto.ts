/**
 * Ticket credential signing/verification for Edge Functions (plan §8.4).
 *
 * Ported from src/server/crypto.ts (browser mock) with the v2 changes:
 * payload gains `kid` (signing-key id, enables rotation) and `version: 2`.
 * The serialized form is unchanged:
 *   base64url(JSON payload) + "." + base64url(ECDSA-P256-SHA256 signature)
 *
 * Runtime-agnostic (WebCrypto only): runs identically in Deno (Edge) and Node
 * tests. Private keys arrive as JWKs from Edge secrets; only public keys are
 * ever published (signing_keys table / keys-current).
 */

export type CredentialScope = 'online' | 'offline'

export interface TicketCredentialV2 {
  version: 2
  kid: string
  tid: string // ticket id
  sub: string // rider id
  rid: string // route id
  from: string
  to: string
  pax: number // passengers (1–4)
  scope: CredentialScope
  iat: number // ms epoch
  exp: number // ms epoch; exp drives all expiry checks
  nonce: string // 12 random bytes, base64url — replay entropy
}

export interface SignedCredentialV2 {
  payload: TicketCredentialV2
  signature: string // base64url ECDSA-P256
  algorithm: 'ECDSA-P256'
  kid: string
  issuedAt: number
}

export interface VerificationResult {
  ok: boolean
  reason?: 'bad-signature' | 'expired' | 'malformed' | 'unknown-kid'
  payload?: TicketCredentialV2
}

/* ------------------------------------------------------------------ */
/* Base64url helpers (no padding)                                      */
/* ------------------------------------------------------------------ */

function bytesToB64Url(bytes: Uint8Array): string {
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
 * src/server/crypto.ts (browser serializer).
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

export function decodeJsonB64Url<T>(b64url: string): T {
  return JSON.parse(new TextDecoder().decode(b64UrlToBytes(b64url))) as T
}

function nonce(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return bytesToB64Url(bytes)
}

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

/**
 * Generate a fresh ECDSA P-256 keypair as JWKs. Used by seed/bootstrap
 * scripts only — production keys are created once, stored as Edge secrets
 * (private) and in the signing_keys table (public), never generated per-boot.
 */
export async function generateKeyPairJwk(): Promise<{
  publicKeyJwk: JsonWebKey
  privateKeyJwk: JsonWebKey
}> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const [publicKeyJwk, privateKeyJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', pair.publicKey),
    crypto.subtle.exportKey('jwk', pair.privateKey),
  ])
  return { publicKeyJwk, privateKeyJwk }
}

async function importPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign'],
  )
}

async function importPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify'],
  )
}

/* ------------------------------------------------------------------ */
/* Sign / verify / serialize                                           */
/* ------------------------------------------------------------------ */

export async function signCredential(
  input: Omit<TicketCredentialV2, 'version' | 'iat' | 'exp' | 'nonce'> & {
    ttlMs: number
    privateKeyJwk: JsonWebKey
  },
): Promise<SignedCredentialV2> {
  const { ttlMs, privateKeyJwk, ...rest } = input
  const now = Date.now()
  const payload: TicketCredentialV2 = {
    ...rest,
    version: 2,
    iat: now,
    exp: now + ttlMs,
    nonce: nonce(),
  }
  const key = await importPrivateKey(privateKeyJwk)
  const payloadB64 = encodeJsonB64Url(payload)
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(payloadB64),
  )
  return {
    payload,
    signature: bytesToB64Url(new Uint8Array(signature)),
    algorithm: 'ECDSA-P256',
    kid: payload.kid,
    issuedAt: payload.iat,
  }
}

/**
 * Verify a serialized QR against the published public keys (`kid` → JWK).
 * Mirrors the mock's browser-side verification, plus unknown-kid rejection.
 */
export async function verifySerializedCredential(
  serializedQr: string,
  publicKeysByKid: Record<string, JsonWebKey>,
): Promise<VerificationResult> {
  const parts = serializedQr.split('.')
  if (parts.length !== 2) return { ok: false, reason: 'malformed' }
  const [payloadB64, signatureB64] = parts

  let payload: TicketCredentialV2
  try {
    payload = decodeJsonB64Url<TicketCredentialV2>(payloadB64)
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (!payload || typeof payload !== 'object' || payload.version !== 2) {
    return { ok: false, reason: 'malformed' }
  }

  const publicKeyJwk =
    typeof payload.kid === 'string' && Object.hasOwn(publicKeysByKid, payload.kid)
      ? publicKeysByKid[payload.kid]
      : undefined
  if (!publicKeyJwk) return { ok: false, reason: 'unknown-kid', payload }

  try {
    const key = await importPublicKey(publicKeyJwk)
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

export function serializeCredential(credential: SignedCredentialV2): string {
  return `${encodeJsonB64Url(credential.payload)}.${credential.signature}`
}

export interface SigningKeyRecord {
  kid: string
  public_key_jwk: unknown
  status: 'active' | 'retired'
  created_at?: string
}

/**
 * Shape published signing keys consistently with `issue-credential`:
 * `current` is the newest active key (`created_at` descending), while all
 * active and retired keys remain in `keys[]` so older offline tokens still verify.
 */
export function selectPublishedKeys(rows: SigningKeyRecord[]) {
  const ordered = [...rows].sort((a, b) => {
    if (!a.created_at || !b.created_at) return 0
    return Date.parse(b.created_at) - Date.parse(a.created_at)
  })
  const keys = ordered.map((row) => ({
    kid: row.kid,
    status: row.status,
    publicKeyJwk: row.public_key_jwk,
  }))
  const active = ordered.find((row) => row.status === 'active')
  return {
    current: active
      ? {
          kid: active.kid,
          algorithm: 'ECDSA-P256' as const,
          version: 2 as const,
          publicKeyJwk: active.public_key_jwk,
        }
      : null,
    keys,
  }
}
