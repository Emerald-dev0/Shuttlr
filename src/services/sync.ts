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
import { drivers, readPersistedSession, wallet } from '@/server/client'
import { notifications } from '@/server/notifications'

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
      // Match outcomes strictly by action id (never by array index).
      const outcomeById = new Map(result.results.map((r) => [r.id, r.outcome]))
      const clearedQrs = new Set<string>()
      for (const action of redeemActions) {
        const outcome = outcomeById.get(action.id)
        if (!outcome) {
          // Server omitted this action (e.g. partial batch) — keep queued for retry.
          continue
        }
        const qr = (action.payload as Extract<typeof action.payload, { kind: 'redeem-offline' }>).qr
        await removeQueuedAction(action.id)
        clearedQrs.add(qr)
        if (outcome === 'invalid') {
          failed += 1
        } else {
          synced += 1
        }
      }
      if (clearedQrs.size > 0) {
        const offlineScans = await getOfflineScans()
        await clearSyncedScans(offlineScans.filter((s) => clearedQrs.has(s.qr)).map((s) => s.id))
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
        const nextAttempts = action.attempts + 1
        await bumpAttempt(action.id)
        // BACKEND_HANDOVER §7: "bumpAttempt + drop after 4 failed attempts."
        if (nextAttempts >= 4) await removeQueuedAction(action.id)
        failed += 1
      }
    }

    // 3) Queued notification read-state updates
    const persistedUserId = readPersistedSession()?.userId
    for (const action of actions) {
      if (action.payload.kind !== 'mark-notifications-read') continue
      const uid = action.payload.userId ?? persistedUserId ?? driverId
      if (!uid) continue
      try {
        if (action.payload.notificationId) {
          await notifications.markRead(uid, action.payload.notificationId)
        } else {
          await notifications.markAllRead(uid)
        }
        await removeQueuedAction(action.id)
        synced += 1
      } catch {
        const nextAttempts = action.attempts + 1
        await bumpAttempt(action.id)
        if (nextAttempts >= 4) await removeQueuedAction(action.id)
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
