import { useLocation, useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { LogoLockup } from '@/components/brand/Logo'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import type { DriverApplication } from '@/types'

/**
 * Post-apply holding screen — shown right after registration and
 * whenever a signed-in driver is still `pending` verification.
 */
export function PendingVerification({ application }: { application?: DriverApplication }) {
  const navigate = useNavigate()
  const location = useLocation()
  const logOut = useSession((s) => s.logOut)
  const app = application ?? (location.state as { application?: DriverApplication } | null)?.application

  return (
    <div className="min-h-[100dvh] bg-cream">
      <div className="mx-auto w-full max-w-[560px] px-5 pb-10 pt-[max(env(safe-area-inset-top),1rem)]">
        <div className="flex items-center justify-between">
          <p className="text-micro text-faint">OAU CAMPUS</p>
          <LogoLockup size={30} />
        </div>

        <div className="mt-8 rounded-hero border border-apricot/40 bg-apricot-soft p-6">
          <span className="grid h-16 w-16 place-items-center rounded-2xl bg-apricot">
            <Icon name="clock" size={30} strokeWidth={2} className="text-ink" />
          </span>
          <p className="mt-5 text-micro text-apricot-ink">APPLICATION RECEIVED</p>
          <h1 className="mt-1 text-h1 text-ink">Verification pending</h1>
          <p className="mt-2 max-w-[44ch] text-body text-ink/80">
            The transport team will review your details before you can scan tickets.
          </p>
        </div>

        <dl className="mt-5 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {app?.fullName && (
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <dt className="text-caption">Applicant</dt>
              <dd className="text-[14px] font-bold">{app.fullName}</dd>
            </div>
          )}
          {app?.driverId && (
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <dt className="text-caption">Reference</dt>
              <dd className="text-[14px] font-bold tabular-nums">{app.driverId}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <dt className="text-caption">Status</dt>
            <dd className="inline-flex items-center gap-1.5 text-[14px] font-bold text-apricot-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-apricot" /> Under review
            </dd>
          </div>
        </dl>

        <p className="mt-4 text-[12px] leading-snug text-muted">
          You&apos;ll get a notification the moment your account is approved. Keep this number reachable:
          the team calls to confirm.
        </p>

        <div className="mt-6 flex flex-col gap-2">
          <Button variant="soft" fullWidth onClick={() => { void logOut().then(() => navigate('/')) }}>
            Back to home
          </Button>
          <p className="text-center text-[11px] text-faint">Reference: {app?.driverId ?? 'your application'}</p>
        </div>
      </div>
    </div>
  )
}

export default PendingVerification
