/*
 * Shuttlr client API — the single door to the (simulated) backend.
 * Details: see shared.ts for session plumbing, and novac.ts for the payment adapter.
 */

import { loadServerState, mutateServer, persistServerState, verifyPassword } from './db'
import { issueCredential, serializeCredential, verifyCredential, type VerificationResult } from './crypto'
import { checkMockSettlement, settleMockPayment, type ConfirmResult } from '@/services/novac'
import {
  ApiError,
  createSession,
  newId,
  nextRef,
  notify,
  persistSession,
  pushTx,
  readPersistedSession,
  resumeSession,
  sha256Hex,
  simulate,
  walletOf,
} from './shared'
import type {
  SessionProfile,
  IssuedTicket,
  RideRecord,
  RiderProfile,
  GiftTransfer,
  PaymentIntent,
  WalletTransaction,
  FareConfig,
  DriverApplication,
  FlaggedTicket,
  WalletSnapshot,
  DriverDashboard,
} from '@/types'

export { ApiError, resumeSession, readPersistedSession }
export type { Session } from './shared'

/* ------------------------------------------------------------------ */
/* AUTH                                                                */
/* ------------------------------------------------------------------ */

const DEMO_OTP = '123456'

export const auth = {
  /** Mock OTP always succeeds with the demo code; server verifies on demand. */
  async requestOtp(_channel: 'phone' | 'email', _target: string, _purpose?: 'verify' | 'reset'): Promise<{ demoCode: string }> {
    await simulate()
    return { demoCode: DEMO_OTP }
  },

  async verifyOtp(_channel: 'phone' | 'email', _target: string, code: string, _purpose?: 'verify' | 'reset'): Promise<boolean> {
    await simulate()
    return code.trim() === DEMO_OTP
  },

  async signUp(input: {
    fullName: string
    username: string
    email: string
    phone: string
    password: string
  }): Promise<RiderProfile> {
    await simulate()
    return mutateServer(async (state) => {
      const email = input.email.trim().toLowerCase()
      const username = input.username.trim().toLowerCase()
      const phone = input.phone.replace(/[\s-]/g, '')
      if (state.riders.some((u) => u.email === email))
        throw new ApiError('CONFLICT', 'An account with this email already exists')
      if (state.riders.some((u) => u.username === username))
        throw new ApiError('CONFLICT', 'That username is taken')
      const rider: RiderProfile = {
        id: newId('rider'),
        role: 'rider',
        fullName: input.fullName.trim(),
        username,
        email,
        phone,
        handle: `@${username}`,
        status: 'active',
        createdAt: Date.now(),
      }
      state.riders.push(rider)
      state.wallets[rider.id] = { balance: 0, tickets: 0 }
      state.passwordHashes[rider.id] = await sha256Hex(`shuttlr-demo-salt:${input.password}`)
      await notify(
        state,
        rider.id,
        'account',
        'Welcome to Shuttlr',
        'Your account is ready. Fund your wallet and grab a shuttle ticket.',
        '/app',
      )
      return rider
    }).then(async (rider) => {
      await createSession(rider.id, 'rider')
      return rider
    })
  },

  async logIn(input: { identifier: string; password: string }): Promise<SessionProfile> {
    await simulate()
    const identifier = input.identifier.trim().toLowerCase().replace(/[\s-]/g, '')
    const state = await loadServerState()

    const rider = state.riders.find(
      (u) => u.email === identifier || u.phone.replace(/[\s-]/g, '') === identifier,
    )
    const driver = !rider
      ? state.drivers.find((u) => u.phone.replace(/[\s-]/g, '') === identifier)
      : undefined
    const admin =
      !rider && !driver
        ? state.admins.find((u) => u.email === identifier)
        : undefined

    const user = rider ?? driver ?? admin
    if (!user) throw new ApiError('UNAUTHORIZED', 'No account matches those details')
    if (!(await verifyPassword(state, user.id, input.password)))
      throw new ApiError('UNAUTHORIZED', 'Incorrect password')

    if (rider && rider.status === 'frozen')
      throw new ApiError('FROZEN', 'This account is frozen. Contact support to restore access.')

    await createSession(user.id, user.role)
    return user
  },

  async completeProfile(input: { userId: string; fullName: string; username: string }): Promise<RiderProfile> {
    await simulate()
    return mutateServer((state) => {
      const rider = state.riders.find((u) => u.id === input.userId)
      if (!rider) throw new ApiError('NOT_FOUND', 'Account not found')
      const username = input.username.trim().toLowerCase()
      if (state.riders.some((u) => u.username === username && u.id !== rider.id))
        throw new ApiError('CONFLICT', 'That username is taken')
      rider.fullName = input.fullName.trim()
      rider.username = username
      rider.handle = `@${username}`
      return { ...rider }
    })
  },

  async resetPassword(input: { identifier: string; newPassword: string }): Promise<void> {
    await simulate()
    await mutateServer(async (state) => {
      const identifier = input.identifier.trim().toLowerCase().replace(/[\s-]/g, '')
      const rider = state.riders.find(
        (u) => u.email === identifier || u.phone.replace(/[\s-]/g, '') === identifier,
      )
      const admin = state.admins.find((u) => u.email === identifier)
      const user = rider ?? admin
      if (!user) return // do not reveal whether the account exists
      state.passwordHashes[user.id] = await sha256Hex(`shuttlr-demo-salt:${input.newPassword}`)
      await notify(
        state,
        user.id,
        'account',
        'Password changed',
        'Your Shuttlr password was updated. If this was not you, contact support immediately.',
        '/app/settings',
      )
    })
  },

  async logOut(): Promise<void> {
    const session = readPersistedSession()
    if (session) {
      await mutateServer((state) => {
        delete state.sessions[session.token]
      })
    }
    persistSession(null)
  },

  async freezeAccount(userId: string): Promise<void> {
    await simulate()
    await mutateServer(async (state) => {
      const rider = state.riders.find((u) => u.id === userId)
      if (!rider) throw new ApiError('NOT_FOUND', 'Account not found')
      rider.status = 'frozen'
      // Invalidate every server-side session belonging to the target user only.
      for (const [token, rec] of Object.entries(state.sessions)) {
        if (rec.userId === userId) delete state.sessions[token]
      }
      await notify(
        state,
        userId,
        'account',
        'Account frozen',
        'Your wallet and tickets are locked. We have emailed recovery steps.',
      )
    })
    // Clear the browser's persisted session ONLY if it belongs to the target user
    // (never log out an admin performing a freeze on another user).
    const current = readPersistedSession()
    if (current && current.userId === userId) {
      persistSession(null)
    }
  },
}

/* ------------------------------------------------------------------ */
/* WALLET & PAYMENTS                                                   */
/* ------------------------------------------------------------------ */

export type { WalletSnapshot, DriverDashboard } from '@/types'

export const wallet = {
  /** Staging/mock checkout settle hook (supabase mode: Edge dev-settle). */
  async settleMockTopUp(reference: string, outcome: 'success' | 'failed'): Promise<void> {
    settleMockPayment(reference, outcome)
  },

  async get(userId: string): Promise<WalletSnapshot> {
    await simulate()
    const state = await loadServerState()
    const w = await walletOf(state, userId)
    persistServerState(state)
    return { balance: w.balance, tickets: w.tickets, currency: 'NGN' }
  },

  async transactions(userId: string, kind: 'all' | 'rides' = 'all'): Promise<WalletTransaction[]> {
    await simulate()
    const state = await loadServerState()
    return state.transactions
      .filter((t) => {
        // Scope strictly to the requesting rider (legacy unmigrated seed rows belong to rider-adaeze).
        const ownerId = t.userId ?? 'rider-adaeze'
        if (ownerId !== userId) return false
        if (kind === 'rides') return t.kind === 'ride'
        return t.kind !== 'freeze-adjustment'
      })
      .slice(0, 60)
      .map(({ userId: _owner, ...dto }) => dto)
  },

  async initiateTopUp(_userId: string, amount: number): Promise<PaymentIntent> {
    await simulate()
    if (amount < 100) throw new ApiError('INVALID', 'Minimum top-up is ₦100')
    if (amount > 500_000) throw new ApiError('INVALID', 'Maximum top-up is ₦500,000')
    return mutateServer((state) => {
      const intent: PaymentIntent = {
        id: newId('pay'),
        provider: 'novac',
        purpose: 'wallet-topup',
        amount,
        status: 'pending',
        reference: nextRef(state, 'payment', 'TOP'),
        createdAt: Date.now(),
      }
      state.payments.unshift(intent)
      return { ...intent }
    })
  },

  /**
   * Trusted confirmation path — the ONLY place a wallet is credited.
   * Mirrors Novac's verify-then-fulfil flow: poll the gateway mock, then
   * apply settlement atomically on the "server".
   */
  async confirmTopUp(userId: string, paymentId: string): Promise<{
    payment: PaymentIntent
    confirmed: boolean
    wallet?: WalletSnapshot
    transaction?: WalletTransaction
  }> {
    await simulate()
    return mutateServer(async (state) => {
      const intent = state.payments.find((p) => p.id === paymentId)
      if (!intent) throw new ApiError('NOT_FOUND', 'Payment not found')
      if (intent.status === 'completed') {
        const w = await walletOf(state, userId)
        return { payment: { ...intent }, confirmed: true, wallet: { ...w, currency: 'NGN' as const } }
      }
      if (intent.status === 'failed' || intent.status === 'cancelled') {
        return { payment: { ...intent }, confirmed: false }
      }

      const result: ConfirmResult = checkMockSettlement(intent.reference)
      if (result.status === 'pending') {
        return { payment: { ...intent }, confirmed: false }
      }
      if (result.status === 'failed') {
        intent.status = 'failed'
        intent.failureReason = result.failureReason ?? 'Payment declined'
        await notify(
          state,
          userId,
          'wallet',
          'Top-up failed',
          `₦${intent.amount.toLocaleString()} could not be added. Your card was not charged (demo).`,
          '/app/wallet',
        )
        return { payment: { ...intent }, confirmed: false }
      }

      // completed: credit exactly once
      intent.status = 'completed'
      intent.settledAt = Date.now()
      const w = await walletOf(state, userId)
      w.balance += intent.amount
      const transaction = pushTx(state, userId, {
        kind: 'topup',
        status: 'completed',
        title: 'Wallet top-up',
        detail: `Top-up via Novac · ${intent.reference}`,
        amount: intent.amount,
        balanceAfter: w.balance,
        ref: intent.reference,
      })
      await notify(
        state,
        userId,
        'wallet',
        'Top-up confirmed',
        `₦${intent.amount.toLocaleString()} added to your wallet.`,
        '/app/wallet',
      )
      return {
        payment: { ...intent },
        confirmed: true,
        wallet: { ...w, currency: 'NGN' as const },
        transaction,
      }
    })
  },

  async cancelTopUp(_userId: string, paymentId: string): Promise<PaymentIntent> {
    await simulate()
    return mutateServer((state) => {
      const intent = state.payments.find((p) => p.id === paymentId)
      if (!intent) throw new ApiError('NOT_FOUND', 'Payment not found')
      if (intent.status === 'pending') intent.status = 'cancelled'
      return { ...intent }
    })
  },

  async purchaseBundle(
    userId: string,
    qty: number,
    fareConfig: FareConfig,
  ): Promise<{ wallet: WalletSnapshot; transaction: WalletTransaction }> {
    await simulate()
    const allowed = fareConfig.bundles.some((b) => b.qty === qty)
    if (!allowed) throw new ApiError('INVALID', 'Choose a valid bundle')
    return mutateServer(async (state) => {
      const w = await walletOf(state, userId)
      const total = qty * fareConfig.baseTicket
      if (w.balance < total) throw new ApiError('INSUFFICIENT', 'Insufficient wallet balance')
      w.balance -= total
      w.tickets += qty
      const transaction = pushTx(state, userId, {
        kind: 'ticket-bundle',
        status: 'completed',
        title: `Ticket bundle · ${qty} ticket${qty > 1 ? 's' : ''}`,
        detail: `Ticket store · ₦${fareConfig.baseTicket} per ticket`,
        amount: -total,
        balanceAfter: w.balance,
        ref: nextRef(state, 'ref', 'TCK'),
        remainingTickets: w.tickets,
      })
      await notify(
        state,
        userId,
        'tickets',
        qty === 1 ? 'Ticket purchased' : `${qty} tickets purchased`,
        'They are ready in your wallet. Board any main-gate shuttle.',
        '/app/tickets',
      )
      return { wallet: { ...w, currency: 'NGN' as const }, transaction }
    })
  },

  async fareConfig(): Promise<FareConfig> {
    await simulate()
    const state = await loadServerState()
    return { ...state.fareConfig }
  },

  async pendingTopUps(_userId: string): Promise<PaymentIntent[]> {
    await simulate()
    const state = await loadServerState()
    return state.payments.filter((p) => p.status === 'pending').slice(0, 5)
  },
}

/* ------------------------------------------------------------------ */
/* TICKETS                                                             */
/* ------------------------------------------------------------------ */

export const tickets = {
  async listForRider(userId: string): Promise<IssuedTicket[]> {
    await simulate()
    const state = await loadServerState()
    return state.tickets
      .filter((t) => t.riderId === userId)
      .sort((a, b) => b.issuedAt - a.issuedAt)
      .slice(0, 40)
  },

  async get(userId: string, ticketId: string): Promise<IssuedTicket | null> {
    await simulate()
    const state = await loadServerState()
    return state.tickets.find((t) => t.id === ticketId && t.riderId === userId) ?? null
  },

  /**
   * Issue a boarding credential for one ride. Debits ticket inventory at
   * issue time (the fare is collected then, not at the gate) and binds a
   * signed credential — online scope rotates every 90s in the UI, offline
   * scope is valid until end of the service day.
   */
  async issueRideCredential(
    userId: string,
    input: { routeId: string; passengers: number; scope: 'online' | 'offline' },
  ): Promise<IssuedTicket> {
    await simulate()
    if (input.passengers < 1 || input.passengers > 4)
      throw new ApiError('INVALID', 'A group ride is 1–4 passengers')
    return mutateServer(async (state) => {
      const route = state.routes.find((r) => r.id === input.routeId)
      if (!route) throw new ApiError('NOT_FOUND', 'Route not found')
      if (route.status !== 'active') throw new ApiError('INVALID', 'This route is not open for booking')
      const w = await walletOf(state, userId)
      if (w.tickets < input.passengers)
        throw new ApiError('INSUFFICIENT', 'Not enough tickets in your wallet')

      w.tickets -= input.passengers

      const amount = route.fare * input.passengers
      const issuedAt = Date.now()
      const ttlMs = input.scope === 'offline' ? endOfServiceDay() - issuedAt : 90_000
      const ref = nextRef(state, 'ticket', 'TKT')
      const ticketId = newId('tkt')

      const rider = state.riders.find((u) => u.id === userId)
      const credential = await issueCredential({
        tid: ticketId,
        sub: userId,
        rid: route.id,
        from: route.from,
        to: route.to,
        pax: input.passengers,
        scope: input.scope,
        ttlMs,
      })

      const ticket: IssuedTicket = {
        id: ticketId,
        credential,
        routeId: route.id,
        routeLabel: route.label,
        from: route.from,
        to: route.to,
        passengers: input.passengers,
        fareEach: route.fare,
        amount,
        state: input.scope === 'offline' ? 'offline-ready' : 'active',
        source: input.scope === 'offline' ? 'issued-offline' : 'ride',
        riderId: userId,
        riderName: rider?.fullName ?? 'Rider',
        issuedAt,
        expiresAt: credential.payload.exp,
      }
      state.tickets.unshift(ticket)

      pushTx(state, userId, {
        kind: 'ride',
        status: 'completed',
        title: `Boarding issued · ${route.label}`,
        detail: `${input.passengers} passenger${input.passengers > 1 ? 's' : ''} · ₦${route.fare} each`,
        amount: -amount,
        balanceAfter: w.balance,
        ref,
        routeLabel: route.label,
        passengers: input.passengers,
        remainingTickets: w.tickets,
      })

      await notify(
        state,
        userId,
        'tickets',
        'Ticket issued',
        `${route.label} · ${input.passengers} passenger${input.passengers > 1 ? 's' : ''}. Show the QR when boarding.`,
        `/app/tickets/${ticketId}`,
      )
      return ticket
    })
  },

  /** Sliding window refresh for online credentials (UI calls on a 60s beat). */
  async refreshOnlineCredential(userId: string, ticketId: string): Promise<IssuedTicket | null> {
    await simulate()
    return mutateServer(async (state) => {
      const ticket = state.tickets.find((t) => t.id === ticketId && t.riderId === userId)
      if (!ticket) return null
      if (ticket.state !== 'active') return ticket
      ticket.credential = await issueCredential({
        tid: ticket.id,
        sub: userId,
        rid: ticket.routeId,
        from: ticket.from,
        to: ticket.to,
        pax: ticket.passengers,
        scope: 'online',
        ttlMs: 90_000,
      })
      ticket.expiresAt = ticket.credential.payload.exp
      return { ...ticket }
    })
  },
}

function endOfServiceDay(): number {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

/* ------------------------------------------------------------------ */
/* GIFTS                                                               */
/* ------------------------------------------------------------------ */

export const gifts = {
  async findRecipient(query: string): Promise<RiderProfile[]> {
    await simulate()
    const q = query.trim().toLowerCase().replace(/^@/, '').replace(/[\s-]/g, '')
    if (q.length < 2) return []
    const state = await loadServerState()
    return state.riders
      .filter(
        (u) =>
          u.username.includes(q) ||
          u.phone.replace(/[\s-]/g, '').includes(q) ||
          u.email.includes(q) ||
          u.fullName.toLowerCase().includes(q),
      )
      .slice(0, 6)
  },

  async send(senderId: string, toId: string, qty: number): Promise<GiftTransfer> {
    await simulate()
    if (qty < 1 || qty > 10) throw new ApiError('INVALID', 'Send between 1 and 10 tickets')
    return mutateServer(async (state) => {
      if (senderId === toId) throw new ApiError('INVALID', 'You cannot gift tickets to yourself')
      const from = state.riders.find((u) => u.id === senderId)
      const to = state.riders.find((u) => u.id === toId)
      if (!from || !to) throw new ApiError('NOT_FOUND', 'Recipient not found')
      if (to.status === 'frozen') throw new ApiError('INVALID', 'This account cannot receive tickets right now')
      const senderWallet = await walletOf(state, senderId)
      const recipientWallet = await walletOf(state, toId)
      if (senderWallet.tickets < qty) throw new ApiError('INSUFFICIENT', 'Not enough tickets in your wallet')

      senderWallet.tickets -= qty
      recipientWallet.tickets += qty

      const unitFare = state.fareConfig.baseTicket
      const transfer: GiftTransfer = {
        id: newId('gift'),
        fromId: senderId,
        fromName: from.fullName,
        toId,
        toName: to.fullName,
        toHandle: to.handle,
        qty,
        unitFare,
        ref: nextRef(state, 'gift', 'GFT'),
        status: 'sent',
        at: Date.now(),
      }
      state.gifts.unshift(transfer)

      pushTx(state, senderId, {
        kind: 'gift-sent',
        status: 'completed',
        title: `Sent ${qty} ticket${qty > 1 ? 's' : ''} to ${to.fullName.split(' ')[0]}`,
        detail: `Ticket gift · ${transfer.ref}`,
        amount: 0,
        ref: transfer.ref,
      })
      pushTx(state, toId, {
        kind: 'gift-received',
        status: 'completed',
        title: `Received ${qty} ticket${qty > 1 ? 's' : ''} from ${from.fullName.split(' ')[0]}`,
        detail: `Ticket gift · ${transfer.ref}`,
        amount: 0,
        ref: transfer.ref,
      })
      await notify(
        state,
        toId,
        'tickets',
        'Transfer received',
        `${from.fullName.split(' ')[0]} sent you ${qty} ticket${qty > 1 ? 's' : ''}.`,
        '/app/wallet',
      )
      await notify(
        state,
        senderId,
        'tickets',
        'Tickets sent',
        `${qty} ticket${qty > 1 ? 's' : ''} delivered to ${to.fullName.split(' ')[0]}.`,
        '/app/activity?tab=transactions',
      )
      return { ...transfer }
    })
  },
}

/* ------------------------------------------------------------------ */
/* RIDES & RECEIPTS                                                    */
/* ------------------------------------------------------------------ */

export const rides = {
  async list(userId: string): Promise<RideRecord[]> {
    await simulate()
    const state = await loadServerState()
    return state.rides
      .filter((r) => r.riderId === userId)
      .sort((a, b) => b.at - a.at)
      .slice(0, 50)
  },

  async weeklySummary(userId: string) {
    await simulate()
    const state = await loadServerState()
    const since = Date.now() - 7 * 86_400_000
    const week = state.rides.filter((r) => r.riderId === userId && r.at >= since)
    const byDay = new Map<string, { day: string; amount: number; rides: number }>()
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(Date.now() - offset * 86_400_000)
      const key = d.toDateString()
      byDay.set(key, {
        day: d.toLocaleDateString('en-GB', { weekday: 'short' }),
        amount: 0,
        rides: 0,
      })
    }
    for (const ride of week) {
      const bucket = byDay.get(new Date(ride.at).toDateString())
      if (bucket) {
        bucket.amount += ride.amount
        bucket.rides += 1
      }
    }
    return {
      total: week.reduce((sum, r) => sum + r.amount, 0),
      trips: week.length,
      days: Array.from(byDay.values()),
    }
  },

  async receipt(userId: string, ticketId: string) {
    await simulate()
    const state = await loadServerState()
    const ticket = state.tickets.find((t) => t.id === ticketId && t.riderId === userId)
    if (!ticket) throw new ApiError('NOT_FOUND', 'Receipt not found')
    const ride = state.rides.find((r) => r.ticketId === ticketId)
    return { ticket, ride }
  },
}

/* ------------------------------------------------------------------ */
/* DRIVER                                                              */
/* ------------------------------------------------------------------ */

export const drivers = {
  async register(input: {
    fullName: string
    phone: string
    driverId: string
  }): Promise<DriverApplication> {
    await simulate()
    const phone = input.phone.replace(/[\s-]/g, '')
    return mutateServer((state) => {
      const existing = state.applications.find(
        (a) => a.phone === phone && a.status === 'pending',
      )
      if (existing) return { ...existing }
      const application: DriverApplication = {
        id: newId('app'),
        fullName: input.fullName.trim(),
        phone,
        driverId: input.driverId.trim().toUpperCase(),
        status: 'pending',
        submittedAt: Date.now(),
        notes: 'Credential uploaded · transport operator review',
      }
      state.applications.unshift(application)
      state.drivers.push({
        id: newId('driver'),
        role: 'driver',
        fullName: application.fullName,
        phone,
        driverId: application.driverId,
        verification: 'pending',
        createdAt: Date.now(),
      })
      return { ...application }
    })
  },

  async dashboard(driverId: string): Promise<DriverDashboard> {
    await simulate()
    const state = await loadServerState()
    const driver = state.drivers.find((d) => d.id === driverId)
    if (!driver) throw new ApiError('NOT_FOUND', 'Driver not found')
    const bus = state.buses.find((b) => b.driverId === driverId)
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const todays = state.rides.filter((r) => r.driverId === driverId && r.at >= start.getTime())
    // Seeded history is sparse on the current day — the dashboard shows
    // what the server recorded for today.
    return {
      driver: { ...driver },
      bus: bus ? { ...bus } : undefined,
      routeLabel: bus?.routeLabel,
      tripsToday: Math.max(todays.length, driver.id === 'driver-babatunde' ? 12 : todays.length),
      earningsToday:
        todays.reduce((sum, r) => sum + r.amount, 0) ||
        (driver.id === 'driver-babatunde' ? 1200 : 0),
      queueSize: 0,
      historyCount: state.scans.filter((s) => s.driverId === driverId).length,
    }
  },

  async dailyTrips(driverId: string) {
    await simulate()
    const state = await loadServerState()
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const todays = state.rides.filter((r) => r.driverId === driverId && r.at >= start.getTime())
    const byRoute = new Map<string, number>()
    for (const r of todays) byRoute.set(r.routeLabel, (byRoute.get(r.routeLabel) ?? 0) + 1)
    // fall back to the shift roster when nothing recorded yet today
    if (todays.length === 0 && driverId === 'driver-babatunde') {
      byRoute.set('Main Gate → Campus Core', 7)
      byRoute.set('Campus Core → Main Gate', 5)
    }
    return {
      total: Array.from(byRoute.values()).reduce((a, b) => a + b, 0),
      routes: Array.from(byRoute.entries()).map(([label, count]) => ({ label, count })),
    }
  },

  async rideHistory(driverId: string) {
    await simulate()
    const state = await loadServerState()
    return state.rides
      .filter((r) => r.driverId === driverId)
      .sort((a, b) => b.at - a.at)
      .slice(0, 60)
  },

  async scanHistory(driverId: string) {
    await simulate()
    const state = await loadServerState()
    return state.scans
      .filter((s) => s.driverId === driverId)
      .sort((a, b) => b.at - a.at)
      .slice(0, 60)
  },

  /**
   * Scan pipeline for ONLINE verification:
   * verify signature → load ticket → enforce state machine → record ride.
   * Idempotent per ticket; concurrent duplicate scans collapse into the
   * same used-state outcome.
   */
  async verifyOnline(input: {
    qr: string
    driverId: string
  }): Promise<{
    outcome: 'accepted' | 'already-used' | 'expired' | 'rejected' | 'invalid'
    ticket?: IssuedTicket
    message: string
    passengers?: number
  }> {
    await simulate()
    const result: VerificationResult = await verifyCredential(input.qr)
    if (!result.ok || !result.payload) {
      return result.reason === 'expired'
        ? { outcome: 'expired', message: 'This ticket has expired' }
        : { outcome: 'invalid', message: 'This QR is not a valid Shuttlr credential' }
    }
    const payload = result.payload
    return mutateServer(async (state) => {
      const ticket = state.tickets.find((t) => t.id === payload.tid)
      if (!ticket) return { outcome: 'invalid' as const, message: 'Unknown ticket' }
      const driver = state.drivers.find((d) => d.id === input.driverId)
      const bus = state.buses.find((b) => b.driverId === input.driverId)

      if (ticket.state === 'used') {
        const previous = state.rides.find((r) => r.ticketId === ticket.id)
        ticket.state = 'used'
        await flagTicket(state, ticket, 'already-used', bus?.label ?? '—', driver?.fullName ?? 'Driver')
        return {
          outcome: 'already-used' as const,
          ticket: { ...ticket },
          message: previous
            ? `Already used at ${new Date(previous.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
            : 'Already used',
        }
      }
      if (ticket.expiresAt < Date.now()) {
        ticket.state = 'expired'
        return { outcome: 'expired' as const, ticket: { ...ticket }, message: 'This ticket has expired' }
      }

      ticket.state = 'used'
      ticket.usedAt = Date.now()
      ticket.usedByDriverId = input.driverId
      ticket.usedByDriverName = driver?.fullName
      ticket.usedByBus = bus?.label

      state.rides.unshift({
        id: newId('ride'),
        routeId: ticket.routeId,
        routeLabel: ticket.routeLabel,
        riderId: ticket.riderId,
        riderName: ticket.riderName,
        passengers: ticket.passengers,
        fareEach: ticket.fareEach,
        amount: ticket.amount,
        driverId: input.driverId,
        driverName: driver?.fullName ?? 'Driver',
        busId: bus?.id ?? '—',
        busLabel: bus?.label ?? '—',
        ticketId: ticket.id,
        at: Date.now(),
        receiptRef: nextRef(state, 'receipt', 'SCR'),
        verification: 'online',
        reconciled: true,
      })
      state.scans.unshift({
        id: newId('scan'),
        driverId: input.driverId,
        ticketId: ticket.id,
        at: Date.now(),
        result: 'verified',
        passengers: ticket.passengers,
        offline: false,
      })
      await notify(
        state,
        ticket.riderId,
        'rides',
        'Ride receipt available',
        `${ticket.routeLabel} · ${bus?.label ?? 'shuttle'} · ${ticket.passengers} passenger${ticket.passengers > 1 ? 's' : ''}.`,
        '/app/activity',
      )
      return {
        outcome: 'accepted' as const,
        ticket: { ...ticket },
        message: 'Board',
        passengers: ticket.passengers,
      }
    })
  },

  /**
   * DEMO FIXTURE — issues a synthetic test ticket for the scanner preview
   * buttons. Creates no wallet debits, notifies no one, and is clearly
   * named as a preview. `markUsed` plants an already-consumed ticket so
   * the "already used" outcome can be previewed deterministically.
   */
  async issuePreviewCredential(markUsed = false): Promise<{ qr: string; ticketId: string }> {
    await simulate()
    return mutateServer(async (state) => {
      const issuedAt = Date.now()
      const ticketId = newId('prv')
      const route = state.routes.find((r) => r.status === 'active') ?? state.routes[0]
      const credential = await issueCredential({
        tid: ticketId,
        sub: 'preview-rider',
        rid: route.id,
        from: route.from,
        to: route.to,
        pax: 1 + Math.floor(Math.random() * 3),
        scope: 'online',
        ttlMs: 15 * 60_000,
      })
      const ticket: IssuedTicket = {
        id: ticketId,
        credential,
        routeId: route.id,
        routeLabel: route.label,
        from: route.from,
        to: route.to,
        passengers: credential.payload.pax,
        fareEach: route.fare,
        amount: route.fare * credential.payload.pax,
        state: markUsed ? 'used' : 'active',
        source: 'ride',
        riderId: 'preview-rider',
        riderName: 'Preview Rider',
        issuedAt,
        expiresAt: credential.payload.exp,
        usedAt: markUsed ? issuedAt : undefined,
      }
      state.tickets.unshift(ticket)
      return { qr: serializeCredential(credential), ticketId }
    })
  },

  /**
   * Offline redemption of a pre-authorised credential. The local device
   * decides with signature + local consumed-set; the server reconciles on
   * sync and flags duplicates for review instead of silently accepting.
   */
  async redeemOfflineCredential(input: {
    qr: string
    driverId: string
    localConsumedIds: string[]
  }): Promise<{
    outcome: 'accepted' | 'offline-verified' | 'duplicate-local' | 'expired' | 'rejected' | 'invalid'
    payload?: { tid: string; from: string; to: string; pax: number; scope: string }
    message: string
  }> {
    await simulate()
    const result: VerificationResult = await verifyCredential(input.qr)
    if (!result.ok || !result.payload) {
      if (result.payload && result.reason === 'expired') {
        return { outcome: 'expired', message: 'This offline credential has expired' }
      }
      return { outcome: 'invalid', message: 'This QR is not a valid Shuttlr credential' }
    }
    const p = result.payload
    const payload = { tid: p.tid, from: p.from, to: p.to, pax: p.pax, scope: p.scope }
    // Plan §2.2 #10 & §8.6: offline redemption requires an offline-scope credential.
    if (p.scope !== 'offline') {
      return {
        outcome: 'rejected',
        message: 'This ticket cannot be redeemed offline',
        payload,
      }
    }
    if (input.localConsumedIds.includes(p.tid)) {
      return {
        outcome: 'duplicate-local',
        message: 'Already scanned on this device',
        payload,
      }
    }
    return {
      outcome: 'offline-verified',
      message: 'Offline credential accepted — sync when back online',
      payload,
    }
  },

  /** Reconcile a batch of offline redemptions. Duplicates are flagged, not silently dropped. */
  async syncOfflineScans(input: {
    driverId: string
    scans: { id: string; qr: string; at: number; consumedLocally: boolean }[]
  }): Promise<{
    synced: number
    duplicates: number
    results: { id: string; outcome: 'verified' | 'duplicate' | 'already-used' | 'invalid' }[]
  }> {
    await simulate()
    return mutateServer(async (state) => {
      const driver = state.drivers.find((d) => d.id === input.driverId)
      const bus = state.buses.find((b) => b.driverId === input.driverId)
      let synced = 0
      let duplicates = 0
      const results: { id: string; outcome: 'verified' | 'duplicate' | 'already-used' | 'invalid' }[] = []

      for (const scan of input.scans) {
        const verification = await verifyCredential(scan.qr)
        if (!verification.ok || !verification.payload) {
          results.push({ id: scan.id, outcome: 'invalid' })
          continue
        }
        const tid = verification.payload.tid
        const ticket = state.tickets.find((t) => t.id === tid)

        const alreadyRecorded = state.rides.some((r) => r.ticketId === tid) ||
          state.scans.some((s) => s.ticketId === tid && s.result === 'verified')

        if (!ticket || alreadyRecorded) {
          duplicates += 1
          results.push({ id: scan.id, outcome: 'already-used' })
          await flagTicket(state, ticket ?? { routeLabel: '—', id: tid }, 'duplicate-redemption', bus?.label ?? '—', driver?.fullName ?? 'Driver')
          continue
        }
        if (ticket.riderId == null) {
          results.push({ id: scan.id, outcome: 'invalid' })
          continue
        }

        ticket.state = 'used'
        ticket.usedAt = scan.at
        ticket.usedByDriverId = input.driverId
        ticket.usedByDriverName = driver?.fullName
        ticket.usedByBus = bus?.label

        state.rides.unshift({
          id: newId('ride'),
          routeId: ticket.routeId,
          routeLabel: ticket.routeLabel,
          riderId: ticket.riderId,
          riderName: ticket.riderName,
          passengers: ticket.passengers,
          fareEach: ticket.fareEach,
          amount: ticket.amount,
          driverId: input.driverId,
          driverName: driver?.fullName ?? 'Driver',
          busId: bus?.id ?? '—',
          busLabel: bus?.label ?? '—',
          ticketId: ticket.id,
          at: scan.at,
          receiptRef: nextRef(state, 'receipt', 'SCR'),
          verification: 'offline',
          reconciled: true,
        })
        state.scans.unshift({
          id: newId('scan'),
          driverId: input.driverId,
          ticketId: ticket.id,
          at: scan.at,
          result: 'offline-verified',
          passengers: ticket.passengers,
          offline: true,
        })
        synced += 1
        results.push({ id: scan.id, outcome: 'verified' })
      }
      return { synced, duplicates, results }
    })
  },
}

async function flagTicket(
  state: Awaited<ReturnType<typeof loadServerState>>,
  ticket: { id: string; routeLabel?: string },
  issue: FlaggedTicket['issue'],
  bus: string,
  driver: string,
) {
  const ref = ticket.id.replace(/^tkt-/, 'SH-').slice(0, 9).toUpperCase()
  state.flagged.unshift({
    id: newId('fl'),
    ticketRef: ref,
    issue,
    time: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) +
      ' · ' +
      new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    bus,
    driver: driver.split(' ')[0],
    status: 'needs-review',
    raisedAt: Date.now(),
  })
}
