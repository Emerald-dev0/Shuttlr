/**
 * Online QR verification (plan §8.6). Approved, active (non-frozen) driver JWT required.
 * Verifies the signature Edge-side, checks stored ticket state/nonce/expiry to block
 * stale refreshed screenshots, then delegates atomic redemption to redeem_ticket.
 * Outcomes stay in-body (HTTP 200).
 */
import {
  ApiError,
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
} from '../_shared/errors.ts'
import { verifySerializedCredential } from '../_shared/crypto.ts'
import { serviceClient, unwrap } from '../_shared/supabase.ts'
import {
  callerDriver,
  evaluateOnlineScan,
  loadPublicKeys,
  outcomeMessage,
  type RedeemOutcome,
  type StoredTicketSnapshot,
} from '../_shared/scan.ts'

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as Record<string, unknown>
    const qr = body.qr
    if (typeof qr !== 'string' || !qr) throw new ApiError('INVALID', 'Missing qr')

    const driver = await callerDriver(req)
    const keys = await loadPublicKeys()
    const result = await verifySerializedCredential(qr, keys)

    const service = serviceClient()
    let storedTicket: StoredTicketSnapshot | null = null
    if (result.payload?.tid) {
      storedTicket = unwrap<StoredTicketSnapshot | null>(
        await service
          .from('tickets')
          .select('id, state, expires_at, credential_payload')
          .eq('id', result.payload.tid)
          .maybeSingle(),
      )
    }

    const decision = evaluateOnlineScan(result, storedTicket)
    if (decision.action === 'return') {
      return jsonResponse(decision.response, 200, req)
    }

    const payload = decision.payload
    const outcome = unwrap<RedeemOutcome>(
      await service.rpc('redeem_ticket', {
        p_driver_id: driver.driverId,
        p_ticket_id: payload.tid,
        p_at: new Date().toISOString(),
        p_offline: false,
        p_client_scan_id: null,
        p_passengers: payload.pax,
      }),
    )
    return jsonResponse(
      {
        outcome: outcome.outcome,
        message: outcomeMessage(outcome),
        ...(outcome.passengers !== undefined ? { passengers: outcome.passengers } : {}),
        ...(outcome.ticket_id ? { ticketId: outcome.ticket_id } : {}),
      },
      200,
      req,
    )
  } catch (err) {
    return errorResponse(err, req)
  }
})
