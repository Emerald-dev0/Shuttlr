/*
 * Novac Payment API — adapter layer.
 *
 * Production implementation (not active in this demo build):
 *   POST {NOVAC_BASE}/v1/collections/initiate  → { reference, authorizationUrl, accessCode }
 *   webhook  POST /api/webhooks/novac          → signature-verified, flips the intent to completed
 *   GET      {NOVAC_BASE}/v1/transactions/verify/{reference}
 *
 * Contract that the rest of the app relies on (and that this mock honours):
 *   1. initiateTopup NEVER credits the wallet.
 *   2. The wallet is credited by the server only after a trusted confirmation
 *      (webhook / verify) transitions the intent to `completed`.
 *   3. The browser never sees or stores Novac secret keys.
 *
 * The mock adapter below reproduces the two real outcomes Novac emits —
 * `payment.successful` and `payment.failed` — plus a still-pending state,
 * and marks the difference clearly in the UI it drives. Nothing here talks
 * to Novac; nothing here will unlock tickets except a server-side
 * transition to `completed`.
 */

import type { PaymentIntent } from '@/types'

export type NovacEvent =
  | { type: 'payment.successful'; reference: string; amount: number; settledAt: number }
  | { type: 'payment.failed'; reference: string; reason: string }
  | { type: 'payment.pending'; reference: string }

export interface PaymentGateway {
  readonly name: 'novac' | 'novac-mock'
  /** Ask the provider to start a collection. Returns the intent to show. */
  initiate(amount: number, purpose: 'wallet-topup'): Promise<PaymentIntent>
}

export interface ConfirmResult {
  status: 'pending' | 'completed' | 'failed'
  failureReason?: string
}

/**
 * In-memory settlement behaviour for the demo gateway.
 * A real gateway settles out of band; the mock settles when the demo
 * checkout page calls `settleMockPayment`, then `verifyMockPayment`
 * reports the transition exactly like Novac's verify endpoint.
 */

const pendingSettlements = new Map<string, { outcome: 'success' | 'failed'; at: number }>()

/** Demo-only: the mock checkout page calls this after the payer "completes" on the hosted page. */
export function settleMockPayment(reference: string, outcome: 'success' | 'failed'): void {
  pendingSettlements.set(reference, { outcome, at: Date.now() })
}

/** Clear in-memory mock settlements when resetting demo/test server state. */
export function clearMockSettlements(): void {
  pendingSettlements.clear()
}

/** May be re-polled; mirrors /v1/transactions/verify/{reference}. */
export function checkMockSettlement(reference: string): ConfirmResult {
  const record = pendingSettlements.get(reference)
  if (!record) return { status: 'pending' }
  const ageMs = Date.now() - record.at
  // Settlement is applied after a short bank-like delay so the pending UI is real.
  if (ageMs < 1200) return { status: 'pending' }
  if (record.outcome === 'success') return { status: 'completed' }
  return { status: 'failed', failureReason: 'The bank declined this payment (demo)' }
}

export const NOVAC_DEMO_MERCHANT = 'Shuttlr Transport · OAU (demo merchant)'
export const NOVAC_CHECKOUT_URL = 'novac.example.com/checkout' // display only, never navigated to in mock mode

/**
 * Returns true only when `authorizationUrl` points to a real external HTTPS
 * hosted checkout page (not the display-only `novac.example.com` mock URL
 * emitted when `NOVAC_MODE=mock`).
 */
export function isExternalHostedCheckoutUrl(
  authorizationUrl?: string | null,
  gatewayReference?: string | null,
): boolean {
  if (!authorizationUrl) return false
  if (gatewayReference && gatewayReference.startsWith('mock_')) return false
  try {
    const parsed = new URL(authorizationUrl)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    if (host === 'novac.example.com' || host.endsWith('.example.com')) return false
    return true
  } catch {
    return false
  }
}
