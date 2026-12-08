import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { drivers } from '@/server/client'
import type { RideRecord } from '@/types'
import { DriverBar } from './DriverShell'
import { Icon } from '@/components/ui/Icon'
import { EmptyState } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/cn'

const DAY_LABEL = new Date()
  .toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
  .toUpperCase()

function passRef(ticketId: string): string {
  return `SH-${ticketId.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`
}

/** Recent verified boarding events for this driver — the shift activity log. */
export function RideHistory() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const driver = profile?.role === 'driver' ? profile : null

  const [rides, setRides] = useState<RideRecord[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!driver) return
    let cancelled = false
    drivers
      .rideHistory(driver.id)
      .then((list) => !cancelled && setRides(list))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [driver?.id])

  return (
    <div>
      <DriverBar title="Shift activity" subtitle="This device" />

      <div className="px-5 pb-8 pt-2">
        <h1 className="text-h1">Ride history</h1>
        <p className="mt-1.5 text-caption">Recent scans from this device. {DAY_LABEL}.</p>

        {loading ? (
          <SkeletonList rows={6} className="mt-6" />
        ) : rides.length === 0 ? (
          <EmptyState
            icon="history"
            title="No rides yet today"
            description="Verified boardings will appear here as you scan tickets during your shift."
          />
        ) : (
          <ul className="mt-5 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {rides.slice(0, 40).map((ride) => {
              const synced = ride.verification === 'offline'
              return (
                <li key={ride.id} className="flex items-center gap-3 px-4 py-3.5">
                  <span
                    className={cn(
                      'grid h-11 w-11 shrink-0 place-items-center rounded-full',
                      synced ? 'bg-apricot-soft text-apricot-ink' : 'bg-success-soft text-success-ink',
                    )}
                    aria-hidden
                  >
                    <Icon name={synced ? 'cloudSync' : 'ticketCheck'} size={19} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold tabular-nums">{passRef(ride.ticketId)}</p>
                    <p className="text-caption tabular-nums">
                      {formatTime(ride.at)} · {ride.passengers} passenger{ride.passengers === 1 ? '' : 's'} · {synced ? 'Synced' : 'Verified'}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        <button
          type="button"
          onClick={() => navigate('/driver')}
          className="mt-6 h-12 w-full rounded-full border border-line-strong text-[15px] font-semibold text-ink hover:bg-surface-dim"
        >
          Back to dashboard
        </button>
      </div>
    </div>
  )
}

export default RideHistory
