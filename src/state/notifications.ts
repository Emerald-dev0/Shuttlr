import { create } from 'zustand'
import { notifications, groupByDay, DEFAULT_PREFS } from '@/server/notifications'
import { isOnline } from '@/lib/connectivity'
import {
  cacheNotifications,
  getCachedNotifications,
  enqueueAction,
} from '@/lib/idb'
import type { AppNotification, NotificationPreferences } from '@/types'

interface NotificationStore {
  items: AppNotification[]
  unread: number
  loading: boolean
  error: string | null
  prefs: NotificationPreferences
  fromCache: boolean
  grouped: { label: string; items: AppNotification[] }[]

  refresh: (userId: string) => Promise<void>
  markRead: (userId: string, id: string) => Promise<void>
  markAllRead: (userId: string) => Promise<void>
  loadPrefs: (userId: string) => Promise<void>
  savePrefs: (userId: string, prefs: NotificationPreferences) => Promise<void>
  reset: () => void
}

export const useNotifications = create<NotificationStore>((set, get) => ({
  items: [],
  unread: 0,
  loading: false,
  error: null,
  prefs: DEFAULT_PREFS,
  fromCache: false,
  grouped: [],

  refresh: async (userId) => {
    set({ loading: true, error: null })
    try {
      if (!isOnline()) throw new Error('offline')
      const items = await notifications.list(userId)
      const grouped = groupByDay(items)
      set({
        items,
        unread: items.filter((n) => !n.read).length,
        grouped,
        loading: false,
        fromCache: false,
      })
      await cacheNotifications(items).catch(() => undefined)
    } catch {
      const cached = await getCachedNotifications()
      set({
        items: cached,
        unread: cached.filter((n) => !n.read).length,
        grouped: groupByDay(cached),
        loading: false,
        fromCache: cached.length > 0,
        error: cached.length ? null : 'Notifications are unavailable offline',
      })
    }
  },

  markRead: async (userId, id) => {
    const items = get().items.map((n) => (n.id === id ? { ...n, read: true } : n))
    set({ items, unread: items.filter((n) => !n.read).length, grouped: groupByDay(items) })
    if (isOnline()) {
      await notifications.markRead(userId, id).catch(() => undefined)
    } else {
      await enqueueAction({
        kind: 'mark-notifications-read',
        userId,
        notificationId: id,
      }).catch(() => undefined)
    }
  },

  markAllRead: async (userId) => {
    const items = get().items.map((n) => ({ ...n, read: true }))
    set({ items, unread: 0, grouped: groupByDay(items) })
    await notifications.markAllRead(userId).catch(() => undefined)
  },

  loadPrefs: async (userId) => {
    try {
      const prefs = await notifications.preferences(userId)
      set({ prefs })
    } catch {
      /* keep defaults */
    }
  },

  savePrefs: async (userId, prefs) => {
    set({ prefs })
    await notifications.setPreferences(userId, prefs).catch(() => undefined)
  },

  reset: () =>
    set({
      items: [],
      unread: 0,
      loading: false,
      error: null,
      prefs: DEFAULT_PREFS,
      fromCache: false,
      grouped: [],
    }),
}))
