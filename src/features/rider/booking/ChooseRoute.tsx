import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useConnectivity } from '@/lib/connectivity'
import { routes } from '@/server/catalog'
import { getCachedRoutes } from '@/lib/idb'
import { formatNumber } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Spinner'
import { Banner } from '@/components/ui/Status'
import { cn } from '@/lib/cn'
import type { RouteInfo } from '@/types'

export function ChooseRoute() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const connectivity = useConnectivity()

  const [routesList, setRoutesList] = useState<RouteInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(searchParams.get('route'))
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    const load = async () => {
      try {
        if (connectivity === 'offline') throw new Error('offline')
        const list = await routes.listActive()
        if (!cancelled) setRoutesList(list)
      } catch {
        const cached = await getCachedRoutes()
        if (!cancelled) {
          setRoutesList(cached.filter((r) => r.status === 'active'))
          if (cached.length === 0) setError('Routes are unavailable offline. Connect once to load the schedule.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [connectivity])

  const selectedRoute = routesList?.find((r) => r.id === selected) ?? null

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="OAU Campus" subtitle="Step 1 of 3 · Choose a route" />

      <div className="flex-1 px-5 pb-40 pt-4">
        <h1 className="text-h1">Choose a route.</h1>
        <p className="mt-1.5 text-caption">Official shuttle services, operated by campus transport.</p>

        {connectivity === 'offline' && (
          <Banner tone="muted" icon="wifiOff" className="mt-4" title="Showing saved routes">
            Schedules can change. Check at the gate if anything looks different today.
          </Banner>
        )}

        <div className="mt-5 space-y-3" aria-busy={loading}>
          {loading &&
            Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-[92px] w-full" rounded="rounded-card" />
            ))}

          {!loading && error && (
            <Banner tone="danger" role="alert" title="Routes unavailable">
              {error}
            </Banner>
          )}

          {!loading &&
            routesList?.map((route) => {
              const active = route.id === selected
              return (
                <button
                  key={route.id}
                  type="button"
                  onClick={() => setSelected(route.id)}
                  aria-pressed={active}
                  className={cn(
                    'flex w-full items-center gap-3.5 rounded-card border bg-surface p-4 text-left transition-all',
                    active
                      ? 'border-ink ring-2 ring-ink/15 shadow-card'
                      : 'border-line hover:border-line-strong',
                  )}
                >
                  <span
                    className={cn(
                      'grid h-12 w-12 shrink-0 place-items-center rounded-xl transition-colors',
                      active ? 'bg-brand text-ink' : 'bg-cream-deep text-muted',
                    )}
                  >
                    <Icon name="busFront" size={22} strokeWidth={active ? 2.25 : 1.75} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] font-bold leading-snug">{route.label}</span>
                    <span className="mt-1 flex items-center gap-3 text-[12px] font-medium text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Icon name="users" size={12} />
                        {formatNumber(route.weekdayPassengers)}/weekday
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Icon name="wallet" size={12} />₦{route.fare}
                      </span>
                    </span>
                  </span>
                  <span
                    className={cn(
                      'grid h-6 w-6 shrink-0 place-items-center rounded-full border transition-all',
                      active ? 'border-ink bg-ink text-cream' : 'border-line-strong text-transparent',
                    )}
                    aria-hidden
                  >
                    <Icon name="check" size={13} strokeWidth={3} />
                  </span>
                </button>
              )
            })}
        </div>

        {!loading && routesList && routesList.length === 0 && !error && (
          <p className="mt-8 text-center text-caption">No shuttle routes are open for booking right now.</p>
        )}
      </div>

      {/* pinned CTA */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <div className="mx-auto w-full max-w-[560px]">
          <Button
            variant="primary"
            fullWidth
            disabled={!selectedRoute}
            onClick={() => selectedRoute && navigate(`/app/ride/passengers?route=${selectedRoute.id}`)}
            iconRight={<Icon name="arrowRight" size={18} />}
          >
            Continue
          </Button>
        </div>
      </div>
    </div>
  )
}

export default ChooseRoute
