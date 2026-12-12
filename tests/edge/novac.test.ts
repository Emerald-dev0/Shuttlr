/**
 * Unit tests for `supabase/functions/_shared/novac.ts`.
 *
 * NOTE: `RealNovacAdapter` HTTP paths, field names, currency unit (integer naira),
 * and webhook HMAC scheme are UNVERIFIED against the live Novac gateway until
 * sandbox docs and credentials arrive (BACKEND_PLAN §8.3, §16, docs/RUNBOOK.md).
 * All HTTP tests below use a stubbed `fetch` (zero network calls).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MockNovacAdapter,
  RealNovacAdapter,
  mapNovacWebhookStatus,
  processNovacWebhook,
  resolveNovacAdapter,
  validateTopUpInput,
  type MockSettlement,
  type MockSettlementStore,
} from '../../supabase/functions/_shared/novac.ts'

function createMemorySettlementStore(): MockSettlementStore {
  const map = new Map<string, MockSettlement>()
  return {
    async get(ref) {
      return map.get(ref)
    },
    async set(ref, outcome, settledAt) {
      map.set(ref, { outcome, settledAt })
    },
  }
}

async function computeHmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('supabase/functions/_shared/novac.ts — MockNovacAdapter', () => {
  it('initiates without settling, respects delayMs, and resolves success/failed deterministically', async () => {
    let clock = 10_000
    const store = createMemorySettlementStore()
    const adapter = new MockNovacAdapter(store, { delayMs: 1200, now: () => clock })

    const started = await adapter.initiate(1000, 'wallet-topup')
    expect(started.gatewayReference).toMatch(/^mock_/)
    expect(started.authorizationUrl).toContain(started.gatewayReference)
    expect(await adapter.verify(started.gatewayReference)).toEqual({ status: 'pending' })

    // Settle success: still pending before 1200ms, completed at >= 1200ms
    await adapter.settle(started.gatewayReference, 'success')
    clock += 1199
    expect(await adapter.verify(started.gatewayReference)).toEqual({ status: 'pending' })
    clock += 1
    expect(await adapter.verify(started.gatewayReference)).toEqual({ status: 'completed' })

    // Failed settlement returns failureReason after delay
    const failedIntent = await adapter.initiate(500, 'wallet-topup')
    await adapter.settle(failedIntent.gatewayReference, 'failed')
    clock += 1200
    const failedRes = await adapter.verify(failedIntent.gatewayReference)
    expect(failedRes.status).toBe('failed')
    expect(failedRes.failureReason).toBeTruthy()

    // Mock adapter never accepts webhook signatures
    expect(await adapter.verifyWebhookSignature('{"status":"completed"}', 'any')).toBe(false)
  })
})

describe('supabase/functions/_shared/novac.ts — resolveNovacAdapter', () => {
  it('defaults to mock mode when NOVAC_MODE is unset or mock', () => {
    const store = createMemorySettlementStore()
    expect(resolveNovacAdapter({}, store).name).toBe('novac-mock')
    expect(resolveNovacAdapter({ NOVAC_MODE: 'mock' }, store).name).toBe('novac-mock')
  })

  it('fails fast with ApiError(INVALID) when NOVAC_MODE=real is missing required secrets', () => {
    const store = createMemorySettlementStore()
    expect(() => resolveNovacAdapter({ NOVAC_MODE: 'real' }, store)).toThrow(/NOVAC_BASE/)
    expect(() =>
      resolveNovacAdapter({ NOVAC_MODE: 'real', NOVAC_BASE: 'https://novac.test' }, store),
    ).toThrow(/NOVAC_SECRET_KEY/)
    expect(() =>
      resolveNovacAdapter(
        { NOVAC_MODE: 'real', NOVAC_BASE: 'https://novac.test', NOVAC_SECRET_KEY: 'sk_test' },
        store,
      ),
    ).toThrow(/NOVAC_WEBHOOK_SECRET/)
  })

  it('returns RealNovacAdapter when real secrets are supplied and rejects unknown modes', () => {
    const store = createMemorySettlementStore()
    const real = resolveNovacAdapter(
      {
        NOVAC_MODE: 'real',
        NOVAC_BASE: 'https://novac.test',
        NOVAC_SECRET_KEY: 'sk_test',
        NOVAC_WEBHOOK_SECRET: 'whsec_test',
      },
      store,
    )
    expect(real).toBeInstanceOf(RealNovacAdapter)
    expect(real.name).toBe('novac')

    expect(() => resolveNovacAdapter({ NOVAC_MODE: 'sandbox' }, store)).toThrow(/Unknown NOVAC_MODE/)
  })
})

describe('supabase/functions/_shared/novac.ts — RealNovacAdapter HMAC & request shaping (unverified live contract)', () => {
  const adapter = new RealNovacAdapter({
    base: 'https://novac.test/',
    secretKey: 'sk_synthetic_test',
    webhookSecret: 'whsec_synthetic_test',
  })

  it('verifies valid hex, sha256-prefixed, and base64 webhook HMAC signatures and rejects invalid ones', async () => {
    // Note: _shared/novac.ts:194-199 uses constant-time XOR comparison (`timingSafeEqualHex`).
    const rawBody = JSON.stringify({ reference: 'TOP-00001', status: 'completed', amount: 500 })
    const validHex = await computeHmacHex('whsec_synthetic_test', rawBody)
    const validB64 = Buffer.from(validHex, 'hex').toString('base64')
    const wrongSecretHex = await computeHmacHex('whsec_wrong_secret', rawBody)

    expect(await adapter.verifyWebhookSignature(rawBody, validHex)).toBe(true)
    expect(await adapter.verifyWebhookSignature(rawBody, `sha256=${validHex}`)).toBe(true)
    expect(await adapter.verifyWebhookSignature(rawBody, validB64)).toBe(true)

    expect(await adapter.verifyWebhookSignature(rawBody, wrongSecretHex)).toBe(false)
    expect(await adapter.verifyWebhookSignature(`${rawBody} `, validHex)).toBe(false) // tampered body
    expect(await adapter.verifyWebhookSignature(rawBody, null)).toBe(false)
    expect(await adapter.verifyWebhookSignature(rawBody, '')).toBe(false)
    expect(await adapter.verifyWebhookSignature(rawBody, 'not-valid-sig!')).toBe(false)
  })

  it('shapes initiate requests with integer naira (no kobo conversion) and parses response fields', async () => {
    // Integer naira in -> integer naira out (consistent with BACKEND_PLAN §6.2 & §17 #4;
    // real Novac unit remains unverified until sandbox documentation arrives).
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          reference: 'nvc_ref_123',
          authorizationUrl: 'https://checkout.novac.test/pay/nvc_ref_123',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await adapter.initiate(1500, 'wallet-topup')
    expect(result).toEqual({
      gatewayReference: 'nvc_ref_123',
      authorizationUrl: 'https://checkout.novac.test/pay/nvc_ref_123',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://novac.test/v1/collections/initiate')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk_synthetic_test')
    expect(JSON.parse(String(init.body))).toEqual({ amount: 1500, purpose: 'wallet-topup' })
  })

  it('maps verify responses (completed/failed/pending) and throws on non-2xx responses', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'successful' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'failed', failure_reason: 'Insufficient funds' }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'processing' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('gateway error', { status: 502 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await adapter.verify('ref/1')).toEqual({ status: 'completed' })
    expect(await adapter.verify('ref/2')).toEqual({
      status: 'failed',
      failureReason: 'Insufficient funds',
    })
    expect(await adapter.verify('ref/3')).toEqual({ status: 'pending' })
    await expect(adapter.verify('ref/4')).rejects.toThrow(/Novac verify failed \(502\)/)

    const [firstUrl] = fetchMock.mock.calls[0] as unknown as [string]
    expect(firstUrl).toBe('https://novac.test/v1/transactions/verify/ref%2F1')
  })
})

describe('supabase/functions/_shared/novac.ts — top-up validation & webhook processing', () => {
  it('validateTopUpInput enforces integer naira 100..500000 and NGN currency before gateway call', () => {
    expect(validateTopUpInput(100)).toBe(100)
    expect(validateTopUpInput(500_000, 'NGN')).toBe(500_000)
    expect(validateTopUpInput(1000, 'ngn')).toBe(1000)

    expect(() => validateTopUpInput(99)).toThrow(/Minimum top-up/)
    expect(() => validateTopUpInput(500_001)).toThrow(/Maximum top-up/)
    expect(() => validateTopUpInput(150.5)).toThrow(/integer/)
    expect(() => validateTopUpInput(Number.NaN)).toThrow(/integer/)
    expect(() => validateTopUpInput('500')).toThrow(/integer/)
    expect(() => validateTopUpInput(500, 'USD')).toThrow(/Unsupported currency/)
  })

  it('mapNovacWebhookStatus uses an exact allowlist (unsuccessful never settles as completed)', () => {
    expect(mapNovacWebhookStatus({ status: 'completed' })).toBe('completed')
    expect(mapNovacWebhookStatus({ event: 'payment.successful' })).toBe('completed')
    expect(mapNovacWebhookStatus({ status: 'unsuccessful' })).toBe('failed')
    expect(mapNovacWebhookStatus({ event: 'payment.failed' })).toBe('failed')
    expect(mapNovacWebhookStatus({ status: 'pending' })).toBeNull()
    expect(mapNovacWebhookStatus({ status: 'unknown_state' })).toBeNull()
  })

  it('processNovacWebhook enforces signature first, retries after transient settle failure, and deduplicates processed events', async () => {
    const adapter = new RealNovacAdapter({
      base: 'https://novac.test',
      secretKey: 'sk_test',
      webhookSecret: 'whsec_test',
    })
    const processed = new Set<string>()
    const settleCalls: Array<{ id: string; status: string }> = []
    let failNextSettle = true

    const makeDeps = () => ({
      adapter,
      findPaymentByGatewayRef: vi.fn(async (ref: string) =>
        ref === 'nvc_1' ? { id: 'pay-1' } : null,
      ),
      hasProcessedWebhookEvent: vi.fn(async (_p: string, ref: string) => processed.has(ref)),
      settlePayment: vi.fn(async (id: string, status: 'completed' | 'failed') => {
        if (failNextSettle) {
          failNextSettle = false
          throw new Error('transient db outage')
        }
        settleCalls.push({ id, status })
        return { status }
      }),
      recordWebhookEvent: vi.fn(async (_p: string, ref: string) => {
        processed.add(ref)
      }),
    })

    // 1. Bad signature rejected before any DB call
    const badDeps = makeDeps()
    await expect(
      processNovacWebhook('{"reference":"nvc_1","status":"completed"}', 'bad-sig', badDeps),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(badDeps.findPaymentByGatewayRef).not.toHaveBeenCalled()
    expect(badDeps.settlePayment).not.toHaveBeenCalled()

    // 2. Unsuccessful payload settles as failed, never completed
    const unsucBody = JSON.stringify({ reference: 'nvc_1', status: 'unsuccessful' })
    const unsucSig = await computeHmacHex('whsec_test', unsucBody)
    failNextSettle = false
    const unsucDeps = makeDeps()
    const unsucRes = await processNovacWebhook(unsucBody, unsucSig, unsucDeps)
    expect(unsucRes).toEqual({ received: true, status: 'failed' })
    expect(settleCalls[0]).toEqual({ id: 'pay-1', status: 'failed' })
    processed.clear()
    settleCalls.length = 0

    // 3. Unknown status rejected without settling
    const unkBody = JSON.stringify({ reference: 'nvc_1', status: 'weird_event' })
    const unkSig = await computeHmacHex('whsec_test', unkBody)
    await expect(processNovacWebhook(unkBody, unkSig, makeDeps())).rejects.toMatchObject({
      code: 'INVALID',
    })

    // 4. Transient DB error during settlePayment does NOT record webhook_events; retry credits
    const okBody = JSON.stringify({ reference: 'nvc_1', status: 'payment.successful' })
    const okSig = await computeHmacHex('whsec_test', okBody)
    failNextSettle = true
    const firstDeps = makeDeps()
    await expect(processNovacWebhook(okBody, okSig, firstDeps)).rejects.toThrow(/transient db outage/)
    expect(firstDeps.recordWebhookEvent).not.toHaveBeenCalled()
    expect(processed.has('nvc_1')).toBe(false)

    // Provider retry succeeds and records event
    const retryDeps = makeDeps()
    const retryRes = await processNovacWebhook(okBody, okSig, retryDeps)
    expect(retryRes).toEqual({ received: true, status: 'completed' })
    expect(settleCalls).toEqual([{ id: 'pay-1', status: 'completed' }])
    expect(processed.has('nvc_1')).toBe(true)

    // 5. Duplicate delivery acks 200 without re-calling settlePayment
    const dupDeps = makeDeps()
    const dupRes = await processNovacWebhook(okBody, okSig, dupDeps)
    expect(dupRes).toEqual({ received: true, duplicate: true })
    expect(dupDeps.settlePayment).not.toHaveBeenCalled()
  })
})
