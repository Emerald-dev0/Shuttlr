/**
 * Mock-mode concurrency, idempotency, and known-defect tests (BACKEND_PLAN §13).
 *
 * Honesty note: the in-browser mock backend (`src/server/*.mock.ts`) executes
 * on a single JS thread. Passing `Promise.all` here verifies mock state-machine
 * idempotency and ordering across interleaved async turns, NOT real Postgres
 * row locking (`SELECT ... FOR UPDATE`), MVCC isolation, or multi-connection
 * races. Real DB concurrency must still be verified against hosted Postgres
 * (see `docs/TESTING.md`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auth, drivers, resumeSession, tickets, wallet } from './client'
import { admin } from './admin'
import { loadServerState, resetServerState } from './db'
import { serializeCredential } from './crypto'
import { settleMockPayment } from '@/services/novac'
import { resetMockBackend, resolveWithFakeTimers, useMockFakeTimers } from '@/test/helpers'

describe('mock concurrency & idempotency invariants', () => {
  beforeEach(async () => {
    useMockFakeTimers()
    await resetMockBackend()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('Promise.all of two confirms for the same top-up credits wallet exactly once', async () => {
    const before = await resolveWithFakeTimers(() => wallet.get('rider-adaeze'))
    const intent = await resolveWithFakeTimers(() => wallet.initiateTopUp('rider-adaeze', 1000))
    expect(intent.status).toBe('pending')

    settleMockPayment(intent.reference, 'success')
    vi.advanceTimersByTime(1250) // pass Novac mock 1.2 s settlement delay

    const concurrent = Promise.all([
      wallet.confirmTopUp('rider-adaeze', intent.id),
      wallet.confirmTopUp('rider-adaeze', intent.id),
    ])
    await vi.advanceTimersByTimeAsync(1000)
    const [first, second] = await concurrent

    expect(first.confirmed).toBe(true)
    expect(second.confirmed).toBe(true)

    const after = await resolveWithFakeTimers(() => wallet.get('rider-adaeze'))
    expect(after.balance).toBe(before.balance + 1000)

    const state = await loadServerState()
    const topupTxs = state.transactions.filter(
      (t) => t.kind === 'topup' && t.ref === intent.reference,
    )
    expect(topupTxs).toHaveLength(1)
  })

  it('confirm racing with simulated out-of-band webhook settlement credits wallet exactly once', async () => {
    const before = await resolveWithFakeTimers(() => wallet.get('rider-adaeze'))
    const intent = await resolveWithFakeTimers(() => wallet.initiateTopUp('rider-adaeze', 750))

    // Client poll starts while gateway has not yet settled; webhook settles out-of-band mid-flight
    const earlyPoll = wallet.confirmTopUp('rider-adaeze', intent.id)
    settleMockPayment(intent.reference, 'success')
    await vi.advanceTimersByTimeAsync(500)
    const earlyResult = await earlyPoll
    expect(earlyResult.confirmed).toBe(false)

    // Once gateway delay passes, client retry and webhook-triggered confirm race
    vi.advanceTimersByTime(1250)
    const race = Promise.all([
      wallet.confirmTopUp('rider-adaeze', intent.id),
      wallet.confirmTopUp('rider-adaeze', intent.id),
    ])
    await vi.advanceTimersByTimeAsync(1000)
    const [clientConfirm, webhookConfirm] = await race

    expect(clientConfirm.confirmed).toBe(true)
    expect(webhookConfirm.confirmed).toBe(true)

    const after = await resolveWithFakeTimers(() => wallet.get('rider-adaeze'))
    expect(after.balance).toBe(before.balance + 750)

    const state = await loadServerState()
    const matchingTxs = state.transactions.filter(
      (t) => t.kind === 'topup' && t.ref === intent.reference,
    )
    expect(matchingTxs).toHaveLength(1)
  })

  it('Promise.all of two scans of the same ticket accepts exactly one and flags the duplicate', async () => {
    const ticket = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'online',
      }),
    )
    const qr = serializeCredential(ticket.credential!)
    const stateBefore = await loadServerState()
    const flagsBefore = stateBefore.flagged.length

    const race = Promise.all([
      drivers.verifyOnline({ qr, driverId: 'driver-babatunde' }),
      drivers.verifyOnline({ qr, driverId: 'driver-babatunde' }),
    ])
    await vi.advanceTimersByTimeAsync(1000)
    const results = await race

    const outcomes = results.map((r) => r.outcome).sort()
    expect(outcomes).toEqual(['accepted', 'already-used'])

    const stateAfter = await loadServerState()
    const ridesForTicket = stateAfter.rides.filter((r) => r.ticketId === ticket.id)
    expect(ridesForTicket).toHaveLength(1)
    expect(stateAfter.flagged.length).toBe(flagsBefore + 1)
    expect(stateAfter.flagged[0].issue).toBe('already-used')
  })
})

describe('mock invariants & fixed §2.2 defects', () => {
  beforeEach(async () => {
    useMockFakeTimers()
    await resetMockBackend()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects online-scope credentials during offline redemption and accepts offline-scope credentials', async () => {
    const onlineTicket = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'online',
      }),
    )
    const offlineTicket = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'offline',
      }),
    )

    const onlineRes = await resolveWithFakeTimers(() =>
      drivers.redeemOfflineCredential({
        qr: serializeCredential(onlineTicket.credential!),
        driverId: 'driver-babatunde',
        localConsumedIds: [],
      }),
    )
    expect(onlineRes.outcome).toBe('rejected')

    const offlineRes = await resolveWithFakeTimers(() =>
      drivers.redeemOfflineCredential({
        qr: serializeCredential(offlineTicket.credential!),
        driverId: 'driver-babatunde',
        localConsumedIds: [],
      }),
    )
    expect(offlineRes.outcome).toBe('offline-verified')
  })

  it('scopes wallet.transactions to the requested rider only', async () => {
    const intent = await resolveWithFakeTimers(() => wallet.initiateTopUp('rider-adaeze', 400))
    settleMockPayment(intent.reference, 'success')
    vi.advanceTimersByTime(1250)
    await resolveWithFakeTimers(() => wallet.confirmTopUp('rider-adaeze', intent.id))

    const adaezeTxs = await resolveWithFakeTimers(() => wallet.transactions('rider-adaeze'))
    const tomiTxs = await resolveWithFakeTimers(() => wallet.transactions('rider-tomi'))
    expect(adaezeTxs.some((t) => t.ref === intent.reference)).toBe(true)
    expect(tomiTxs.some((t) => t.ref === intent.reference)).toBe(false)
    expect(tomiTxs).toHaveLength(0)
    // Internal userId scoping field is not leaked on public WalletTransaction DTOs
    expect('userId' in adaezeTxs[0]).toBe(false)
  })

  it('invalidates active session when auth.freezeAccount is called and rejects re-login with FROZEN', async () => {
    const profile = await resolveWithFakeTimers(() =>
      auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
    )
    await resolveWithFakeTimers(() => auth.freezeAccount(profile.id))

    const resumed = await resumeSession()
    expect(resumed).toBeNull()

    await expect(
      resolveWithFakeTimers(() =>
        auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
      ),
    ).rejects.toMatchObject({ name: 'ApiError', code: 'FROZEN' })
  })

  it('freezing a target rider invalidates target sessions without logging out the acting admin', async () => {
    // Rider signs in first (creates a server-side session token)
    await resolveWithFakeTimers(() =>
      auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
    )
    const riderToken = JSON.parse(localStorage.getItem('shuttlr:session')!).token as string

    // Admin signs in in the active browser session and freezes rider-adaeze
    const adminProfile = await resolveWithFakeTimers(() =>
      auth.logIn({ identifier: 'ops@shuttlr.ng', password: 'demo1234' }),
    )
    await resolveWithFakeTimers(() => auth.freezeAccount('rider-adaeze'))

    // Acting admin session remains intact
    const resumedAdmin = await resumeSession()
    expect(resumedAdmin?.id).toBe(adminProfile.id)
    expect(resumedAdmin?.role).toBe('admin')

    // Target rider's server-side session was invalidated and re-login is rejected
    const state = await loadServerState()
    expect(state.sessions[riderToken]).toBeUndefined()
    await expect(
      resolveWithFakeTimers(() =>
        auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
      ),
    ).rejects.toMatchObject({ name: 'ApiError', code: 'FROZEN' })
  })

  it('admin.* endpoints reject unauthenticated/driver callers and succeed for seeded demo admin', async () => {
    // Unauthenticated rejected
    await expect(resolveWithFakeTimers(() => admin.overview())).rejects.toMatchObject({
      name: 'ApiError',
      code: 'UNAUTHORIZED',
    })
    await expect(resolveWithFakeTimers(() => admin.counts())).rejects.toMatchObject({
      name: 'ApiError',
      code: 'UNAUTHORIZED',
    })

    // Driver rejected
    await resolveWithFakeTimers(() =>
      auth.logIn({ identifier: '+2348035560490', password: 'demo1234' }),
    )
    await expect(resolveWithFakeTimers(() => admin.drivers())).rejects.toMatchObject({
      name: 'ApiError',
      code: 'UNAUTHORIZED',
    })

    // Seeded demo admin succeeds across all Admin screen read APIs
    const adminUser = await resolveWithFakeTimers(() =>
      auth.logIn({ identifier: 'ops@shuttlr.ng', password: 'demo1234' }),
    )
    expect(adminUser.role).toBe('admin')

    const [overview, revenue, demand, routesList, fareCfg, fareRules, apps, driverList, buses, rideRecs, flags, counts] =
      await resolveWithFakeTimers(() =>
        Promise.all([
          admin.overview(),
          admin.revenue(),
          admin.demand(),
          admin.routes(),
          admin.fareConfig(),
          admin.fareRules(),
          admin.driverApplications(),
          admin.drivers(),
          admin.buses(),
          admin.rideRecords(60),
          admin.flagged('all'),
          admin.counts(),
        ]),
      )

    expect(overview.totalVehicles).toBeGreaterThan(0)
    expect(revenue.week.length).toBeGreaterThan(0)
    expect(demand.peakHours.length).toBeGreaterThan(0)
    expect(routesList.length).toBeGreaterThan(0)
    expect(fareCfg.baseTicket).toBeGreaterThan(0)
    expect(fareRules.length).toBeGreaterThan(0)
    expect(apps.length).toBeGreaterThan(0)
    expect(driverList.length).toBeGreaterThan(0)
    expect(buses.length).toBeGreaterThan(0)
    expect(rideRecs.length).toBeGreaterThan(0)
    expect(flags.length).toBeGreaterThan(0)
    expect(counts.rides).toBeGreaterThan(0)
  })

  it('resetServerState clears in-memory mock Novac settlements so payment refs do not collide', async () => {
    const firstIntent = await resolveWithFakeTimers(() => wallet.initiateTopUp('rider-adaeze', 500))
    settleMockPayment(firstIntent.reference, 'success')
    vi.advanceTimersByTime(1250)

    // Resetting server state restores the same payment counter starting ref (TOP-00493)
    await resetServerState()
    const freshIntent = await resolveWithFakeTimers(() => wallet.initiateTopUp('rider-adaeze', 500))
    expect(freshIntent.reference).toBe(firstIntent.reference)

    // Must NOT inherit the settled status from before resetServerState()
    const check = await resolveWithFakeTimers(() =>
      wallet.confirmTopUp('rider-adaeze', freshIntent.id),
    )
    expect(check.confirmed).toBe(false)
    expect(check.payment.status).toBe('pending')
  })
})
