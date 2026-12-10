/**
 * Online QR verification (plan §8.6). Approved-driver JWT required.
 * Verifies the signature Edge-side, then delegates the atomic state
 * machine to redeem_ticket. Outcomes stay in-body (HTTP 200) — the driver
 * UI branches on outcome strings, and already-used is a business result.
 */
import { ApiError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { verifySerializedCredential } from '../_shared/crypto.ts'
import { serviceClient, unwrap } from '../_shared/supabase.ts'
import {
  callerDriver,
  loadPublicKeys,
  outcomeMessage,
  type RedeemOutcome,
} from '../_shared/scan.ts'

Deno.serve(async (req) => {
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as Record<string, unknown>
    const qr = body.qr
    if (typeof qr !== 'string' || !qr) throw new ApiError('INVALID', 'Missing qr')

    const driver = await callerDriver(req)
    const keys = await loadPublicKeys()
    const result = await verifySerializedCredential(qr, keys)

    // Malformed / bad signature / unknown kid: invalid, no state touched.
    // Expired-but-authentic credentials fall through to the RPC, which
    // runs the state machine (used tickets still report already-used).
    if (!result.ok && result.reason !== 'expired') {
      return jsonResponse({
        outcome: 'invalid',
        message: 'This QR is not a valid Shuttlr credential',
      })
    }
    const payload = result.payload!
    const outcome = unwrap<RedeemOutcome>(
      await serviceClient().rpc('redeem_ticket', {
        p_driver_id: driver.driverId,
        p_ticket_id: payload.tid,
        p_at: new Date().toISOString(),
        p_offline: false,
        p_client_scan_id: null,
        p_passengers: payload.pax,
      }),
    )
    return jsonResponse({
      outcome: outcome.outcome,
      message: outcomeMessage(outcome),
      ...(outcome.passengers !== undefined ? { passengers: outcome.passengers } : {}),
      ...(outcome.ticket_id ? { ticketId: outcome.ticket_id } : {}),
    })
  } catch (err) {
    return errorResponse(err)
  }
})
