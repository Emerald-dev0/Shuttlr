/**
 * Novac webhook receiver (plan §8.3). Public (verify_jwt=false) — authenticity
 * comes solely from the gateway signature, verified before any state change.
 * Flow: verify signature -> idempotency ledger (webhook_events) -> the one
 * settle_payment RPC. This function never credits the wallet directly.
 * In mock mode the adapter emits no webhooks, so calls fail signature
 * verification loudly (staging settlement is poll-only via dev-settle).
 */
import { ApiError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { resolveNovacAdapter } from '../_shared/novac.ts'
import { serviceClient, unwrap } from '../_shared/supabase.ts'

Deno.serve(async (req) => {
  try {
    const rawBody = await req.text()
    const signature =
      req.headers.get('x-novac-signature') ??
      req.headers.get('novac-signature') ??
      req.headers.get('x-signature')

    const service = serviceClient()
    const adapter = resolveNovacAdapter(
      {
        NOVAC_MODE: Deno.env.get('NOVAC_MODE'),
        NOVAC_BASE: Deno.env.get('NOVAC_BASE'),
        NOVAC_SECRET_KEY: Deno.env.get('NOVAC_SECRET_KEY'),
        NOVAC_WEBHOOK_SECRET: Deno.env.get('NOVAC_WEBHOOK_SECRET'),
        NOVAC_PUBLIC_KEY: Deno.env.get('NOVAC_PUBLIC_KEY'),
      },
      {
        // The webhook path never reads/writes mock settlements.
        async get() { return undefined },
        async set() { throw new Error('unreachable') },
      },
    )

    const valid = await adapter.verifyWebhookSignature(rawBody, signature)
    if (!valid) throw new ApiError('UNAUTHORIZED', 'Invalid webhook signature')

    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>
    } catch {
      throw new ApiError('INVALID', 'Webhook body must be JSON')
    }
    const reference =
      (payload.reference as string | undefined) ??
      (payload.gateway_reference as string | undefined) ??
      (payload.gatewayReference as string | undefined)
    if (!reference) throw new ApiError('INVALID', 'Webhook missing reference')

    const statusText = String(payload.status ?? payload.event ?? payload.type ?? '').toLowerCase()
    const settledStatus = statusText.includes('success') || statusText.includes('completed')
      ? 'completed'
      : statusText.includes('fail')
        ? 'failed'
        : null
    if (!settledStatus) throw new ApiError('INVALID', 'Webhook status not recognised')

    const payment = unwrap<Record<string, unknown> | null>(
      await service
        .from('payments')
        .select('id')
        .eq('gateway_reference', reference)
        .maybeSingle(),
    )
    if (!payment) throw new ApiError('NOT_FOUND', 'Unknown gateway reference')

    // Idempotency ledger: first delivery wins, retries ack as duplicates.
    const { error: insertError } = await service
      .from('webhook_events')
      .insert({ provider: 'novac', gateway_reference: reference, payload })
    if (insertError) {
      if (insertError.code === '23505') {
        return jsonResponse({ received: true, duplicate: true })
      }
      throw new ApiError('INVALID', insertError.message)
    }

    const row = unwrap<Record<string, unknown>>(
      await service.rpc('settle_payment', {
        p_payment_id: payment.id,
        p_status: settledStatus,
        p_failure_reason:
          settledStatus === 'failed'
            ? String(payload.failureReason ?? payload.failure_reason ?? 'Payment declined')
            : null,
      }),
    )
    return jsonResponse({ received: true, status: row.status })
  } catch (err) {
    return errorResponse(err)
  }
})
