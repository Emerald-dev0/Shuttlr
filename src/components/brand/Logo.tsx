import { cn } from '@/lib/cn'

/**
 * Shuttlr brand mark — ink bus on a shuttle-yellow rounded square.
 * Drawn as clean vector geometry so it scales from 16px to 512px.
 */
export function Mark({
  size = 40,
  className,
  mono = false,
}: {
  size?: number
  className?: string
  /** Single-colour variant (ink square, yellow glyph knocked out). */
  mono?: boolean
}) {
  const badge = mono ? '#111111' : '#F7B500'
  const glyph = mono ? '#F7B500' : '#111111'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className={className}
      role="img"
      aria-label="Shuttlr"
    >
      <rect width="48" height="48" rx="13" fill={badge} />
      {/* bus body */}
      <path
        d="M14 11.5c0-1.93 1.57-3.5 3.5-3.5h13c1.93 0 3.5 1.57 3.5 3.5v19c0 1.38-1.12 2.5-2.5 2.5h-15c-1.38 0-2.5-1.12-2.5-2.5v-19Z"
        fill={glyph}
      />
      {/* windshield */}
      <path
        d="M17.5 12.5c0-.83.67-1.5 1.5-1.5h10c.83 0 1.5.67 1.5 1.5v7.5h-13v-7.5Z"
        fill={badge}
      />
      {/* headlight bar */}
      <rect x="17.5" y="25" width="5" height="2.6" rx="1.3" fill={badge} />
      <rect x="25.5" y="25" width="5" height="2.6" rx="1.3" fill={badge} />
      {/* wheels */}
      <circle cx="18.5" cy="34.5" r="3.4" fill={glyph} />
      <circle cx="29.5" cy="34.5" r="3.4" fill={glyph} />
      <circle cx="18.5" cy="34.5" r="1.35" fill={badge} />
      <circle cx="29.5" cy="34.5" r="1.35" fill={badge} />
    </svg>
  )
}

/** "Shuttlr." wordmark — display type, tight tracking, trailing dot. */
export function Wordmark({
  className,
  size = 'text-[28px]',
  mono = false,
}: {
  className?: string
  size?: string
  mono?: boolean
}) {
  return (
    <span
      className={cn(
        'font-display font-extrabold tracking-[-0.04em] leading-none',
        mono ? 'text-cream' : 'text-ink',
        size,
        className,
      )}
    >
      Shuttlr<span className="text-brand">.</span>
    </span>
  )
}

export function LogoLockup({
  size = 40,
  className,
  wordSize,
  mono = false,
}: {
  size?: number
  className?: string
  wordSize?: string
  mono?: boolean
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <Mark size={size} mono={mono} />
      <Wordmark size={wordSize} mono={mono} />
    </span>
  )
}
