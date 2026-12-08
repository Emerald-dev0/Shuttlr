import { useNavigate } from 'react-router-dom'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Mark } from '@/components/brand/Logo'
import { cn } from '@/lib/cn'

/** Success interstitial — account is ready, sets expectations, one CTA. */
export function WelcomeAboard() {
  const navigate = useNavigate()
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-cream px-6 text-center">
      <span
        className={cn(
          'grid h-24 w-24 place-items-center rounded-full bg-success-soft',
          'animate-scale-in',
        )}
        aria-hidden
      >
        <span className="grid h-16 w-16 place-items-center rounded-full bg-success">
          <Icon name="check" size={30} className="text-white" strokeWidth={3} />
        </span>
      </span>

      <p className="mt-8 text-micro text-faint">Account created</p>
      <h1 className="mt-2 text-h1">You&apos;re ready to ride.</h1>
      <p className="mt-3 max-w-[38ch] text-body text-muted">
        Your account is set. Fund your wallet, grab your first ticket — your phone is now your
        boarding pass.
      </p>

      <div className="mt-8 flex w-full max-w-[340px] flex-col gap-3">
        <Button variant="primary" fullWidth iconRight={<Icon name="arrowRight" size={18} />} onClick={() => navigate('/app', { replace: true })}>
          Go to home
        </Button>
        <button
          type="button"
          className="inline-flex h-12 items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-muted transition-colors hover:text-ink"
          onClick={() => navigate('/app/wallet', { replace: true })}
        >
          <Icon name="wallet" size={18} />
          Top up your wallet first
        </button>
      </div>

      <div className="mt-10 opacity-90">
        <Mark size={28} />
      </div>
    </div>
  )
}

export default WelcomeAboard
