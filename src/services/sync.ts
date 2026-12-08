/*
 * Synchronisation engine.
 * Drains the IndexedDB action queue when connectivity returns.
 * Runs on: window online event, service-worker RUN_SYNC message,
 * explicit refresh, and after app boot.
 */

import {
  bumpAttempt,
  clearSyncedScans,
  getOfflineScans,
  getQueuedActions,
  removeQueuedAction,
} from '@/lib/idb'
import { drivers, wallet } from '@/server/client'

export interface SyncReport {
  attempted: number
  synced: number
  duplicates: number
  failed: number
}

let running = false

export async function runSync(driverId?: string): Promise<SyncReport | null> {
  if (running) return null
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null
  running = true
  try {
    const actions = await getQueuedActions()
    let synced = 0
    let failed = 0
    let duplicates = 0

    // 1) Offline redemptions — the driver's scan queue
    const redeemActions = actions.filter((a) => a.payload.kind === 'redeem-offline')
    if (redeemActions.length > 0 && driverId) {
      const result = await drivers.syncOfflineScans({
        driverId,
        scans: redeemActions.map((a) => {
          const p = a.payload as Extract<typeof a.payload, { kind: 'redeem-offline' }>
          return { id: a.id, qr: p.qr, at: p.at, consumedLocally: true }
        }),
      })
      duplicates = result.duplicates
      const failedIds = new Set<number>()
      result.results.forEach((r, i) => {
        if (r.outcome === 'invalid') failedIds.add(i)
      })
      const scannedQrs = new Set(redeemActions.map((a) => (a.payload as { qr: string }).qr))
      const offlineScans = await getOfflineScans()
      await clearSyncedScans(offlineScans.filter((s) => scannedQrs.has(s.qr)).map((s) => s.id))
      for (const [i, action] of redeemActions.entries()) {
        if (!failedIds.has(i)) {
          await removeQueuedAction(action.id)
          synced += 1
        } else {
          failed += 1
        }
      }
    }

    // 2) Pending payment confirmations
    for (const action of actions) {
      if (action.payload.kind !== 'confirm-topup') continue
      try {
        await wallet.confirmTopUp(action.payload.userId, action.payload.paymentId)
        await removeQueuedAction(action.id)
        synced += 1
      } catch {
        await bumpAttempt(action.id)
        if (action.attempts >= 4) await removeQueuedAction(action.id)
        failed += 1
      }
    }

    return { attempted: actions.length, synced, duplicates, failed }
  } catch {
    return null
  } finally {
    running = false
  }
}
