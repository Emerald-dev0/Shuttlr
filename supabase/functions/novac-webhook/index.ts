/**
 * Novac webhook receiver (plan §8.3). Public (verify_jwt=false) — authenticity
 * comes solely from the gateway signature, verified before any state change.
 * Server-to-server endpoint (no browser CORS needed).
 *
 * Flow (via `_shared/novac.ts: processNovacWebhook`):
 *   verify signature -> allowlisted status map -> duplicate check in webhook_events
 *   -> settle_payment RPC (DB conditional UPDATE guarantees exactly-once)
 *   -> record webhook_events ONLY after settlement succeeds (so transient DB
 *      errors allow provider retries to still settle).
 */
import { ApiError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { processNovacWebhook, resolveNovacAdapter } from '../_shared/novac.ts'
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

    const result = await processNovacWebhook(rawBody, signature, {
      adapter,
      async findPaymentByGatewayRef(reference) {
        return unwrap<{ id: string } | null>(
          await service
            .from('payments')
            .select('id')
            .eq('gateway_reference', reference)
            .maybeSingle(),
        )
      },
      async hasProcessedWebhookEvent(provider, reference) {
        const existing = unwrap<{ gateway_reference: string } | null>(
          await service
            .from('webhook_events')
            .select('gateway_reference')
            .eq('provider', provider)
            .eq('gateway_reference', reference)
            .maybeSingle(),
        )
        return existing !== null
      },
      async settlePayment(paymentId, status, failureReason) {
        return unwrap<{ status: string }>(
          await service.rpc('settle_payment', {
            p_payment_id: paymentId,
            p_status: status,
            p_failure_reason: failureReason,
          }),
        )
      },
      async recordWebhookEvent(provider, reference, payload) {
        const { error } = await service
          .from('webhook_events')
          .insert({ provider, gateway_reference: reference, payload })
        // Ignore 23505 (concurrent delivery already settled and recorded).
        if (error && error.code !== '23505') {
          throw new ApiError('INVALID', error.message)
        }
      },
    })

    return jsonResponse(result)
  } catch (err) {
    return errorResponse(err)
  }
})
