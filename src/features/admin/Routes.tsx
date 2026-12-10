import { useEffect, useState } from 'react'
import { admin } from '@/server/admin'
import type { RouteInfo } from '@/types'
import { PageHeader, StatCard, Panel, Table } from './ui'
import { StatusPill, type Tone } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { Icon } from '@/components/ui/Icon'
import { useToast } from '@/components/ui/Overlay'
import { formatNumber, formatDate } from '@/lib/format'
import { cn } from '@/lib/cn'

export function RoutesPage() {
  const { toast } = useToast()
  const [routes, setRoutes] = useState<RouteInfo[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [pendingToggle, setPendingToggle] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    admin
      .routes()
      .then((r) => !cancelled && setRoutes(r))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  const toggle = async (route: RouteInfo) => {
    setPendingToggle(route.id)
    try {
      const next = route.status === 'active' ? 'draft' : 'active'
      const updated = await admin.setRouteStatus(route.id, next)
      setRoutes((prev) => prev?.map((r) => (r.id === route.id ? updated : r)) ?? null)
      toast({
        tone: 'success',
        title: next === 'active' ? 'Route activated' : 'Route moved to draft',
        description: `${updated.label} now shows as ${next}.`,
      })
    } catch {
      toast({ tone: 'error', title: 'Could not update route', description: 'Try again.' })
    } finally {
      setPendingToggle(null)
    }
  }

  const active = routes?.filter((r) => r.status === 'active').length ?? 0
  const draft = routes?.filter((r) => r.status === 'draft').length ?? 0
  const passengers = routes?.reduce((sum, r) => sum + r.weekdayPassengers, 0) ?? 0

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Route management"
        subtitle="Review campus routes before publishing — operational changes go live to riders."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            {active} live · {draft} draft
          </span>
        }
      />

      {loading || !routes ? (
        <SkeletonList rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard icon="route" label="Routes" value={routes.length} hint="In the reporting period" />
            <StatCard icon="people" label="Weekday passengers" value={formatNumber(passengers)} hint="Projected, active routes" accent />
            <StatCard icon="edit" label="Pending review" value={draft} hint="Draft route awaiting publish" />
          </div>

          <Panel className="mt-5" title="Campus routes" subtitle="Toggle draft routes live when operations approves">
            <Table head={['Route', 'Direction', 'Passengers', 'Status', 'Updated', '']} minWidth={720}>
              {routes.map((route) => (
                <tr key={route.id} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3">
                    <p className="font-bold">{route.label}</p>
                    <p className="text-[11px] text-faint">{route.stops?.join(' · ')}</p>
                  </td>
                  <td className="px-3 py-3 capitalize text-muted">{route.direction}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{formatNumber(route.weekdayPassengers)}</td>
                  <td className="px-3 py-3">
                    <StatusPill size="sm" tone={(route.status === 'active' ? 'success' : 'apricot') as Tone}>
                      {route.status === 'active' ? 'Active' : 'Draft'}
                    </StatusPill>
                  </td>
                  <td className="px-3 py-3 tabular-nums text-muted">{formatDate(route.updatedAt)}</td>
                  <td className="px-3 py-3 text-right">
                    <button
                      type="button"
                      disabled={pendingToggle === route.id}
                      onClick={() => toggle(route)}
                      className={cn(
                        'h-8 rounded-full border px-3 text-[11px] font-bold uppercase tracking-wide transition-colors',
                        route.status === 'active'
                          ? 'border-line-strong text-muted hover:text-ink'
                          : 'border-ink bg-ink text-cream hover:bg-ink-hover',
                        pendingToggle === route.id && 'opacity-50',
                      )}
                    >
                      {pendingToggle === route.id ? 'Saving…' : route.status === 'active' ? 'Set draft' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          </Panel>

          <div className="mt-5 flex items-center gap-3 rounded-2xl border border-apricot/40 bg-apricot-soft/60 p-4">
            <Icon name="warning" size={20} className="shrink-0 text-apricot-ink" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-bold text-apricot-ink">Before publishing</p>
              <p className="text-[12px] text-apricot-ink/80">
                Confirm fares with the transport office before switching a draft route live. Riders see changes immediately.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export default RoutesPage
