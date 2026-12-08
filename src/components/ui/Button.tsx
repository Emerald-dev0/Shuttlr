import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { Spinner } from './Spinner'

type Variant = 'primary' | 'brand' | 'soft' | 'outline' | 'ghost' | 'danger' | 'link'
type Size = 'lg' | 'md' | 'sm' | 'icon'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  fullWidth?: boolean
  iconLeft?: React.ReactNode
  iconRight?: React.ReactNode
}

const variantClasses: Record<Variant, string> = {
  primary: 'bg-ink text-cream hover:bg-ink-hover active:bg-ink',
  brand: 'bg-brand text-ink hover:bg-brand-deep active:bg-brand-deep',
  soft: 'bg-cream-deep text-ink hover:bg-line active:bg-line',
  outline: 'border border-line-strong bg-surface text-ink hover:bg-surface-dim',
  ghost: 'bg-transparent text-ink hover:bg-cream-deep active:bg-line',
  danger: 'bg-danger text-white hover:opacity-90',
  link: 'bg-transparent text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink',
}

const sizeClasses: Record<Size, string> = {
  lg: 'h-14 px-7 text-base min-w-[140px]',
  md: 'h-12 px-5 text-[15px] min-w-[110px]',
  sm: 'h-9 px-4 text-sm min-w-[84px]',
  icon: 'h-11 w-11 min-w-0 p-0',
}

/**
 * The app's one button. Full-width pills are the default rhythm on
 * mobile screens — pass `fullWidth` on forms and CTAs.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'lg',
    loading = false,
    fullWidth = false,
    iconLeft,
    iconRight,
    className,
    disabled,
    children,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'relative inline-flex select-none items-center justify-center gap-2 rounded-full font-semibold',
        'transition-[background-color,transform,opacity] duration-150 ease-out',
        'active:scale-[0.985] disabled:pointer-events-none disabled:opacity-45',
        variantClasses[variant],
        sizeClasses[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner size={size === 'sm' ? 16 : 20} />
        </span>
      )}
      <span className={cn('flex items-center gap-2', loading && 'invisible')}>
        {iconLeft}
        {children}
        {iconRight}
      </span>
    </button>
  )
})
