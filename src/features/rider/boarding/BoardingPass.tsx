import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { tickets as ticketsApi } from '@/server/client'
import { getCachedTicket, cacheTicket } from '@/lib/idb'
import { serializeCredential } from '@/server/crypto'
import { useSession } from '@/state/session'
import { useConnectivity } from '@/lib/connectivity'
import { formatCountdown, formatNaira, formatTime, initials, shortRef } from '@/lib/format'
import { RiderBar } from '../RiderShell'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Spinner'
import { ErrorState } from '@/components/ui/Status'
import { StatusPill } from '@/components/ui/Status'
import { cn } from '@/lib/cn'
import type { IssuedTicket } from '@/types'

const REFRESH_SECONDS = 60

export function BoardingPass() {
  const navigate = useNavigate()
  const { ticketId } = useParams<{ ticketId: string }>()
  const profile = useSession((s) => s.profile)
  const connectivity = useConnectivity()

  const [ticket, setTicket] = useState<IssuedTicket | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const [fromCache, setFromCache] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    if (!ticketId || !profile) return
    setLoading(true)
    try {
      if (connectivity !== 'offline') {
        const fresh = await ticketsApi.get(profile.id, ticketId)
        if (fresh) {
          setTicket(fresh)
          setFromCache(false)
          setNotFound(false)
          await cacheTicket(fresh).catch(() => undefined)
          return
        }
      }
      const cached = await getCachedTicket(ticketId)
      if (cached) {
        setTicket(cached)
        setFromCache(true)
        setNotFound(false)
      } else {
        setNotFound(true)
      }
    } catch {
      const cached = await getCachedTicket(ticketId)
      if (cached) {
        setTicket(cached)
        setFromCache(true)
      } else {
        setNotFound(true)
      }
    } finally {
      setLoading(false)
    }
  }, [ticketId, profile, connectivity])

  useEffect(() => {
    void load()
  }, [load])

  // 1s ticker for countdown display
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])

  // refresh the sliding online credential on a beat
  useEffect(() => {
    if (!ticket || ticket.state !== 'active' || connectivity === 'offline' || !profile) return
    const t = window.setInterval(async () => {
      setRefreshing(true)
      const fresh = await ticketsApi.refreshOnlineCredential(profile.id, ticket.id).catch(() => null)
      if (fresh) {
        setTicket(fresh)
        await cacheTicket(fresh).catch(() => undefined)
      }
      setRefreshing(false)
    }, REFRESH_SECONDS * 1000)
    return () => window.clearInterval(t)
  }, [ticket?.id, ticket?.state, connectivity, profile])

  const isUsed = ticket?.state === 'used'
  const isExpired = ticket?.state === 'expired'
  const isRejected = ticket?.state === 'rejected'
  const isActive = ticket?.state === 'active' || ticket?.state === 'offline-ready'
  const remainingSeconds = ticket ? Math.max(0, Math.floor((ticket.expiresAt - now) / 1000)) : 0
  const windowExpired = ticket?.state === 'active' && remainingSeconds === 0

  const qrValue = useMemo(
    () => (ticket?.credential ? serializeCredential(ticket.credential) : ''),
    [ticket?.credential],
  )

  /* ------------------------------ states ------------------------------ */

  if (loading) {
    return (
      <div>
        <RiderBar title="Boarding ticket" />
        <div className="px-6 pt-6">
          <Skeleton className="mx-auto h-[300px] w-full max-w-[340px]" rounded="rounded-card" />
          <Skeleton className="mx-auto mt-4 h-24 w-full" rounded="rounded-card" />
        </div>
      </div>
    )
  }

  if (notFound || !ticket) {
    return (
      <div>
        <RiderBar title="Boarding ticket" />
        <ErrorState
          title="Ticket not found"
          description="This boarding ticket doesn't exist on this device. It may have been issued on another device."
          onRetry={() => void load()}
        />
      </div>
    )
  }

  const headline = isUsed
    ? 'Ticket used'
    : isExpired || windowExpired
      ? 'QR expired'
      : isRejected
        ? 'Boarding rejected'
        : 'Active ticket'

  const statusTone: Record<string, 'success' | 'muted' | 'danger' | 'brand'> = {
    used: 'success',
    expired: 'muted',
    rejected: 'danger',
    active: 'brand',
    'offline-ready': 'brand',
  }
  const effectiveState = windowExpired ? 'expired' : ticket.state

  return (
    <div className="flex min-h-[100dvh] flex-col bg-cream-deep">
      <RiderBar title="OAU Campus" subtitle="Boarding pass" right={<span className="text-[10px] font-bold uppercase tracking-widest text-faint">Shuttlr</span>} />

      <div className="flex-1 px-5 pb-24 pt-3">
        <div className="mx-auto w-full max-w-[400px]">
          {/* status pill */}
          <div className="flex items-center justify-between">
            <StatusPill tone={statusTone[effectiveState] ?? 'muted'} icon={isUsed ? 'ticketCheck' : undefined}>
              {effectiveState === 'offline-ready'
                ? 'Offline ready'
                : effectiveState === 'active'
                  ? 'Active'
                  : effectiveState === 'used'
                    ? 'Used'
                    : effectiveState === 'rejected'
                      ? 'Rejected'
                      : 'Expired'}
            </StatusPill>
            <span className="text-[11px] font-semibold text-muted">
              {shortRef(ticket.id)}
              {refreshing && ' · refreshing'}
            </span>
          </div>

          <h1 className="mt-2 text-h1">{headline}</h1>

          {/* the pass card */}
          <div className="relative mt-4 overflow-hidden rounded-card border border-line bg-surface shadow-card">
            <div className="px-5 pb-4 pt-5 text-center">
              {fromCache && (
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-apricot-ink">
                  Offline copy
                </p>
              )}
              <p className="mt-1 text-[15px] font-bold text-muted">{ticket.routeLabel}</p>
              <p className="text-[11px] font-medium text-faint">OAU Campus shuttle</p>

              {/* QR well */}
              <div className="mt-4 flex items-center justify-center">
                <div
                  className={cn(
                    'relative rounded-2xl border-2 p-4',
                    isActive && !windowExpired ? 'border-ink' : 'border-line',
                  )}
                >
                  {isActive && !windowExpired && qrValue ? (
                    <QRCodeSVG
                      value={qrValue}
                      size={196}
                      bgColor="#FFFFFF"
                      fgColor="#111111"
                      level="M"
                      marginSize={0}
                      className="block h-[196px] w-[196px]"
                    />
                  ) : isUsed ? (
                    <div className="grid h-[196px] w-[196px] place-items-center">
                      <div className="text-center">
                        <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-success-soft">
                          <Icon name="ticketCheck" size={30} className="text-success-ink" strokeWidth={2} />
                        </span>
                        <p className="mt-3 text-[14px] font-bold">Boarded</p>
                        {ticket.usedAt && (
                          <p className="text-[12px] text-muted">{formatTime(ticket.usedAt)} · {ticket.usedByBus ?? 'Shuttle'}</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="grid h-[196px] w-[196px] place-items-center">
                      <div className="text-center">
                        <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-danger-soft">
                          <Icon name={isRejected ? 'ticketX' : 'timer'} size={28} className="text-danger-ink" strokeWidth={2} />
                        </span>
                        <p className="mt-3 text-[14px] font-bold">{isRejected ? 'Rejected' : 'Code expired'}</p>
                        <p className="mt-0.5 text-[12px] text-muted">
                          {isRejected ? 'This pass was turned away' : 'Request a fresh credential'}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* validity line */}
              {isActive && !windowExpired && (
                <p className="mt-4 flex items-center justify-center gap-2 text-[13px] font-semibold text-muted">
                  <Icon name="timer" size={14} />
                  {effectiveState === 'offline-ready' ? (
                    <>Pre-authorised · valid until 23:59 today</>
                  ) : (
                    <>
                      Valid for <span className="tnum text-ink">{formatCountdown(remainingSeconds)}</span>
                    </>
                  )}
                </p>
              )}
            </div>

            {/* perforation */}
            <div aria-hidden className="relative flex items-center">
              <span className="absolute -left-3.5 h-7 w-7 rounded-full bg-cream-deep" />
              <span className="w-full border-t-2 border-dashed border-line-strong" />
              <span className="absolute -right-3.5 h-7 w-7 rounded-full bg-cream-deep" />
            </div>

            {/* stub */}
            <div className="flex items-center justify-between gap-4 px-5 py-4">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-faint">Passenger{ticket.passengers > 1 ? 's' : ''}</p>
                <p className="mt-0.5 flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-ink text-[11px] font-bold text-cream">
                    {initials(ticket.riderName)}
                  </span>
                  <span className="truncate text-[14px] font-bold">{ticket.riderName}</span>
                </p>
              </div>
              <div className="text-center">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-faint">Pax</p>
                <p className="mt-0.5 text-[20px] font-extrabold tnum">{ticket.passengers}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-faint">Amount</p>
                <p className="mt-0.5 text-[15px] font-extrabold tnum">{formatNaira(ticket.amount)}</p>
              </div>
            </div>
          </div>

          {/* actions per state */}
          <div className="mt-4 flex flex-col gap-2">
            {isUsed && (
              <Button variant="primary" fullWidth onClick={() => navigate('/app/activity?tab=rides')}>
                View receipt
              </Button>
            )}
            {(isExpired || windowExpired) && (
              <Button variant="primary" fullWidth iconRight={<Icon name="refresh" size={17} />} onClick={() => navigate('/app/ride')}>
                Get a fresh ticket
              </Button>
            )}
            {isRejected && (
              <>
                <Button variant="primary" fullWidth onClick={() => navigate('/app/support?topic=report-problem')}>
                  Report a problem
                </Button>
                <p className="text-center text-[12px] text-muted">Wrongly rejected? Support can dispute a fare scan.</p>
              </>
            )}
            {isActive && (
              <p className="text-center text-[12px] leading-relaxed text-muted">
                {effectiveState === 'offline-ready'
                  ? 'Show this to the driver even with no network. It can be redeemed once, then reconciles when you are back online.'
                  : 'Hand your phone to the driver or show from a distance. The code refreshes — screenshots go stale.'}
              </p>
            )}
          </div>

          {isActive && (
            <button
              type="button"
              onClick={() => navigate('/app/tickets')}
              className="mt-3 block w-full text-center text-[13px] font-semibold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
            >
              All my tickets
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default BoardingPass
