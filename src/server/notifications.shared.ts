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
