/**
 * Unit tests for `supabase/functions/_shared/crypto.ts` (v2 ECDSA P-256 credentials
 * with `kid` rotation) plus Edge-to-client interoperability against
 * `src/server/crypto.ts` (`verifySerializedCredentialWithKeys`, `serializeCredential`).
 *
 * Throwaway ECDSA keypairs are generated at runtime via WebCrypto; zero key
 * material is committed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  generateKeyPairJwk,
  selectPublishedKeys,
  serializeCredential as serializeEdgeCredential,
  signCredential,
  verifySerializedCredential,
  type TicketCredentialV2,
} from '../../supabase/functions/_shared/crypto.ts'
import {
  serializeCredential as serializeClientCredential,
  verifySerializedCredentialWithKeys,
} from '@/server/crypto'
import type { SignedCredential } from '@/types'

function baseInput(kid: string, privateKeyJwk: JsonWebKey, ttlMs = 60_000) {
  return {
    kid,
    tid: 'tkt-edge-1',
    sub: 'rider-adaeze',
    rid: 'route-mg-cc',
    from: 'Main Gate',
    to: 'Campus Core',
    pax: 2,
    scope: 'offline' as const,
    ttlMs,
    privateKeyJwk,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('supabase/functions/_shared/crypto.ts', () => {
  it('signs and verifies a v2 credential round-trip with kid', async () => {
    const { publicKeyJwk, privateKeyJwk } = await generateKeyPairJwk()
    const signed = await signCredential(baseInput('key-2026-1', privateKeyJwk))
    const qr = serializeEdgeCredential(signed)

    const result = await verifySerializedCredential(qr, { 'key-2026-1': publicKeyJwk })
    expect(result.ok).toBe(true)
    expect(result.payload?.version).toBe(2)
    expect(result.payload?.kid).toBe('key-2026-1')
    expect(result.payload?.tid).toBe('tkt-edge-1')
    expect(result.payload?.pax).toBe(2)
  })

  it('produces canonical JSON independent of payload key insertion order', async () => {
    const { publicKeyJwk, privateKeyJwk } = await generateKeyPairJwk()
    const signed = await signCredential(baseInput('key-2026-1', privateKeyJwk))
    const p = signed.payload

    // Reconstruct the exact same payload with keys in reverse order (simulating Postgres jsonb)
    const reordered: TicketCredentialV2 = {
      nonce: p.nonce,
      exp: p.exp,
      iat: p.iat,
      scope: p.scope,
      pax: p.pax,
      to: p.to,
      from: p.from,
      rid: p.rid,
      sub: p.sub,
      tid: p.tid,
      kid: p.kid,
      version: p.version,
    }
    const qrOriginal = serializeEdgeCredential(signed)
    const qrReordered = serializeEdgeCredential({ ...signed, payload: reordered })

    expect(qrReordered).toBe(qrOriginal)
    const verified = await verifySerializedCredential(qrReordered, { 'key-2026-1': publicKeyJwk })
    expect(verified.ok).toBe(true)
  })

  it('rejects a tampered payload and a tampered signature', async () => {
    const { publicKeyJwk, privateKeyJwk } = await generateKeyPairJwk()
    const signed = await signCredential(baseInput('key-2026-1', privateKeyJwk))
    const [payloadB64, sigB64] = serializeEdgeCredential(signed).split('.')

    const badPayload = `${payloadB64.slice(0, -2)}${payloadB64.endsWith('A') ? 'B' : 'A'}.${sigB64}`
    const badPayloadRes = await verifySerializedCredential(badPayload, { 'key-2026-1': publicKeyJwk })
    expect(badPayloadRes.ok).toBe(false)
    expect(['bad-signature', 'malformed']).toContain(badPayloadRes.reason)

    const badSig = `${payloadB64}.${sigB64.slice(0, -2)}${sigB64.endsWith('A') ? 'B' : 'A'}`
    const badSigRes = await verifySerializedCredential(badSig, { 'key-2026-1': publicKeyJwk })
    expect(badSigRes.ok).toBe(false)
    expect(badSigRes.reason).toBe('bad-signature')
  })

  it('rejects expired credentials while returning the parsed payload', async () => {
    const { publicKeyJwk, privateKeyJwk } = await generateKeyPairJwk()
    const signed = await signCredential(baseInput('key-2026-1', privateKeyJwk, -1_000))
    const qr = serializeEdgeCredential(signed)

    const result = await verifySerializedCredential(qr, { 'key-2026-1': publicKeyJwk })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('expired')
    expect(result.payload?.tid).toBe('tkt-edge-1')
  })

  it('rejects malformed inputs and non-v2 versions', async () => {
    const { publicKeyJwk } = await generateKeyPairJwk()
    const keys = { 'key-2026-1': publicKeyJwk }

    expect((await verifySerializedCredential('not-a-qr', keys)).reason).toBe('malformed')
    expect((await verifySerializedCredential('a.b.c', keys)).reason).toBe('malformed')
    expect((await verifySerializedCredential('!!!.sig', keys)).reason).toBe('malformed')

    const v1PayloadB64 = Buffer.from(JSON.stringify({ version: 1, kid: 'key-2026-1' })).toString('base64url')
    expect((await verifySerializedCredential(`${v1PayloadB64}.sig`, keys)).reason).toBe('malformed')
  })

  it('returns malformed (instead of throwing) when payload decodes to JSON null', async () => {
    const { publicKeyJwk } = await generateKeyPairJwk()
    const nullB64 = Buffer.from('null').toString('base64url')
    const result = await verifySerializedCredential(`${nullB64}.sig`, { 'key-2026-1': publicKeyJwk })
    expect(result).toEqual({ ok: false, reason: 'malformed' })
  })

  it('rejects prototype property names as unknown-kid', async () => {
    const { publicKeyJwk, privateKeyJwk } = await generateKeyPairJwk()
    const qr = serializeEdgeCredential(await signCredential(baseInput('toString', privateKeyJwk)))
    const result = await verifySerializedCredential(qr, { 'key-2026-1': publicKeyJwk })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('unknown-kid')
  })

  it('selectPublishedKeys chooses newest active key as current while keeping older keys published', async () => {
    const oldKey = await generateKeyPairJwk()
    const newKey = await generateKeyPairJwk()

    const published = selectPublishedKeys([
      { kid: 'key-2026-1', public_key_jwk: oldKey.publicKeyJwk, status: 'active', created_at: '2026-12-10T08:00:00Z' },
      { kid: 'key-2026-2', public_key_jwk: newKey.publicKeyJwk, status: 'active', created_at: '2026-12-11T08:00:00Z' },
      { kid: 'key-2026-0', public_key_jwk: oldKey.publicKeyJwk, status: 'retired', created_at: '2026-12-09T08:00:00Z' },
    ])

    // Matches issue-credential's descending created_at selection
    expect(published.current?.kid).toBe('key-2026-2')
    expect(published.keys.map((k) => k.kid)).toEqual(['key-2026-2', 'key-2026-1', 'key-2026-0'])

    // Tokens signed by older active key still verify against the published keys map
    const keyMap = Object.fromEntries(published.keys.map((k) => [k.kid, k.publicKeyJwk as JsonWebKey]))
    const oldToken = serializeEdgeCredential(await signCredential(baseInput('key-2026-1', oldKey.privateKeyJwk)))
    expect((await verifySerializedCredential(oldToken, keyMap)).ok).toBe(true)
  })

  it('rejects unknown kid and supports key rotation while old public key stays published', async () => {
    const oldKey = await generateKeyPairJwk()
    const newKey = await generateKeyPairJwk()

    const oldToken = serializeEdgeCredential(
      await signCredential(baseInput('key-2026-1', oldKey.privateKeyJwk)),
    )
    const newToken = serializeEdgeCredential(
      await signCredential(baseInput('key-2026-2', newKey.privateKeyJwk)),
    )

    // During rotation window, both active and retired public keys are published
    const publishedDuringRotation = {
      'key-2026-1': oldKey.publicKeyJwk,
      'key-2026-2': newKey.publicKeyJwk,
    }
    expect((await verifySerializedCredential(oldToken, publishedDuringRotation)).ok).toBe(true)
    expect((await verifySerializedCredential(newToken, publishedDuringRotation)).ok).toBe(true)

    // Once old key is dropped from published set, old token is rejected as unknown-kid
    const publishedAfterExpiry = { 'key-2026-2': newKey.publicKeyJwk }
    const oldAfterDrop = await verifySerializedCredential(oldToken, publishedAfterExpiry)
    expect(oldAfterDrop.ok).toBe(false)
    expect(oldAfterDrop.reason).toBe('unknown-kid')
    expect((await verifySerializedCredential(newToken, publishedAfterExpiry)).ok).toBe(true)
  })

  it('signs from a SIGNING_PRIVATE_KEYS_JWK-shaped env map and keeps public keys free of private field d', async () => {
    const key1 = await generateKeyPairJwk()
    const key2 = await generateKeyPairJwk()

    // Public keys published via signing_keys / keys-current must never contain private scalar `d`
    expect(key1.publicKeyJwk.d).toBeUndefined()
    expect('d' in key1.publicKeyJwk).toBe(false)
    expect(key2.publicKeyJwk.d).toBeUndefined()
    expect('d' in key2.publicKeyJwk).toBe(false)
    expect(typeof key2.privateKeyJwk.d).toBe('string')

    const envMapJson = JSON.stringify({
      'key-2026-2': key2.privateKeyJwk,
    })
    vi.stubGlobal('Deno', {
      env: { get: (k: string) => (k === 'SIGNING_PRIVATE_KEYS_JWK' ? envMapJson : undefined) },
    })

    const raw = (globalThis as unknown as { Deno: { env: { get(k: string): string | undefined } } })
      .Deno.env.get('SIGNING_PRIVATE_KEYS_JWK')
    const parsed = JSON.parse(raw!) as Record<string, JsonWebKey>
    const signed = await signCredential(baseInput('key-2026-2', parsed['key-2026-2']))
    const qr = serializeEdgeCredential(signed)

    const verified = await verifySerializedCredential(qr, { 'key-2026-2': key2.publicKeyJwk })
    expect(verified.ok).toBe(true)
  })
})

describe('Edge-to-client credential interop (_shared/crypto.ts <-> src/server/crypto.ts)', () => {
  it('credential issued by Edge verifies with client verifySerializedCredentialWithKeys and fails on tamper or unknown kid', async () => {
    const { publicKeyJwk, privateKeyJwk } = await generateKeyPairJwk()
    const publishedKeys = { 'key-interop-1': publicKeyJwk }

    // 1. Edge signs credential
    const edgeSigned = await signCredential(baseInput('key-interop-1', privateKeyJwk))
    const edgeQr = serializeEdgeCredential(edgeSigned)

    // 2. Client verifies Edge QR using only the published public key
    const clientVerified = await verifySerializedCredentialWithKeys(edgeQr, publishedKeys)
    expect(clientVerified.ok).toBe(true)
    expect(clientVerified.payload?.kid).toBe('key-interop-1')
    expect(clientVerified.payload?.tid).toBe('tkt-edge-1')
    expect(clientVerified.payload?.pax).toBe(2)

    // 3. Client re-serializing a jsonb-reordered payload still verifies on both sides
    const p = edgeSigned.payload
    const reorderedPayload = {
      nonce: p.nonce,
      exp: p.exp,
      iat: p.iat,
      scope: p.scope,
      pax: p.pax,
      to: p.to,
      from: p.from,
      rid: p.rid,
      sub: p.sub,
      tid: p.tid,
      kid: p.kid,
      version: p.version,
    }
    const clientReserialized = serializeClientCredential({
      payload: reorderedPayload as unknown as SignedCredential['payload'],
      signature: edgeSigned.signature,
      algorithm: 'ECDSA-P256',
      issuedAt: p.iat,
    })
    expect((await verifySerializedCredentialWithKeys(clientReserialized, publishedKeys)).ok).toBe(true)
    expect((await verifySerializedCredential(clientReserialized, publishedKeys)).ok).toBe(true)

    // 4. Client rejects tampered signature and unknown kid
    const [payloadB64, sigB64] = edgeQr.split('.')
    const tamperedQr = `${payloadB64}.${sigB64.slice(0, -2)}${sigB64.endsWith('A') ? 'B' : 'A'}`
    expect((await verifySerializedCredentialWithKeys(tamperedQr, publishedKeys)).reason).toBe('bad-signature')

    const unknownKidRes = await verifySerializedCredentialWithKeys(edgeQr, {
      'key-other': publicKeyJwk,
    })
    expect(unknownKidRes.ok).toBe(false)
    expect(unknownKidRes.reason).toBe('unknown-kid')
  })
})
