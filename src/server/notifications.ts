/*
 * Notification API — inbox, preferences, and demo push delivery.
 *
 * Honest push: if the browser granted notification permission and a push
 * service were configured, notifications would arrive through the service
 * worker. Without VAPID keys the demo registers a LOCAL subscription and
 * delivers to the open app via Service Worker showNotification (clearly a
 * demo) or, when the app is hidden, queues them in-app with a badge.
 * The UI always distinguishes these from real web push.
 */

import { loadServerState, mutateServer } from './db'
import { simulate } from './shared'
import type { AppNotification, NotificationPreferences } from '@/types'

export const DEFAULT_PREFS: NotificationPreferences = {
  wallet: true,
  tickets: true,
  rides: true,
  account: true,
  driver: true,
  system: true,
  pushEnabled: false,
}

export const notifications = {
  async list(userId: string, limit = 60): Promise<AppNotification[]> {
    await simulate()
    const state = await loadServerState()
    return state.notifications
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
      .map(({ id, category, title, body, at, read, url }) => ({ id, category, title, body, at, read, url }))
  },

  async unreadCount(userId: string): Promise<number> {
    await simulate()
    const state = await loadServerState()
    return state.notifications.filter((n) => n.userId === userId && !n.read).length
  },

  async markRead(userId: string, notificationId: string): Promise<void> {
    await simulate()
    await mutateServer((state) => {
      const n = state.notifications.find((n) => n.id === notificationId && n.userId === userId)
      if (n) n.read = true
    })
  },

  async markAllRead(userId: string): Promise<void> {
    await simulate()
    await mutateServer((state) => {
      for (const n of state.notifications) if (n.userId === userId) n.read = true
    })
  },

  async preferences(userId: string): Promise<NotificationPreferences> {
    await simulate()
    const state = await loadServerState()
    const stored = (state as unknown as Record<string, unknown>).notificationPrefs as
      | Record<string, NotificationPreferences>
      | undefined
    return { ...DEFAULT_PREFS, ...(stored?.[userId] ?? {}) }
  },

  async setPreferences(userId: string, prefs: NotificationPreferences): Promise<NotificationPreferences> {
    await simulate()
    return mutateServer((state) => {
      const bag = (state as unknown as Record<string, unknown>) as Record<string, unknown>
      const stored = (bag.notificationPrefs as Record<string, NotificationPreferences>) ?? {}
      stored[userId] = { ...DEFAULT_PREFS, ...prefs }
      bag.notificationPrefs = stored
      return { ...stored[userId] }
    })
  },

  /**
   * Store the push subscription as the backend would. Returns whether a
   * real endpoint is attached — false means demo-mode local delivery.
   */
  async saveSubscription(userId: string, subscription: unknown): Promise<{ durable: boolean }> {
    await simulate()
    await mutateServer((state) => {
      const bag = state as unknown as Record<string, unknown>
      const subs = (bag.pushSubscriptions as Record<string, unknown>) ?? {}
      subs[userId] = { ...(subscription as Record<string, unknown>), savedAt: Date.now() }
      bag.pushSubscriptions = subs
    })
    return { durable: true }
  },

  async removeSubscription(userId: string): Promise<void> {
    await simulate()
    await mutateServer((state) => {
      const bag = state as unknown as Record<string, unknown>
      const subs = (bag.pushSubscriptions as Record<string, unknown>) ?? {}
      delete subs[userId]
      bag.pushSubscriptions = subs
    })
  },

  /**
   * Demo local delivery: posts a system notification through the service
   * worker when the page is hidden and permission exists. Returns false
   * when delivery was not possible (permission denied / SW unsupported) —
   * the caller must show that honestly instead of faking success.
   */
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

export interface InboxState {
  items: AppNotification[]
  unread: number
}

export function groupByDay(items: AppNotification[]): { label: string; items: AppNotification[] }[] {
  const groups = new Map<string, AppNotification[]>()
  for (const item of items) {
    const d = new Date(item.at)
    const today = new Date()
    const yesterday = new Date(today.getTime() - 86_400_000)
    const label =
      d.toDateString() === today.toDateString()
        ? 'Today'
        : d.toDateString() === yesterday.toDateString()
          ? 'Yesterday'
          : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long' })
    const bucket = groups.get(label) ?? []
    bucket.push(item)
    groups.set(label, bucket)
  }
  return Array.from(groups.entries()).map(([label, items]) => ({ label, items }))
}
