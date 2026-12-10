import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { useWallet } from '@/state/wallet'
import { rides } from '@/server/client'
import { formatNaira, formatDay, formatTime, formatStamp } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Segmented } from '@/components/ui/Nav'
import { SkeletonList } from '@/components/ui/Spinner'
import { Row, SectionLabel } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/Status'
import { cn } from '@/lib/cn'
import type { RideRecord } from '@/types'

type Tab = 'rides' | 'transactions'

export function Activity() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (searchParams.get('tab') as Tab) || 'rides'
  const profile = useSession((s) => s.profile)
  const rider = profile?.role === 'rider' ? profile : null

  const { transactions, refreshTransactions, refresh: refreshWallet } = useWallet()

  const [weekSummary, setWeekSummary] = useState<{
    total: number
    trips: number
    days: { day: string; amount: number; rides: number }[]
  } | null>(null)
  const [weekLoading, setWeekLoading] = useState(true)
  const [myRides, setMyRides] = useState<RideRecord[]>([])
  const [ridesLoading, setRidesLoading] = useState(true)

  useEffect(() => {
    if (!rider) return
    void refreshTransactions(rider.id)
    void refreshWallet(rider.id)
    let cancelled = false
    setWeekLoading(true)
    rides
      .weeklySummary(rider.id)
      .then((s) => {
        if (!cancelled) setWeekSummary(s)
      })
      .catch(() => {
        if (!cancelled) setWeekSummary({ total: 0, trips: 0, days: [] })
      })
      .finally(() => {
        if (!cancelled) setWeekLoading(false)
      })
    setRidesLoading(true)
    rides
      .list(rider.id)
      .then((list) => {
        if (!cancelled) setMyRides(list)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRidesLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rider?.id])

  const maxDay = useMemo(
    () => Math.max(1, ...(weekSummary?.days.map((d) => d.amount) ?? [0])),
    [weekSummary],
  )

  const setTab = (value: Tab) => {
    const next = new URLSearchParams(searchParams)
    next.set('tab', value)
    setSearchParams(next, { replace: true })
  }

  return (
    <div>
      <RiderBar
        title="Your activity"
        right={
          <button
            type="button"
            onClick={() => navigate('/app/tickets')}
            className="text-[13px] font-bold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
          >
            Tickets
          </button>
        }
      />

      <div className="px-5 pb-6 pt-2">
        <Segmented
          ariaLabel="Activity type"
          value={tab}
          onChange={(v) => setTab(v as Tab)}
          options={[
            { value: 'rides', label: 'Rides' },
            { value: 'transactions', label: 'Transactions' },
          ]}
        />

        {tab === 'rides' ? (
          <>
            {/* weekly summary */}
            <div className="mt-4 rounded-card border border-line bg-surface p-4">
              <div className="flex items-baseline justify-between gap-3">
                <div>
                  <SectionLabel>This week</SectionLabel>
                  <p className="mt-1 text-[2rem] font-extrabold leading-none tnum">
                    {weekLoading ? '—' : formatNaira(weekSummary?.total ?? 0)}
                  </p>
                  <p className="mt-1 text-caption">
                    {weekSummary?.trips ?? 0} trip{(weekSummary?.trips ?? 0) === 1 ? '' : 's'} · last 7 days
                  </p>
                </div>
                <Icon name="chartBar" size={22} className="text-faint" />
              </div>
              {/* 7-day bars */}
              <div className="mt-4 flex h-16 items-end justify-between gap-1.5" aria-hidden>
                {weekLoading
                  ? Array.from({ length: 7 }).map((_, i) => (
                      <div key={i} className="skeleton h-full w-6 rounded-sm" />
                    ))
                  : weekSummary?.days.map((d, i) => (
                      <div key={i} className="flex flex-1 flex-col items-center gap-1">
                        <div
                          className={cn('w-full max-w-8 rounded-sm transition-all', d.amount > 0 ? 'bg-brand' : 'bg-cream-deep')}
                          style={{ height: `${Math.max(6, (d.amount / maxDay) * 52)}px` }}
                          title={`${d.day}: ${formatNaira(d.amount)}`}
                        />
                        <span className="text-[9px] font-bold uppercase text-faint">{d.day}</span>
                      </div>
                    ))}
              </div>
            </div>

            {/* ride records */}
            <SectionLabel className="mt-6">Ride history</SectionLabel>
            <div className="mt-2 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface px-2">
              {ridesLoading ? (
                <SkeletonList rows={4} className="p-3" />
              ) : myRides.length === 0 ? (
                <EmptyState
                  compact
                  icon="bus"
                  title="No rides yet"
                  description="Completed trips show up here with shareable receipts."
                />
              ) : (
                myRides.map((ride) => (
                  <Row
                    key={ride.id}
                    icon="bus"
                    iconTone="brand"
                    title={ride.routeLabel}
                    meta={`${formatDay(ride.at)} · ${formatTime(ride.at)} · ${ride.busLabel}${ride.passengers > 1 ? ` · ${ride.passengers} pax` : ''}`}
                    trailing={formatNaira(ride.amount)}
                    onClick={() => navigate(`/app/receipt/${ride.ticketId}`)}
                  />
                ))
              )}
            </div>
          </>
        ) : (
          /* transactions */
          <div className="mt-4 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface px-2">
            {transactions.length === 0 ? (
              <EmptyState
                compact
                icon="receipt"
                title="No transactions yet"
                description="Top-ups, bundles and gifts appear here."
              />
            ) : (
              transactions.map((tx) => {
                const negative = tx.amount < 0
                return (
                  <Row
                    key={tx.id}
                    icon={negative ? 'bus' : 'walletAdd'}
                    iconTone={negative ? 'ink' : 'success'}
                    title={tx.title}
                    meta={`${formatStamp(tx.at)} · ${tx.ref}`}
                    trailing={
                      <span className={negative ? 'text-ink' : 'text-success-ink'}>
                        {negative ? '−' : '+'}{formatNaira(Math.abs(tx.amount))}
                      </span>
                    }
                  />
                )
              })
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default Activity
