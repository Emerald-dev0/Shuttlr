/**
 * Novac payment adapter for Edge Functions (plan §8.3).
 *
 * Boundary contract mirrors src/services/novac.ts (the demo gateway):
 * initiate NEVER credits anything; the wallet is credited only by the
 * settle_payment RPC after a trusted verification (adapter verify() or a
 * signature-checked webhook). Secrets live in Edge env, never in code.
 *
 * Two implementations:
 *  - MockNovacAdapter: demo settlement behaviour, persisted through a
 *    caller-supplied store (dev_novac_settlements table) because Edge
 *    instances are ephemeral — an in-memory map would lose settlements.
 *  - RealNovacAdapter: stub until Novac sandbox credentials + docs land
 *    (Phase 11). Fails loudly rather than pretending to collect.
 */

import { ApiError } from './errors.ts'

export interface ConfirmResult {
  status: 'pending' | 'completed' | 'failed'
  failureReason?: string
}

export interface InitiateResult {
  gatewayReference: string
  authorizationUrl: string
}

export interface NovacAdapter {
  readonly name: 'novac' | 'novac-mock'
  /** Ask the provider to start a collection. Never credits the wallet. */
  initiate(amountNaira: number, purpose: 'wallet-topup'): Promise<InitiateResult>
  /** Trusted server-side status check (mirrors Novac's verify endpoint). */
  verify(gatewayReference: string): Promise<ConfirmResult>
  /** Constant-time-ish signature check over the raw webhook body. */
  verifyWebhookSignature(rawBody: string, signature: string | null): Promise<boolean>
}

export interface MockSettlement {
  outcome: 'success' | 'failed'
  settledAt: number
}

/** Durable home for mock settlements (dev_novac_settlements via RPC/service role). */
export interface MockSettlementStore {
  get(gatewayReference: string): Promise<MockSettlement | undefined>
  set(gatewayReference: string, outcome: 'success' | 'failed', settledAt: number): Promise<void>
}

export class MockNovacAdapter implements NovacAdapter {
  readonly name = 'novac-mock' as const

  constructor(
    private readonly store: MockSettlementStore,
    private readonly opts: { delayMs?: number; now?: () => number } = {},
  ) {}

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  async initiate(_amountNaira: number, _purpose: 'wallet-topup'): Promise<InitiateResult> {
    const gatewayReference = `mock_${crypto.randomUUID()}`
    return {
      gatewayReference,
      // Display/staging only — the mock checkout drives dev-settle directly.
      authorizationUrl: `https://novac.example.com/checkout?reference=${gatewayReference}`,
    }
  }

  async verify(gatewayReference: string): Promise<ConfirmResult> {
    const settlement = await this.store.get(gatewayReference)
    if (!settlement) return { status: 'pending' }
    // Short bank-like delay so the pending UI behaves like the demo's.
    if (this.now() - settlement.settledAt < (this.opts.delayMs ?? 1200)) {
      return { status: 'pending' }
    }
    return settlement.outcome === 'success'
      ? { status: 'completed' }
      : { status: 'failed', failureReason: 'The bank declined this payment (demo)' }
  }

  /** Demo-only: the mock checkout page (staging) settles through here. */
  async settle(gatewayReference: string, outcome: 'success' | 'failed'): Promise<void> {
    await this.store.set(gatewayReference, outcome, this.now())
  }

  async verifyWebhookSignature(_rawBody: string, _signature: string | null): Promise<boolean> {
    // The mock gateway emits no webhooks; staging settlement is poll-only.
    return false
  }
}

export interface RealNovacEnv {
  base: string
  secretKey: string
  webhookSecret: string
  publicKey?: string
}

export class RealNovacAdapter implements NovacAdapter {
  readonly name = 'novac' as const

  constructor(private readonly env: RealNovacEnv) {}

  async initiate(_amountNaira: number, _purpose: 'wallet-topup'): Promise<InitiateResult> {
    void this.env
    throw new ApiError('INVALID', 'Payments not configured')
  }

  async verify(_gatewayReference: string): Promise<ConfirmResult> {
    void this.env
    throw new ApiError('INVALID', 'Payments not configured')
  }

  async verifyWebhookSignature(_rawBody: string, _signature: string | null): Promise<boolean> {
    // Signature scheme is confirmed against Novac docs at Phase 11; until
    // then the webhook endpoint must fail loudly, never guess-accept.
    throw new ApiError('INVALID', 'Novac webhook not configured')
  }
}

/**
 * Build the adapter for this deployment from env. Fails fast (boot error)
 * when NOVAC_MODE=real is selected without the required secrets.
 */
export function resolveNovacAdapter(
  env: { NOVAC_MODE?: string; NOVAC_BASE?: string; NOVAC_SECRET_KEY?: string; NOVAC_WEBHOOK_SECRET?: string; NOVAC_PUBLIC_KEY?: string },
  mockStore: MockSettlementStore,
): NovacAdapter {
  const mode = env.NOVAC_MODE ?? 'mock'
  if (mode === 'mock') return new MockNovacAdapter(mockStore)
  if (mode === 'real') {
    if (!env.NOVAC_BASE || !env.NOVAC_SECRET_KEY || !env.NOVAC_WEBHOOK_SECRET) {
      throw new ApiError('INVALID', 'NOVAC_MODE=real requires NOVAC_BASE, NOVAC_SECRET_KEY and NOVAC_WEBHOOK_SECRET')
    }
    return new RealNovacAdapter({
      base: env.NOVAC_BASE,
      secretKey: env.NOVAC_SECRET_KEY,
      webhookSecret: env.NOVAC_WEBHOOK_SECRET,
      publicKey: env.NOVAC_PUBLIC_KEY,
    })
  }
  throw new ApiError('INVALID', `Unknown NOVAC_MODE: ${mode}`)
}
