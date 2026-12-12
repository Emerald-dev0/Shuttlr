/**
 * Offline sync engine tests for `src/services/sync.ts` (BACKEND_PLAN §13 & §18 #5).
 *
 * Uses an in-memory stub of `@/lib/idb` via `vi.mock` so no IndexedDB browser
 * polyfill or extra devDependency is required (preserving root `package-lock.json`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OfflineScan, QueuedAction, QueuedActionPayload } from '@/lib/idb'

// In-memory IDB backing stores mirroring src/lib/idb.ts semantics
const actionStore = new Map<string, QueuedAction>()
const scanStore = new Map<string, OfflineScan>()
let actionSeq = 0

function resetIdbStores() {
  actionStore.clear()
  scanStore.clear()
  actionSeq = 0
}

function seedQueuedAction(payload: QueuedActionPayload, createdAt = Date.now() + actionSeq): QueuedAction {
  actionSeq += 1
  const action: QueuedAction = {
    id: `act-test-${actionSeq}`,
    createdAt,
    attempts: 0,
    payload,
  }
  actionStore.set(action.id, action)
  return action
}

function seedOfflineScan(scan: OfflineScan) {
  scanStore.set(scan.id, scan)
}

vi.mock('@/lib/idb', () => ({
  getQueuedActions: vi.fn(async () =>
    Array.from(actionStore.values())
      .map((a) => ({ ...a, payload: { ...a.payload } }))
      .sort((a, b) => a.createdAt - b.createdAt),
  ),
  removeQueuedAction: vi.fn(async (id: string) => {
    actionStore.delete(id)
  }),
  bumpAttempt: vi.fn(async (id: string) => {
    const item = actionStore.get(id)
    if (item) {
      actionStore.set(id, { ...item, attempts: item.attempts + 1 })
    }
  }),
  getOfflineScans: vi.fn(async () =>
    Array.from(scanStore.values())
      .map((s) => ({ ...s }))
      .sort((a, b) => a.at - b.at),
  ),
  clearSyncedScans: vi.fn(async (ids: string[]) => {
    for (const id of ids) scanStore.delete(id)
  }),
}))

import { runSync } from './sync'
import { drivers, tickets, wallet } from '@/server/client'
import { serializeCredential } from '@/server/crypto'
import { loadServerState } from '@/server/db'
import { settleMockPayment } from '@/services/novac'
import { resetMockBackend, resolveWithFakeTimers, useMockFakeTimers } from '@/test/helpers'

describe('offline sync engine (src/services/sync.ts)', () => {
  beforeEach(async () => {
    useMockFakeTimers()
    resetIdbStores()
    await resetMockBackend()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('drains queued offline scans and payment confirms in order with no loss', async () => {
    const t1 = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'offline',
      }),
    )
    const t2 = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'offline',
      }),
    )
    const qr1 = serializeCredential(t1.credential!)
    const qr2 = serializeCredential(t2.credential!)

    const beforeWallet = await resolveWithFakeTimers(() => wallet.get('rider-adaeze'))
    const intent = await resolveWithFakeTimers(() => wallet.initiateTopUp('rider-adaeze', 600))
    settleMockPayment(intent.reference, 'success')
    vi.advanceTimersByTime(1250)

    const now = Date.now()
    seedQueuedAction({ kind: 'redeem-offline', qr: qr1, driverId: 'driver-babatunde', at: now }, now)
    seedQueuedAction({ kind: 'redeem-offline', qr: qr2, driverId: 'driver-babatunde', at: now + 10 }, now + 10)
    seedQueuedAction({ kind: 'confirm-topup', paymentId: intent.id, userId: 'rider-adaeze' }, now + 20)
    seedOfflineScan({ id: 'scan-1', qr: qr1, result: 'offline-verified', at: now })
    seedOfflineScan({ id: 'scan-2', qr: qr2, result: 'offline-verified', at: now + 10 })

    const report = await resolveWithFakeTimers(() => runSync('driver-babatunde'), 1500)
    expect(report).toEqual({ attempted: 3, synced: 3, duplicates: 0, failed: 0 })
    expect(actionStore.size).toBe(0)
    expect(scanStore.size).toBe(0)

    const state = await loadServerState()
    const ridesForT1 = state.rides.filter((r) => r.ticketId === t1.id)
    const ridesForT2 = state.rides.filter((r) => r.ticketId === t2.id)
    expect(ridesForT1).toHaveLength(1)
    expect(ridesForT1[0].verification).toBe('offline')
    expect(ridesForT2).toHaveLength(1)
    expect(ridesForT2[0].verification).toBe('offline')

    const afterWallet = await resolveWithFakeTimers(() => wallet.get('rider-adaeze'))
    expect(afterWallet.balance).toBe(beforeWallet.balance + 600)
  })

  it('kill-mid-sync: aborting midway after partial server apply and re-running causes no double-apply and flags duplicate once', async () => {
    const t1 = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'offline',
      }),
    )
    const t2 = await resolveWithFakeTimers(() =>
      tickets.issueRideCredential('rider-adaeze', {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'offline',
      }),
    )
    const qr1 = serializeCredential(t1.credential!)
    const qr2 = serializeCredential(t2.credential!)
    const now = Date.now()

    seedQueuedAction({ kind: 'redeem-offline', qr: qr1, driverId: 'driver-babatunde', at: now }, now)
    seedQueuedAction({ kind: 'redeem-offline', qr: qr2, driverId: 'driver-babatunde', at: now + 10 }, now + 10)
    seedOfflineScan({ id: 'scan-1', qr: qr1, result: 'offline-verified', at: now })
    seedOfflineScan({ id: 'scan-2', qr: qr2, result: 'offline-verified', at: now + 10 })

    const stateBefore = await loadServerState()
    const flagsBefore = stateBefore.flagged.length

    // First sync attempt: server applies scan #1, then connection drops before response reaches client
    const realSync = drivers.syncOfflineScans.bind(drivers)
    const spy = vi.spyOn(drivers, 'syncOfflineScans').mockImplementationOnce(async (input) => {
      await realSync({ driverId: input.driverId, scans: [input.scans[0]] })
      throw new Error('Simulated network drop mid-batch')
    })

    const abortedReport = await resolveWithFakeTimers(() => runSync('driver-babatunde'), 1000)
    expect(abortedReport).toBeNull()
    // Queue was NOT cleared because sync aborted
    expect(actionStore.size).toBe(2)

    // Re-run sync after reconnect (uses real mock syncOfflineScans)
    spy.mockRestore()
    const retryReport = await resolveWithFakeTimers(() => runSync('driver-babatunde'), 1000)
    expect(retryReport).toEqual({ attempted: 2, synced: 2, duplicates: 1, failed: 0 })
    expect(actionStore.size).toBe(0)
    expect(scanStore.size).toBe(0)

    const stateAfter = await loadServerState()
    expect(stateAfter.rides.filter((r) => r.ticketId === t1.id)).toHaveLength(1)
    expect(stateAfter.rides.filter((r) => r.ticketId === t2.id)).toHaveLength(1)
    // Replayed scan #1 was flagged as duplicate-redemption at most once
    expect(stateAfter.flagged.length).toBe(flagsBefore + 1)
    expect(stateAfter.flagged[0].issue).toBe('duplicate-redemption')
  })

  it('bumps attempt count on confirm-topup failure and drops action after 4 failed attempts', async () => {
    const action = seedQueuedAction({
      kind: 'confirm-topup',
      paymentId: 'pay-nonexistent',
      userId: 'rider-adaeze',
    })

    // Attempts 1–3 stay queued with bumped attempt counter
    for (let attempt = 1; attempt <= 3; attempt++) {
      const report = await resolveWithFakeTimers(() => runSync('driver-babatunde'), 1000)
      expect(report?.failed).toBe(1)
      expect(actionStore.has(action.id)).toBe(true)
      expect(actionStore.get(action.id)?.attempts).toBe(attempt)
    }

    // 4th failed attempt drops the action per BACKEND_HANDOVER §7 ("drop after 4 failed attempts")
    const finalReport = await resolveWithFakeTimers(() => runSync('driver-babatunde'), 1000)
    expect(finalReport?.failed).toBe(1)
    expect(actionStore.has(action.id)).toBe(false)
  })

  it('matches syncOfflineScans results to queued actions by id, not array index', async () => {
    const act1 = seedQueuedAction({ kind: 'redeem-offline', qr: 'qr-unprocessed', driverId: 'driver-babatunde', at: 1000 }, 1000)
    const act2 = seedQueuedAction({ kind: 'redeem-offline', qr: 'qr-verified', driverId: 'driver-babatunde', at: 2000 }, 2000)
    seedOfflineScan({ id: 'scan-1', qr: 'qr-unprocessed', result: 'offline-verified', at: 1000 })
    seedOfflineScan({ id: 'scan-2', qr: 'qr-verified', result: 'offline-verified', at: 2000 })

    // Server returns only act2 at index 0 (out of order / partial response relative to [act1, act2]).
    // Index-based matching would mistakenly delete act1 and leave act2 queued.
    vi.spyOn(drivers, 'syncOfflineScans').mockResolvedValueOnce({
      synced: 1,
      duplicates: 0,
      results: [{ id: act2.id, outcome: 'verified' }],
    })

    const report = await runSync('driver-babatunde')

    expect(report).toEqual({ attempted: 2, synced: 1, duplicates: 0, failed: 0 })
    expect(actionStore.has(act2.id)).toBe(false)
    expect(scanStore.has('scan-2')).toBe(false)
    expect(actionStore.has(act1.id)).toBe(true)
    expect(scanStore.has('scan-1')).toBe(true)
  })

  it('removes invalid scans from every store (not left stuck in actions)', async () => {
    const badAction = seedQueuedAction(
      { kind: 'redeem-offline', qr: 'malformed.qr', driverId: 'driver-babatunde', at: Date.now() },
      Date.now(),
    )
    seedOfflineScan({
      id: 'scan-bad',
      qr: 'malformed.qr',
      result: 'offline-verified',
      at: Date.now(),
    })

    const report = await resolveWithFakeTimers(() => runSync('driver-babatunde'), 1000)

    expect(report).toEqual({ attempted: 1, synced: 0, duplicates: 0, failed: 1 })
    expect(scanStore.has('scan-bad')).toBe(false)
    expect(actionStore.has(badAction.id)).toBe(false)
  })

  it('drains queued mark-notifications-read actions on reconnect', async () => {
    const readAction = seedQueuedAction({ kind: 'mark-notifications-read' }, Date.now())

    const report = await resolveWithFakeTimers(() => runSync('driver-babatunde'), 1000)

    expect(report?.synced).toBe(1)
    expect(actionStore.has(readAction.id)).toBe(false)
  })
})
