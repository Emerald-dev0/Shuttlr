import { useEffect, useState } from 'react'
import { admin } from '@/server/admin'
import { PageHeader, StatCard, Panel, Meter, Table } from './ui'
import { AreaChart } from './charts'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatNaira, formatCompact } from '@/lib/format'

interface RevenueData {
  total: number
  weekday: number
  week: { day: string; rides: number; revenue: number }[]
  byRoute: { label: string; value: number; share: number }[]
  fareByRoute: { label: string; value: number }[]
}

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

export function Revenue() {
  const [data, setData] = useState<RevenueData | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    admin
      .revenue()
      .then((d) => !cancelled && setData(d))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  const maxRoute = Math.max(...(data?.byRoute.map((r) => r.value) ?? [1]))
  const weekTotal = data?.week.reduce((a, p) => a + p.revenue, 0) ?? 0
  const periodLabel =
    data && data.week.length >= 2
      ? `${data.week[0].day} – ${data.week[data.week.length - 1].day}`
      : 'Last 7 days'

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Revenue analytics"
        subtitle="Understand how fare value is collected across the routes you operate. See how the business is moving."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            {IS_SUPABASE ? `${periodLabel} · Last 7 days` : '01–07 Dec · Week value'}
          </span>
        }
      />

      {loading || !data ? (
        <SkeletonList rows={6} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard
              icon="money"
              label="Fare value sold"
              value={formatNaira(data.total)}
              hint={IS_SUPABASE ? 'Completed top-ups (all time)' : 'Sep–Dec · Mon–Fri for two weeks'}
              accent
            />
            <StatCard
              icon="chartLine"
              label="Week value"
              value={formatNaira(data.weekday)}
              hint={IS_SUPABASE ? 'Completed top-ups, last 7 days' : 'Week value this week only'}
            />
            <StatCard
              icon="coins"
              label="Week value by route"
              value={
                data.byRoute.length > 0
                  ? formatCompact(Math.max(...data.byRoute.map((r) => r.value), 0))
                  : IS_SUPABASE
                    ? 'Not available'
                    : '0'
              }
              hint="Highest single route share"
            />
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-2">
            <Panel title="Fare value over time" subtitle="Week value daily in the selected period">
              <AreaChart
                data={data.week.map((p) => ({ label: p.day, value: p.revenue }))}
                formatValue={(v) => formatNaira(v)}
                stroke="#111111"
                height={180}
              />
            </Panel>

            <Panel title="Revenue by route" subtitle="Week value share per route">
              <ul className="space-y-4">
                {data.byRoute.map((route) => (
                  <li key={route.label}>
                    <div className="flex items-center justify-between gap-3">
                      <span className="truncate text-[13px] font-semibold">{route.label}</span>
                      <span className="shrink-0 text-[13px] font-extrabold tabular-nums">{formatNaira(route.value)}</span>
                    </div>
                    <Meter value={route.value} max={maxRoute} className="mt-1.5" />
                  </li>
                ))}
                {data.byRoute.length === 0 && (
                  <li className="text-caption">No route revenue recorded in this period.</li>
                )}
              </ul>
            </Panel>
          </div>

          <Panel className="mt-5" title="Week value by route" subtitle="Passengers · week value · share">
            <Table head={['Route', 'Passengers', 'Week value', 'Share']} minWidth={560}>
              {data.byRoute.map((route) => (
                <tr key={route.label} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3 font-semibold">{route.label}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">—</td>
                  <td className="px-3 py-3 tabular-nums">{formatNaira(route.value)}</td>
                  <td className="px-3 py-3 tabular-nums">{route.share.toFixed(1)}%</td>
                </tr>
              ))}
              <tr className="bg-surface-dim font-bold">
                <td className="px-3 py-3">Total</td>
                <td className="px-3 py-3 tabular-nums">—</td>
                <td className="px-3 py-3 tabular-nums">{formatNaira(weekTotal)}</td>
                <td className="px-3 py-3 tabular-nums">{data.byRoute.length > 0 ? '100%' : '—'}</td>
              </tr>
            </Table>
          </Panel>
          <p className="mt-3 text-[10px] uppercase tracking-[0.16em] text-faint">
            {IS_SUPABASE
              ? data.total === 0
                ? 'Live ledger — no completed revenue recorded yet'
                : 'Live ledger totals (Africa/Lagos)'
              : 'Sample data mixed with live ledger activity'}
          </p>
        </>
      )}
    </div>
  )
}

export default Revenue
