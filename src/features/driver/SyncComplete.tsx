import { useLocation, useNavigate } from 'react-router-dom'
import { DriverBar } from './DriverShell'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import type { SyncReport } from '@/services/sync'

/** Sync-complete confirmation. Reads the report passed through router state. */
export function SyncComplete() {
  const navigate = useNavigate()
  const location = useLocation()
  const report = (location.state as { report?: SyncReport | null } | null)?.report

  const synced = report?.synced ?? 0
  const duplicates = report?.duplicates ?? 0

  return (
    <div>
      <DriverBar title="Offline scans" subtitle="Sync status" />

      <div className="flex flex-col items-center px-5 pb-10 pt-10 text-center">
        <span className="grid h-20 w-20 place-items-center rounded-full bg-success">
          <Icon name="check" size={36} strokeWidth={2.5} className="text-white" />
        </span>
        <p className="mt-6 text-micro text-success-ink">SYNC COMPLETE</p>
        <h1 className="mt-1 text-display leading-[1.05]">All scans<br />synced</h1>
        <p className="mt-2 max-w-[40ch] text-body text-muted">
          The queued scans are now included in your ride history.
        </p>

        <dl className="mt-7 w-full divide-y divide-line overflow-hidden rounded-card border border-line bg-surface text-left">
          <Row label="Synced" value={`${synced} scan${synced === 1 ? '' : 's'}`} />
          <Row label="Duplicates flagged" value={duplicates === 0 ? 'None' : `${duplicates} for review`} />
          <Row label="Reconciled" value="Just now" />
        </dl>
        <p className="mt-3 max-w-[44ch] text-[11px] leading-snug text-faint">
          If a duplicate is flagged, the transport team reviews it — the ride on file stands.
        </p>

        <Button variant="primary" fullWidth className="mt-6" onClick={() => navigate('/driver/history')}>
          View ride history
        </Button>
        <Button variant="soft" fullWidth className="mt-2" onClick={() => navigate('/driver/scan')}>
          Back to scanner
        </Button>
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <dt className="text-caption">{label}</dt>
      <dd className="text-[14px] font-bold">{value}</dd>
    </div>
  )
}

export default SyncComplete
