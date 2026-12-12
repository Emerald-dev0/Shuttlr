/**
 * Ticket credential issuance (plan §8.4). JWT-authenticated rider.
 * Signs the v2 credential with the active authority key (private JWK from
 * Edge secrets — never in DB, never in the client), then delegates the
 * atomic debit+insert to issue_ticket_signed. Refresh re-signs online
 * credentials in place via attach_credential (mock sliding-window semantics).
 *
 * Actions:
 *  - issue   {routeId, passengers, scope, idempotencyKey?} -> IssuedTicket DTO
 *  - refresh {ticketId}                                    -> IssuedTicket DTO
 */
import {
  ApiError,
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
} from '../_shared/errors.ts'
import { assertRiderNotFrozen } from '../_shared/auth.ts'
import {
  signCredential,
  type SignedCredentialV2,
  type TicketCredentialV2,
} from '../_shared/crypto.ts'
import { anonClient, serviceClient, unwrap } from '../_shared/supabase.ts'

type JsonRecord = Record<string, unknown>

interface TicketRow {
  id: string
  rider_id: string
  rider_name?: string
  route_id: string
  route_label: string
  from_stop: string
  to_stop: string
  passengers: number
  fare_each: number
  amount: number
  state: string
  source: string
  credential_payload: TicketCredentialV2
  signature: string
  kid: string
  issued_at: string
  expires_at: string
  used_at: string | null
  used_by_driver_id: string | null
  used_by_driver_name: string | null
  used_by_bus: string | null
  gift_from_name: string | null
}

function ticketDto(row: TicketRow, riderName: string) {
  const credential: SignedCredentialV2 = {
    payload: row.credential_payload,
    signature: row.signature,
    algorithm: 'ECDSA-P256',
    kid: row.kid,
    issuedAt: new Date(row.credential_payload.iat).getTime() || Date.parse(row.issued_at),
  }
  return {
    id: row.id,
    credential,
    routeId: row.route_id,
    routeLabel: row.route_label,
    from: row.from_stop,
    to: row.to_stop,
    passengers: row.passengers,
    fareEach: row.fare_each,
    amount: row.amount,
    state: row.state,
    source: row.source,
    riderId: row.rider_id,
    riderName,
    issuedAt: Date.parse(row.issued_at),
    expiresAt: Date.parse(row.expires_at),
    ...(row.used_at ? { usedAt: Date.parse(row.used_at) } : {}),
    ...(row.used_by_driver_id ? { usedByDriverId: row.used_by_driver_id } : {}),
    ...(row.used_by_driver_name ? { usedByDriverName: row.used_by_driver_name } : {}),
    ...(row.used_by_bus ? { usedByBus: row.used_by_bus } : {}),
    ...(row.gift_from_name ? { giftFromName: row.gift_from_name } : {}),
  }
}

async function callerRider(req: Request) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token || token === Deno.env.get('SUPABASE_ANON_KEY')) {
    throw new ApiError('UNAUTHORIZED', 'Not signed in')
  }
  const { data, error } = await anonClient().auth.getUser(token)
  if (error || !data.user) throw new ApiError('UNAUTHORIZED', 'Invalid session')
  const rider = unwrap<Record<string, unknown> | null>(
    await serviceClient()
      .from('riders')
      .select('id, status, full_name')
      .eq('auth_id', data.user.id)
      .maybeSingle(),
  )
  if (!rider) throw new ApiError('UNAUTHORIZED', 'Not a rider account')
  return {
    riderId: String(rider.id),
    riderName: String(rider.full_name ?? 'Rider'),
    riderStatus: String(rider.status),
  }
}

async function activeSigningKey(): Promise<{ kid: string; privateKeyJwk: JsonWebKey }> {
  const row = unwrap<Record<string, unknown> | null>(
    await serviceClient()
      .from('signing_keys')
      .select('kid')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  )
  if (!row?.kid) throw new Error('signing_keys has no active key')
  const kid = String(row.kid)
  const raw = Deno.env.get('SIGNING_PRIVATE_KEYS_JWK')
  if (!raw) throw new Error('SIGNING_PRIVATE_KEYS_JWK secret not set')
  const map = JSON.parse(raw) as Record<string, JsonWebKey>
  const privateKeyJwk = map[kid]
  if (!privateKeyJwk) throw new Error(`no private key for kid ${kid}`)
  return { kid, privateKeyJwk }
}

/** End of the current Africa/Lagos (UTC+1, no DST) service day, ms epoch. */
function lagosDayEndMs(now: number): number {
  const lagos = new Date(now + 3_600_000)
  return (
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() + 1) -
    3_600_000
  )
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as JsonRecord
    const action = body.action
    const service = serviceClient()
    const { riderId, riderName, riderStatus } = await callerRider(req)

    if (action === 'issue') {
      assertRiderNotFrozen(riderStatus)
      const routeId = body.routeId
      const passengers = body.passengers
      const scope = body.scope
      if (typeof routeId !== 'string' || !routeId) {
        throw new ApiError('INVALID', 'Missing routeId')
      }
      if (typeof passengers !== 'number' || !Number.isInteger(passengers) || passengers < 1 || passengers > 4) {
        throw new ApiError('INVALID', 'A group ride is 1–4 passengers')
      }
      if (scope !== 'online' && scope !== 'offline') {
        throw new ApiError('INVALID', 'scope must be online or offline')
      }

      const route = unwrap<Record<string, unknown> | null>(
        await service.from('routes').select('*').eq('id', routeId).maybeSingle(),
      )
      if (!route) throw new ApiError('NOT_FOUND', 'Route not found')
      if (route.status !== 'active') {
        throw new ApiError('INVALID', 'This route is not open for booking')
      }

      const { kid, privateKeyJwk } = await activeSigningKey()
      const now = Date.now()
      const signed = await signCredential({
        kid,
        tid: `tkt-${crypto.randomUUID()}`,
        sub: riderId,
        rid: routeId,
        from: String(route.from_stop),
        to: String(route.to_stop),
        pax: passengers,
        scope,
        ttlMs: scope === 'offline' ? lagosDayEndMs(now) - now : 90_000,
        privateKeyJwk,
      })

      const row = unwrap<TicketRow>(
        await service.rpc('issue_ticket_signed', {
          p_ticket_id: signed.payload.tid,
          p_rider_id: riderId,
          p_payload: signed.payload,
          p_signature: signed.signature,
          p_kid: kid,
          p_idempotency_key:
            typeof body.idempotencyKey === 'string' ? body.idempotencyKey : null,
        }),
      )
      return jsonResponse(ticketDto(row, riderName), 200, req)
    }

    if (action === 'refresh') {
      // Locked policy (BACKEND_HANDOVER §1 #7): frozen riders cannot refresh credentials.
      assertRiderNotFrozen(riderStatus)
      const ticketId = body.ticketId
      if (typeof ticketId !== 'string' || !ticketId) {
        throw new ApiError('INVALID', 'Missing ticketId')
      }
      const current = unwrap<TicketRow | null>(
        await service
          .from('tickets')
          .select('*')
          .eq('id', ticketId)
          .eq('rider_id', riderId)
          .maybeSingle(),
      )
      if (!current) throw new ApiError('NOT_FOUND', 'Ticket not found')
      // Mock semantics: non-active tickets return unchanged.
      if (current.state !== 'active') return jsonResponse(ticketDto(current, riderName), 200, req)

      const { kid, privateKeyJwk } = await activeSigningKey()
      const signed = await signCredential({
        kid,
        tid: current.id,
        sub: riderId,
        rid: current.route_id,
        from: current.from_stop,
        to: current.to_stop,
        pax: current.passengers,
        scope: 'online',
        ttlMs: 90_000,
        privateKeyJwk,
      })
      const row = unwrap<TicketRow>(
        await service.rpc('attach_credential', {
          p_ticket_id: current.id,
          p_rider_id: riderId,
          p_payload: signed.payload,
          p_signature: signed.signature,
          p_kid: kid,
        }),
      )
      return jsonResponse(ticketDto(row, riderName), 200, req)
    }

    throw new ApiError('INVALID', `Unknown action: ${String(action)}`)
  } catch (err) {
    return errorResponse(err, req)
  }
})
