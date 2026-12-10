/**
 * Shared helpers for scan-verify / scan-sync Edge functions (plan §8.6).
 * The Edge layer owns signature verification (public keys) and outcome
 * messaging; redeem_ticket (SQL) owns the state machine.
 */
import { ApiError } from './errors.ts'
import { unwrap, anonClient, serviceClient } from './supabase.ts'

export interface CallerDriver {
  driverId: string
  driverName: string
  verification: string
  busLabel: string | null
}

/** Resolve the caller from the Bearer JWT to an approved driver profile. */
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
      .select('id, full_name, verification, bus_id')
      .eq('auth_id', data.user.id)
      .maybeSingle(),
  )
  if (!driver) throw new ApiError('UNAUTHORIZED', 'Not a driver account')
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
