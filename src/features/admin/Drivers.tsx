import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { admin } from '@/server/admin'
import type { DriverProfile } from '@/types'
import { PageHeader, StatCard, Panel, Table } from './ui'
import { StatusPill } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatNumber } from '@/lib/format'

const VERIFICATION_TONE = {
  approved: 'success',
  pending: 'apricot',
  rejected: 'danger',
} as const

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

/** Roster of drivers, with verification states. */
export function Drivers() {
  const [drivers, setDrivers] = useState<DriverProfile[] | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    admin
      .drivers()
      .then((d) => !cancelled && setDrivers(d))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  const verified = drivers?.filter((d) => d.verification === 'approved').length ?? 0
  const pending = drivers?.filter((d) => d.verification === 'pending').length ?? 0
  const onDuty = drivers?.filter((d) => d.busId).length ?? 0

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Driver management"
        subtitle="Review and verify new drivers — only verified drivers can accept assignments."
        right={
          <Link
            to="/admin/approvals"
            className="rounded-full bg-ink px-4 py-2 text-[12px] font-bold uppercase tracking-wide text-cream hover:bg-ink-hover"
          >
            Review applications
          </Link>
        }
      />

      {loading || !drivers ? (
        <SkeletonList rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard
              icon="users"
              label="All drivers"
              value={drivers.length}
              hint={IS_SUPABASE ? 'Registered in database' : 'Seeded + registered'}
              accent
            />
            <StatCard icon="busFront" label="On a bus today" value={onDuty} hint="Active daily engagements" />
            <StatCard icon="userCheck" label="Applications pending" value={pending} hint="Awaiting transport team review" />
          </div>

          <Panel className="mt-5" title="Driver roster" subtitle="Verification status and current assignments">
            <Table head={['Driver', 'Driver ID', 'Bus', 'Status', '']} minWidth={640}>
              {drivers.map((driver) => (
                <tr key={driver.id} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3">
                    <p className="font-bold">{driver.fullName}</p>
                    <p className="text-[11px] tabular-nums text-faint">{driver.phone}</p>
                  </td>
                  <td className="px-3 py-3 tabular-nums text-muted">{driver.driverId}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{driver.busId ?? '—'}</td>
                  <td className="px-3 py-3">
                    <StatusPill size="sm" tone={VERIFICATION_TONE[driver.verification]} dot>
                      {driver.verification === 'approved' ? 'Verified' : driver.verification === 'pending' ? 'Under review' : 'Rejected'}
                    </StatusPill>
                  </td>
                  <td className="px-3 py-3 text-right">
                    <Link
                      to="/admin/buses"
                      className="text-[12px] font-bold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
                    >
                      View assignments
                    </Link>
                  </td>
                </tr>
              ))}
            </Table>
            <p className="mt-3 text-[10px] uppercase tracking-[0.16em] text-faint">
              {IS_SUPABASE
                ? `${formatNumber(verified)} verified driver${verified === 1 ? '' : 's'} on file`
                : `${formatNumber(verified)} verified · demo roster seeded for operations review`}
            </p>
          </Panel>
        </>
      )}
    </div>
  )
}

export default Drivers
