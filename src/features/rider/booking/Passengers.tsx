import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { routes } from '@/server/catalog'
import { useWallet } from '@/state/wallet'
import { useSession } from '@/state/session'
import { formatNaira } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Spinner'
import { Banner } from '@/components/ui/Status'
import { cn } from '@/lib/cn'
import type { RouteInfo } from '@/types'

const MAX_GROUP = 4

export function Passengers() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const routeId = searchParams.get('route')
  const profile = useSession((s) => s.profile)
  const { snapshot, refresh } = useWallet()

  const [route, setRoute] = useState<RouteInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [count, setCount] = useState(2)

  useEffect(() => {
    if (!routeId) {
      navigate('/app/ride', { replace: true })
      return
    }
    let cancelled = false
    setLoading(true)
    routes
      .get(routeId)
      .then((r) => {
        if (cancelled) return
        if (!r || r.status !== 'active') {
          navigate('/app/ride', { replace: true })
          return
        }
        setRoute(r)
      })
      .catch(() => {
        if (!cancelled) navigate('/app/ride', { replace: true })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId])

  useEffect(() => {
    if (profile?.role === 'rider') void refresh(profile.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id])

  const fare = route?.fare ?? 100
  const total = fare * count
  const available = snapshot?.tickets ?? 0
  const enough = available >= count

  const adjust = (delta: number) => setCount((c) => Math.min(MAX_GROUP, Math.max(1, c + delta)))

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="OAU Campus" subtitle="Step 2 of 3 · Who's riding?" />

      <div className="flex-1 px-5 pb-40 pt-4">
        <h1 className="text-h1">Who&apos;s riding?</h1>
        <p className="mt-1.5 text-caption">
          {route ? `${route.label} · ${formatNaira(fare)} per passenger` : 'Loading route…'}
        </p>
        <p className="mt-1 text-[13px] text-faint">Group rides board together — maximum {MAX_GROUP} passengers.</p>

        {loading ? (
          <Skeleton className="mt-8 h-40 w-full" rounded="rounded-card" />
        ) : (
          <div className="mt-8 rounded-card border border-line bg-surface p-6">
            <p className="text-micro text-faint">Passengers</p>
            <div className="mt-3 flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => adjust(-1)}
                disabled={count === 1}
                aria-label="Remove a passenger"
                className={cn(
                  'grid h-14 w-14 place-items-center rounded-full border transition-all',
                  count === 1
                    ? 'cursor-not-allowed border-line text-faint'
                    : 'border-line-strong bg-cream-deep text-ink hover:border-ink active:scale-95',
                )}
              >
                <Icon name="minus" size={22} strokeWidth={2.5} />
              </button>
              <div className="text-center">
                <p className="text-[4rem] font-extrabold leading-none tnum">{count}</p>
                <p className="mt-1 text-caption">passenger{count > 1 ? 's' : ''}</p>
              </div>
              <button
                type="button"
                onClick={() => adjust(1)}
                disabled={count === MAX_GROUP}
                aria-label="Add a passenger"
                className={cn(
                  'grid h-14 w-14 place-items-center rounded-full border transition-all',
                  count === MAX_GROUP
                    ? 'cursor-not-allowed border-line text-faint'
                    : 'border-line-strong bg-cream-deep text-ink hover:border-ink active:scale-95',
                )}
              >
                <Icon name="plus" size={22} strokeWidth={2.5} />
              </button>
            </div>

            <div className="mt-6 space-y-2 border-t border-line pt-4">
              <div className="flex items-baseline justify-between text-[15px]">
                <span className="text-muted">Fare per ticket</span>
                <span className="font-semibold tnum">{formatNaira(fare)}</span>
              </div>
              <div className="flex items-baseline justify-between text-[15px]">
                <span className="text-muted">Tickets required</span>
                <span className="font-semibold tnum">{count}</span>
              </div>
              <div className="flex items-baseline justify-between border-t border-line pt-2 text-[17px]">
                <span className="font-bold">Total</span>
                <span className="font-extrabold tnum">{formatNaira(total)}</span>
              </div>
              <div className="flex items-baseline justify-between text-[13px]">
                <span className="text-faint">In your wallet</span>
                <span className={cn('font-semibold tnum', enough ? 'text-success-ink' : 'text-danger')}>
                  {available} ticket{available === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          </div>
        )}

        {!loading && !enough && (
          <Banner
            tone="apricot"
            className="mt-4"
            title={`Not enough tickets`}
            icon="warning"
            action={
              <Button size="sm" variant="primary" onClick={() => navigate('/app/store')}>
                Buy tickets
              </Button>
            }
          >
            You need {count - available} more ticket{count - available > 1 ? 's' : ''} for this group.
          </Banner>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <div className="mx-auto w-full max-w-[560px]">
          <Button
            variant="primary"
            fullWidth
            disabled={loading || !enough}
            onClick={() => navigate(`/app/ride/review?route=${routeId}&passengers=${count}`)}
            iconRight={<Icon name="arrowRight" size={18} />}
          >
            Review ride
          </Button>
        </div>
      </div>
    </div>
  )
}

export default Passengers
