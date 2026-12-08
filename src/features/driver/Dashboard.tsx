import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { drivers, type DriverDashboard } from '@/server/client'
import { getRedeemQueueSize } from '@/lib/idb'
import { useConnectivity } from '@/lib/connectivity'
import { LogoLockup } from '@/components/brand/Logo'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { StatusPill } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatNaira } from '@/lib/format'
import { PendingVerification } from './PendingVerification'

const DAY_LABEL = new Date()
  .toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
  .toUpperCase()

export function Dashboard() {
  const navigate = useNavigate()
  const connectivity = useConnectivity()
  const profile = useSession((s) => s.profile)
  const driver = profile?.role === 'driver' ? profile : null

  const [dashboard, setDashboard] = useState<DriverDashboard | null>(null)
  const [queue, setQueue] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!driver || driver.verification !== 'approved') return
    let cancelled = false
    void (async () => {
      try {
        const [d, q] = await Promise.all([drivers.dashboard(driver.id), getRedeemQueueSize().catch(() => 0)])
        if (cancelled) return
        setDashboard(d)
        setQueue(q)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [driver?.id, driver?.verification])

  if (driver?.verification === 'pending') return <PendingVerification />
  if (driver?.verification === 'rejected') {
    return (
      <div className="px-5 pb-10 pt-10">
        <h1 className="text-h1">Not approved yet</h1>
        <p className="mt-2 max-w-[46ch] text-body">
          Verification didn&apos;t go through. Contact the transport office with your driver ID to sort it out.
        </p>
        <a href="tel:+2348000000000" className="mt-6 inline-flex h-14 w-full items-center justify-center gap-2 rounded-full bg-ink text-base font-semibold text-cream">
          <Icon name="message" size={18} /> Call the transport office
        </a>
      </div>
    )
  }

  const firstName = dashboard?.driver.fullName?.split(' ')[0] ?? driver?.fullName.split(' ')[0]

  return (
    <div className="px-5 pb-8">
      {/* top chrome */}
      <div className="flex items-center justify-between pt-[max(env(safe-area-inset-top),0.75rem)]">
        <div>
          <p className="text-micro text-faint">{DAY_LABEL} · ILE-IFE</p>
        </div>
        <LogoLockup size={28} wordSize="text-[17px]" />
      </div>

      <h1 className="mt-5 text-h1">Hi, {firstName}.</h1>
      <p className="mt-1 text-caption">Here&apos;s your shift at a glance.</p>

      {loading ? (
        <SkeletonList rows={3} className="mt-6" />
      ) : (
        <>
          {/* current assignment */}
          <section
            aria-label="Current assignment"
            className="mt-5 overflow-hidden rounded-hero bg-brand text-ink shadow-card"
          >
            <div className="flex items-center justify-between px-5 pt-4">
              <p className="text-micro text-ink/70">CURRENT ASSIGNMENT</p>
              <button
                type="button"
                onClick={() => navigate('/driver/trips')}
                aria-label="View trips"
                className="grid h-9 w-9 place-items-center rounded-full bg-ink/10"
              >
                <Icon name="busFront" size={19} />
              </button>
            </div>
            <div className="px-5 pb-5 pt-1">
              <p className="text-[34px] font-extrabold leading-none tracking-tight">Bus {dashboard?.bus?.label ?? driver?.busId ?? '—'}</p>
              <p className="mt-2 inline-flex items-center gap-1.5 text-[15px] font-semibold text-ink/80">
                {dashboard?.routeLabel ?? dashboard?.bus?.routeLabel ?? 'Route not assigned yet'}
              </p>
            </div>
          </section>

          {/* stat tiles */}
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Link
              to="/driver/trips"
              className="rounded-card border border-line bg-surface p-4 transition-colors hover:border-line-strong"
            >
              <p className="text-[40px] font-extrabold leading-none tracking-tight tabular-nums">{dashboard?.tripsToday ?? 0}</p>
              <p className="mt-1.5 text-caption font-semibold text-muted">Trips today</p>
            </Link>
            <Link
              to="/driver/earnings"
              className="rounded-card border border-line bg-surface p-4 transition-colors hover:border-line-strong"
            >
              <p className="text-[40px] font-extrabold leading-none tracking-tight tabular-nums">{formatNaira(dashboard?.earningsToday ?? 0)}</p>
              <p className="mt-1.5 text-caption font-semibold text-muted">Today&apos;s earnings</p>
            </Link>
          </div>

          {/* primary action */}
          <Button
            variant="primary"
            fullWidth
            size="lg"
            className="mt-4"
            iconLeft={<Icon name="scan" size={20} strokeWidth={2} />}
            onClick={() => navigate('/driver/scan')}
          >
            Open QR scanner
          </Button>

          {/* offline queue */}
          <button
            type="button"
            onClick={() => navigate('/driver/offline')}
            className="mt-4 flex w-full items-center gap-3 rounded-card border border-line bg-surface p-4 text-left transition-colors hover:border-line-strong"
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cream-deep">
              <Icon name={connectivity === 'online' ? 'cloudSync' : 'cloudOff'} size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold">Offline queue</span>
              <span className="text-caption">
                {queue > 0 ? `${queue} scan${queue === 1 ? '' : 's'} waiting to sync` : 'Nothing waiting to sync'}
              </span>
            </span>
            {queue > 0 && <StatusPill tone="apricot" size="sm">{queue}</StatusPill>}
            <Icon name="forward" size={17} className="shrink-0 text-faint" />
          </button>

          {/* ride history */}
          <button
            type="button"
            onClick={() => navigate('/driver/history')}
            className="mt-2.5 flex w-full items-center gap-3 rounded-card border border-line bg-surface p-4 text-left transition-colors hover:border-line-strong"
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cream-deep">
              <Icon name="clipboard" size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold">Ride history</span>
              <span className="text-caption">Recent verified boarding events</span>
            </span>
            <Icon name="forward" size={17} className="shrink-0 text-faint" />
          </button>
        </>
      )}
    </div>
  )
}

export default Dashboard
