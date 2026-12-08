import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/components/ui/Icon'
import { cn } from '@/lib/cn'

/** Standard admin page header: breadcrumb-ish eyebrow, big title, actions. */
export function PageHeader({
  eyebrow = 'CAMPUS OPERATIONS',
  title,
  subtitle,
  right,
}: {
  eyebrow?: string
  title: string
  subtitle?: string
  right?: ReactNode
}) {
  return (
    <div className="mb-6">
      <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted">
        {eyebrow} <span className="text-faint">/ {title}</span>
      </p>
      <div className="mt-1.5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[30px] font-extrabold leading-[1.05] tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-[13px] font-medium text-muted">{subtitle}</p>}
        </div>
        {right && <div className="flex items-center gap-2">{right}</div>}
      </div>
    </div>
  )
}

/** Stat tile used across admin pages. */
export function StatCard({
  icon,
  label,
  value,
  hint,
  accent = false,
}: {
  icon: IconName
  label: string
  value: ReactNode
  hint?: string
  accent?: boolean
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border p-4 shadow-card',
        accent ? 'border-brand-deep/40 bg-brand' : 'border-line bg-surface',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className={cn('text-[11px] font-bold uppercase tracking-[0.12em]', accent ? 'text-ink/70' : 'text-muted')}>
          {label}
        </p>
        <Icon name={icon} size={18} className={accent ? 'text-ink/60' : 'text-faint'} />
      </div>
      <p className={cn('mt-2 text-[30px] font-extrabold leading-none tracking-tight tabular-nums', accent && 'text-ink')}>
        {value}
      </p>
      {hint && <p className={cn('mt-1.5 text-[11px] font-medium', accent ? 'text-ink/65' : 'text-faint')}>{hint}</p>}
    </div>
  )
}

/** White content panel. */
export function Panel({
  title,
  subtitle,
  right,
  className,
  children,
}: {
  title?: string
  subtitle?: string
  right?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn('rounded-2xl border border-line bg-surface p-5 shadow-card', className)}>
      {(title || right) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-[16px] font-extrabold tracking-tight">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[12px] text-muted">{subtitle}</p>}
          </div>
          {right && <div className="flex items-center gap-2">{right}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

/** Progress bar re-used for route popularity shares. */
export function Meter({ value, max, className }: { value: number; max: number; className?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-cream-deep', className)}>
      <div className="h-full rounded-full bg-brand-deep transition-all duration-700" style={{ width: `${pct}%` }} />
    </div>
  )
}

/** Tiny data table shell — hairline rows, uppercase column labels. */
export function Table({
  head,
  children,
  minWidth = 640,
}: {
  head: string[]
  children: ReactNode
  minWidth?: number
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]" style={{ minWidth }}>
        <thead>
          <tr className="border-b border-line">
            {head.map((h) => (
              <th
                key={h}
                scope="col"
                className="px-3 py-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  )
}
