import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { drivers } from '@/server/client'
import { DriverBar } from './DriverShell'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { SkeletonList } from '@/components/ui/Spinner'

const DAY_LABEL = new Date()
  .toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
  .toUpperCase()

/** Completed shuttle trips on this shift, grouped by route. */
export function DailyTrips() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const driver = profile?.role === 'driver' ? profile : null

  const [total, setTotal] = useState(0)
  const [routes, setRoutes] = useState<{ label: string; count: number }[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!driver) return
    let cancelled = false
    drivers
      .dailyTrips(driver.id)
      .then((result) => {
        if (cancelled) return
        setTotal(result.total)
        setRoutes(result.routes)
      })
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [driver?.id])

  return (
    <div>
      <DriverBar title={`${DAY_LABEL} · ILE-IFE`} />

      <div className="px-5 pb-8 pt-2">
        <h1 className="text-h1">Daily trips</h1>
        <p className="mt-1.5 text-caption">Completed shuttle trips on this shift.</p>

        {loading ? (
          <SkeletonList rows={3} className="mt-6" />
        ) : (
          <>
            <section className="mt-5 rounded-card border border-line bg-surface p-6">
              <p className="text-[96px] font-extrabold leading-[0.95] tracking-tight tabular-nums">{total}</p>
              <p className="mt-2 text-caption font-semibold text-muted">Completed trips today</p>
            </section>

            <ul className="mt-4 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {routes.length === 0 && (
                <li className="px-4 py-4 text-caption text-muted">No trips recorded yet today — scans will appear here as they sync.</li>
              )}
              {routes.map((route) => (
                <li key={route.label} className="flex items-center justify-between gap-4 px-4 py-4">
                  <span className="inline-flex items-center gap-2 text-[15px] font-semibold">
                    <Icon name="route" size={17} className="text-muted" />
                    {route.label}
                  </span>
                  <span className="text-[17px] font-extrabold tabular-nums">{route.count}</span>
                </li>
              ))}
            </ul>

            <Button variant="primary" fullWidth className="mt-6" onClick={() => navigate('/driver/history')}>
              View ride history
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

export default DailyTrips
