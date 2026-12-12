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
import { auth, drivers, tickets, wallet } from './client'
import { loadServerState } from './db'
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

describe('mock known defects (BACKEND_PLAN §2.2)', () => {
  beforeEach(async () => {
    useMockFakeTimers()
    await resetMockBackend()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // Known defect: src/server/client.mock.ts:935-939 accepts `scope: 'online'`
  // credentials in `redeemOfflineCredential` instead of rejecting them (BACKEND_PLAN §2.2 #10).
  it.fails('rejects online-scope credentials during offline redemption', async () => {
    const ticket = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'online',
      }),
    )
    const qr = serializeCredential(ticket.credential!)
    const res = await resolveWithFakeTimers(() =>
      drivers.redeemOfflineCredential({
        qr,
        driverId: 'driver-babatunde',
        localConsumedIds: [],
      }),
    )
    expect(res.outcome).toBe('rejected')
  })

  // Known defect: src/server/client.mock.ts:223-233 ignores `_userId` and returns
  // transactions belonging to all riders (BACKEND_PLAN §2.2 #1).
  it.fails('scopes wallet.transactions to the requested rider only', async () => {
    const intent = await resolveWithFakeTimers(() => wallet.initiateTopUp('rider-adaeze', 400))
    settleMockPayment(intent.reference, 'success')
    vi.advanceTimersByTime(1250)
    await resolveWithFakeTimers(() => wallet.confirmTopUp('rider-adaeze', intent.id))

    const tomiTxs = await resolveWithFakeTimers(() => wallet.transactions('rider-tomi'))
    expect(tomiTxs.some((t) => t.ref === intent.reference)).toBe(false)
  })

  // Known defect: src/server/client.mock.ts:176-190 flips rider.status to 'frozen'
  // without invalidating active sessions, so `resumeSession()` still succeeds (BACKEND_PLAN §2.2 #6).
  it.fails('invalidates active session when auth.freezeAccount is called', async () => {
    const profile = await resolveWithFakeTimers(() =>
      auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
    )
    await resolveWithFakeTimers(() => auth.freezeAccount(profile.id))

    const { resumeSession } = await import('./client')
    const resumed = await resumeSession()
    expect(resumed).toBeNull()
  })
})
