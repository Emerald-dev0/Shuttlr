import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon, type IconName } from './Icon'

type CardTone = 'surface' | 'cream' | 'brand' | 'ink' | 'success' | 'danger' | 'apricot'

const toneClasses: Record<CardTone, string> = {
  surface: 'bg-surface border-line',
  cream: 'bg-cream-deep border-transparent',
  brand: 'bg-brand border-transparent',
  ink: 'bg-ink border-transparent text-cream',
  success: 'bg-success-soft border-transparent',
  danger: 'bg-danger-soft border-transparent',
  apricot: 'bg-apricot-soft border-transparent',
}

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  tone?: CardTone
  raised?: boolean
  padded?: boolean
}

export function Card({
  tone = 'surface',
  raised = false,
  padded = true,
  className,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(
        'rounded-card border',
        toneClasses[tone],
        padded && 'p-4',
        raised && 'shadow-card',
        className,
      )}
      {...rest}
    />
  )
}

/** Small uppercase section label — "RECENT ACTIVITY", "YOUR ACTIVITY". */
export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2 className={cn('text-micro text-faint', className)}>{children}</h2>
  )
}

export interface RowProps {
  icon?: IconName
  iconTone?: 'brand' | 'ink' | 'soft' | 'success' | 'danger' | 'apricot'
  title: ReactNode
  meta?: ReactNode
  trailing?: ReactNode
  chevron?: boolean
  onClick?: () => void
  className?: string
  ariaLabel?: string
}

const iconToneClasses = {
  brand: 'bg-brand-soft text-ink',
  ink: 'bg-cream-deep text-ink',
  soft: 'bg-cream-deep text-muted',
  success: 'bg-success-soft text-success-ink',
  danger: 'bg-danger-soft text-danger-ink',
  apricot: 'bg-apricot-soft text-apricot-ink',
} as const

/** Standard list row: icon chip, title/meta, trailing value, optional chevron. */
export function Row({
  icon,
  iconTone = 'ink',
  title,
  meta,
  trailing,
  chevron = false,
  onClick,
  className,
  ariaLabel,
}: RowProps) {
  const interactive = Boolean(onClick)
  const Comp = interactive ? 'button' : 'div'
  return (
    <Comp
      {...(interactive
        ? {
            type: 'button' as const,
            onClick,
            'aria-label': ariaLabel,
            className: cn(
              'flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-left transition-colors',
              'hover:bg-cream-deep/70 active:bg-cream-deep',
              className,
            ),
          }
        : { className: cn('flex w-full items-center gap-3 px-1 py-2.5', className) })}
    >
      {icon && (
        <span
          className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-lg', iconToneClasses[iconTone])}
          aria-hidden
        >
          <Icon name={icon} size={20} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-snug">{title}</span>
        {meta && <span className="mt-0.5 block truncate text-caption">{meta}</span>}
      </span>
      {trailing && <span className="shrink-0 text-right text-[15px] font-semibold tnum">{trailing}</span>}
      {chevron && <Icon name="forward" size={17} className="shrink-0 text-faint" />}
    </Comp>
  )
}

export interface StatTileProps {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: IconName
  tone?: 'surface' | 'brand' | 'ink'
  className?: string
}

export function StatTile({ label, value, hint, icon, tone = 'surface', className }: StatTileProps) {
  return (
    <div
      className={cn(
        'rounded-card border p-4',
        tone === 'brand' && 'border-transparent bg-brand',
        tone === 'ink' && 'border-transparent bg-ink text-cream',
        tone === 'surface' && 'border-line bg-surface',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            'text-micro',
            tone === 'ink' ? 'text-cream/60' : tone === 'brand' ? 'text-ink/60' : 'text-faint',
          )}
        >
          {label}
        </span>
        {icon && (
          <Icon
            name={icon}
            size={16}
            className={tone === 'ink' ? 'text-cream/50' : 'text-faint'}
          />
        )}
      </div>
      <p className="mt-1.5 text-[1.5rem] font-extrabold leading-none tnum">{value}</p>
      {hint && (
        <p className={cn('mt-1.5 text-caption', tone === 'ink' && 'text-cream/60')}>{hint}</p>
      )}
    </div>
  )
}
