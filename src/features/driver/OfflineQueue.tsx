import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { getOfflineScans, type OfflineScan } from '@/lib/idb'
import { runSync } from '@/services/sync'
import { useConnectivity } from '@/lib/connectivity'
import { DriverBar } from './DriverShell'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/Status'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatTime } from '@/lib/format'

function shortRef(scan: OfflineScan): string {
  if (scan.payload?.tid) {
    return `SH-${scan.payload.tid.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`
  }
  return `SH-${scan.id.slice(-4).toUpperCase()}`
}

/**
 * Offline redemptions waiting on this device. They sync the moment
 * connectivity returns; until then the local consumed-set prevents
 * double boarding from this handset.
 */
export function OfflineQueue() {
  const navigate = useNavigate()
  const connectivity = useConnectivity()
  const profile = useSession((s) => s.profile)
  const driver = profile?.role === 'driver' ? profile : null

  const [scans, setScans] = useState<OfflineScan[]>([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const all = await getOfflineScans()
      setScans(all.filter((s) => s.result === 'offline-verified' || s.result === 'duplicate-local'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleSync = async () => {
    if (!driver) return
    setSyncing(true)
    try {
      const report = await runSync(driver.id)
      navigate('/driver/synced', { state: { report } })
    } finally {
      setSyncing(false)
    }
  }

  const waiting = scans.length

  return (
    <div>
      <DriverBar title="Offline scans" subtitle="This device" />

      <div className="px-5 pb-8 pt-2">
        <h1 className="text-h1">Offline scan<br />queue</h1>
        <p className="mt-1.5 max-w-[46ch] text-caption">
          Scans completed offline will sync when the connection returns. Your riders can still board —
          this device remembers what it accepted.
        </p>

        {loading ? (
          <SkeletonList rows={3} className="mt-6" />
        ) : waiting === 0 ? (
          <EmptyState
            icon="cloudSync"
            title="Queue is empty"
            description="Everything scanned offline has been reconciled. New offline scans will appear here."
            action={
              <Button variant="primary" fullWidth onClick={() => navigate('/driver/scan')}>
                Open scanner
              </Button>
            }
          />
        ) : (
          <>
            <p className="mt-5 inline-flex items-center gap-2 rounded-full bg-apricot-soft px-3 py-1.5 text-[12px] font-bold text-apricot-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-apricot" />
              {waiting} scan{waiting === 1 ? '' : 's'} waiting
            </p>

            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {scans
                .slice()
                .sort((a, b) => b.at - a.at)
                .map((scan) => (
                  <li key={scan.id} className="flex items-center gap-3 px-4 py-4">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-cream-deep">
                      <Icon name="clock" size={19} className="text-muted" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-bold tabular-nums">{shortRef(scan)}</p>
                      <p className="text-caption">
                        {formatTime(scan.at)} · {scan.payload?.pax ?? 1} passenger{(scan.payload?.pax ?? 1) === 1 ? '' : 's'}
                      </p>
                    </div>
                    <span className="shrink-0 text-[12px] font-bold uppercase tracking-wide text-apricot-ink">
                      {scan.result === 'offline-verified' ? 'Waiting' : 'Duplicate'}
                    </span>
                  </li>
                ))}
            </ul>

            <Button
              variant="primary"
              fullWidth
              className="mt-6"
              loading={syncing}
              disabled={connectivity !== 'online'}
              onClick={handleSync}
              iconLeft={<Icon name="sync" size={18} strokeWidth={2} />}
            >
              {connectivity === 'online' ? 'Sync now' : "You're offline — will sync automatically"}
            </Button>
            <p className="mt-3 text-center text-[11px] leading-snug text-faint">
              Keep this device available until sync is complete.
            </p>
            <Button variant="ghost" fullWidth className="mt-2" onClick={() => navigate('/driver/scan')}>
              Back to scanner
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

export default OfflineQueue
