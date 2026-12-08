import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { routes } from '@/server/catalog'
import { tickets as ticketsApi } from '@/server/client'
import { useSession } from '@/state/session'
import { useWallet } from '@/state/wallet'
import { useConnectivity } from '@/lib/connectivity'
import { cacheTicket, getCachedTickets } from '@/lib/idb'
import { formatNaira } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Spinner'
import { Banner } from '@/components/ui/Status'
import { useToast } from '@/components/ui/Overlay'
import { ApiError } from '@/server/shared'
import { cn } from '@/lib/cn'
import type { RouteInfo } from '@/types'

export function Review() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const routeId = searchParams.get('route')
  const passengersParam = Math.max(1, Math.min(4, Number(searchParams.get('passengers')) || 1))
  const profile = useSession((s) => s.profile)
  const connectivity = useConnectivity()
  const { toast } = useToast()
  const { snapshot, refresh } = useWallet()

  const [route, setRoute] = useState<RouteInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [issuing, setIssuing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [offlineCount, setOfflineCount] = useState(0)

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
        if (!cancelled) setRoute(r)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    if (profile?.role === 'rider') {
      void refresh(profile.id)
      void getCachedTickets(profile.id).then((list) => {
        if (!cancelled) {
          const now = Date.now()
          setOfflineCount(
            list.filter((t) => t.state === 'offline-ready' && t.expiresAt > now).length,
          )
        }
      })
    }
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId])

  const fare = route?.fare ?? 100
  const total = fare * passengersParam
  const available = snapshot?.tickets ?? 0
  const enough = available >= passengersParam
  const online = connectivity !== 'offline'

  const handleIssue = async (scope: 'online' | 'offline') => {
    if (!profile || !route) return
    if (!enough) {
      navigate('/app/store')
      return
    }
    setIssuing(true)
    setError(null)
    try {
      const ticket = await ticketsApi.issueRideCredential(profile.id, {
        routeId: route.id,
        passengers: passengersParam,
        scope,
      })
      await cacheTicket(ticket).catch(() => undefined)
      await refresh(profile.id)
      toast({
        tone: 'success',
        title: scope === 'offline' ? 'Offline ticket ready' : 'Ticket issued',
        description: 'Show the QR to the driver when boarding.',
      })
      navigate(`/app/tickets/${ticket.id}`, { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT') {
        setError('Not enough tickets in your wallet. Buy a bundle and come back — your selection is saved.')
      } else if (err instanceof ApiError && err.code === 'OFFLINE') {
        setError('You need a connection to issue a new ticket. Tickets already issued work offline.')
      } else {
        setError(err instanceof Error ? err.message : 'Could not issue the ticket. Try again.')
      }
    } finally {
      setIssuing(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="OAU Campus" subtitle="Step 3 of 3 · Review your ride" />

      <div className="flex-1 px-5 pb-44 pt-4">
        <h1 className="text-h1">Review your ride.</h1>
        <p className="mt-1.5 text-caption">Confirm the details, then generate your boarding ticket.</p>

        {/* route summary card */}
        <div className="mt-5 overflow-hidden rounded-card border border-line bg-surface">
          <div className="flex items-center gap-4 border-b border-line p-4">
            <div className="flex flex-col items-center" aria-hidden>
              <span className="h-3 w-3 rounded-full border-2 border-ink" />
              <span className="my-1 h-8 w-0.5 bg-line-strong" />
              <span className="h-3 w-3 rounded-full bg-ink" />
            </div>
            <div className="min-w-0 flex-1">
              {loading ? (
                <Skeleton className="h-6 w-48" />
              ) : (
                <p className="text-[17px] font-bold leading-snug">{route?.label}</p>
              )}
              <p className="mt-0.5 text-caption">OAU Campus shuttle · {route?.stops?.length ?? 4} stops</p>
            </div>
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand text-ink">
              <Icon name="busFront" size={22} />
            </span>
          </div>
          <dl className="divide-y divide-line px-4 text-[15px]">
            {[
              ['Fare per ticket', formatNaira(fare)],
              ['Passengers', String(passengersParam)],
              ['Tickets required', String(passengersParam)],
              ['In your wallet', `${available} available`],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between py-3">
                <dt className="text-muted">{label}</dt>
                <dd className="font-semibold tnum">{value}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between py-3">
              <dt className="font-bold">Total</dt>
              <dd className="text-[19px] font-extrabold tnum">{formatNaira(total)}</dd>
            </div>
          </dl>
        </div>

        {error && (
          <Banner tone="danger" role="alert" className="mt-4" title="Could not issue ticket">
            {error}
          </Banner>
        )}
        {!online && (
          <Banner tone="muted" icon="wifiOff" className="mt-4" title="You're offline">
            Issuing a new boarding ticket needs a connection. Tickets you already issued —
            including offline-ready ones — keep working.
          </Banner>
        )}
        {online && offlineCount > 0 && (
          <p className="mt-4 text-center text-[12px] text-muted">
            {offlineCount} offline-ready ticket{offlineCount > 1 ? 's' : ''} already on this device.
          </p>
        )}

        <p className="mt-5 text-center text-[12px] leading-relaxed text-faint">
          The QR links to a one-time credential signed by campus transport.
          <br />
          It can&apos;t be forwarded or reused.
        </p>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <div className="mx-auto w-full max-w-[560px] space-y-2">
          <Button
            variant="primary"
            fullWidth
            loading={issuing}
            disabled={!online || loading}
            onClick={() => handleIssue('online')}
          >
            Generate boarding ticket
          </Button>
          <button
            type="button"
            disabled={!online || issuing || loading}
            onClick={() => handleIssue('offline')}
            className={cn(
              'flex h-11 w-full items-center justify-center gap-2 rounded-full text-[13px] font-semibold transition-colors',
              !online || issuing ? 'text-faint' : 'text-muted hover:text-ink',
            )}
          >
            <Icon name="shield" size={15} />
            Pre-authorise for offline use · valid until 23:59
          </button>
        </div>
      </div>
    </div>
  )
}

export default Review
