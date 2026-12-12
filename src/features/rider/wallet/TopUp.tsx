import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { formatNaira } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { validateAmount } from '@/lib/validation'
import { wallet } from '@/server/client'
import { useSession } from '@/state/session'
import { cn } from '@/lib/cn'
import { useToast } from '@/components/ui/Overlay'

const QUICK = [500, 1000, 2000, 5000]
const MIN = 100
const MAX = 100_000

export function TopUp() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const preset = Number(searchParams.get('amount')) || 0
  const { toast } = useToast()
  const profile = useSession((s) => s.profile)

  const [amount, setAmount] = useState<string>(preset > 0 ? String(preset) : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const numeric = Number(amount.replace(/[^\d.]/g, '')) || 0

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && numeric >= MIN) void handleContinue()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numeric])

  const handleContinue = async () => {
    const validation = validateAmount(amount, MIN, MAX)
    if (validation) {
      setError(validation)
      return
    }
    if (!profile) return
    setBusy(true)
    try {
      const intent = await wallet.initiateTopUp(profile.id, numeric)
      navigate(`/app/wallet/checkout?payment=${intent.id}&amount=${numeric}`, {
        state: { intent },
      })
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Could not start payment',
        description: err instanceof Error ? err.message : 'Check your connection and try again.',
      })
      setBusy(false)
    }
  }

  const quickAmounts = useMemo(() => QUICK, [])

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="Top up" />

      <div className="flex-1 px-5 pb-36 pt-2">
        <h1 className="text-h1">Top up your wallet.</h1>
        <p className="mt-1.5 max-w-[40ch] text-caption">
          Choose an amount — you will complete payment securely with Novac. Your wallet updates
          after the bank confirms, not before.
        </p>

        {/* amount display */}
        <label htmlFor="topup-amount" className="mt-8 block text-micro text-faint">
          Amount
        </label>
        <div
          className={cn(
            'mt-2 flex items-baseline gap-2 border-b-2 pb-3 transition-colors',
            error ? 'border-danger' : 'border-ink',
          )}
        >
          <span className="text-[2rem] font-extrabold text-faint">₦</span>
          <input
            id="topup-amount"
            inputMode="numeric"
            autoComplete="off"
            placeholder="0"
            value={amount}
            autoFocus
            aria-describedby="topup-hint"
            onChange={(e) => {
              setAmount(e.target.value.replace(/[^\d]/g, '').slice(0, 6))
              if (error) setError(null)
            }}
            onBlur={() => {
              if (amount) setError(validateAmount(amount, MIN, MAX))
            }}
            className="w-full bg-transparent text-[3.25rem] font-extrabold leading-none tracking-tight outline-none tnum placeholder:text-line-strong"
          />
        </div>
        <p id="topup-hint" className="mt-2 text-caption" role={error ? 'alert' : undefined}>
          {error ?? `Minimum ${formatNaira(MIN)} · balance updates after Novac confirms`}
        </p>

        {/* quick amounts */}
        <div className="mt-5 flex flex-wrap gap-2">
          {quickAmounts.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setAmount(String(value))
                setError(null)
              }}
              className={cn(
                'h-11 rounded-full border px-5 text-[15px] font-semibold transition-all tnum',
                numeric === value
                  ? 'border-ink bg-ink text-cream'
                  : 'border-line bg-surface text-ink hover:border-ink',
              )}
              aria-pressed={numeric === value}
            >
              {formatNaira(value)}
            </button>
          ))}
        </div>

        {/* bundles hint */}
        <div className="mt-8 rounded-lg border border-dashed border-line-strong p-4 text-[13px] leading-snug text-muted">
          <p className="font-bold text-ink">Thinking in tickets?</p>
          A ticket costs ₦100. After topping up, a bundle of 5 goes straight to your ticket wallet.
          <button
            type="button"
            className="ml-1 font-bold text-ink underline underline-offset-2"
            onClick={() => navigate('/app/store')}
          >
            See bundles
          </button>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <div className="mx-auto w-full max-w-[560px]">
          <Button
            variant="primary"
            fullWidth
            loading={busy}
            disabled={!amount}
            onClick={handleContinue}
            iconRight={<Icon name="arrowRight" size={18} />}
          >
            Continue to Novac
          </Button>
        </div>
      </div>
    </div>
  )
}

export default TopUp
