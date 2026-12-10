import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import './onboarding.css'
import {
  RideIllustration,
  BuyIllustration,
  ScanIllustration,
  OfflineIllustration,
} from './illustrations'
import { Icon } from '@/components/ui/Icon'
import { cn } from '@/lib/cn'

type Tone = 'yellow' | 'cream' | 'ink'

interface Slide {
  tone: Tone
  step: string
  headline: string
  body: string
  illustration: React.ComponentType
  cta: string
}

const SLIDES: Slide[] = [
  {
    tone: 'yellow',
    step: 'At the stop',
    headline: 'Never miss\nyour shuttle.',
    body: 'Get your ticket on your phone before you reach the stop.',
    illustration: RideIllustration,
    cta: 'Continue',
  },
  {
    tone: 'cream',
    step: 'Buy',
    headline: 'Buy tickets in\nseconds.',
    body: 'Buy your campus shuttle tickets right from your phone.',
    illustration: BuyIllustration,
    cta: 'Continue',
  },
  {
    tone: 'ink',
    step: 'Scan',
    headline: 'Show, scan,\ngo.',
    body: "Show your QR ticket to the driver. One scan and you're on.",
    illustration: ScanIllustration,
    cta: 'Continue',
  },
  {
    tone: 'yellow',
    step: 'Ride offline',
    headline: "No network?\nNo problem.",
    body: "Save your ticket before you leave. It'll be ready to show offline.",
    illustration: OfflineIllustration,
    cta: 'Get started',
  },
]

const toneClasses: Record<Tone, { bg: string; text: string; sub: string; cta: string; dotIdle: string }> = {
  yellow: {
    bg: 'bg-brand text-ink',
    text: 'text-ink',
    sub: 'text-ink/70',
    cta: 'bg-ink text-cream hover:bg-ink-hover',
    dotIdle: 'bg-ink/25',
  },
  cream: {
    bg: 'bg-cream text-ink',
    text: 'text-ink',
    sub: 'text-muted',
    cta: 'bg-ink text-cream hover:bg-ink-hover',
    dotIdle: 'bg-ink/20',
  },
  ink: {
    bg: 'bg-ink text-cream',
    text: 'text-cream',
    sub: 'text-cream/60',
    cta: 'bg-brand text-ink hover:bg-brand-deep',
    dotIdle: 'bg-cream/25',
  },
}

/**
 * Four-slide onboarding — colour rhythm from the style guide:
 * yellow → cream → ink → yellow. Illustrations carry the story;
 * copy stays within six words per the type spec.
 */
export function Onboarding() {
  const navigate = useNavigate()
  const [index, setIndex] = useState(0)
  const slide = SLIDES[index]
  const tone = toneClasses[slide.tone]
  const isLast = index === SLIDES.length - 1

  const go = (next: number) => setIndex(Math.min(SLIDES.length - 1, Math.max(0, next)))

  const handlePrimary = () => {
    if (isLast) navigate('/signup')
    else go(index + 1)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(index + 1)
      if (e.key === 'ArrowLeft') go(index - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index])

  return (
    <div
      className={cn(
        'relative flex min-h-[100dvh] flex-col overflow-hidden transition-colors duration-500',
        tone.bg,
      )}
    >
      {/* top chrome */}
      <header className="relative z-10 flex h-14 items-center justify-between px-3 pt-[env(safe-area-inset-top)]">
        {index > 0 ? (
          <button
            type="button"
            onClick={() => go(index - 1)}
            aria-label="Back"
            className={cn(
              'grid h-11 w-11 place-items-center rounded-full transition-colors',
              slide.tone === 'ink' ? 'hover:bg-white/10' : 'hover:bg-black/5',
            )}
          >
            <Icon name="back" size={22} strokeWidth={2} />
          </button>
        ) : (
          <span className="h-11 w-11" aria-hidden />
        )}
        <button
          type="button"
          onClick={() => navigate('/signup')}
          className={cn(
            'h-11 rounded-full px-4 text-[15px] font-semibold transition-colors',
            slide.tone === 'ink' ? 'text-cream/70 hover:text-cream' : 'text-ink/70 hover:text-ink',
          )}
        >
          Skip
        </button>
      </header>

      {/* illustration stage */}
      <main className="relative flex min-h-0 flex-1 flex-col">
        <div className="relative flex-1">
          {SLIDES.map((s, i) => {
            const Art = s.illustration
            const active = i === index
            return (
              <div
                key={s.step}
                aria-hidden={!active}
                className={cn(
                  'ob-track absolute inset-0 flex items-center justify-center px-8',
                  !active && 'pointer-events-none',
                )}
                style={{
                  transform: `translateX(${(i - index) * 12}%)`,
                  opacity: active ? 1 : 0,
                }}
              >
                <div className="h-[min(34vh,300px)] w-full max-w-[320px]">
                  <Art />
                </div>
              </div>
            )
          })}
        </div>

        {/* copy + CTA */}
        <div className="relative px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {/* progress dashes */}
          <div className="mb-5 flex items-center gap-1.5" aria-hidden>
            {SLIDES.map((_, i) => (
              <span
                key={i}
                className={cn(
                  'h-1 rounded-full transition-all duration-300',
                  i === index ? 'w-7 bg-current' : cn('w-2', tone.dotIdle),
                )}
              />
            ))}
          </div>

          <p className={cn('mb-2 text-micro opacity-60', tone.text)}>{slide.step}</p>
          <h1 className="text-display whitespace-pre-line">{slide.headline}</h1>
          <p className={cn('mt-3 max-w-[30ch] text-body', tone.sub)}>{slide.body}</p>

          <button
            type="button"
            onClick={handlePrimary}
            className={cn(
              'mt-6 flex h-14 w-full items-center justify-center gap-2 rounded-full text-base font-semibold',
              'transition-transform duration-150 active:scale-[0.985]',
              tone.cta,
            )}
          >
            {slide.cta}
            <Icon name="arrowRight" size={19} />
          </button>

          <p
            className={cn(
              'mt-4 text-center text-[12px]',
              slide.tone === 'ink' ? 'text-cream/45' : 'text-ink/50',
            )}
          >
            {isLast ? (
              <>
                Already ride with Shuttlr?{' '}
                <button type="button" className="font-bold underline underline-offset-2" onClick={() => navigate('/login')}>
                  Log in
                </button>
              </>
            ) : (
              <>
                {index + 1} of {SLIDES.length} · Obafemi Awolowo University shuttle
              </>
            )}
          </p>
        </div>
      </main>
    </div>
  )
}

export default Onboarding
