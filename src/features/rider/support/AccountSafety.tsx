import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { auth } from '@/server/client'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, useToast } from '@/components/ui/Overlay'
import { Banner } from '@/components/ui/Status'
import { Icon } from '@/components/ui/Icon'

/**
 * Lost-phone recovery. Freezing locks wallet + tickets server-side,
 * so a stolen phone can't board anyone. Recovery requires support.
 */
export function AccountSafety() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const profile = useSession((s) => s.profile)
  const logOut = useSession((s) => s.logOut)
  const rider = profile?.role === 'rider' ? profile : null

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [frozen, setFrozen] = useState(rider?.status === 'frozen')

  const handleFreeze = async () => {
    if (!rider) return
    setBusy(true)
    try {
      await auth.freezeAccount(rider.id)
      setFrozen(true)
      setConfirmOpen(false)
      toast({
        tone: 'brand',
        title: 'Account frozen',
        description: 'Your wallet and tickets are locked. Support will email recovery steps.',
      })
      await logOut()
      navigate('/account-frozen', { replace: true })
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Could not freeze account',
        description: err instanceof Error ? err.message : 'Check your connection and try again.',
      })
      setBusy(false)
    }
  }

  return (
    <div>
      <RiderBar title="Account safety" />

      <div className="px-5 pb-10 pt-2">
        <h1 className="text-h1">Lost your phone?</h1>
        <p className="mt-1.5 max-w-[44ch] text-caption">
          Freezing locks your wallet and tickets instantly. Any tickets in flight stay put — nobody
          can board with your balance.
        </p>

        <div className="mt-6 space-y-3">
          <div className="flex items-start gap-3 rounded-card border border-line bg-surface p-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cream-deep">
              <Icon name="eyeOff" size={20} />
            </span>
            <div className="min-w-0">
              <p className="text-[15px] font-bold">Freeze blocks everything</p>
              <p className="mt-0.5 text-caption">Sign-in, wallet, gifting and boarding all stop working.</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-card border border-line bg-surface p-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cream-deep">
              <Icon name="shield" size={20} />
            </span>
            <div className="min-w-0">
              <p className="text-[15px] font-bold">Tickets stay safe</p>
              <p className="mt-0.5 text-caption">Issued tickets can&apos;t be redeemed while frozen — they wait for you.</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-card border border-line bg-surface p-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cream-deep">
              <Icon name="accountRecovery" size={20} />
            </span>
            <div className="min-w-0">
              <p className="text-[15px] font-bold">Restore with support</p>
              <p className="mt-0.5 text-caption">Contact support with your email or phone to verify and unfreeze.</p>
            </div>
          </div>
        </div>

        <Banner tone="apricot" icon="warning" className="mt-5" title="This ends your session here">
          After freezing you&apos;ll be signed out on this device. You can still reach support by email.
        </Banner>

        <div className="mt-6">
          <Button
            variant="danger"
            fullWidth
            onClick={() => setConfirmOpen(true)}
            disabled={frozen || !rider}
            iconLeft={<Icon name="lock" size={17} />}
          >
            {frozen ? 'Account is frozen' : 'Freeze my account'}
          </Button>
          <a
            href="mailto:support@shuttlr.ng?subject=Lost%20phone%20—%20freeze%20request"
            className="mt-2.5 block text-center text-caption font-semibold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
          >
            Lost my phone — email support now
          </a>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Freeze your account?"
        description="Your wallet and tickets are locked immediately. You will be signed out. Only support can restore access after identity verification."
        confirmLabel="Freeze account"
        tone="danger"
        loading={busy}
        onConfirm={handleFreeze}
        onCancel={() => setConfirmOpen(false)}
        cancelLabel="Keep account"
      />
    </div>
  )
}

/** Public frozen interstitial after a freeze — no session required. */
export function AccountFrozen() {
  const navigate = useNavigate()
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-ink px-6 text-center text-cream">
      <span className="grid h-24 w-24 place-items-center rounded-full bg-white/5">
        <Icon name="lock" size={38} className="text-brand" strokeWidth={1.75} />
      </span>
      <h1 className="mt-8 text-h1 text-cream">Account frozen.</h1>
      <p className="mt-3 max-w-[40ch] text-body text-cream/60">
        Your wallet and tickets are locked. No one can sign in or spend anything until you verify
        yourself with support.
      </p>
      <div className="mt-8 flex w-full max-w-[340px] flex-col gap-3">
        <a
          href="mailto:support@shuttlr.ng?subject=Account%20frozen%20—%20restore"
          className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-full bg-brand text-base font-semibold text-ink"
        >
          <Icon name="message" size={18} />
          Email support
        </a>
        <button
          type="button"
          onClick={() => navigate('/login')}
          className="h-12 w-full rounded-full text-[15px] font-semibold text-cream/70 hover:text-cream"
        >
          Back to log in
        </button>
      </div>
    </div>
  )
}

export default AccountSafety
