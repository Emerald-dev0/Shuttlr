import { useCallback, useEffect, useState } from 'react'
import { admin } from '@/server/admin'
import { useSession } from '@/state/session'
import type { DriverApplication } from '@/types'
import { PageHeader, Panel, Table } from './ui'
import { StatusPill } from '@/components/ui/Status'
import { ConfirmDialog, useToast } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { Icon } from '@/components/ui/Icon'
import { formatStamp } from '@/lib/format'
import { cn } from '@/lib/cn'

/**
 * Driver approval — verify applicant credentials, then approve or reject.
 * Approving notifies the driver and lets them sign in to the driver app.
 */
export function Approvals() {
  const { toast } = useToast()
  const profile = useSession((s) => s.profile)
  const adminEmail = profile?.role === 'admin' ? profile.email : ''

  const [applications, setApplications] = useState<DriverApplication[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const apps = await admin.driverApplications()
    setApplications(apps)
    setSelectedId((current) => current ?? apps.find((a) => a.status === 'pending')?.id ?? apps[0]?.id ?? null)
  }, [])

  useEffect(() => {
    let cancelled = false
    load().finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [load])

  const selected = applications?.find((a) => a.id === selectedId) ?? null
  const pending = applications?.filter((a) => a.status === 'pending') ?? []

  const decide = async () => {
    if (!selected || !confirm) return
    setBusy(true)
    try {
      await admin.reviewApplication(adminEmail, selected.id, confirm)
      toast({
        tone: confirm === 'approve' ? 'success' : 'neutral',
        title: confirm === 'approve' ? 'Driver approved' : 'Application declined',
        description:
          confirm === 'approve'
            ? `${selected.fullName} can now sign in to the driver app.`
            : `${selected.fullName} has been notified.`,
      })
      await load()
      setConfirm(null)
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Could not save decision',
        description: err instanceof Error ? err.message : 'Try again.',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Driver approval"
        subtitle="Confirm applicant credentials before granting boarding access to the shuttle."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            {pending.length} pending
          </span>
        }
      />

      {loading || !applications ? (
        <SkeletonList rows={5} />
      ) : applications.length === 0 ? (
        <EmptyState
          icon="userCheck"
          title="No applications on file"
          description="New driver registrations will appear here for credential review."
        />
      ) : (
        <div className="grid gap-5 xl:grid-cols-5">
          {/* application list */}
          <Panel className="xl:col-span-3" title="Applications" subtitle="Select an applicant to review">
            <Table head={['Applicant', 'Reference', 'Submitted', 'Status']} minWidth={460}>
              {applications.map((app) => (
                <tr
                  key={app.id}
                  onClick={() => setSelectedId(app.id)}
                  className={cn(
                    'cursor-pointer transition-colors hover:bg-surface-dim',
                    app.id === selectedId && 'bg-brand-soft/50',
                  )}
                  aria-selected={app.id === selectedId}
                >
                  <td className="px-3 py-3 font-bold">{app.fullName}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{app.driverId}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{formatStamp(app.submittedAt)}</td>
                  <td className="px-3 py-3">
                    <StatusPill
                      size="sm"
                      tone={app.status === 'approved' ? 'success' : app.status === 'rejected' ? 'danger' : 'apricot'}
                    >
                      {app.status === 'approved' ? 'Approved' : app.status === 'rejected' ? 'Declined' : 'Under review'}
                    </StatusPill>
                  </td>
                </tr>
              ))}
            </Table>
          </Panel>

          {/* review detail */}
          {selected && (
            <Panel className="xl:col-span-2" title={selected.fullName} subtitle={`Credential review · required by the transport team`}>
              <dl className="divide-y divide-line">
                <Row label="Phone" value={selected.phone} />
                <Row label="Driver ID" value={selected.driverId} />
                <Row label="Bus assignment" value={selected.busAssignmentId ?? 'Not assigned'} />
              </dl>

              <div className="mt-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Verification checklist</p>
                <ul className="mt-2 space-y-2">
                  {['Identity needs review', 'Driver credential needs review', 'Phone verification needs review'].map((item) => (
                    <li key={item} className="flex items-center gap-2 rounded-xl border border-line bg-surface-dim px-3 py-2.5 text-[13px] font-semibold text-muted">
                      <Icon name="clock" size={16} className="shrink-0 text-apricot-ink" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              {selected.status === 'pending' ? (
                <div className="mt-5 space-y-2">
                  <Button variant="primary" fullWidth size="md" onClick={() => setConfirm('approve')}>
                    Approve driver
                  </Button>
                  <Button variant="soft" fullWidth size="md" onClick={() => setConfirm('reject')}>
                    Decline application
                  </Button>
                </div>
              ) : (
                <p className="mt-5 rounded-xl border border-line bg-surface-dim px-4 py-3 text-center text-[13px] font-semibold text-muted">
                  Already reviewed — {selected.status}.
                </p>
              )}
            </Panel>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'approve' ? `Approve ${selected?.fullName}?` : `Decline ${selected?.fullName}?`}
        description={
          confirm === 'approve'
            ? 'The driver can sign in immediately and will be assigned a bus from Bus assignments.'
            : 'The applicant is notified their application was declined. They can contact operations to appeal.'
        }
        confirmLabel={confirm === 'approve' ? 'Approve driver' : 'Decline application'}
        tone={confirm === 'approve' ? 'default' : 'danger'}
        loading={busy}
        onConfirm={() => void decide()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-[12px] font-medium text-muted">{label}</dt>
      <dd className="text-[13px] font-bold tabular-nums">{value}</dd>
    </div>
  )
}

export default Approvals
