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
 *  - RealNovacAdapter: implemented against the HANDOVER §4 contract;
 *    unverified against the live gateway until sandbox credentials land.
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

/**
 * Real Novac adapter, implemented against the HANDOVER §4 contract:
 *   POST {base}/v1/collections/initiate {amount, purpose}
 *     -> {reference, authorizationUrl, accessCode}
 *   GET  {base}/v1/transactions/verify/{reference}
 *     -> {status: 'pending'|'completed'|'failed', failureReason?}
 * Auth: Bearer secret key. Webhook: HMAC-SHA256(webhookSecret, rawBody)
 * compared against the signature header (hex or base64, optional
 * `sha256=` prefix). UNVERIFIED against the live gateway until sandbox
 * credentials land — field-name tolerance is deliberate (accepts
 * reference/gatewayReference and authorizationUrl/authorization_url).
 */
export class RealNovacAdapter implements NovacAdapter {
  readonly name = 'novac' as const

  constructor(private readonly env: RealNovacEnv) {}

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.env.secretKey}`,
      'Content-Type': 'application/json',
    }
  }

  async initiate(amountNaira: number, purpose: 'wallet-topup'): Promise<InitiateResult> {
    const res = await fetch(`${this.env.base.replace(/\/$/, '')}/v1/collections/initiate`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ amount: amountNaira, purpose }),
    })
    if (!res.ok) throw new ApiError('INVALID', `Novac initiate failed (${res.status})`)
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    const gatewayReference = String(data.reference ?? data.gatewayReference ?? '')
    const authorizationUrl = String(data.authorizationUrl ?? data.authorization_url ?? '')
    if (!gatewayReference || !authorizationUrl) {
      throw new ApiError('INVALID', 'Novac initiate returned an unexpected response')
    }
    return { gatewayReference, authorizationUrl }
  }

  async verify(gatewayReference: string): Promise<ConfirmResult> {
    const res = await fetch(
      `${this.env.base.replace(/\/$/, '')}/v1/transactions/verify/${encodeURIComponent(gatewayReference)}`,
      { method: 'GET', headers: this.headers() },
    )
    if (!res.ok) throw new ApiError('INVALID', `Novac verify failed (${res.status})`)
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    const status = String(data.status ?? '').toLowerCase()
    if (status === 'completed' || status === 'success' || status === 'successful') {
      return { status: 'completed' }
    }
    if (status === 'failed' || status === 'failure') {
      return {
        status: 'failed',
        failureReason: String(data.failureReason ?? data.failure_reason ?? 'Payment declined'),
      }
    }
    return { status: 'pending' }
  }

  async verifyWebhookSignature(rawBody: string, signature: string | null): Promise<boolean> {
    if (!signature) return false
    const expected = await hmacSha256Hex(this.env.webhookSecret, rawBody)
    const provided = signature.trim().replace(/^sha256=/i, '')
    const providedHex = tryDecodeHexOrBase64(provided)
    return providedHex !== null && timingSafeEqualHex(providedHex, expected)
  }
}

async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function tryDecodeHexOrBase64(value: string): string | null {
  if (/^[0-9a-fA-F]{64}$/.test(value)) return value.toLowerCase()
  try {
    const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    )
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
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
