import { Link } from 'react-router-dom'
import { Mark, Wordmark } from '@/components/brand/Logo'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { InstallBanner } from '@/pwa/useInstall'

/**
 * Splash / welcome — ink screen from the style guide's colour rhythm.
 * One clear primary action, one secondary. Install prompt appears
 * contextually (never on first paint, never blocking).
 */
export function Splash() {
  return (
    <div className="relative flex min-h-[100dvh] flex-col overflow-hidden bg-ink text-cream">
      {/* subtle orbit rings — decorative, static, reduced-motion safe */}
      <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
        <div className="absolute h-[420px] w-[420px] rounded-full border border-white/[0.06]" />
        <div className="absolute h-[620px] w-[620px] rounded-full border border-white/[0.04]" />
        <div className="absolute h-[860px] w-[860px] rounded-full border border-white/[0.03]" />
        <span className="absolute left-[calc(50%+196px)] top-[calc(50%-118px)] h-2 w-2 rounded-full bg-brand/80" />
        <span className="absolute left-[calc(50%-264px)] top-[calc(50%+188px)] h-1.5 w-1.5 rounded-full bg-apricot/70" />
      </div>

      <main className="relative flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="animate-scale-in">
          <Mark size={76} />
        </div>
        <Wordmark className="mt-6 animate-fade-in" size="text-[44px]" mono />
        <p className="mt-3 max-w-[26ch] text-body text-cream/60 animate-fade-in">
          Your campus ride, sorted. Tickets on your phone — even when the network drops.
        </p>

        <div className="mt-9 w-full max-w-[340px] animate-slide-up">
          <Link to="/onboarding" className="block">
            <Button variant="brand" fullWidth iconRight={<Icon name="arrowRight" size={18} />}>
              Get started
            </Button>
          </Link>
          <Link
            to="/login"
            className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-full text-[15px] font-semibold text-cream/80 transition-colors hover:text-cream"
          >
            Log in
          </Link>
        </div>
      </main>

      <footer className="relative px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-[420px] space-y-4">
          <InstallBanner />
          <p className="text-center text-[12px] leading-relaxed text-cream/35">
            Campus shuttle ticketing · Obafemi Awolowo University
          </p>
        </div>
      </footer>
    </div>
  )
}

export default Splash
