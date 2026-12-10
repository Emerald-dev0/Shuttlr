import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { useWallet } from '@/state/wallet'
import { wallet } from '@/server/client'
import { formatNaira, formatStamp } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/Spinner'
import type { PaymentIntent } from '@/types'

type View = 'loading' | 'pending' | 'completed' | 'failed' | 'cancelled'

/**
 * Payment status — always truthful about where the money is.
 * `done=` query params carry the checkout result; otherwise we poll
 * the trusted confirmation path on demand ("Check status").
 */
export function PaymentStatus() {
  const navigate = useNavigate()
  const { paymentId } = useParams<{ paymentId: string }>()
  const [searchParams] = useSearchParams()
  const done = searchParams.get('done')
  const profile = useSession((s) => s.profile)
  const refreshWallet = useWallet((s) => s.refresh)
  const refreshTransactions = useWallet((s) => s.refreshTransactions)

  const [intent, setIntent] = useState<PaymentIntent | null>(null)
  const [view, setView] = useState<View>('loading')
  const [checking, setChecking] = useState(false)

  const check = useCallback(async () => {
    if (!profile || !paymentId) return
    setChecking(true)
    try {
      const result = await wallet.confirmTopUp(profile.id, paymentId)
      setIntent(result.payment)
      if (result.payment.status === 'completed') {
        await refreshWallet(profile.id)
        await refreshTransactions(profile.id)
        setView('completed')
      } else if (result.payment.status === 'failed') {
        setView('failed')
      } else if (result.payment.status === 'cancelled') {
        setView('cancelled')
      } else {
        setView('pending')
      }
    } catch {
      setView((v) => (v === 'loading' ? 'pending' : v))
    } finally {
      setChecking(false)
    }
  }, [profile, paymentId, refreshWallet, refreshTransactions])

  useEffect(() => {
    if (done === 'success') {
      // settle instantly through the trusted path for the final state
      void check()
      return
    }
    if (done === 'failed') {
      void check()
      return
    }
    void check()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done])

  const amount = intent?.amount ?? Number(searchParams.get('amount')) ?? 0

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="Payment status" />

      <div className="flex flex-1 flex-col items-center px-6 pb-32 pt-8 text-center">
        {view === 'loading' || checking ? (
          <>
            <span className="grid h-24 w-24 place-items-center rounded-full bg-cream-deep">
              <Spinner size={34} className="text-ink" />
            </span>
            <h1 className="mt-6 text-h2">Checking with Novac…</h1>
            <p className="mt-2 max-w-[38ch] text-caption">Confirming this reference against the gateway.</p>
          </>
        ) : view === 'completed' ? (
          <>
            <span className="grid h-24 w-24 place-items-center rounded-full bg-success-soft">
              <span className="grid h-16 w-16 place-items-center rounded-full bg-success">
                <Icon name="check" size={30} className="text-white" strokeWidth={3} />
              </span>
            </span>
            <h1 className="mt-6 text-h2">Money added!</h1>
            <p className="mt-2 max-w-[36ch] text-caption">
              Your wallet was credited after Novac confirmed this payment.
            </p>
            <p className="mt-6 font-display text-[2.75rem] font-extrabold leading-none tracking-tight tnum">
              {formatNaira(amount)}
            </p>
            <dl className="mt-6 w-full max-w-[380px] divide-y divide-line rounded-card border border-line bg-surface text-left text-[14px]">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="text-muted">Reference</dt>
                <dd className="font-semibold tnum">{intent?.reference}</dd>
              </div>
              {intent?.settledAt && (
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-muted">Confirmed</dt>
                  <dd className="font-semibold">{formatStamp(intent.settledAt)}</dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="text-muted">Provider</dt>
                <dd className="font-semibold">Novac · verified</dd>
              </div>
            </dl>
            <p className="mt-4 text-[11px] text-faint">Reference {intent?.reference} · Keep it for support requests</p>
          </>
        ) : view === 'pending' ? (
          <>
            <span className="grid h-24 w-24 place-items-center rounded-full bg-apricot-soft">
              <Icon name="clock" size={38} className="text-apricot-ink" strokeWidth={1.75} />
            </span>
            <h1 className="mt-6 text-h2">Waiting for confirmation</h1>
            <p className="mt-2 max-w-[38ch] text-caption">
              The bank hasn&apos;t confirmed yet. This is normal for some transfers — your wallet
              updates the moment Novac settles.
            </p>
            <p className="mt-6 font-display text-[2.75rem] font-extrabold leading-none tnum">
              {formatNaira(amount)}
            </p>
            <dl className="mt-6 w-full max-w-[380px] divide-y divide-line rounded-card border border-line bg-surface text-left text-[14px]">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="text-muted">Reference</dt>
                <dd className="font-semibold">{intent?.reference ?? '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="text-muted">Status</dt>
                <dd className="font-semibold text-apricot-ink">Pending</dd>
              </div>
            </dl>
          </>
        ) : view === 'cancelled' ? (
          <>
            <span className="grid h-24 w-24 place-items-center rounded-full bg-cream-deep">
              <Icon name="close" size={36} className="text-muted" strokeWidth={2} />
            </span>
            <h1 className="mt-6 text-h2">Payment cancelled</h1>
            <p className="mt-2 max-w-[36ch] text-caption">No charge was made to your card or account.</p>
          </>
        ) : (
          <>
            <span className="grid h-24 w-24 place-items-center rounded-full bg-danger-soft">
              <Icon name="error" size={36} className="text-danger-ink" strokeWidth={2} />
            </span>
            <h1 className="mt-6 text-h2">Payment not completed</h1>
            <p className="mt-2 max-w-[38ch] text-caption">
              {intent?.failureReason ?? 'The bank could not verify this payment. Your card was not charged (demo).'}
            </p>
            <p className="mt-6 font-display text-[2.75rem] font-extrabold leading-none tnum">
              {formatNaira(amount)}
            </p>
            {intent?.reference && (
              <p className="mt-4 text-[12px] text-faint">Reference {intent.reference} · Keep it for support</p>
            )}
          </>
        )}
      </div>

      {/* pinned actions */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[560px] flex-col gap-2">
          {view === 'completed' && (
            <>
              <Button variant="primary" fullWidth onClick={() => navigate('/app/wallet', { replace: true })}>
                Done
              </Button>
              <Button
                variant="soft"
                fullWidth
                onClick={() => navigate('/app/activity?tab=transactions')}
              >
                View transactions
              </Button>
            </>
          )}
          {view === 'pending' && (
            <>
              <Button variant="primary" fullWidth loading={checking} onClick={() => void check()}>
                Check status
              </Button>
              <Button variant="soft" fullWidth onClick={() => navigate('/app/wallet')}>
                Back to wallet
              </Button>
            </>
          )}
          {(view === 'failed' || view === 'cancelled') && (
            <>
              <Button variant="primary" fullWidth onClick={() => navigate('/app/wallet/topup', { replace: true })}>
                Try another top-up
              </Button>
              <Button variant="ghost" fullWidth onClick={() => navigate('/app/support?topic=payment-issue')}>
                Get help with this payment
              </Button>
            </>
          )}
          {view === 'loading' && (
            <Button variant="soft" fullWidth onClick={() => navigate('/app/wallet')}>
              Back to wallet
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

export default PaymentStatus
