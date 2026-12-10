import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { formatNaira } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/Spinner'
import { InlineError } from '@/features/auth/AuthLayout'
import { settleMockPayment, NOVAC_DEMO_MERCHANT, NOVAC_CHECKOUT_URL } from '@/services/novac'
import { wallet } from '@/server/client'
import { useToast } from '@/components/ui/Overlay'
import { cn } from '@/lib/cn'
import { useWallet } from '@/state/wallet'

/**
 * Mock Novac hosted checkout.
 *
 * This reproduces the SHAPE of Novac's flow: a hosted page, a reference,
 * an out-of-band settlement, and a verify endpoint. It is explicitly a
 * demo — no card data is typed, no network call happens, and the wallet
 * only moves after wallet.confirmTopUp() observes the settlement.
 */
export function NovacCheckout() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const profile = useSession((s) => s.profile)
  const { toast } = useToast()
  const refreshWallet = useWallet((s) => s.refresh)

  const paymentId = searchParams.get('payment')
  const amount = Number(searchParams.get('amount')) || 0

  const [reference, setReference] = useState<string | null>(null)
  const [gatewayReference, setGatewayReference] = useState<string | null>(null)
  const isSupabaseMode = import.meta.env.VITE_API_MODE === 'supabase'
  const [phase, setPhase] = useState<'idle' | 'processing' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!paymentId || !profile) {
      navigate('/app/wallet/topup', { replace: true })
      return
    }
    wallet
      .pendingTopUps(profile.id)
      .then((list) => {
        const mine = list.find((p) => p.id === paymentId)
        setReference(mine?.reference ?? null)
        setGatewayReference(
          (mine as { gatewayReference?: string } | undefined)?.gatewayReference ?? null,
        )
      })
      .catch(() => setReference(null))
  }, [paymentId, profile, navigate])

  const handlePay = async (outcome: 'success' | 'failed') => {
    if (!reference || !paymentId || !profile) return
    setPhase('processing')
    setError(null)
    if (isSupabaseMode) {
      // Staging mock gateway: settlement is persisted server-side (dev-settle).
      await wallet.settleMockTopUp(gatewayReference ?? reference, outcome)
    } else {
      settleMockPayment(reference, outcome)
    }
    // Wait for the mock bank settlement window, then confirm via the
    // trusted path — the only path that credits the wallet.
    const started = Date.now()
    const poll = async () => {
      try {
        const result = await wallet.confirmTopUp(profile.id, paymentId)
        if (result.payment.status === 'completed') {
          await refreshWallet(profile.id)
          navigate(`/app/wallet/payment/${paymentId}?done=success`, { replace: true })
          return
        }
        if (result.payment.status === 'failed') {
          navigate(`/app/wallet/payment/${paymentId}?done=failed`, { replace: true })
          return
        }
        if (Date.now() - started < 15_000) {
          window.setTimeout(() => void poll(), 900)
          return
        }
        // still pending — send the user to the status screen
        navigate(`/app/wallet/payment/${paymentId}`, { replace: true })
      } catch (err) {
        setPhase('error')
        setError(err instanceof Error ? err.message : 'Could not confirm payment')
      }
    }
    window.setTimeout(() => void poll(), 1400)
  }

  const handleCancel = async () => {
    if (profile && paymentId) {
      await wallet.cancelTopUp(profile.id, paymentId).catch(() => undefined)
    }
    toast({ tone: 'neutral', title: 'Payment cancelled', description: 'No charge was made.' })
    navigate('/app/wallet', { replace: true })
  }

  const secureLine = useMemo(() => `Secured by Novac · ${NOVAC_CHECKOUT_URL}`, [])

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#f4f2ec]">
      <RiderBar
        title="Novac checkout"
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-cream">
            <Icon name="lock" size={11} strokeWidth={2.5} />
            Demo
          </span>
        }
      />

      {/* merchant header — mirrors a hosted checkout page */}
      <div className="flex flex-col items-center border-b border-line-white bg-white px-6 py-6 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-xl bg-ink font-display text-[15px] font-extrabold text-brand">
          N
        </span>
        <p className="mt-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-faint">
          Novac secure checkout
        </p>
        <p className="mt-1 text-[15px] font-bold text-ink">{NOVAC_DEMO_MERCHANT}</p>
        <p className="mt-4 text-[3rem] font-extrabold leading-none tracking-tight text-ink tnum">
          {formatNaira(amount)}
        </p>
        <button
          type="button"
          className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12px] font-semibold text-muted transition-colors hover:text-ink"
          onClick={async () => {
            if (reference) {
              await navigator.clipboard?.writeText(reference).catch(() => undefined)
              toast({ tone: 'neutral', title: 'Reference copied' })
            }
          }}
          aria-label="Copy payment reference"
        >
          <span className="tnum">{reference ?? 'Creating reference…'}</span>
          <Icon name="copy" size={12} />
        </button>
      </div>

      <div className="flex-1 px-5 pb-36 pt-5">
        <div className="rounded-lg border border-line bg-white p-4">
          <p className="text-micro text-faint">Card</p>
          <div className="mt-3 flex items-center gap-3">
            <span className="grid h-9 w-12 place-items-center rounded-md border border-line bg-cream-deep font-mono text-[11px] font-bold text-muted">
              DEMO
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[16px] font-semibold tracking-wider text-ink">
                4242&nbsp;&nbsp;4242&nbsp;&nbsp;4242&nbsp;&nbsp;4242
              </p>
              <p className="text-[11px] text-faint">Demo test card — never authorised</p>
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-start gap-2.5 rounded-lg bg-info-soft px-3.5 py-3 text-[13px] leading-snug text-info">
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          <span>
            This is a <strong>demo checkout</strong> wired to a mock Novac gateway. Tapping Pay asks
            the mock bank to settle this reference — the wallet only updates after that
            confirmation lands.
          </span>
        </div>

        {error && (
          <div className="mt-3">
            <InlineError>{error}</InlineError>
          </div>
        )}
        {phase === 'processing' && (
          <div className="mt-4 flex items-center justify-center gap-2.5 text-[15px] font-semibold text-muted" role="status">
            <Spinner size={18} className="text-ink" />
            Waiting for the bank to confirm…
          </div>
        )}

        <p className="mt-6 flex items-center justify-center gap-1.5 text-[11px] font-medium text-faint">
          <Icon name="lock" size={11} />
          {secureLine}
        </p>

        <button
          type="button"
          onClick={handleCancel}
          className="mt-4 block w-full text-center text-[13px] font-semibold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
        >
          Cancel and return to wallet
        </button>
      </div>

      {/* pinned pay action */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line-white bg-white px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto w-full max-w-[560px] space-y-2">
          <Button
            variant="primary"
            fullWidth
            loading={phase === 'processing'}
            disabled={!reference || phase === 'processing'}
            onClick={() => handlePay('success')}
          >
            Pay {formatNaira(amount)}
          </Button>
          <button
            type="button"
            disabled={phase === 'processing'}
            onClick={() => void handlePay('failed')}
            className={cn(
              'block w-full py-1.5 text-center text-[12px] font-semibold text-faint transition-colors',
              phase === 'processing' ? '' : 'hover:text-danger-ink',
            )}
          >
            Simulate a declined payment
          </button>
        </div>
      </div>
    </div>
  )
}

export default NovacCheckout
