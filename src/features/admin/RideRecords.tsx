import { useEffect, useMemo, useState } from 'react'
import { admin } from '@/server/admin'
import type { RideRecord } from '@/types'
import { PageHeader, StatCard, Panel, Table } from './ui'
import { StatusPill } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { Icon } from '@/components/ui/Icon'
import { formatNaira, formatNumber, formatTime } from '@/lib/format'
import { cn } from '@/lib/cn'

type VerificationFilter = 'all' | 'online' | 'offline'

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

/** Ledger of every recorded boarding — searchable, latest first. */
export function RideRecords() {
  const [rides, setRides] = useState<RideRecord[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<VerificationFilter>('all')

  useEffect(() => {
    let cancelled = false
    admin
      .rideRecords(60)
      .then((r) => !cancelled && setRides(r))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  const filtered = useMemo(() => {
    if (!rides) return []
    const q = query.trim().toLowerCase()
    return rides.filter((ride) => {
      if (filter !== 'all' && ride.verification !== filter) return false
      if (!q) return true
      return (
        ride.receiptRef.toLowerCase().includes(q) ||
        ride.ticketId.toLowerCase().includes(q) ||
        ride.routeLabel.toLowerCase().includes(q) ||
        ride.busLabel.toLowerCase().includes(q) ||
        ride.riderName.toLowerCase().includes(q) ||
        ride.driverName.toLowerCase().includes(q)
      )
    })
  }, [rides, query, filter])

  const totalValue = filtered.reduce((sum, r) => sum + r.amount, 0)

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Ride records"
        subtitle="Review boarding records — every verified scan lands in this ledger."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            Latest first
          </span>
        }
      />

      {loading || !rides ? (
        <SkeletonList rows={6} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard icon="people" label="Passengers handled" value={formatNumber(filtered.reduce((a, r) => a + r.passengers, 0))} hint="In the ledger below" accent />
            <StatCard icon="route" label="Active routes" value={new Set(filtered.map((r) => r.routeId)).size} hint="With recorded rides" />
            <StatCard icon="money" label="Fare value" value={formatNaira(totalValue)} hint="Booked, filtered view" />
          </div>

          <Panel className="mt-5" title="Latest boarding records" subtitle="Filter by verification channel or search the ledger">
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <label className="relative flex-1">
                <span className="sr-only">Search records</span>
                <Icon name="search" size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search receipt, bus, rider or driver…"
                  className="h-11 w-full rounded-full border border-line bg-surface-dim pl-11 pr-4 text-[14px] outline-none placeholder:text-faint focus:border-ink focus:ring-2 focus:ring-ink/15"
                />
              </label>
              <div className="flex gap-1 rounded-full bg-cream-deep p-1" role="tablist" aria-label="Verification channel">
                {(['all', 'online', 'offline'] as const).map((option) => (
                  <button
                    key={option}
                    role="tab"
                    aria-selected={filter === option}
                    onClick={() => setFilter(option)}
                    className={cn(
                      'h-9 rounded-full px-4 text-[12px] font-bold capitalize transition-colors',
                      filter === option ? 'bg-surface text-ink shadow-sm' : 'text-muted',
                    )}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            <Table head={['Receipt', 'Time', 'Route', 'Bus', 'Passengers', 'Status']} minWidth={720}>
              {filtered.slice(0, 40).map((ride) => (
                <tr key={ride.id} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3 font-bold tabular-nums">{ride.receiptRef}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{formatTime(ride.at)}</td>
                  <td className="px-3 py-3">{ride.routeLabel}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{ride.busLabel}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{ride.passengers}</td>
                  <td className="px-3 py-3">
                    <StatusPill size="sm" tone={ride.verification === 'online' ? 'success' : 'apricot'}>
                      {ride.verification === 'online' ? 'Verified' : 'Synced'}
                    </StatusPill>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-caption">
                    {query.trim()
                      ? `No records match “${query}”.`
                      : 'No verified rides recorded yet.'}
                  </td>
                </tr>
              )}
            </Table>
          </Panel>
          <p className="mt-3 text-[10px] uppercase tracking-[0.16em] text-faint">
            {IS_SUPABASE
              ? 'Live boarding ledger · latest verified rides'
              : 'Seeded baseline mixed with live verified rides'}
          </p>
        </>
      )}
    </div>
  )
}

export default RideRecords
