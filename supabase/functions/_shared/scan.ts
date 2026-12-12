/**
 * Shared helpers for scan-verify / scan-sync Edge functions (plan §8.6).
 * The Edge layer owns signature verification (public keys), stale/scope guards,
 * and outcome messaging; redeem_ticket (SQL) owns the atomic state machine.
 */
import { ApiError } from './errors.ts'
import type { TicketCredentialV2, VerificationResult } from './crypto.ts'
import { unwrap, anonClient, serviceClient } from './supabase.ts'

export const MAX_SYNC_BATCH_SIZE = 100

export interface CallerDriver {
  driverId: string
  driverName: string
  verification: string
  busLabel: string | null
}

/** Resolve the caller from the Bearer JWT to an approved, active (non-frozen) driver profile. */
export async function callerDriver(req: Request): Promise<CallerDriver> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token || token === Deno.env.get('SUPABASE_ANON_KEY')) {
    throw new ApiError('UNAUTHORIZED', 'Not signed in')
  }
  const { data, error } = await anonClient().auth.getUser(token)
  if (error || !data.user) throw new ApiError('UNAUTHORIZED', 'Invalid session')

  const service = serviceClient()
  const driver = unwrap<Record<string, unknown> | null>(
    await service
      .from('drivers')
      .select('id, full_name, verification, status, bus_id')
      .eq('auth_id', data.user.id)
      .maybeSingle(),
  )
  if (!driver) throw new ApiError('UNAUTHORIZED', 'Not a driver account')
  if (driver.status === 'frozen') {
    throw new ApiError('FROZEN', 'This driver account is frozen')
  }
  if (driver.verification !== 'approved') {
    throw new ApiError('UNAUTHORIZED', 'Driver not approved')
  }

  let busLabel: string | null = null
  if (driver.bus_id) {
    const bus = unwrap<Record<string, unknown> | null>(
      await service.from('buses').select('label').eq('id', String(driver.bus_id)).maybeSingle(),
    )
    busLabel = bus ? String(bus.label) : null
  }
  return {
    driverId: String(driver.id),
    driverName: String(driver.full_name ?? 'Driver'),
    verification: String(driver.verification),
    busLabel,
  }
}

/** All published signing keys (active + retired), as kid -> JWK. */
export async function loadPublicKeys(): Promise<Record<string, JsonWebKey>> {
  const rows = unwrap<Array<Record<string, unknown>>>(
    await serviceClient().from('signing_keys').select('kid, public_key_jwk'),
  )
  const out: Record<string, JsonWebKey> = {}
  for (const row of rows) out[String(row.kid)] = row.public_key_jwk as JsonWebKey
  return out
}

/** Mock flagTicket ref format: SH- + first 6 chars of the ticket id tail. */
export function flaggedRef(ticketId: string): string {
  return ticketId.replace(/^tkt-/, 'SH-').slice(0, 9).toUpperCase()
}

export async function insertFlagged(args: {
  ticketId: string | null
  ticketRefId: string
  issue: 'duplicate-redemption' | 'offline-reconciliation' | 'expired-boarding' | 'already-used'
  busLabel: string | null
  driverName: string
}): Promise<void> {
  // Display time is derived from raised_at by the client (no `time` column).
  const { error } = await serviceClient().from('flagged_tickets').insert({
    ticket_ref: flaggedRef(args.ticketRefId),
    ticket_id: args.ticketId,
    issue: args.issue,
    bus: args.busLabel ?? '—',
    driver: args.driverName.split(' ')[0] ?? 'Driver',
    status: 'needs-review',
  })
  if (error) throw new ApiError('INVALID', error.message)
}

export interface RedeemOutcome {
  outcome: 'accepted' | 'already-used' | 'expired' | 'rejected' | 'invalid'
  passengers?: number
  ticket_id?: string | null
  used_at?: string | null
  receipt_ref?: string
  replayed?: boolean
}

export function outcomeMessage(outcome: RedeemOutcome): string {
  switch (outcome.outcome) {
    case 'accepted':
      return 'Board'
    case 'already-used': {
      if (outcome.used_at) {
        const time = new Date(outcome.used_at).toLocaleTimeString('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Africa/Lagos',
        })
        return `Already used at ${time}`
      }
      return 'Already used'
    }
    case 'expired':
      return 'This ticket has expired'
    case 'rejected':
      return 'This ticket cannot be used'
    default:
      return 'Unknown ticket'
  }
}

/* ------------------------------------------------------------------ */
/* Pure scan-verify & scan-sync evaluation helpers (Task 5)            */
/* ------------------------------------------------------------------ */

export interface StoredTicketSnapshot {
  id: string
  state: string
  expires_at: string
  credential_payload?: { nonce?: string; exp?: number; scope?: string } | null
}

export type OnlineScanDecision =
  | { action: 'redeem'; payload: TicketCredentialV2 }
  | {
      action: 'return'
      response: { outcome: 'invalid' | 'expired' | 'rejected'; message: string; ticketId?: string }
    }

/**
 * Evaluate a verified online QR against the stored ticket snapshot BEFORE calling
 * `redeem_ticket`. Prevents:
 *  - Tampered / malformed / unknown-kid / unknown-scope QRs
 *  - Stale / superseded screenshots after a rider refreshes an online credential
 *    (checked via `tickets.credential_payload.nonce` and `payload.exp`)
 *  - Expired-but-authentic QRs bypassing expiry when `tickets.expires_at` was extended
 *  - Triggering the SQL `scans.result` CHECK bug on `gifted`/`rejected` tickets
 * While still forwarding `used` tickets to `redeem_ticket` so duplicates are flagged.
 */
export function evaluateOnlineScan(
  verified: VerificationResult,
  ticketRow: StoredTicketSnapshot | null,
  nowMs = Date.now(),
): OnlineScanDecision {
  if (!verified.ok && verified.reason !== 'expired') {
    return {
      action: 'return',
      response: { outcome: 'invalid', message: 'This QR is not a valid Shuttlr credential' },
    }
  }
  const payload = verified.payload
  if (!payload || (payload.scope !== 'online' && payload.scope !== 'offline')) {
    return {
      action: 'return',
      response: { outcome: 'invalid', message: 'This QR is not a valid Shuttlr credential' },
    }
  }

  if (ticketRow) {
    // Already used: delegate to redeem_ticket so duplicate-use flagging runs atomically.
    if (ticketRow.state === 'used') {
      return { action: 'redeem', payload }
    }
    // Defensive guard against SQL scans.result CHECK bug on 'rejected' while preserving contract.
    if (ticketRow.state === 'gifted' || ticketRow.state === 'rejected') {
      return {
        action: 'return',
        response: {
          outcome: 'rejected',
          message: outcomeMessage({ outcome: 'rejected' }),
          ticketId: ticketRow.id,
        },
      }
    }
    // Stale refreshed credential check (using stored credential_payload.nonce).
    const storedNonce = ticketRow.credential_payload?.nonce
    if (
      ticketRow.state === 'active' &&
      typeof storedNonce === 'string' &&
      storedNonce.length > 0 &&
      payload.nonce !== storedNonce
    ) {
      return {
        action: 'return',
        response: {
          outcome: 'expired',
          message: 'This ticket QR has been refreshed — ask rider to show the latest code',
          ticketId: ticketRow.id,
        },
      }
    }
    // Expired QR payload presented against a still-active ticket (e.g. after refresh):
    // never allow redeem_ticket to accept it.
    if (!verified.ok && verified.reason === 'expired') {
      const storedExpMs = Date.parse(ticketRow.expires_at)
      if (!Number.isNaN(storedExpMs) && storedExpMs >= nowMs) {
        return {
          action: 'return',
          response: {
            outcome: 'expired',
            message: outcomeMessage({ outcome: 'expired' }),
            ticketId: ticketRow.id,
          },
        }
      }
      // Ticket itself is also expired -> let redeem_ticket mark state='expired'.
      return { action: 'redeem', payload }
    }
  } else if (!verified.ok && verified.reason === 'expired') {
    return {
      action: 'return',
      response: {
        outcome: 'expired',
        message: outcomeMessage({ outcome: 'expired' }),
        ticketId: payload.tid,
      },
    }
  }

  return { action: 'redeem', payload }
}

export interface SyncScan {
  clientScanId: string
  qr: string
  at: number
}

/** Parse and validate `scan-sync` batch payload with null-element guard and max batch cap. */
export function parseSyncScans(body: Record<string, unknown>): SyncScan[] {
  const scans = body.scans
  if (!Array.isArray(scans)) throw new ApiError('INVALID', 'scans array required')
  if (scans.length > MAX_SYNC_BATCH_SIZE) {
    throw new ApiError('INVALID', `Batch exceeds maximum of ${MAX_SYNC_BATCH_SIZE} scans`)
  }
  return scans.map((raw, i) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError('INVALID', `scans[${i}] must be an object`)
    }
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

/**
 * Safely convert a client-supplied ms epoch to ISO-8601 without throwing RangeError
 * on out-of-range Date values (e.g. `1e20`). Falls back to `fallbackMs` when invalid.
 */
export function safeIsoTimestamp(ms: number, fallbackMs = Date.now()): string {
  if (Number.isFinite(ms) && Math.abs(ms) <= 8.64e15) {
    const d = new Date(ms)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return new Date(fallbackMs).toISOString()
}

export type OfflineScanCheck =
  | { kind: 'invalid' }
  | { kind: 'rejected'; payload: TicketCredentialV2 }
  | { kind: 'out-of-window'; payload: TicketCredentialV2 }
  | { kind: 'redeem'; payload: TicketCredentialV2 }

/**
 * Validate a single offline sync scan:
 *  - Invalid signature / malformed / unknown kid -> `'invalid'`
 *  - `scope !== 'offline'` -> `'rejected'` (plan §2.2 #10 & §8.6)
 *  - Client scan timestamp outside `[iat, exp]` or `> now + 5m` -> `'out-of-window'`
 *  - Otherwise -> `'redeem'`
 */
export function classifyOfflineSyncScan(
  verified: VerificationResult,
  scanAtMs: number,
  nowMs = Date.now(),
): OfflineScanCheck {
  if (!verified.ok && verified.reason !== 'expired') {
    return { kind: 'invalid' }
  }
  const payload = verified.payload
  if (!payload) return { kind: 'invalid' }
  if (payload.scope !== 'offline') {
    return { kind: 'rejected', payload }
  }
  const validRange = Number.isFinite(scanAtMs) && Math.abs(scanAtMs) <= 8.64e15
  const inWindow = validRange && scanAtMs >= payload.iat && scanAtMs <= payload.exp
  const notFuture = validRange && scanAtMs <= nowMs + 5 * 60_000
  if (!inWindow || !notFuture) {
    return { kind: 'out-of-window', payload }
  }
  return { kind: 'redeem', payload }
}
