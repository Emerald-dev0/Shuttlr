import { useEffect, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { admin, type OverviewSnapshot } from '@/server/admin'
import { PageHeader, StatCard, Panel, Meter, Table } from './ui'
import { AreaChart } from './charts'
import { Icon } from '@/components/ui/Icon'
import { StatusPill } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatCompact, formatNaira, formatNumber } from '@/lib/format'

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

export function Overview() {
  const navigate = useNavigate()
  const [snap, setSnap] = useState<OverviewSnapshot | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    admin
      .overview()
      .then((s) => !cancelled && setSnap(s))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  const week = snap?.week ?? []
  const topRoutes = snap?.topRoutes ?? []
  const maxRoute = Math.max(...topRoutes.map((r) => r.rides), 1)
  const periodLabel =
    week.length >= 2 ? `${week[0].day} – ${week[week.length - 1].day}` : 'Last 7 days'

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Overview"
        subtitle="Monitor campus shuttle activity and route volume. Passengers reported to the reporting period."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            <Icon name="calendar" size={12} /> This week
          </span>
        }
      />

      {loading || !snap ? (
        <SkeletonList rows={6} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard
              icon="people"
              label="Passengers handled"
              value={formatCompact(snap.rides)}
              hint={IS_SUPABASE ? `Last 7 days · ${periodLabel}` : 'Reporting period · 01–07 Dec'}
              accent
            />
            <StatCard
              icon="money"
              label="Fare value"
              value={formatNaira(snap.revenue)}
              hint="Booked, this period"
            />
            <StatCard
              icon="busFront"
              label="Buses in service"
              value={`${snap.activeVehicles}/${snap.totalVehicles}`}
              hint="Vehicles with active assignments"
            />
            <StatCard
              icon="flag"
              label="Flagged tickets"
              value={snap.flagged}
              hint="Awaiting review"
            />
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-5">
            {/* ride activity */}
            <Panel
              className="xl:col-span-3"
              title="Ride activity"
              subtitle={week.length ? `Passengers handled · ${week[0].day} – ${week[week.length - 1].day}` : 'Passengers handled'}
              right={
                <Link to="/admin/demand" className="text-[11px] font-bold uppercase tracking-wide text-muted hover:text-ink">
                  View analytics →
                </Link>
              }
            >
              <AreaChart
                data={week.map((p) => ({ label: p.day, value: p.rides }))}
                formatValue={(v) => formatNumber(v)}
                height={170}
              />
            </Panel>

            {/* most-used routes */}
            <Panel
              className="xl:col-span-2"
              title="Most-used routes"
              subtitle={IS_SUPABASE ? periodLabel : `${week.length ? '01 Dec' : ''} – 07 Dec`}
            >
              <ul className="space-y-4">
                {topRoutes.map((route) => (
                  <li key={route.label}>
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2 text-[13px] font-semibold">
                        <Icon name="route" size={15} className="text-muted" />
                        <span className="truncate">{route.label}</span>
                      </span>
                      <span className="shrink-0 text-[13px] font-extrabold tabular-nums">{formatNumber(route.rides)}</span>
                    </div>
                    <Meter value={route.rides} max={maxRoute} className="mt-1.5" />
                  </li>
                ))}
                {topRoutes.length === 0 && <li className="text-caption">No rides recorded in this period.</li>}
              </ul>
            </Panel>
          </div>

          {/* needs attention */}
          <Panel
            className="mt-5"
            title="Needs attention"
            subtitle="Items flagged by the platform for operations review"
            right={
              <Link
                to="/admin/flagged"
                className="rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-ink hover:bg-surface-dim"
              >
                All issues
              </Link>
            }
          >
            <Table head={['Item', 'Reference', 'Status', 'Updated', 'Next step']} minWidth={680}>
              {snap.needsAttention.map((row, i) => (
                <tr key={i} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3 font-semibold">{row.item}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{row.reference}</td>
                  <td className="px-3 py-3">
                    <StatusPill
                      size="sm"
                      tone={row.severity === 'danger' ? 'danger' : row.severity === 'warning' ? 'apricot' : 'muted'}
                    >
                      {row.status}
                    </StatusPill>
                  </td>
                  <td className="px-3 py-3 tabular-nums text-muted">{row.updated}</td>
                  <td className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() =>
                        navigate(row.item === 'Driver application' ? '/admin/approvals' : row.item === 'Duplicate scan' ? '/admin/flagged' : '/admin/rides')
                      }
                      className="text-[12px] font-bold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
                    >
                      {row.nextStep}
                    </button>
                  </td>
                </tr>
              ))}
              {snap.needsAttention.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-caption">
                    Nothing needs review right now.
                  </td>
                </tr>
              )}
            </Table>
            <p className="mt-3 text-[10px] uppercase tracking-[0.16em] text-faint">
              {IS_SUPABASE
                ? snap.rides === 0 && snap.revenue === 0
                  ? 'Live database — no ride or top-up activity recorded in the last 7 days yet'
                  : 'Live database totals · last 7 days (Africa/Lagos)'
                : 'Seeded baseline included — figures mix sample data with live activity'}
            </p>
          </Panel>
        </>
      )}
    </div>
  )
}

export default Overview
