import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Mark, Wordmark } from '@/components/brand/Logo'
import { Icon } from '@/components/ui/Icon'
import { cn } from '@/lib/cn'

/** Split-sheet for auth screens: compact brand header, warm cream canvas. */
export function AuthLayout({
  children,
  title,
  subtitle,
  micro,
  footer,
  showBack = true,
}: {
  children: ReactNode
  title: string
  subtitle?: string
  micro?: string
  footer?: ReactNode
  showBack?: boolean
}) {
  const navigate = useNavigate()
  return (
    <div className="flex min-h-[100dvh] flex-col bg-cream">
      <header className="flex h-14 shrink-0 items-center justify-between px-2 pt-[env(safe-area-inset-top)]">
        {showBack ? (
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="grid h-11 w-11 place-items-center rounded-full text-ink hover:bg-cream-deep"
          >
            <Icon name="back" size={22} strokeWidth={2} />
          </button>
        ) : (
          <span className="w-11" aria-hidden />
        )}
        <Wordmark size="text-[19px]" />
        <span className="w-11" aria-hidden />
      </header>

      <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2">
        {micro && <p className="text-micro text-faint">{micro}</p>}
        <h1 className="mt-1.5 text-h1">{title}</h1>
        {subtitle && <p className="mt-2 max-w-[42ch] text-caption">{subtitle}</p>}
        <div className="mt-6 flex-1">{children}</div>
        {footer && <div className="mt-6">{footer}</div>}
      </main>
    </div>
  )
}

export function AuthFooterLink({ prompt, action, to }: { prompt: string; action: string; to: string }) {
  return (
    <p className="text-center text-caption">
      {prompt}{' '}
      <Link to={to} className="font-bold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
        {action}
      </Link>
    </p>
  )
}

/** Brand lockup used on success/interstitial screens. */
export function BigMark() {
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <Mark size={88} />
    </div>
  )
}

export function InlineError({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2.5 rounded-lg border border-danger/20 bg-danger-soft px-3.5 py-2.5',
        'text-[14px] font-medium leading-snug text-danger-ink',
      )}
    >
      <Icon name="error" size={17} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </div>
  )
}
