import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/cn'
import { Icon, type IconName } from './Icon'

export interface AppBarProps {
  title?: ReactNode
  subtitle?: ReactNode
  /** 'back' shows a chevron, 'none' for logo/title-only bars. */
  leading?: 'back' | 'none'
  onBack?: () => void
  right?: ReactNode
  dark?: boolean
  bordered?: boolean
  className?: string
  /** Center the title like the reference mockups do. */
  centerTitle?: boolean
}

/** Sticky top application bar with safe-area padding. */
export function AppBar({
  title,
  subtitle,
  leading = 'back',
  onBack,
  right,
  dark = false,
  bordered = true,
  className,
  centerTitle = false,
}: AppBarProps) {
  const navigate = useNavigate()
  const handleBack = onBack ?? (() => navigate(-1))

  return (
    <header
      className={cn(
        'sticky top-0 z-40 pt-[env(safe-area-inset-top)]',
        dark ? 'bg-ink text-cream' : 'bg-cream/95 text-ink backdrop-blur-md',
        bordered && (dark ? 'border-b border-white/10' : 'border-b border-line'),
        className,
      )}
    >
      <div className="relative flex h-14 items-center gap-1 px-2">
        {leading === 'back' && (
          <button
            type="button"
            onClick={handleBack}
            aria-label="Go back"
            className={cn(
              'grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors',
              dark ? 'hover:bg-white/10' : 'hover:bg-cream-deep',
            )}
          >
            <Icon name="back" size={22} strokeWidth={2} />
          </button>
        )}
        <div
          className={cn(
            'min-w-0 flex-1',
            leading === 'back' ? 'pl-1' : 'pl-3',
            centerTitle && 'absolute inset-x-0 text-center',
            centerTitle && leading === 'back' && 'pointer-events-none',
          )}
        >
          {title && (
            <p
              className={cn(
                'truncate font-semibold leading-tight',
                centerTitle ? 'text-[16px]' : 'text-[17px]',
              )}
            >
              {title}
            </p>
          )}
          {subtitle && <p className="truncate text-xs opacity-60">{subtitle}</p>}
        </div>
        {right && <div className="ml-auto flex shrink-0 items-center gap-1 pr-1">{right}</div>}
      </div>
    </header>
  )
}

export interface NavItem {
  key: string
  label: string
  icon: IconName
  to: string
  badge?: number
}

export interface BottomNavProps {
  items: NavItem[]
  activeKey: string
  onNavigate: (item: NavItem) => void
  /** Elevate the middle item (driver scanner) as a prominent action. */
  prominentKey?: string
  className?: string
}

/**
 * Mobile bottom navigation — hairline top border, cream surface,
 * brand pill behind the active icon, safe-area aware.
 */
export function BottomNav({ items, activeKey, onNavigate, prominentKey, className }: BottomNavProps) {
  return (
    <nav
      aria-label="Primary"
      className={cn(
        'fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface/95 backdrop-blur-md',
        'pb-[env(safe-area-inset-bottom)]',
        className,
      )}
    >
      <ul className="mx-auto flex max-w-[560px] items-stretch">
        {items.map((item) => {
          const active = item.key === activeKey
          const prominent = item.key === prominentKey
          return (
            <li key={item.key} className="flex-1">
              <button
                type="button"
                onClick={() => onNavigate(item)}
                aria-current={active ? 'page' : undefined}
                className="flex w-full flex-col items-center gap-1 px-1 pb-1.5 pt-2.5"
              >
                <span className="relative">
                  <span
                    className={cn(
                      'grid h-8 w-14 place-items-center rounded-full transition-colors duration-200',
                      prominent
                        ? 'bg-ink text-cream'
                        : active
                          ? 'bg-brand text-ink'
                          : 'text-muted',
                    )}
                  >
                    <Icon name={item.icon} size={21} strokeWidth={active ? 2 : 1.75} />
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold leading-4 text-white">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                </span>
                <span
                  className={cn(
                    'text-[11px] font-semibold leading-none',
                    active ? 'text-ink' : 'text-muted',
                  )}
                >
                  {item.label}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export interface SegmentedProps<T extends string> {
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  className?: string
  size?: 'md' | 'sm'
  ariaLabel?: string
}

/** Pill segmented control used for filters (Rides / Transactions etc.). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  size = 'md',
  ariaLabel,
}: SegmentedProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex w-full rounded-full bg-cream-deep p-1',
        size === 'sm' && 'p-0.5',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'flex-1 rounded-full font-semibold transition-all duration-200',
              size === 'md' ? 'px-4 py-2 text-[15px]' : 'px-3 py-1.5 text-[13px]',
              active ? 'bg-surface text-ink shadow-[0_1px_3px_rgba(17,17,17,0.1)]' : 'text-muted',
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
