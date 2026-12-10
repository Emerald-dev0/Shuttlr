import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { tickets as ticketsApi } from '@/server/client'
import { getCachedTickets, cacheTickets } from '@/lib/idb'
import { formatNaira, formatRelative, shortRef } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { StatusPill, EmptyState } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { cn } from '@/lib/cn'
import type { IssuedTicket } from '@/types'

const STATE_TONE = {
  active: 'brand',
  'offline-ready': 'brand',
  used: 'success',
  expired: 'muted',
  rejected: 'danger',
  gifted: 'muted',
} as const

export function Tickets() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const rider = profile?.role === 'rider' ? profile : null
  const [items, setItems] = useState<IssuedTicket[] | null>(null)
  const [fromCache, setFromCache] = useState(false)

  useEffect(() => {
    if (!rider) return
    let cancelled = false
    const load = async () => {
      try {
        const fresh = await ticketsApi.listForRider(rider.id)
        if (!cancelled) {
          setItems(fresh)
          setFromCache(false)
          void cacheTickets(fresh).catch(() => undefined)
        }
      } catch {
        const cached = await getCachedTickets(rider.id)
        if (!cancelled) {
          setItems(cached)
          setFromCache(true)
        }
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [rider?.id])

  return (
    <div>
      <RiderBar title="My tickets" right={fromCache ? <span className="text-[10px] font-bold uppercase text-apricot-ink">Saved</span> : undefined} />

      <div className="px-5 pb-6 pt-2">
        {items === null ? (
          <SkeletonList rows={4} className="mt-4" />
        ) : items.length === 0 ? (
          <EmptyState
            icon="ticket"
            title="No tickets issued yet"
            description="Buy a bundle, then generate a boarding ticket each time you ride."
            action={
              <button
                type="button"
                onClick={() => navigate('/app/ride')}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink text-[15px] font-semibold text-cream"
              >
                Book a ride
                <Icon name="arrowRight" size={16} />
              </button>
            }
          />
        ) : (
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {items.map((ticket) => (
              <li key={ticket.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/app/tickets/${ticket.id}`)}
                  className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-surface-dim"
                >
                  <span
                    className={cn(
                      'grid h-11 w-11 shrink-0 place-items-center rounded-xl',
                      ticket.state === 'active' || ticket.state === 'offline-ready'
                        ? 'bg-brand text-ink'
                        : 'bg-cream-deep text-muted',
                    )}
                  >
                    <Icon name="ticket" size={20} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold">{ticket.routeLabel}</span>
                    <span className="mt-0.5 block text-[12px] text-muted">
                      {shortRef(ticket.id)} · {formatRelative(ticket.issuedAt)} · {ticket.passengers} pax
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <StatusPill tone={STATE_TONE[ticket.state]} size="sm">
                      {ticket.state === 'offline-ready' ? 'Offline' : ticket.state}
                    </StatusPill>
                    <span className="text-[13px] font-extrabold tnum">{formatNaira(ticket.amount)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

export default Tickets
