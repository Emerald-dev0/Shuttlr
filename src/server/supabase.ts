/**
 * Supabase transport (plan §9). Implements the exact exported surfaces of the
 * mock modules against Supabase: Auth for identity, PostgREST+RLS reads,
 * RPCs for writes, Edge Functions for privileged paths. Enabled only when
 * VITE_API_MODE=supabase (see client.ts/admin.ts/catalog.ts switches).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { ApiError, type ApiErrorCode, type Session } from './shared'
import { verifySerializedCredentialWithKeys } from './crypto'
import type {
  AdminProfile,
  Bus,
  DriverApplication,
  DriverDashboard,
  DriverProfile,
  FareConfig,
  FareRule,
  FlaggedTicket,
  GiftTransfer,
  IssuedTicket,
  NotificationPreferences,
  PaymentIntent,
  RideRecord,
  RiderProfile,
  RouteInfo,
  ScanAttempt,
  SessionProfile,
  SupportRequest,
  SupportTopic,
  WalletSnapshot,
  WalletTransaction,
} from '@/types'

/* ------------------------------------------------------------------ */
/* Client + error mapping (plan §7.2)                                  */
/* ------------------------------------------------------------------ */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

let client: SupabaseClient | null = null
function sb(): SupabaseClient {
  if (!SUPABASE_URL || !ANON_KEY) {
    throw new ApiError(
      'INVALID',
      'Supabase env not configured (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)',
    )
  }
  client ??= createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
  })
  return client
}

function online(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError('OFFLINE', 'You are offline')
  }
}

const KNOWN_CODES: ApiErrorCode[] = [
  'OFFLINE', 'INVALID', 'UNAUTHORIZED', 'NOT_FOUND', 'CONFLICT',
  'FROZEN', 'INSUFFICIENT', 'EXPIRED', 'RATE_LIMITED',
]

function toApiError(err: { message?: string; details?: string | null; code?: string }): ApiError {
  const raw = typeof err?.details === 'string' ? err.details : ''
  const code = (KNOWN_CODES.includes(raw as ApiErrorCode) ? raw : undefined)
    ?? (err?.code === '23505' ? 'CONFLICT' : undefined)
    ?? 'INVALID'
  return new ApiError(code as ApiErrorCode, err?.message || 'Request failed')
}

async function rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  online()
  const { data, error } = await sb().rpc(fn, args)
  if (error) throw toApiError(error)
  return data as T
}

async function callEdge<T = any>(name: string, body: Record<string, unknown>): Promise<T> {
  online()
  const { data, error } = await sb().functions.invoke(name, { body })
  if (error) {
    let code: ApiErrorCode = 'INVALID'
    let message = error.message || 'Request failed'
    try {
      const ctx = (error as { context?: Response }).context
      if (ctx) {
        const parsed = (await ctx.clone().json()) as { code?: string; message?: string }
        if (parsed.code && KNOWN_CODES.includes(parsed.code as ApiErrorCode)) {
          code = parsed.code as ApiErrorCode
        }
        if (parsed.message) message = parsed.message
      }
    } catch {
      /* keep defaults */
    }
    throw new ApiError(code, message)
  }
  return data as T
}

async function select<T = any>(table: string, query: string): Promise<T[]> {
  online()
  const { data, error } = await sb().from(table).select(query)
  if (error) throw toApiError(error)
  return (data ?? []) as T[]
}

/** PostgREST select with filters, as a promise chain built by the caller. */
function from(table: string) {
  online()
  return sb().from(table)
}

type Row = Record<string, any>
const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : 0)
const digits = (phone: string) => phone.replace(/\D/g, '')

/* ------------------------------------------------------------------ */
/* Profiles + session mirror                                           */
/* ------------------------------------------------------------------ */

function riderDto(r: Row): RiderProfile {
  return {
    id: r.id, role: 'rider', fullName: r.full_name, username: r.username,
    email: r.email, phone: r.phone, handle: r.handle, status: r.status,
    createdAt: ms(r.created_at),
  }
}
function driverDto(r: Row): DriverProfile {
  return {
    id: r.id, role: 'driver', fullName: r.full_name, phone: r.phone,
    driverId: r.driver_id, verification: r.verification,
    ...(r.bus_id ? { busId: r.bus_id } : {}), createdAt: ms(r.created_at),
  }
}
function adminDto(r: Row): AdminProfile {
  return { id: r.id, role: 'admin', fullName: r.full_name, email: r.email, title: r.title ?? '' }
}

async function fetchProfile(authId: string): Promise<SessionProfile | null> {
  const rider = await from('riders').select('*').eq('auth_id', authId).maybeSingle()
  if (!rider.error && rider.data) return riderDto(rider.data as Row)
  const driver = await from('drivers').select('*').eq('auth_id', authId).maybeSingle()
  if (!driver.error && driver.data) return driverDto(driver.data as Row)
  const admin = await from('admins').select('*').eq('auth_id', authId).maybeSingle()
  if (!admin.error && admin.data) return adminDto(admin.data as Row)
  return null
}

const MIRROR_KEY = 'shuttlr:session'
function writeMirror(accessToken: string, expiresAtSec: number, profile: SessionProfile) {
  try {
    const session: Session = {
      token: accessToken,
      userId: profile.id,
      role: profile.role,
      issuedAt: Date.now(),
      expiresAt: expiresAtSec * 1000,
    }
    localStorage.setItem(MIRROR_KEY, JSON.stringify(session))
  } catch {
    /* storage unavailable — session still lives in supabase-js storage */
  }
}
function clearMirror() {
  try {
    localStorage.removeItem(MIRROR_KEY)
  } catch {
    /* ignore */
  }
}

export function readPersistedSession(): Session | null {
  try {
    const raw = localStorage.getItem(MIRROR_KEY)
    if (!raw) return null
    const session = JSON.parse(raw) as Session
    if (session.expiresAt < Date.now()) {
      localStorage.removeItem(MIRROR_KEY)
      return null
    }
    return session
  } catch {
    return null
  }
}

export async function resumeSession(): Promise<SessionProfile | null> {
  try {
    const { data } = await sb().auth.getSession()
    const session = data.session
    if (!session) {
      clearMirror()
      return null
    }
    const profile = await fetchProfile(session.user.id)
    if (!profile) {
      await sb().auth.signOut()
      clearMirror()
      return null
    }
    writeMirror(session.access_token, session.expires_at ?? 0, profile)
    return profile
  } catch {
    return null
  }
}

async function currentAuthId(): Promise<string> {
  const { data } = await sb().auth.getUser()
  if (!data.user) throw new ApiError('UNAUTHORIZED', 'Not signed in')
  return data.user.id
}

async function currentProfileId(): Promise<string> {
  const authId = await currentAuthId()
  const profile = await fetchProfile(authId)
  if (!profile) throw new ApiError('UNAUTHORIZED', 'No profile for this account')
  return profile.id
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

let resetGrantToken: string | null = null

async function completeLogin(profile: SessionProfile): Promise<SessionProfile> {
  if (profile.role === 'rider' && profile.status === 'frozen') {
    await sb().auth.signOut()
    clearMirror()
    throw new ApiError('FROZEN', 'This account is frozen. Contact support to restore access.')
  }
  const { data } = await sb().auth.getSession()
  if (data.session) {
    writeMirror(data.session.access_token, data.session.expires_at ?? 0, profile)
  }
  return profile
}

export const auth = {
  async requestOtp(
    channel: 'phone' | 'email',
    target: string,
    purpose: 'verify' | 'reset' = 'verify',
  ): Promise<{ demoCode: string }> {
    const data = await callEdge<{ sent: boolean; demoCode?: string }>('otp', {
      action: 'request', channel, target, purpose,
    })
    return { demoCode: data.demoCode ?? '' }
  },

  async verifyOtp(
    channel: 'phone' | 'email',
    target: string,
    code: string,
    purpose: 'verify' | 'reset' = 'verify',
  ): Promise<boolean> {
    const data = await callEdge<{ verified: boolean; grantToken?: string }>('otp', {
      action: 'verify', channel, target, purpose, code,
    })
    if (data.verified && data.grantToken) resetGrantToken = data.grantToken
    return data.verified === true
  },

  async signUp(input: {
    fullName: string; username: string; email: string; phone: string; password: string
  }): Promise<RiderProfile> {
    online()
    const email = input.email.trim().toLowerCase()
    const username = input.username.trim().toLowerCase()
    const available = await rpc<boolean>('username_available', { p_username: username })
    if (!available) throw new ApiError('CONFLICT', 'That username is taken')

    const { data, error } = await sb().auth.signUp({
      email,
      password: input.password,
      options: {
        data: {
          role: 'rider', full_name: input.fullName.trim(), username,
          phone: digits(input.phone),
        },
      },
    })
    if (error) {
      if (/already|registered|exists/i.test(error.message)) {
        throw new ApiError('CONFLICT', 'An account with this email already exists')
      }
      throw new ApiError('INVALID', error.message)
    }
    const userId = data.user?.id
    if (userId) {
      const profile = await fetchProfile(userId)
      if (profile?.role === 'rider') return profile
    }
    // Email-confirmation flow (prod): session may not exist yet, so the
    // profile row is not readable under RLS. Synthesized placeholder; the
    // real profile loads after confirmation + login (Phase 11 concern).
    return {
      id: userId ?? 'pending',
      role: 'rider',
      fullName: input.fullName.trim(),
      username,
      email,
      phone: digits(input.phone),
      handle: `@${username}`,
      status: 'pending-verification',
      createdAt: Date.now(),
    }
  },

  async logIn(input: { identifier: string; password: string }): Promise<SessionProfile> {
    online()
    const identifier = input.identifier.trim()
    const byEmail = identifier.includes('@')
    const { data, error } = byEmail
      ? await sb().auth.signInWithPassword({ email: identifier.toLowerCase(), password: input.password })
      : await sb().auth.signInWithPassword({ phone: digits(identifier), password: input.password })
    if (error || !data.user) {
      if (/ban/i.test(error?.message ?? '')) {
        throw new ApiError('FROZEN', 'This account is frozen. Contact support to restore access.')
      }
      throw new ApiError('UNAUTHORIZED', 'Incorrect password')
    }
    const profile = await fetchProfile(data.user.id)
    if (!profile) {
      await sb().auth.signOut()
      throw new ApiError('UNAUTHORIZED', 'No account matches those details')
    }
    return completeLogin(profile)
  },

  async completeProfile(input: {
    userId: string; fullName: string; username: string
  }): Promise<RiderProfile> {
    const row = await rpc<Row>('complete_profile', {
      p_full_name: input.fullName,
      p_username: input.username,
    })
    return riderDto(row)
  },

  async resetPassword(input: { identifier: string; newPassword: string }): Promise<void> {
    if (!resetGrantToken) {
      throw new ApiError('UNAUTHORIZED', 'Verify your code first')
    }
    await callEdge('otp', {
      action: 'reset-complete',
      grantToken: resetGrantToken,
      newPassword: input.newPassword,
    })
    resetGrantToken = null
  },

  async logOut(): Promise<void> {
    await sb().auth.signOut()
    clearMirror()
    resetGrantToken = null
  },

  async freezeAccount(_userId: string): Promise<void> {
    await rpc('freeze_account', { p_adjustment: null, p_adjustment_label: null })
    try {
      const authId = await currentAuthId()
      await callEdge('driver-provision', { action: 'ban-user', authId })
    } catch {
      /* status is frozen in DB (RPCs re-check); ban is defence-in-depth */
    }
  },

  async unfreezeAccount(_userId: string): Promise<void> {
    await rpc('unfreeze_account', {})
    try {
      const authId = await currentAuthId()
      await callEdge('driver-provision', { action: 'unban-user', authId })
    } catch {
      /* unban is admin-gated in Edge; status restoration is the RPC above */
    }
  },
}

/* ------------------------------------------------------------------ */
/* Shared mappers                                                      */
/* ------------------------------------------------------------------ */

function fareConfigDto(r: Row): FareConfig {
  return {
    baseTicket: r.base_ticket,
    bundles: r.bundles ?? [],
    updatedAt: ms(r.updated_at),
    changedBy: r.changed_by ?? '',
    ...(r.note ? { note: r.note } : {}),
  }
}

function txDto(t: Row): WalletTransaction {
  return {
    id: t.id, kind: t.kind, status: t.status, title: t.title,
    detail: t.detail ?? '', amount: t.amount,
    ...(t.balance_after !== null && t.balance_after !== undefined
      ? { balanceAfter: t.balance_after } : {}),
    ...(t.ref ? { ref: t.ref } : { ref: '' }),
    at: ms(t.at),
    ...(t.route_label ? { routeLabel: t.route_label } : {}),
    ...(t.passengers !== null && t.passengers !== undefined ? { passengers: t.passengers } : {}),
    ...(t.remaining_tickets !== null && t.remaining_tickets !== undefined
      ? { remainingTickets: t.remaining_tickets } : {}),
  }
}

function paymentDto(p: Row): PaymentIntent {
  return {
    id: p.id, provider: 'novac', purpose: p.purpose, amount: p.amount,
    status: p.status, reference: p.internal_ref,
    ...(p.authorization_url ? { authorizationUrl: p.authorization_url } : {}),
    createdAt: ms(p.created_at),
    ...(p.settled_at ? { settledAt: ms(p.settled_at) } : {}),
    ...(p.failure_reason ? { failureReason: p.failure_reason } : {}),
  }
}

function ticketDto(t: Row, riderName: string): IssuedTicket {
  return {
    id: t.id,
    ...(t.credential_payload
      ? {
          credential: {
            payload: t.credential_payload,
            signature: t.signature,
            algorithm: 'ECDSA-P256' as const,
            issuedAt: ms(t.issued_at),
          },
        }
      : {}),
    routeId: t.route_id, routeLabel: t.route_label,
    from: t.from_stop, to: t.to_stop,
    passengers: t.passengers, fareEach: t.fare_each, amount: t.amount,
    state: t.state, source: t.source,
    riderId: t.rider_id, riderName,
    issuedAt: ms(t.issued_at), expiresAt: ms(t.expires_at),
    ...(t.used_at ? { usedAt: ms(t.used_at) } : {}),
    ...(t.used_by_driver_id ? { usedByDriverId: t.used_by_driver_id } : {}),
    ...(t.used_by_driver_name ? { usedByDriverName: t.used_by_driver_name } : {}),
    ...(t.used_by_bus ? { usedByBus: t.used_by_bus } : {}),
    ...(t.gift_from_name ? { giftFromName: t.gift_from_name } : {}),
  } as IssuedTicket
}

async function riderNameFor(riderId: string): Promise<string> {
  const { data } = await from('riders').select('full_name').eq('id', riderId).maybeSingle()
  return (data as Row | null)?.full_name ?? 'Rider'
}

function rideDto(r: Row): RideRecord {
  return {
    id: r.id, routeId: r.route_id, routeLabel: r.route_label,
    riderId: r.rider_id, riderName: r.rider_name,
    passengers: r.passengers, fareEach: r.fare_each, amount: r.amount,
    driverId: r.driver_id, driverName: r.driver_name,
    busId: r.bus_id ?? '', busLabel: r.bus_label ?? '',
    ticketId: r.ticket_id, at: ms(r.at), receiptRef: r.receipt_ref,
    verification: r.verification, reconciled: r.reconciled,
  }
}

function busDto(b: Row, routeLabel?: string, driverName?: string): Bus {
  return {
    id: b.id, label: b.label, capacity: b.capacity,
    ...(b.route_id ? { routeId: b.route_id } : {}),
    ...(routeLabel ? { routeLabel } : {}),
    ...(b.driver_id ? { driverId: b.driver_id } : {}),
    ...(driverName ? { driverName } : {}),
    ...(b.shift ? { shift: b.shift } : {}),
    status: b.status,
  }
}

async function busesWithNames(): Promise<Bus[]> {
  const buses = await select<Row>('buses', '*')
  const routes = await select<Row>('routes', 'id,label')
  const drivers = await select<Row>('drivers', 'id,full_name')
  const routeLabel = new Map(routes.map((r) => [r.id, r.label]))
  const driverName = new Map(drivers.map((d) => [d.id, d.full_name]))
  return buses.map((b) =>
    busDto(b, b.route_id ? routeLabel.get(b.route_id) : undefined,
      b.driver_id ? driverName.get(b.driver_id) : undefined))
}

function routeDto(r: Row, busIds: string[]): RouteInfo {
  return {
    id: r.id, label: r.label, from: r.from_stop, to: r.to_stop,
    direction: r.direction, fare: r.fare, status: r.status,
    ...(r.stops ? { stops: r.stops } : {}),
    weekdayPassengers: r.weekday_passengers ?? 0,
    busIds, updatedAt: ms(r.updated_at),
  }
}

async function routesWithBuses(): Promise<RouteInfo[]> {
  online()
  const routes = await select<Row>('routes', '*')
  const buses = await select<Row>('buses', 'id,route_id')
  const byRoute = new Map<string, string[]>()
  for (const b of buses) {
    if (!b.route_id) continue
    byRoute.set(b.route_id, [...(byRoute.get(b.route_id) ?? []), b.id])
  }
  return routes.map((r) => routeDto(r, byRoute.get(r.id) ?? []))
}

/* ------------------------------------------------------------------ */
/* Wallet                                                              */
/* ------------------------------------------------------------------ */

export const wallet = {
  async settleMockTopUp(gatewayReference: string, outcome: 'success' | 'failed'): Promise<void> {
    await callEdge('payments', { action: 'dev-settle', reference: gatewayReference, outcome })
  },

  async get(_userId: string): Promise<WalletSnapshot> {
    online()
    const { data, error } = await from('wallets').select('balance,tickets').maybeSingle()
    if (error) throw toApiError(error)
    return {
      balance: data?.balance ?? 0,
      tickets: data?.tickets ?? 0,
      currency: 'NGN',
    }
  },

  async transactions(_userId: string, kind: 'all' | 'rides' = 'all'): Promise<WalletTransaction[]> {
    online()
    let q = from('wallet_transactions').select('*').order('at', { ascending: false }).limit(60)
    if (kind === 'rides') q = q.eq('kind', 'ride')
    const { data, error } = await q
    if (error) throw toApiError(error)
    const rows = (data ?? []) as Row[]
    const filtered = kind === 'all' ? rows.filter((t) => t.kind !== 'freeze-adjustment') : rows
    return filtered.map(txDto)
  },

  async initiateTopUp(_userId: string, amount: number): Promise<PaymentIntent> {
    const data = await callEdge<Row & { gatewayReference?: string }>('payments', {
      action: 'initiate', amount,
    })
    // Stash the gateway reference for the staging mock-checkout settle step.
    try {
      const stash = JSON.parse(localStorage.getItem('shuttlr:gateway-refs') ?? '{}') as Record<string, string>
      if (data.gatewayReference) stash[data.id] = data.gatewayReference
      localStorage.setItem('shuttlr:gateway-refs', JSON.stringify(stash))
    } catch {
      /* ignore */
    }
    return paymentDto(data)
  },

  async confirmTopUp(userId: string, paymentId: string): Promise<{
    payment: PaymentIntent
    confirmed: boolean
    wallet?: WalletSnapshot
    transaction?: WalletTransaction
  }> {
    void userId
    return callEdge('payments', { action: 'confirm', paymentId })
  },

  async cancelTopUp(_userId: string, paymentId: string): Promise<PaymentIntent> {
    const row = await callEdge<Row>('payments', { action: 'cancel', paymentId })
    return paymentDto(row)
  },

  async pendingTopUps(_userId: string): Promise<PaymentIntent[]> {
    online()
    const { data, error } = await from('payments')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(5)
    if (error) throw toApiError(error)
    let stash: Record<string, string> = {}
    try {
      stash = JSON.parse(localStorage.getItem('shuttlr:gateway-refs') ?? '{}')
    } catch {
      stash = {}
    }
    return ((data ?? []) as Row[]).map((p) => ({
      ...paymentDto(p),
      // Transport-only extra (not in PaymentIntent type): staging checkout.
      gatewayReference: p.gateway_reference ?? stash[p.id],
    })) as PaymentIntent[]
  },

  async fareConfig(): Promise<FareConfig> {
    online()
    const { data, error } = await from('fare_config').select('*').eq('id', 1).maybeSingle()
    if (error) throw toApiError(error)
    if (!data) throw new ApiError('NOT_FOUND', 'Fare config not found')
    return fareConfigDto(data as Row)
  },

  async purchaseBundle(
    _userId: string,
    qty: number,
    _fareConfig?: FareConfig,
  ): Promise<{ wallet: WalletSnapshot; transaction: WalletTransaction }> {
    const res = await rpc<{ wallet: WalletSnapshot; transaction: Row }>('purchase_bundle', {
      p_qty: qty,
      p_idempotency_key: crypto.randomUUID(),
    })
    return { wallet: res.wallet, transaction: txDto(res.transaction) }
  },
}

/* ------------------------------------------------------------------ */
/* Tickets                                                             */
/* ------------------------------------------------------------------ */

export const tickets = {
  async listForRider(userId: string): Promise<IssuedTicket[]> {
    online()
    const [rows, name] = await Promise.all([
      from('tickets').select('*').eq('rider_id', userId)
        .order('issued_at', { ascending: false }).limit(40),
      riderNameFor(userId).catch(() => 'Rider'),
    ])
    if (rows.error) throw toApiError(rows.error)
    return ((rows.data ?? []) as Row[]).map((t) => ticketDto(t, name))
  },

  async get(userId: string, ticketId: string): Promise<IssuedTicket | null> {
    online()
    const { data, error } = await from('tickets')
      .select('*').eq('id', ticketId).eq('rider_id', userId).maybeSingle()
    if (error) throw toApiError(error)
    if (!data) return null
    return ticketDto(data as Row, await riderNameFor(userId).catch(() => 'Rider'))
  },

  async issueRideCredential(
    _userId: string,
    input: { routeId: string; passengers: number; scope: 'online' | 'offline' },
  ): Promise<IssuedTicket> {
    return callEdge<IssuedTicket>('issue-credential', {
      action: 'issue',
      routeId: input.routeId,
      passengers: input.passengers,
      scope: input.scope,
      idempotencyKey: crypto.randomUUID(),
    })
  },

  async refreshOnlineCredential(
    _userId: string,
    ticketId: string,
  ): Promise<IssuedTicket | null> {
    try {
      return await callEdge<IssuedTicket>('issue-credential', {
        action: 'refresh', ticketId,
      })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NOT_FOUND') return null
      throw err
    }
  },
}

/* ------------------------------------------------------------------ */
/* Gifts                                                               */
/* ------------------------------------------------------------------ */

function giftDto(g: Row): GiftTransfer {
  return {
    id: g.id, fromId: g.from_id, fromName: g.from_name,
    toId: g.to_id, toName: g.to_name, toHandle: g.to_handle,
    qty: g.qty, unitFare: g.unit_fare, ref: g.ref, status: g.status,
    at: ms(g.at),
  }
}

export const gifts = {
  async findRecipient(query: string): Promise<RiderProfile[]> {
    const rows = await rpc<Row[]>('directory_search', { p_q: query })
    // Minimal DTO only — never email/phone (plan §8.5). Cast to the mock's
    // RiderProfile[] surface; UI reads id/fullName/username/handle.
    return rows.map((r) => ({
      id: r.id,
      role: 'rider',
      fullName: r.full_name,
      username: r.username,
      email: '',
      phone: '',
      handle: r.handle,
      status: 'active',
      createdAt: 0,
    })) as RiderProfile[]
  },

  async send(_senderId: string, toId: string, qty: number): Promise<GiftTransfer> {
    const row = await rpc<Row>('send_gift', {
      p_to_id: toId, p_qty: qty, p_idempotency_key: crypto.randomUUID(),
    })
    return giftDto(row)
  },
}

/* ------------------------------------------------------------------ */
/* Rides                                                               */
/* ------------------------------------------------------------------ */

export const rides = {
  async list(_userId: string): Promise<RideRecord[]> {
    online()
    const { data, error } = await from('rides')
      .select('*').order('at', { ascending: false }).limit(50)
    if (error) throw toApiError(error)
    return ((data ?? []) as Row[]).map(rideDto)
  },

  async weeklySummary(_userId: string) {
    return rpc('rides_summary', { p_days: 7 })
  },

  async receipt(userId: string, ticketId: string): Promise<{
    ticket: IssuedTicket
    ride?: RideRecord
  }> {
    const ticket = await tickets.get(userId, ticketId)
    if (!ticket) throw new ApiError('NOT_FOUND', 'Receipt not found')
    online()
    const { data } = await from('rides')
      .select('*').eq('ticket_id', ticketId).maybeSingle()
    return { ticket, ride: data ? rideDto(data as Row) : undefined }
  },
}

/* ------------------------------------------------------------------ */
/* Drivers                                                             */
/* ------------------------------------------------------------------ */

async function loadPublicKeys(): Promise<Record<string, JsonWebKey>> {
  try {
    const raw = localStorage.getItem('shuttlr:signing-keys')
    if (raw) {
      const parsed = JSON.parse(raw) as { at: number; keys: Record<string, JsonWebKey> }
      if (Date.now() - parsed.at < 3_600_000) return parsed.keys
    }
  } catch {
    /* refetch below */
  }
  const data = await callEdge<{ keys: Array<{ kid: string; publicKeyJwk: JsonWebKey }> }>(
    'keys-current', {},
  ).catch(async () => {
    const { data, error } = await sb().functions.invoke('keys-current', { body: {} })
    if (error) throw toApiError(error)
    return data as { keys: Array<{ kid: string; publicKeyJwk: JsonWebKey }> }
  })
  const keys: Record<string, JsonWebKey> = {}
  for (const k of data.keys ?? []) keys[k.kid] = k.publicKeyJwk
  try {
    localStorage.setItem('shuttlr:signing-keys', JSON.stringify({ at: Date.now(), keys }))
  } catch {
    /* ignore */
  }
  return keys
}

export const drivers = {
  async register(input: {
    fullName: string; phone: string; driverId: string
  }): Promise<DriverApplication> {
    const a = await rpc<Row>('driver_apply', {
      p_full_name: input.fullName,
      p_phone: input.phone,
      p_driver_id: input.driverId,
    })
    return {
      id: a.id, fullName: a.full_name, phone: a.phone, driverId: a.driver_id,
      status: a.status, submittedAt: ms(a.submitted_at),
      ...(a.bus_assignment_id ? { busAssignmentId: a.bus_assignment_id } : {}),
      ...(a.notes ? { notes: a.notes } : {}),
    }
  },

  async dashboard(driverId: string): Promise<DriverDashboard> {
    online()
    const agg = await rpc<{ trips_today: number; earnings_today: number; history_count: number }>(
      'driver_dashboard', {},
    )
    const { data: driverRow } = await from('drivers').select('*').eq('id', driverId).maybeSingle()
    if (!driverRow) throw new ApiError('NOT_FOUND', 'Driver not found')
    const driver = driverDto(driverRow as Row)
    let bus: Bus | undefined
    let routeLabel: string | undefined
    if (driver.busId) {
      const { data: busRow } = await from('buses').select('*').eq('id', driver.busId).maybeSingle()
      if (busRow) {
        bus = busDto(busRow as Row, undefined, driver.fullName)
        if ((busRow as Row).route_id) {
          const { data: routeRow } = await from('routes')
            .select('label').eq('id', (busRow as Row).route_id).maybeSingle()
          routeLabel = (routeRow as Row | null)?.label
          bus = busDto(busRow as Row, routeLabel, driver.fullName)
        }
      }
    }
    return {
      driver,
      bus,
      routeLabel,
      tripsToday: agg.trips_today,
      earningsToday: agg.earnings_today,
      queueSize: 0, // mock parity: the queue lives in IndexedDB (lib/idb)
      historyCount: agg.history_count,
    }
  },

  async dailyTrips(_driverId: string) {
    return rpc('driver_daily_trips', {})
  },

  async rideHistory(_driverId: string): Promise<RideRecord[]> {
    online()
    const { data, error } = await from('rides')
      .select('*').order('at', { ascending: false }).limit(60)
    if (error) throw toApiError(error)
    return ((data ?? []) as Row[]).map(rideDto)
  },

  async scanHistory(_driverId: string): Promise<ScanAttempt[]> {
    online()
    const { data, error } = await from('scans')
      .select('*').order('at', { ascending: false }).limit(60)
    if (error) throw toApiError(error)
    return ((data ?? []) as Row[]).map((s) => ({
      id: s.id, driverId: s.driver_id, ticketId: s.ticket_id ?? '',
      at: ms(s.at), result: s.result, passengers: s.passengers, offline: s.offline,
    }))
  },

  async verifyOnline(input: { qr: string; driverId: string }): Promise<{
    outcome: 'accepted' | 'already-used' | 'expired' | 'rejected' | 'invalid'
    ticket?: IssuedTicket
    message: string
    passengers?: number
  }> {
    void input.driverId
    const res = await callEdge<{
      outcome: 'accepted' | 'already-used' | 'expired' | 'rejected' | 'invalid'
      message: string
      passengers?: number
      ticketId?: string
    }>('scan-verify', { qr: input.qr })

    let ticket: IssuedTicket | undefined
    if (res.ticketId && (res.outcome === 'accepted' || res.outcome === 'already-used')) {
      try {
        const { data } = await from('rides')
          .select('*').eq('ticket_id', res.ticketId)
          .order('at', { ascending: false }).limit(1).maybeSingle()
        if (data) {
          const ride = rideDto(data as Row)
          ticket = {
            id: ride.ticketId,
            routeId: ride.routeId, routeLabel: ride.routeLabel,
            from: '', to: '', passengers: ride.passengers,
            fareEach: ride.fareEach, amount: ride.amount,
            state: 'used', source: 'ride',
            riderId: ride.riderId, riderName: ride.riderName,
            issuedAt: ride.at, expiresAt: ride.at,
          } as IssuedTicket
        }
      } catch {
        /* ticket stub is display-only; outcome/message carry the result */
      }
    }
    return { ...res, ticket }
  },

  async redeemOfflineCredential(input: {
    qr: string
    driverId: string
    localConsumedIds: string[]
  }): Promise<{
    outcome: 'accepted' | 'offline-verified' | 'duplicate-local' | 'expired' | 'rejected' | 'invalid'
    payload?: { tid: string; from: string; to: string; pax: number; scope: string }
    message: string
  }> {
    online()
    void input.driverId
    const keys = await loadPublicKeys()
    const result = await verifySerializedCredentialWithKeys(input.qr, keys)
    if (!result.ok || !result.payload) {
      if (result.payload && result.reason === 'expired') {
        return { outcome: 'expired', message: 'This offline credential has expired' }
      }
      return { outcome: 'invalid', message: 'This QR is not a valid Shuttlr credential' }
    }
    const p = result.payload
    const payload = { tid: p.tid, from: p.from, to: p.to, pax: p.pax, scope: p.scope }
    if (input.localConsumedIds.includes(p.tid)) {
      return { outcome: 'duplicate-local', message: 'Already scanned on this device', payload }
    }
    // Production fix (plan §2.2 #10): offline redemption requires offline scope.
    if (p.scope !== 'offline') {
      return { outcome: 'rejected', message: 'This ticket cannot be redeemed offline', payload }
    }
    return {
      outcome: 'offline-verified',
      message: 'Offline credential accepted — sync when back online',
      payload,
    }
  },

  async syncOfflineScans(input: {
    driverId: string
    scans: { id: string; qr: string; at: number; consumedLocally: boolean }[]
  }): Promise<{
    synced: number
    duplicates: number
    results: { id: string; outcome: 'verified' | 'duplicate' | 'already-used' | 'invalid' }[]
  }> {
    void input.driverId
    const res = await callEdge<{
      synced: number
      duplicates: number
      results: Array<{ id: string; clientScanId: string; outcome: string }>
    }>('scan-sync', {
      scans: input.scans.map((s) => ({ clientScanId: s.id, qr: s.qr, at: s.at })),
    })
    return {
      synced: res.synced,
      duplicates: res.duplicates,
      results: (res.results ?? []).map((r) => ({
        id: r.id ?? r.clientScanId,
        outcome: r.outcome as 'verified' | 'duplicate' | 'already-used' | 'invalid',
      })),
    }
  },

  async issuePreviewCredential(_markUsed = false): Promise<{ qr: string; ticketId: string }> {
    throw new ApiError('INVALID', 'Preview credentials are not available in supabase mode')
  },
}

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

function flaggedDto(f: Row): FlaggedTicket {
  const raised = new Date(f.raised_at)
  const time =
    raised.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Africa/Lagos' }) +
    ' · ' +
    raised.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })
  return {
    id: f.id, ticketRef: f.ticket_ref, issue: f.issue, time,
    bus: f.bus ?? '', driver: f.driver ?? '', status: f.status,
    raisedAt: ms(f.raised_at),
  }
}

export const admin = {
  async overview() {
    return rpc('admin_overview', {})
  },
  async revenue() {
    return rpc('admin_revenue', {})
  },
  async demand() {
    return rpc('admin_demand', {})
  },

  async routes(): Promise<RouteInfo[]> {
    return routesWithBuses()
  },

  async setRouteStatus(routeId: string, status: RouteInfo['status']): Promise<RouteInfo> {
    const row = await rpc<Row>('admin_set_route_status', {
      p_route_id: routeId, p_status: status,
    })
    const buses = await select<Row>('buses', 'id,route_id')
    return routeDto(row, buses.filter((b) => b.route_id === row.id).map((b) => b.id))
  },

  async fareConfig(): Promise<FareConfig> {
    return wallet.fareConfig()
  },

  async fareRules(): Promise<FareRule[]> {
    online()
    const rows = await select<Row>('fare_rules', '*')
    return rows.map((r) => ({
      id: r.id, name: r.name, scope: r.scope, amount: r.amount,
      status: r.status, updatedAt: ms(r.updated_at),
    }))
  },

  async publishFare(ruleId: string): Promise<FareRule> {
    const r = await rpc<Row>('admin_publish_fare_rule', { p_rule_id: ruleId })
    return {
      id: r.id, name: r.name, scope: r.scope, amount: r.amount,
      status: r.status, updatedAt: ms(r.updated_at),
    }
  },

  async driverApplications(): Promise<DriverApplication[]> {
    online()
    const { data, error } = await from('driver_applications')
      .select('*').order('submitted_at', { ascending: false })
    if (error) throw toApiError(error)
    return ((data ?? []) as Row[]).map((a) => ({
      id: a.id, fullName: a.full_name, phone: a.phone, driverId: a.driver_id,
      status: a.status, submittedAt: ms(a.submitted_at),
      ...(a.bus_assignment_id ? { busAssignmentId: a.bus_assignment_id } : {}),
      ...(a.notes ? { notes: a.notes } : {}),
    }))
  },

  async reviewApplication(
    _adminEmail: string,
    applicationId: string,
    decision: 'approve' | 'reject',
    busId?: string,
  ): Promise<DriverApplication> {
    if (decision === 'approve') {
      await callEdge('driver-provision', {
        action: 'approve-driver', applicationId, busId: busId ?? null,
      })
    } else {
      await rpc('admin_review_application', {
        p_application_id: applicationId, p_decision: 'rejected',
        p_auth_id: null, p_bus_id: null,
      })
    }
    online()
    const { data, error } = await from('driver_applications')
      .select('*').eq('id', applicationId).maybeSingle()
    if (error) throw toApiError(error)
    if (!data) throw new ApiError('NOT_FOUND', 'Application not found')
    const a = data as Row
    return {
      id: a.id, fullName: a.full_name, phone: a.phone, driverId: a.driver_id,
      status: a.status, submittedAt: ms(a.submitted_at),
      ...(a.bus_assignment_id ? { busAssignmentId: a.bus_assignment_id } : {}),
      ...(a.notes ? { notes: a.notes } : {}),
    }
  },

  async drivers(): Promise<DriverProfile[]> {
    online()
    const rows = await select<Row>('drivers', '*')
    return rows.map(driverDto)
  },

  async buses(): Promise<Bus[]> {
    return busesWithNames()
  },

  async assignBus(_adminEmail: string, busId: string, driverId: string): Promise<Bus> {
    const row = await rpc<Row>('admin_assign_bus', {
      p_bus_id: busId, p_driver_id: driverId,
    })
    const all = await busesWithNames()
    return all.find((b) => b.id === row.id) ?? busDto(row)
  },

  async rideRecords(limit = 28): Promise<RideRecord[]> {
    online()
    const rows = await select<Row>('rides', '*')
    return rows
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, limit)
      .map(rideDto)
  },

  async recordRide(): Promise<never> {
    throw new ApiError('INVALID', 'Ride records are created only by scan verification')
  },

  async flagged(filter?: FlaggedTicket['status'] | 'all'): Promise<FlaggedTicket[]> {
    online()
    let q = from('flagged_tickets').select('*').order('raised_at', { ascending: false })
    if (filter && filter !== 'all') q = q.eq('status', filter)
    const { data, error } = await q
    if (error) throw toApiError(error)
    return ((data ?? []) as Row[]).map(flaggedDto)
  },

  async resolveFlag(flagId: string, decision: 'resolve' | 'reject'): Promise<FlaggedTicket> {
    const row = await rpc<Row>('admin_resolve_flag', {
      p_flag_id: flagId, p_decision: decision,
    })
    return flaggedDto(row)
  },

  async counts() {
    return rpc('admin_counts', {})
  },
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

const DEFAULT_PREFS: NotificationPreferences = {
  wallet: true, tickets: true, rides: true,
  account: true, driver: true, system: true, pushEnabled: false,
}

function prefsDto(r: Row | null): NotificationPreferences {
  if (!r) return { ...DEFAULT_PREFS }
  return {
    wallet: r.wallet !== false, tickets: r.tickets !== false, rides: r.rides !== false,
    account: r.account !== false, driver: r.driver !== false, system: r.system !== false,
    pushEnabled: r.push_enabled === true,
  }
}

export const notifications = {
  async list(_userId: string, limit = 60) {
    online()
    const { data, error } = await from('notifications')
      .select('*').order('at', { ascending: false }).limit(limit)
    if (error) throw toApiError(error)
    return ((data ?? []) as Row[]).map((n) => ({
      id: n.id, category: n.category, title: n.title, body: n.body,
      at: ms(n.at), read: n.read === true,
      ...(n.url ? { url: n.url } : {}),
    }))
  },

  async unreadCount(_userId: string): Promise<number> {
    online()
    const { count, error } = await from('notifications')
      .select('id', { count: 'exact', head: true }).eq('read', false)
    if (error) throw toApiError(error)
    return count ?? 0
  },

  async markRead(_userId: string, notificationId: string): Promise<void> {
    online()
    const { error } = await from('notifications')
      .update({ read: true }).eq('id', notificationId)
    if (error) throw toApiError(error)
  },

  async markAllRead(_userId: string): Promise<void> {
    online()
    const { error } = await from('notifications')
      .update({ read: true }).eq('read', false)
    if (error) throw toApiError(error)
  },

  async preferences(_userId: string): Promise<NotificationPreferences> {
    online()
    const profileId = await currentProfileId()
    const { data, error } = await from('notification_preferences')
      .select('*').eq('user_id', profileId).maybeSingle()
    if (error) throw toApiError(error)
    return prefsDto(data as Row | null)
  },

  async setPreferences(
    _userId: string,
    prefs: NotificationPreferences,
  ): Promise<NotificationPreferences> {
    online()
    const profileId = await currentProfileId()
    const merged = { ...DEFAULT_PREFS, ...prefs }
    const { data, error } = await from('notification_preferences')
      .upsert(
        {
          user_id: profileId,
          wallet: merged.wallet, tickets: merged.tickets, rides: merged.rides,
          account: merged.account, driver: merged.driver, system: merged.system,
          push_enabled: merged.pushEnabled,
        },
        { onConflict: 'user_id' },
      )
      .select('*').maybeSingle()
    if (error) throw toApiError(error)
    return prefsDto(data as Row | null)
  },

  async saveSubscription(
    _userId: string,
    subscription: unknown,
  ): Promise<{ durable: boolean }> {
    const sub = subscription as { endpoint?: string; keys?: Record<string, string> }
    const data = await callEdge<{ durable: boolean }>('push-subscribe', {
      action: 'subscribe',
      subscription: { endpoint: sub?.endpoint, keys: sub?.keys },
    })
    try {
      if (sub?.endpoint) localStorage.setItem('shuttlr:push-endpoint', sub.endpoint)
    } catch {
      /* ignore */
    }
    return { durable: data.durable === true }
  },

  async removeSubscription(_userId: string): Promise<void> {
    let endpoint: string | null = null
    try {
      endpoint = localStorage.getItem('shuttlr:push-endpoint')
    } catch {
      endpoint = null
    }
    if (!endpoint) return
    await callEdge('push-subscribe', { action: 'unsubscribe', endpoint })
    try {
      localStorage.removeItem('shuttlr:push-endpoint')
    } catch {
      /* ignore */
    }
  },

  async deliverLocal(title: string, body: string, url?: string): Promise<boolean> {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return false
    if (Notification.permission !== 'granted') return false
    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready
        await registration.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag: 'shuttlr-local',
          data: { url: url ?? '/app/notifications' },
        })
        return true
      }
      return false
    } catch {
      return false
    }
  },
}

/* ------------------------------------------------------------------ */
/* Catalog                                                             */
/* ------------------------------------------------------------------ */

export const routes = {
  async listActive(): Promise<RouteInfo[]> {
    const all = await routesWithBuses()
    return all.filter((r) => r.status === 'active')
  },

  async get(routeId: string): Promise<RouteInfo | null> {
    online()
    const { data, error } = await from('routes').select('*').eq('id', routeId).maybeSingle()
    if (error) throw toApiError(error)
    if (!data) return null
    const buses = await select<Row>('buses', 'id,route_id')
    return routeDto(data as Row, buses.filter((b) => b.route_id === routeId).map((b) => b.id))
  },
}

function supportDto(s: Row): SupportRequest {
  return {
    id: s.id, topic: s.topic as SupportTopic, subject: s.subject ?? '',
    message: s.message, ref: s.ref, status: s.status, at: ms(s.at),
  }
}

export const support = {
  async submit(input: {
    userId: string; topic: SupportTopic; subject: string; message: string
  }): Promise<SupportRequest> {
    void input.userId
    const row = await rpc<Row>('support_submit', {
      p_topic: input.topic, p_subject: input.subject, p_message: input.message,
    })
    return supportDto(row)
  },

  async list(_userId: string): Promise<SupportRequest[]> {
    online()
    const { data, error } = await from('support_requests')
      .select('*').order('at', { ascending: false })
    if (error) throw toApiError(error)
    return ((data ?? []) as Row[]).map(supportDto)
  },
}

export const directory = {
  async checkUsername(
    username: string,
    exceptUserId?: string,
  ): Promise<'available' | 'taken'> {
    online()
    const value = username.trim().toLowerCase()
    if (exceptUserId) {
      try {
        const { data } = await from('riders').select('username').eq('id', exceptUserId).maybeSingle()
        if ((data as Row | null)?.username === value) return 'available'
      } catch {
        /* fall through to the RPC check */
      }
    }
    const available = await rpc<boolean>('username_available', { p_username: value })
    return available ? 'available' : 'taken'
  },
}
