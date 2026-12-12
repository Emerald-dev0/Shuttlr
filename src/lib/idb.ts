/*
 * Shuttlr offline store — IndexedDB via idb.
 * Contains only what the rider/driver may see with no network:
 *   issued tickets (with signed credentials), routes cache,
 *   transactions cache, queued actions, notification cache, consumed-ticket set.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  AppNotification,
  IssuedTicket,
  RouteInfo,
  WalletTransaction,
} from '@/types'

export interface OfflineScan {
  id: string
  qr: string
  result: 'offline-verified' | 'duplicate-local' | 'expired' | 'rejected'
  payload?: { tid: string; from: string; to: string; pax: number; scope: string }
  at: number
}

export interface QueuedAction {
  id: string
  createdAt: number
  attempts: number
  payload: QueuedActionPayload
}

export type QueuedActionPayload =
  | { kind: 'redeem-offline'; qr: string; driverId: string; at: number }
  | { kind: 'confirm-topup'; paymentId: string; userId: string }
  | { kind: 'mark-notifications-read'; userId?: string; notificationId?: string }

interface ShuttlrSchema extends DBSchema {
  tickets: {
    key: string
    value: IssuedTicket
    indexes: { 'by-rider': string }
  }
  routes: {
    key: string
    value: RouteInfo
  }
  transactions: {
    key: string
    value: WalletTransaction & { cachedAt: number }
    indexes: { 'by-at': number }
  }
  actions: {
    key: string
    value: QueuedAction
  }
  scans: {
    key: string
    value: OfflineScan
    indexes: { 'by-at': number }
  }
  consumed: {
    key: string // ticket id
    value: { id: string; at: number; driverId?: string }
  }
  notifications: {
    key: string
    value: AppNotification
  }
  meta: {
    key: string
    value: { key: string; value: unknown; at: number }
  }
}

const DB_NAME = 'shuttlr'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<ShuttlrSchema>> | null = null

export function getDb(): Promise<IDBPDatabase<ShuttlrSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<ShuttlrSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const tickets = db.createObjectStore('tickets', { keyPath: 'id' })
        tickets.createIndex('by-rider', 'riderId')
        db.createObjectStore('routes', { keyPath: 'id' })
        const tx = db.createObjectStore('transactions', { keyPath: 'id' })
        tx.createIndex('by-at', 'at')
        db.createObjectStore('actions', { keyPath: 'id' })
        const scans = db.createObjectStore('scans', { keyPath: 'id' })
        scans.createIndex('by-at', 'at')
        db.createObjectStore('consumed', { keyPath: 'id' })
        db.createObjectStore('notifications', { keyPath: 'id' })
        db.createObjectStore('meta', { keyPath: 'key' })
      },
    })
  }
  return dbPromise
}

/* ------------------------------ tickets ------------------------------ */

export async function cacheTicket(ticket: IssuedTicket): Promise<void> {
  const db = await getDb()
  await db.put('tickets', ticket)
}

export async function cacheTickets(tickets: IssuedTicket[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('tickets', 'readwrite')
  for (const t of tickets) await tx.store.put(t)
  await tx.done
}

export async function getCachedTickets(riderId: string): Promise<IssuedTicket[]> {
  const db = await getDb()
  const all = await db.getAllFromIndex('tickets', 'by-rider', riderId)
  return (all as IssuedTicket[]).sort((a, b) => b.issuedAt - a.issuedAt)
}

export async function getCachedTicket(ticketId: string): Promise<IssuedTicket | undefined> {
  const db = await getDb()
  return db.get('tickets', ticketId)
}

export async function markTicketUsedLocally(
  ticketId: string,
  usedAt: number,
  driverId?: string,
): Promise<void> {
  const db = await getDb()
  const ticket = await db.get('tickets', ticketId)
  if (ticket) {
    ticket.state = 'used'
    ticket.usedAt = usedAt
    await db.put('tickets', ticket)
  }
  await db.put('consumed', { id: ticketId, at: usedAt, driverId })
}

export async function getLocallyConsumedIds(): Promise<string[]> {
  const db = await getDb()
  return db.getAllKeys('consumed')
}

/* ------------------------------ routes ------------------------------ */

export async function cacheRoutes(routes: RouteInfo[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('routes', 'readwrite')
  for (const route of routes) await tx.store.put(route)
  await tx.done
}

export async function getCachedRoutes(): Promise<RouteInfo[]> {
  const db = await getDb()
  return db.getAll('routes')
}

/* ------------------------------ transactions ------------------------------ */

export async function cacheTransactions(transactions: WalletTransaction[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('transactions', 'readwrite')
  for (const t of transactions.slice(0, 80)) await tx.store.put({ ...t, cachedAt: Date.now() })
  // prune: keep latest 80
  const keys = await tx.store.index('by-at').getAllKeys()
  if (keys.length > 120) {
    const excess = keys.slice(0, keys.length - 120)
    for (const key of excess) await tx.store.delete(key)
  }
  await tx.done
}

export async function getCachedTransactions(): Promise<WalletTransaction[]> {
  const db = await getDb()
  const all = await db.getAll('transactions')
  return all.sort((a, b) => b.at - a.at).slice(0, 60)
}

/* ------------------------------ action queue ------------------------------ */

export async function enqueueAction(payload: QueuedActionPayload): Promise<QueuedAction> {
  const db = await getDb()
  const action: QueuedAction = {
    id: `act-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    attempts: 0,
    payload,
  }
  await db.put('actions', action)
  return action
}

export async function getQueuedActions(): Promise<QueuedAction[]> {
  const db = await getDb()
  const all = await db.getAll('actions')
  return all.sort((a, b) => a.createdAt - b.createdAt)
}

export async function removeQueuedAction(id: string): Promise<void> {
  const db = await getDb()
  await db.delete('actions', id)
}

export async function bumpAttempt(id: string): Promise<void> {
  const db = await getDb()
  const action = await db.get('actions', id)
  if (action) {
    action.attempts += 1
    await db.put('actions', action)
  }
}

export async function getQueueSize(): Promise<number> {
  const db = await getDb()
  return db.count('actions')
}

/** Count of queued offline boarding scans only — excludes payment confirms. */
export async function getRedeemQueueSize(): Promise<number> {
  const db = await getDb()
  const all = await db.getAll('actions')
  return all.filter((a) => a.payload.kind === 'redeem-offline').length
}

/* ------------------------------ offline scans ------------------------------ */

export async function recordOfflineScan(scan: OfflineScan): Promise<void> {
  const db = await getDb()
  await db.put('scans', scan)
  await db.put('consumed', { id: scan.payload?.tid ?? scan.id, at: scan.at })
}

export async function getOfflineScans(): Promise<OfflineScan[]> {
  const db = await getDb()
  return db.getAllFromIndex('scans', 'by-at')
}

export async function clearSyncedScans(ids: string[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('scans', 'readwrite')
  for (const id of ids) await tx.store.delete(id)
  await tx.done
}

/* ------------------------------ notifications ------------------------------ */

export async function cacheNotifications(items: AppNotification[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('notifications', 'readwrite')
  for (const item of items.slice(0, 80)) await tx.store.put(item)
  await tx.done
}

export async function getCachedNotifications(): Promise<AppNotification[]> {
  const db = await getDb()
  const all = await db.getAll('notifications')
  return all.sort((a, b) => b.at - a.at)
}

/* ------------------------------ meta ------------------------------ */

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await getDb()
  await db.put('meta', { key, value, at: Date.now() })
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await getDb()
  const row = await db.get('meta', key)
  return row?.value as T | undefined
}
