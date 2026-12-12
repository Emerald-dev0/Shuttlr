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

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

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
  const periodLabel =
    data && data.week.length >= 2
      ? `${data.week[0].day} – ${data.week[data.week.length - 1].day}`
      : 'Last 7 days'

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Demand analytics"
        subtitle="See when campus shuttle demand peaks and where routes are busiest."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            {IS_SUPABASE ? `${periodLabel} · Last 7 days` : '01–07 Dec · This period'}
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
              hint={IS_SUPABASE ? `Last 7 days · ${periodLabel}` : 'Reporting period · 01–07 Dec'}
              accent
            />
            <StatCard
              icon="clock"
              label="Peak travel hours"
              value={
                IS_SUPABASE && data.rides === 0
                  ? 'Not available'
                  : data.peakWindow || 'Not available'
              }
              hint="Busiest boarding window"
            />
            <StatCard
              icon="chartBar"
              label="Peak route share"
              value={IS_SUPABASE && data.rides === 0 ? 'Not available' : `${data.peakShare}%`}
              hint="Of commuters in peak window"
            />
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-5">
            <Panel className="xl:col-span-3" title="Peak travel hours" subtitle="Rides by departure hour · Mon–Fri">
              <Bars data={data.peakHours} height={180} />
            </Panel>
            <Panel
              className="xl:col-span-2"
              title="Most-used routes"
              subtitle={IS_SUPABASE ? `Top corridors · ${periodLabel}` : 'Top corridor · 01–07 Dec'}
            >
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
                {data.byRoute.length === 0 && (
                  <li className="text-caption">No route demand recorded in this period.</li>
                )}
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
            <Panel
              title="Revenue by route"
              subtitle={
                IS_SUPABASE
                  ? 'Derived at ₦100 base fare per recorded ride'
                  : 'Booking value per route, this period'
              }
            >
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
                {data.byRoute.length === 0 && (
                  <li className="text-caption">No route data available yet.</li>
                )}
              </ul>
            </Panel>
          </div>
          <p className="mt-3 text-[10px] uppercase tracking-[0.16em] text-faint">
            {IS_SUPABASE
              ? data.rides === 0
                ? 'Live database — no ride demand recorded in the last 7 days yet'
                : 'Live database aggregates · last 7 days (Africa/Lagos)'
              : 'Sample data mixed with live ledger activity'}
          </p>
        </>
      )}
    </div>
  )
}

export default Demand
