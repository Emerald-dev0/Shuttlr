import { useEffect, useState } from 'react'
import { admin } from '@/server/admin'
import { PageHeader, StatCard, Panel, Meter } from './ui'
import { AreaChart, Bars } from './charts'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatCompact, formatNaira, formatNumber } from '@/lib/format'

interface DemandData {
  rides: number
  passengers: number
  peakWindow: string
  peakShare: number
  peakHours: { label: string; value: number }[]
  week: { day: string; rides: number; revenue: number }[]
  byRoute: { label: string; value: number }[]
}

export function Demand() {
  const [data, setData] = useState<DemandData | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    admin
      .demand()
      .then((d) => !cancelled && setData(d))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  const maxRoute = Math.max(...(data?.byRoute.map((r) => r.value) ?? [1]))

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Demand analytics"
        subtitle="See when campus shuttle demand peaks and where routes are busiest."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            01–07 Dec · This period
          </span>
        }
      />

      {loading || !data ? (
        <SkeletonList rows={6} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard
              icon="people"
              label="Passengers handled"
              value={formatCompact(data.passengers)}
              hint="Reporting period · 01–07 Dec"
              accent
            />
            <StatCard
              icon="clock"
              label="Peak travel hours"
              value={data.peakWindow}
              hint="15-minute booking windows"
            />
            <StatCard
              icon="chartBar"
              label="Peak route share"
              value={`${data.peakShare}%`}
              hint="Of commuters on top routes"
            />
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-5">
            <Panel className="xl:col-span-3" title="Peak travel hours" subtitle="Rides by departure hour · Mon–Fri">
              <Bars data={data.peakHours} height={180} />
            </Panel>
            <Panel className="xl:col-span-2" title="Most-used routes" subtitle="Top corridor · 01–07 Dec">
              <ul className="space-y-4">
                {data.byRoute.map((route) => (
                  <li key={route.label}>
                    <div className="flex items-center justify-between gap-3">
                      <span className="truncate text-[13px] font-semibold">{route.label}</span>
                      <span className="shrink-0 text-[13px] font-extrabold tabular-nums">{formatNumber(route.value)}</span>
                    </div>
                    <Meter value={route.value} max={maxRoute} className="mt-1.5" />
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-2">
            <Panel title="Ride activity over time" subtitle="Passengers handled daily">
              <AreaChart
                data={data.week.map((p) => ({ label: p.day, value: p.rides }))}
                formatValue={(v) => formatNumber(v)}
                stroke="#111111"
                height={170}
              />
            </Panel>
            <Panel title="Revenue by route" subtitle="Booking value per route, this period">
              <ul className="space-y-4">
                {data.byRoute.slice(0, 3).map((route) => (
                  <li key={route.label}>
                    <div className="flex items-center justify-between gap-3">
                      <span className="truncate text-[13px] font-semibold">{route.label}</span>
                      <span className="shrink-0 text-[13px] font-extrabold tabular-nums">{formatNaira(route.value * 100)}</span>
                    </div>
                    <Meter value={route.value} max={maxRoute} className="mt-1.5" />
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
          <p className="mt-3 text-[10px] uppercase tracking-[0.16em] text-faint">
            Sample data mixed with live ledger activity
          </p>
        </>
      )}
    </div>
  )
}

export default Demand
