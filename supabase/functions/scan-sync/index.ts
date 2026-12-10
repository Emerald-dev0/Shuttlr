/**
 * Offline scan reconciliation (plan §8.6). Approved-driver JWT required.
 * Per scan: signature is re-verified server-side (an "expired" verdict only
 * means the credential's exp is past *now* — syncs arrive late, so the
 * client scan time `at` is sanity-checked against [iat, exp] and a 5-minute
 * future bound instead), then redeem_ticket runs in its own transaction.
 * Idempotent per (driver_id, client_scan_id): replays return the recorded
 * outcome. Duplicates flag for review; nothing is silently dropped.
 */
import { ApiError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { verifySerializedCredential, type TicketCredentialV2 } from '../_shared/crypto.ts'
import { serviceClient, unwrap } from '../_shared/supabase.ts'
import {
  callerDriver,
  insertFlagged,
  loadPublicKeys,
  type RedeemOutcome,
} from '../_shared/scan.ts'

interface SyncScan {
  clientScanId: string
  qr: string
  at: number
}

function parseScans(body: Record<string, unknown>): SyncScan[] {
  const scans = body.scans
  if (!Array.isArray(scans)) throw new ApiError('INVALID', 'scans array required')
  return scans.map((raw, i) => {
    const s = raw as Record<string, unknown>
    const clientScanId = s.clientScanId ?? s.id
    if (typeof clientScanId !== 'string' || !clientScanId) {
      throw new ApiError('INVALID', `scans[${i}] missing id/clientScanId`)
    }
    if (typeof s.qr !== 'string' || !s.qr) {
      throw new ApiError('INVALID', `scans[${i}] missing qr`)
    }
    if (typeof s.at !== 'number' || !Number.isFinite(s.at)) {
      throw new ApiError('INVALID', `scans[${i}] missing numeric at`)
    }
    return { clientScanId, qr: s.qr, at: s.at }
  })
}

Deno.serve(async (req) => {
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as Record<string, unknown>
    const driver = await callerDriver(req)
    const scans = parseScans(body)
    const keys = await loadPublicKeys()
    const service = serviceClient()
    const now = Date.now()

    let synced = 0
    let duplicates = 0
    const results: Array<{ clientScanId: string; id: string; outcome: string }> = []

    for (const scan of scans) {
      const verified = await verifySerializedCredential(scan.qr, keys)
      // Signature-invalid (incl. malformed / unknown kid): invalid, nothing recorded.
      if (!verified.ok && verified.reason !== 'expired') {
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: 'invalid' })
        continue
      }
      const payload = verified.payload as TicketCredentialV2

      // Sanity: client scan time inside the credential window, not future-dated.
      const inWindow = scan.at >= payload.iat && scan.at <= payload.exp
      const notFuture = scan.at <= now + 5 * 60_000
      if (!inWindow || !notFuture) {
        const ticket = unwrap<Record<string, unknown> | null>(
          await service.from('tickets').select('id').eq('id', payload.tid).maybeSingle(),
        )
        const { error } = await service.from('scans').insert({
          driver_id: driver.driverId,
          ticket_id: ticket ? payload.tid : null,
          at: new Date(scan.at).toISOString(),
          result: 'invalid',
          passengers: payload.pax,
          offline: true,
          client_scan_id: scan.clientScanId,
        })
        if (error && error.code !== '23505') throw new ApiError('INVALID', error.message)
        if (!error) {
          await insertFlagged({
            ticketId: ticket ? payload.tid : null,
            ticketRefId: payload.tid,
            issue: 'offline-reconciliation',
            busLabel: driver.busLabel,
            driverName: driver.driverName,
          })
        }
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: 'invalid' })
        continue
      }

      const outcome = unwrap<RedeemOutcome>(
        await service.rpc('redeem_ticket', {
          p_driver_id: driver.driverId,
          p_ticket_id: payload.tid,
          p_at: new Date(scan.at).toISOString(),
          p_offline: true,
          p_client_scan_id: scan.clientScanId,
          p_passengers: payload.pax,
        }),
      )
      if (outcome.outcome === 'accepted') {
        synced += 1
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: 'verified' })
      } else if (outcome.outcome === 'already-used') {
        duplicates += 1
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: 'already-used' })
      } else {
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: outcome.outcome })
      }
    }

    return jsonResponse({ synced, duplicates, results })
  } catch (err) {
    return errorResponse(err)
  }
})
