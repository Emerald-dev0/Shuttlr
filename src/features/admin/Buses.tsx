import { useCallback, useEffect, useState } from 'react'
import { admin } from '@/server/admin'
import { useSession } from '@/state/session'
import type { Bus, DriverProfile } from '@/types'
import { PageHeader, StatCard, Panel, Table } from './ui'
import { StatusPill } from '@/components/ui/Status'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { SkeletonList } from '@/components/ui/Spinner'
import { Icon } from '@/components/ui/Icon'
import { cn } from '@/lib/cn'

/** Fleet roster + driver↔bus assignment. Only approved drivers can take a bus. */
export function Buses() {
  const { toast } = useToast()
  const profile = useSession((s) => s.profile)
  const adminEmail = profile?.role === 'admin' ? profile.email : ''

  const [buses, setBuses] = useState<Bus[] | null>(null)
  const [drivers, setDrivers] = useState<DriverProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [assignTarget, setAssignTarget] = useState<Bus | null>(null)
  const [assignDriverId, setAssignDriverId] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [b, d] = await Promise.all([admin.buses(), admin.drivers()])
    setBuses(b)
    setDrivers(d)
  }, [])

  useEffect(() => {
    let cancelled = false
    load().finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [load])

  const assignable = drivers.filter((d) => d.verification === 'approved')
  const assigned = buses?.filter((b) => b.status === 'assigned').length ?? 0
  const available = buses?.filter((b) => b.status === 'available').length ?? 0
  const routesCovered = new Set(buses?.filter((b) => b.routeId).map((b) => b.routeId)).size

  const openAssign = (bus: Bus) => {
    setAssignTarget(bus)
    setAssignDriverId(assignable.find((d) => !buses?.some((b) => b.driverId === d.id))?.id ?? assignable[0]?.id ?? '')
  }

  const confirmAssign = async () => {
    if (!assignTarget || !assignDriverId) return
    setBusy(true)
    try {
      await admin.assignBus(adminEmail, assignTarget.id, assignDriverId)
      toast({ tone: 'success', title: 'Bus assigned', description: `${assignTarget.label} is now covered.` })
      setAssignTarget(null)
      await load()
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Could not assign bus',
        description: err instanceof Error ? err.message : 'Only verified drivers can take a bus.',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Bus assignments"
        subtitle="Assign verified drivers to buses and routes for the current reporting period."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            {assigned} assigned · {available} open
          </span>
        }
      />

      {loading || !buses ? (
        <SkeletonList rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard icon="busFront" label="Fleet" value={buses.length} hint="Vehicles in this period" accent />
            <StatCard icon="route" label="Routes covered" value={routesCovered} hint="With an assigned driver" />
            <StatCard icon="users" label="Buses covered" value={assigned} hint="Vehicles with a driver today" />
          </div>

          <Panel className="mt-5" title="Fleet assignments" subtitle="Only verified drivers can be assigned">
            <Table head={['Bus', 'Driver', 'Route', 'Shift', 'Status', '']} minWidth={760}>
              {buses.map((bus) => (
                <tr key={bus.id} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3 font-bold tabular-nums">{bus.label}</td>
                  <td className="px-3 py-3">{bus.driverName ?? <span className="text-faint">Unassigned</span>}</td>
                  <td className="px-3 py-3 text-muted">{bus.routeLabel ?? '—'}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{bus.shift ?? '—'}</td>
                  <td className="px-3 py-3">
                    <StatusPill
                      size="sm"
                      tone={bus.status === 'assigned' ? 'success' : bus.status === 'available' ? 'muted' : 'apricot'}
                      dot
                    >
                      {bus.status === 'assigned' ? 'Assigned' : bus.status === 'available' ? 'Available' : 'Pending'}
                    </StatusPill>
                  </td>
                  <td className="px-3 py-3 text-right">
                    {bus.status === 'assigned' ? (
                      <span className="text-[11px] font-bold uppercase tracking-wide text-faint">Covered</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openAssign(bus)}
                        className="h-8 rounded-full border border-ink px-3 text-[11px] font-bold uppercase tracking-wide hover:bg-ink hover:text-cream"
                      >
                        Assign driver
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </Panel>
        </>
      )}

      {/* assign dialog */}
      {assignTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={`Assign a driver to ${assignTarget.label}`}>
          <button type="button" aria-label="Close" className="absolute inset-0 bg-ink/60 backdrop-blur-sm" onClick={() => setAssignTarget(null)} />
          <div className="relative w-full max-w-[480px] rounded-t-3xl bg-surface p-6 shadow-card animate-slide-up sm:rounded-3xl">
            <div className="flex items-center gap-3">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand">
                <Icon name="busFront" size={22} />
              </span>
              <div>
                <p className="text-micro text-muted">BUS ASSIGNMENT</p>
                <p className="text-[17px] font-extrabold">{assignTarget.label}</p>
              </div>
            </div>
            <label htmlFor="assign-driver" className="mt-5 block text-[12px] font-bold uppercase tracking-wide text-muted">
              Verified driver
            </label>
            <select
              id="assign-driver"
              value={assignDriverId}
              onChange={(e) => setAssignDriverId(e.target.value)}
              className={cn(
                'mt-1.5 h-13 w-full rounded-2xl border border-line-strong bg-surface px-4 text-[15px] font-semibold outline-none',
                'focus:border-ink focus:ring-2 focus:ring-ink/15',
              )}
            >
              {assignable.length === 0 && <option value="">No verified drivers available</option>}
              {assignable.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.fullName} · {d.driverId}{d.busId ? ` · on ${d.busId}` : ''}
                </option>
              ))}
            </select>
            <div className="mt-5 flex gap-2">
              <Button variant="soft" onClick={() => setAssignTarget(null)}>Cancel</Button>
              <Button variant="primary" className="flex-1" loading={busy} disabled={!assignDriverId} onClick={confirmAssign}>
                Assign bus
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Buses
