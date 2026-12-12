/**
 * Client-side v2 credential verifier tests (`verifySerializedCredentialWithKeys`
 * and canonical `serializeCredential` in `src/server/crypto.ts`).
 *
 * Covers the v2 (`kid`-based rotation) verification path used by offline
 * scanning in supabase mode (BACKEND_PLAN §8.4, §13, §18 #4) without touching
 * any live Edge Function or hosted DB.
 */
import { describe, expect, it } from 'vitest'
import {
  serializeCredential,
  verifySerializedCredentialWithKeys,
  type ServerCredentialPayload,
} from './crypto'
import type { SignedCredential } from '@/types'

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`
}

async function generateTestKeyPair() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { privateKey: pair.privateKey, publicKeyJwk }
}

async function signV2(payload: ServerCredentialPayload, privateKey: CryptoKey) {
  const payloadB64 = bytesToB64Url(new TextEncoder().encode(canonicalJson(payload)))
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(payloadB64),
  )
  const signature = bytesToB64Url(new Uint8Array(sigBuf))
  return { payload, signature, serialized: `${payloadB64}.${signature}` }
}

function sampleV2Payload(overrides: Partial<ServerCredentialPayload> = {}): ServerCredentialPayload {
  const now = Date.now()
  return {
    version: 2,
    kid: 'key-2026-1',
    tid: 'tkt-v2-test',
    sub: 'rider-adaeze',
    rid: 'route-mg-cc',
    from: 'Main Gate',
    to: 'Campus Core',
    pax: 2,
    scope: 'offline',
    iat: now,
    exp: now + 60_000,
    nonce: 'testnonce1234567',
    ...overrides,
  }
}

describe('v2 credential verification with published public keys', () => {
  it('verifies a valid v2 credential against the matching kid and supports key rotation', async () => {
    const key1 = await generateTestKeyPair()
    const key2 = await generateTestKeyPair()
    const published = {
      'key-2026-1': key1.publicKeyJwk, // retired key
      'key-2026-2': key2.publicKeyJwk, // active key
    }

    const oldTicket = await signV2(sampleV2Payload({ kid: 'key-2026-1' }), key1.privateKey)
    const newTicket = await signV2(sampleV2Payload({ kid: 'key-2026-2' }), key2.privateKey)

    const r1 = await verifySerializedCredentialWithKeys(oldTicket.serialized, published)
    const r2 = await verifySerializedCredentialWithKeys(newTicket.serialized, published)

    expect(r1.ok).toBe(true)
    expect(r1.payload?.kid).toBe('key-2026-1')
    expect(r2.ok).toBe(true)
    expect(r2.payload?.kid).toBe('key-2026-2')
  })

  it('rejects an unknown kid with reason unknown-kid', async () => {
    const key1 = await generateTestKeyPair()
    const signed = await signV2(sampleV2Payload({ kid: 'key-missing' }), key1.privateKey)

    const result = await verifySerializedCredentialWithKeys(signed.serialized, {
      'key-2026-1': key1.publicKeyJwk,
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('unknown-kid')
  })

  it('rejects non-v2 payloads as malformed', async () => {
    const key1 = await generateTestKeyPair()
    const signed = await signV2(sampleV2Payload({ version: 1 }), key1.privateKey)

    const result = await verifySerializedCredentialWithKeys(signed.serialized, {
      'key-2026-1': key1.publicKeyJwk,
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('malformed')
  })

  it('re-serializes payloads with reordered keys (Postgres jsonb) so signatures still verify', async () => {
    const key1 = await generateTestKeyPair()
    const payload = sampleV2Payload()
    const signed = await signV2(payload, key1.privateKey)

    // Simulate jsonb returning object keys in a completely different order
    const reordered: ServerCredentialPayload = {
      nonce: payload.nonce,
      exp: payload.exp,
      iat: payload.iat,
      scope: payload.scope,
      pax: payload.pax,
      to: payload.to,
      from: payload.from,
      rid: payload.rid,
      sub: payload.sub,
      tid: payload.tid,
      kid: payload.kid,
      version: payload.version,
    }
    const reserialized = serializeCredential({
      payload: reordered as unknown as SignedCredential['payload'],
      signature: signed.signature,
      algorithm: 'ECDSA-P256',
      issuedAt: payload.iat,
    })

    const result = await verifySerializedCredentialWithKeys(reserialized, {
      'key-2026-1': key1.publicKeyJwk,
    })
    expect(result.ok).toBe(true)
    expect(result.payload?.tid).toBe(payload.tid)
  })

  it('rejects expired and tampered v2 credentials', async () => {
    const key1 = await generateTestKeyPair()
    const expired = await signV2(
      sampleV2Payload({ exp: Date.now() - 1_000 }),
      key1.privateKey,
    )
    const expResult = await verifySerializedCredentialWithKeys(expired.serialized, {
      'key-2026-1': key1.publicKeyJwk,
    })
    expect(expResult.ok).toBe(false)
    expect(expResult.reason).toBe('expired')

    const valid = await signV2(sampleV2Payload(), key1.privateKey)
    const [p, sig] = valid.serialized.split('.')
    const tamperedSig = sig.slice(0, -2) + (sig.endsWith('A') ? 'B' : 'A')
    const badSigResult = await verifySerializedCredentialWithKeys(`${p}.${tamperedSig}`, {
      'key-2026-1': key1.publicKeyJwk,
    })
    expect(badSigResult.ok).toBe(false)
    expect(badSigResult.reason).toBe('bad-signature')
  })
})
