import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { useNotifications } from '@/state/notifications'
import { formatRelative } from '@/lib/format'
import { Icon, type IconName } from '@/components/ui/Icon'
import { EmptyState, Banner } from '@/components/ui/Status'
import { SkeletonList, Spinner } from '@/components/ui/Spinner'
import { cn } from '@/lib/cn'
import type { NotificationCategory } from '@/types'

const CATEGORY_ICON: Record<NotificationCategory, IconName> = {
  wallet: 'wallet',
  tickets: 'ticket',
  rides: 'bus',
  account: 'shield',
  driver: 'busFront',
  system: 'bell',
}

/** Notification inbox — grouped Today / Yesterday / earlier. */
export function Notifications() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const userId = profile?.id
  const { items, grouped, loading, error, unread, fromCache, refresh, markRead, markAllRead } =
    useNotifications()

  useEffect(() => {
    if (userId) void refresh(userId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  return (
    <div>
      <RiderBar
        title="Notifications"
        right={
          unread > 0 && userId ? (
            <button
              type="button"
              onClick={() => void markAllRead(userId)}
              className="text-[13px] font-bold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
            >
              Mark all read
            </button>
          ) : undefined
        }
      />

      <div className="px-5 pb-8 pt-2">
        {fromCache && (
          <Banner tone="muted" icon="wifiOff" className="mb-3" title="Saved notifications">
            Showing notifications stored on this device.
          </Banner>
        )}
        {error && !fromCache && (
          <Banner tone="danger" role="alert" className="mb-3" title="Couldn't load notifications">
            {error}
          </Banner>
        )}

        {loading && items.length === 0 ? (
          <SkeletonList rows={5} className="mt-4" />
        ) : items.length === 0 ? (
          <EmptyState
            icon="bellPlain"
            title="All quiet here"
            description="Top-ups, ticket issues and receipts show up here the moment they happen."
            action={
              <button
                type="button"
                onClick={() => navigate('/app/settings#notifications')}
                className="inline-flex h-11 w-full items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-cream"
              >
                Notification settings
              </button>
            }
          />
        ) : (
          grouped.map((group) => (
            <section key={group.label} className="mt-5 first:mt-2">
              <h2 className="text-micro sticky top-14 z-10 -mx-5 bg-cream/95 px-5 py-2 text-faint backdrop-blur-sm">
                {group.label}
              </h2>
              <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (userId && !item.read) void markRead(userId, item.id)
                        if (item.url) navigate(item.url)
                      }}
                      className={cn(
                        'flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-surface-dim',
                        !item.read && 'bg-brand-soft/40',
                      )}
                      aria-label={`${item.title}${item.read ? '' : ' — unread'}`}
                    >
                      <span
                        className={cn(
                          'grid h-11 w-11 shrink-0 place-items-center rounded-xl',
                          item.read ? 'bg-cream-deep text-muted' : 'bg-brand text-ink',
                        )}
                      >
                        <Icon name={CATEGORY_ICON[item.category] ?? 'bell'} size={20} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[15px] font-bold">{item.title}</span>
                          {!item.read && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
                        </span>
                        <span className="mt-0.5 block text-[13px] leading-snug text-muted">{item.body}</span>
                        <span className="mt-1 block text-[11px] font-medium text-faint">{formatRelative(item.at)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}

        {loading && items.length > 0 && (
          <p className="mt-4 flex items-center justify-center gap-2 text-caption">
            <Spinner size={14} /> Refreshing…
          </p>
        )}
      </div>
    </div>
  )
}

export default Notifications
