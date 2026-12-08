import '@/test/storage'
import { describe, expect, it } from 'vitest'
import {
  issueCredential,
  serializeCredential,
  verifyCredential,
} from './crypto'

describe('ticket credentials', () => {
  it('issues a credential that verifies round-trip', async () => {
    const credential = await issueCredential({
      tid: 'tkt-test-1',
      sub: 'rider-adaeze',
      rid: 'route-mg-cc',
      from: 'Main Gate',
      to: 'Campus Core',
      pax: 2,
      scope: 'online',
      ttlMs: 60_000,
    })
    const serialized = serializeCredential(credential)
    const result = await verifyCredential(serialized)
    expect(result.ok).toBe(true)
    expect(result.payload?.tid).toBe('tkt-test-1')
    expect(result.payload?.pax).toBe(2)
  })

  it('rejects a tampered payload', async () => {
    const credential = await issueCredential({
      tid: 'tkt-test-2',
      sub: 'rider-adaeze',
      rid: 'route-mg-cc',
      from: 'Main Gate',
      to: 'Campus Core',
      pax: 1,
      scope: 'online',
      ttlMs: 60_000,
    })
    const serialized = serializeCredential(credential)
    const [payloadB64, signature] = serialized.split('.')
    // flip a byte in the payload segment
    const tampered = `${payloadB64.slice(0, -2)}${payloadB64.endsWith('A') ? 'B' : 'A'}.${signature}`
    const result = await verifyCredential(tampered)
    expect(result.ok).toBe(false)
    expect(['bad-signature', 'malformed']).toContain(result.reason)
  })

  it('rejects a tampered signature', async () => {
    const credential = await issueCredential({
      tid: 'tkt-test-3',
      sub: 'rider-adaeze',
      rid: 'route-mg-cc',
      from: 'Main Gate',
      to: 'Campus Core',
      pax: 1,
      scope: 'online',
      ttlMs: 60_000,
    })
    const serialized = serializeCredential(credential)
    const [payload, signature] = serialized.split('.')
    const flipped = signature.slice(0, -2) + (signature.endsWith('A') ? 'B' : 'A')
    const result = await verifyCredential(`${payload}.${flipped}`)
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('bad-signature')
  })

  it('flags an expired credential', async () => {
    const credential = await issueCredential({
      tid: 'tkt-test-4',
      sub: 'rider-adaeze',
      rid: 'route-mg-cc',
      from: 'Main Gate',
      to: 'Campus Core',
      pax: 1,
      scope: 'online',
      ttlMs: -1_000, // already expired
    })
    const result = await verifyCredential(serializeCredential(credential))
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('expired')
  })

  it('rejects malformed input', async () => {
    expect((await verifyCredential('not-a-qr')).reason).toBe('malformed')
    expect((await verifyCredential('a.b.c')).reason).toBe('malformed')
  })
})
