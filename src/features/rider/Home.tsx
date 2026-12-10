import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { useWallet } from '@/state/wallet'
import { useNotifications } from '@/state/notifications'
import { rides } from '@/server/client'
import { cacheTickets } from '@/lib/idb'
import { tickets as ticketsApi } from '@/server/client'
import { formatNaira, formatRelative } from '@/lib/format'
import { useConnectivity } from '@/lib/connectivity'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { SkeletonList } from '@/components/ui/Spinner'
import { Row, SectionLabel } from '@/components/ui/Card'
import { useToast } from '@/components/ui/Overlay'
import { EmptyState } from '@/components/ui/Status'
import { cn } from '@/lib/cn'
import type { RideRecord } from '@/types'
import { Mark } from '@/components/brand/Logo'

export function Home() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const profile = useSession((s) => s.profile)
  const { snapshot, refresh, refreshTransactions, warmOfflineCache } = useWallet()
  const { unread, refresh: refreshNotifications } = useNotifications()
  const connectivity = useConnectivity()

  const [recentRides, setRecentRides] = useState<RideRecord[]>([])
  const [ridesLoading, setRidesLoading] = useState(true)

  const rider = profile?.role === 'rider' ? profile : null
  const firstName = rider?.fullName.split(' ')[0] ?? 'there'

  useEffect(() => {
    if (!rider) return
    void refresh(rider.id)
    void refreshTransactions(rider.id)
    void refreshNotifications(rider.id)
    void warmOfflineCache(rider.id)
  }, [rider?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false
    setRidesLoading(true)
    rides
      .list(rider?.id ?? '')
      .then((list) => {
        if (!cancelled) setRecentRides(list.slice(0, 3))
      })
      .catch(() => {
        if (!cancelled) setRecentRides([])
      })
      .finally(() => {
        if (!cancelled) setRidesLoading(false)
      })
    // keep the IndexedDB ticket cache fresh for offline boarding
    if (rider) {
      void ticketsApi.listForRider(rider.id).then(cacheTickets).catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [rider?.id])

  const handleOfflineTicketPrep = async () => {
    if (!rider) return
    if (connectivity !== 'online') {
      toast({
        tone: 'error',
        title: "You're offline",
        description: 'Connect once to prepare an offline ticket.',
      })
      return
    }
    navigate('/app/ride')
  }

  const balance = snapshot?.balance ?? 0
  const ticketsAvailable = snapshot?.tickets ?? 0

  return (
    <div>
      {/* top chrome */}
      <header className="flex items-center justify-between px-5 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-2">
          <Mark size={26} />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-faint">OAU Campus</p>
            <p className="-mt-0.5 text-[14px] font-bold leading-none">Shuttle</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/app/notifications"
            aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
            className="relative grid h-11 w-11 place-items-center rounded-full border border-line bg-surface hover:bg-surface-dim"
          >
            <Icon name="bell" size={20} />
            {unread > 0 && (
              <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </Link>
          <Link
            to="/app/settings"
            aria-label="Settings"
            className="grid h-11 w-11 place-items-center rounded-full border border-line bg-surface hover:bg-surface-dim"
          >
            <Icon name="settings" size={20} />
          </Link>
        </div>
      </header>

      <div className="px-5">
        {/* greeting */}
        <h1 className="text-h1 leading-[1.05]">
          Hi, {firstName}.
          <br />
          <span className="text-faint">Where to today?</span>
        </h1>

        {/* wallet hero */}
        <section
          aria-label="Wallet balance"
          className="relative mt-5 overflow-hidden rounded-card bg-brand p-5"
        >
          {/* quiet ticket glyph decoration */}
          <Icon
            name="ticket"
            size={120}
            strokeWidth={1.1}
            className="pointer-events-none absolute -right-5 -top-5 text-ink/10"
          />
          <div className="relative">
            <div className="flex items-center justify-between gap-3">
              <p className="text-micro text-ink/60">Wallet balance</p>
              <button
                type="button"
                onClick={() => navigate('/app/wallet/topup')}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-[13px] font-semibold text-cream transition-transform active:scale-[0.97]"
              >
                <Icon name="plus" size={14} strokeWidth={2.5} />
                Top up
              </button>
            </div>
            <p className="mt-2 text-[2.5rem] font-extrabold leading-none tracking-tight tnum">
              {formatNaira(balance)}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Link
                to="/app/store"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-ink/10 px-3 text-[12px] font-bold text-ink transition-colors hover:bg-ink/15"
              >
                <Icon name="ticket" size={13} strokeWidth={2.25} />
                {ticketsAvailable} ticket{ticketsAvailable === 1 ? '' : 's'} available
              </Link>
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-ink/10 px-3 text-[12px] font-bold text-ink">
                <Icon name="wifiOff" size={13} strokeWidth={2.25} />
                Offline-ready
              </span>
            </div>
          </div>
        </section>

        {/* ride now — the primary action */}
        <button
          type="button"
          onClick={() => navigate('/app/ride')}
          className={cn(
            'group mt-4 flex h-16 w-full items-center gap-4 rounded-card bg-ink px-5 text-left text-cream',
            'transition-transform duration-150 active:scale-[0.99]',
          )}
        >
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand text-ink">
            <Icon name="busFront" size={22} strokeWidth={2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-display text-[19px] font-extrabold leading-tight tracking-tight">
              Ride now
            </span>
            <span className="block text-[12px] font-medium text-cream/60">
              Main Gate → Campus Core · ₦100
            </span>
          </span>
          <Icon
            name="arrowRight"
            size={22}
            className="shrink-0 text-brand transition-transform duration-200 group-hover:translate-x-1"
          />
        </button>

        {/* prepare offline ticket — only makes sense online */}
        <button
          type="button"
          onClick={handleOfflineTicketPrep}
          className="mt-2.5 flex w-full items-center gap-3 rounded-lg border border-dashed border-line-strong px-4 py-2.5 text-left transition-colors hover:border-ink"
        >
          <Icon name="shield" size={18} className="shrink-0 text-muted" />
          <span className="flex-1 text-[13px] font-medium text-muted">
            Going offline? Pre-authorise a ticket before you lose signal.
          </span>
          <Icon name="arrowRight" size={15} className="shrink-0 text-faint" />
        </button>

        {/* recent rides */}
        <div className="mt-7 flex items-center justify-between">
          <SectionLabel>Recent rides</SectionLabel>
          {recentRides.length > 0 && (
            <Link
              to="/app/activity"
              className="text-[13px] font-bold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
            >
              View all
            </Link>
          )}
        </div>

        <div className="mt-2 divide-y divide-line rounded-card border border-line bg-surface px-3">
          {ridesLoading ? (
            <div className="py-4">
              <SkeletonList rows={2} />
            </div>
          ) : recentRides.length === 0 ? (
            <EmptyState
              compact
              icon="bus"
              title="No rides yet"
              description="Your first trip shows up here with a receipt you can share."
              action={
                <Button variant="soft" size="md" fullWidth onClick={() => navigate('/app/ride')}>
                  Plan your first ride
                </Button>
              }
            />
          ) : (
            recentRides.map((ride) => (
              <Row
                key={ride.id}
                icon="bus"
                iconTone="brand"
                title={ride.routeLabel}
                meta={`${formatRelative(ride.at)} · ${ride.busLabel}${ride.passengers > 1 ? ` · ${ride.passengers} passengers` : ''}`}
                trailing={formatNaira(ride.amount)}
                onClick={() => navigate(`/app/tickets/${ride.ticketId}?from=receipt`)}
              />
            ))
          )}
        </div>

        {/* quick actions */}
        <div className="mt-6 grid grid-cols-4 gap-2">
          {[
            { icon: 'walletAdd' as const, label: 'Top up', to: '/app/wallet/topup' },
            { icon: 'ticket' as const, label: 'Buy tickets', to: '/app/store' },
            { icon: 'gift' as const, label: 'Send', to: '/app/gift' },
            { icon: 'receipt' as const, label: 'Receipts', to: '/app/activity?tab=rides' },
          ].map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => navigate(action.to)}
              className="flex flex-col items-center gap-1.5 rounded-card border border-line bg-surface py-3 transition-colors hover:border-line-strong active:bg-surface-dim"
            >
              <span className="grid h-9 w-9 place-items-center rounded-full bg-cream-deep">
                <Icon name={action.icon} size={18} />
              </span>
              <span className="text-[11px] font-semibold text-muted">{action.label}</span>
            </button>
          ))}
        </div>

        <p className="mt-6 text-center text-[11px] text-faint">
          Shuttlr · Obafemi Awolowo University shuttle · Base fare {formatNaira(100)}
        </p>
      </div>
    </div>
  )
}

export default Home
