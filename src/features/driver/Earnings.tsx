import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { drivers, type DriverDashboard } from '@/server/client'
import { DriverBar } from './DriverShell'
import { Button } from '@/components/ui/Button'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatNaira } from '@/lib/format'

const DAY_LABEL = new Date()
  .toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
  .toUpperCase()

/**
 * Today's recorded earnings for this shift.
 * Deliberately not a payout quote — the operator pays from the ledger.
 */
export function Earnings() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const driver = profile?.role === 'driver' ? profile : null

  const [dashboard, setDashboard] = useState<DriverDashboard | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!driver) return
    let cancelled = false
    drivers
      .dashboard(driver.id)
      .then((d) => !cancelled && setDashboard(d))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [driver?.id])

  const earnings = dashboard?.earningsToday ?? 0
  const trips = dashboard?.tripsToday ?? 0

  return (
    <div>
      <DriverBar title={`${DAY_LABEL} · ILE-IFE`} />

      <div className="px-5 pb-8 pt-2">
        <h1 className="text-h1">Earnings</h1>
        <p className="mt-1.5 text-caption">Review your recorded earnings for today&apos;s shift.</p>

        {loading ? (
          <SkeletonList rows={3} className="mt-6" />
        ) : (
          <>
            <section className="mt-5 overflow-hidden rounded-hero bg-brand p-6 text-ink shadow-card">
              <p className="text-micro text-ink/70">TODAY&apos;S EARNINGS</p>
              <p className="mt-2 text-[56px] font-extrabold leading-[0.95] tracking-tight tabular-nums">
                {formatNaira(earnings)}
                <span className="align-top text-[22px] font-extrabold">.00</span>
              </p>
              <p className="mt-3 text-[12px] font-semibold text-ink/70">Recorded earnings, not a payout quote</p>
            </section>

            <dl className="mt-4 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              <Row label="Completed trips" value={String(trips)} />
              <Row label="Reporting period" value="Today" />
            </dl>

            <Button variant="primary" fullWidth className="mt-6" onClick={() => navigate('/driver/trips')}>
              View daily trips
            </Button>
            <p className="mt-3 text-center text-[11px] leading-snug text-faint">
              Earnings are computed from verified rides in the ledger. Payouts are handled by the transport office.
            </p>
          </>
        )}
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <dt className="text-caption">{label}</dt>
      <dd className="text-[15px] font-bold tabular-nums">{value}</dd>
    </div>
  )
}

export default Earnings
