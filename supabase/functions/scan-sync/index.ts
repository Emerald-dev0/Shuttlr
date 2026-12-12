/**
 * Offline scan reconciliation (plan §8.6). Approved, active driver JWT required.
 * Enforces `scope === 'offline'` (plan §2.2 #10), batch size cap (`MAX_SYNC_BATCH_SIZE`),
 * safe timestamp conversion, `[iat, exp]` + 5m future sanity checks, and per-scan
 * `clientScanId` result matching via `redeem_ticket`.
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
  classifyOfflineSyncScan,
  insertFlagged,
  loadPublicKeys,
  parseSyncScans,
  safeIsoTimestamp,
  type RedeemOutcome,
} from '../_shared/scan.ts'

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as Record<string, unknown>
    const driver = await callerDriver(req)
    const scans = parseSyncScans(body)
    const keys = await loadPublicKeys()
    const service = serviceClient()
    const now = Date.now()

    let synced = 0
    let duplicates = 0
    const results: Array<{ clientScanId: string; id: string; outcome: string }> = []

    for (const scan of scans) {
      const verified = await verifySerializedCredential(scan.qr, keys)
      const check = classifyOfflineSyncScan(verified, scan.at, now)

      if (check.kind === 'invalid') {
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: 'invalid' })
        continue
      }

      if (check.kind === 'rejected') {
        // Production fix (plan §2.2 #10): online-scope credentials cannot be redeemed offline.
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: 'rejected' })
        continue
      }

      const payload = check.payload
      if (check.kind === 'out-of-window') {
        const ticket = unwrap<Record<string, unknown> | null>(
          await service.from('tickets').select('id').eq('id', payload.tid).maybeSingle(),
        )
        const { error } = await service.from('scans').insert({
          driver_id: driver.driverId,
          ticket_id: ticket ? payload.tid : null,
          at: safeIsoTimestamp(scan.at, now),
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

      // Defensive guard: avoid SQL scans.result CHECK bug on gifted/rejected tickets
      const ticketRow = unwrap<{ state: string } | null>(
        await service.from('tickets').select('state').eq('id', payload.tid).maybeSingle(),
      )
      if (ticketRow && (ticketRow.state === 'gifted' || ticketRow.state === 'rejected')) {
        results.push({ clientScanId: scan.clientScanId, id: scan.clientScanId, outcome: 'rejected' })
        continue
      }

      const outcome = unwrap<RedeemOutcome>(
        await service.rpc('redeem_ticket', {
          p_driver_id: driver.driverId,
          p_ticket_id: payload.tid,
          p_at: safeIsoTimestamp(scan.at, now),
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

    return jsonResponse({ synced, duplicates, results }, 200, req)
  } catch (err) {
    return errorResponse(err, req)
  }
})
