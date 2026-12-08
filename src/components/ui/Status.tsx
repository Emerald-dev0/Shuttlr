import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon, type IconName } from './Icon'
import { Spinner } from './Spinner'

export type Tone = 'brand' | 'success' | 'danger' | 'muted' | 'apricot' | 'ink' | 'info'

const pillTones: Record<Tone, string> = {
  brand: 'bg-brand-soft text-ink',
  success: 'bg-success-soft text-success-ink',
  danger: 'bg-danger-soft text-danger-ink',
  muted: 'bg-cream-deep text-muted',
  apricot: 'bg-apricot-soft text-apricot-ink',
  ink: 'bg-ink text-cream',
  info: 'bg-info-soft text-info',
}

const dotTones: Record<Tone, string> = {
  brand: 'bg-brand',
  success: 'bg-success',
  danger: 'bg-danger',
  muted: 'bg-faint',
  apricot: 'bg-apricot',
  ink: 'bg-ink',
  info: 'bg-info',
}

export interface StatusPillProps {
  tone?: Tone
  children: ReactNode
  dot?: boolean
  icon?: IconName
  className?: string
  size?: 'sm' | 'md'
}

/** Rounded status chip used for ticket/payment/verification states. */
export function StatusPill({ tone = 'muted', children, dot, icon, className, size = 'md' }: StatusPillProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full font-semibold',
        size === 'md' ? 'px-2.5 py-1 text-[13px]' : 'px-2 py-0.5 text-xs',
        pillTones[tone],
        className,
      )}
    >
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full', dotTones[tone])} aria-hidden />}
      {icon && <Icon name={icon} size={size === 'sm' ? 12 : 14} strokeWidth={2} />}
      {children}
    </span>
  )
}

export interface BannerProps {
  tone?: Tone
  title?: ReactNode
  children?: ReactNode
  icon?: IconName
  action?: ReactNode
  onDismiss?: () => void
  className?: string
  role?: 'status' | 'alert'
}

const bannerTones: Record<Tone, string> = {
  brand: 'bg-brand-soft border-brand-line',
  success: 'bg-success-soft border-transparent',
  danger: 'bg-danger-soft border-transparent',
  muted: 'bg-cream-deep border-transparent',
  apricot: 'bg-apricot-soft border-transparent',
  ink: 'bg-ink border-transparent text-cream',
  info: 'bg-info-soft border-transparent',
}

const bannerIcon: Record<Tone, IconName> = {
  brand: 'zap',
  success: 'success',
  danger: 'error',
  muted: 'info',
  apricot: 'warning',
  ink: 'shield',
  info: 'info',
}

/** Inline contextual message — offline states, errors, reassurance. */
export function Banner({
  tone = 'muted',
  title,
  children,
  icon,
  action,
  onDismiss,
  className,
  role = 'status',
}: BannerProps) {
  return (
    <div
      role={role}
      className={cn('flex items-start gap-3 rounded-lg border p-3.5', bannerTones[tone], className)}
    >
      <Icon
        name={icon ?? bannerIcon[tone]}
        size={18}
        className={cn('mt-0.5 shrink-0', tone === 'ink' ? 'text-brand' : 'current')}
      />
      <div className="min-w-0 flex-1">
        {title && <p className="text-label">{title}</p>}
        {children && (
          <div className={cn('mt-0.5 text-caption', tone === 'ink' && 'text-cream/70')}>{children}</div>
        )}
        {action && <div className="mt-2.5">{action}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="-mr-1 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-black/5"
        >
          <Icon name="close" size={15} />
        </button>
      )}
    </div>
  )
}

export interface EmptyStateProps {
  icon?: IconName
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
  compact?: boolean
}

export function EmptyState({ icon = 'ticket', title, description, action, className, compact }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center px-6 text-center',
        compact ? 'py-8' : 'py-14',
        className,
      )}
    >
      <span className="grid h-14 w-14 place-items-center rounded-full bg-cream-deep text-muted" aria-hidden>
        <Icon name={icon} size={26} />
      </span>
      <h3 className="mt-4 text-h3">{title}</h3>
      {description && <p className="mt-1.5 max-w-[34ch] text-caption">{description}</p>}
      {action && <div className="mt-5 w-full max-w-[280px]">{action}</div>}
    </div>
  )
}

export interface ErrorStateProps {
  title?: string
  description?: ReactNode
  onRetry?: () => void
  retryLabel?: string
  className?: string
}

export function ErrorState({
  title = 'Something went wrong',
  description = 'We could not load this right now. Check your connection and try again.',
  onRetry,
  retryLabel = 'Try again',
  className,
}: ErrorStateProps) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      <span className="grid h-14 w-14 place-items-center rounded-full bg-danger-soft text-danger-ink" aria-hidden>
        <Icon name="cloudAlert" size={26} />
      </span>
      <h3 className="mt-4 text-h3">{title}</h3>
      <p className="mt-1.5 max-w-[36ch] text-caption">{description}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-5 inline-flex h-11 items-center gap-2 rounded-full bg-ink px-6 text-[15px] font-semibold text-cream hover:bg-ink-hover"
        >
          <Icon name="refresh" size={16} />
          {retryLabel}
        </button>
      )}
    </div>
  )
}

/** Accessible loading indicator with optional label. */
export function Loading({ label, className }: { label?: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-caption', className)} role="status">
      <Spinner size={16} />
      {label}
    </span>
  )
}
