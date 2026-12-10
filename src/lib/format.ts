/** Formatting helpers — naira amounts, dates, durations, ids. */

const naira = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

/** ₦1,250 — no decimals when whole. */
export function formatNaira(amount: number): string {
  return naira.format(amount).replace('NGN', '₦')
}

/** Plain grouped number without the currency mark. */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-NG').format(value)
}

export function formatCompact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (value >= 10_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return formatNumber(value)
}

const dayShort = new Intl.DateTimeFormat('en-NG', { day: '2-digit', month: 'short' })
const dayLong = new Intl.DateTimeFormat('en-NG', {
  weekday: 'short',
  day: '2-digit',
  month: 'short',
})
const timeShort = new Intl.DateTimeFormat('en-NG', { hour: '2-digit', minute: '2-digit' })
const fullStamp = new Intl.DateTimeFormat('en-NG', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

export function formatDate(ts: number | string | Date): string {
  return dayShort.format(new Date(ts))
}

export function formatDay(ts: number | string | Date): string {
  return dayLong.format(new Date(ts))
}

export function formatTime(ts: number | string | Date): string {
  return timeShort.format(new Date(ts))
}

export function formatStamp(ts: number | string | Date): string {
  return fullStamp.format(new Date(ts))
}

/** "2 min ago", "yesterday", "3 days ago" */
export function formatRelative(ts: number | string | Date): string {
  const date = new Date(ts)
  const diff = Date.now() - date.getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} hr ago`
  const days = Math.floor(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return formatDate(date)
}

/** mm:ss countdown for short-lived QR credentials. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const m = Math.floor(s / 60)
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** SH-0248 style ticket reference from a raw id. */
export function shortRef(id: string): string {
  const digits = id.replace(/\D/g, '').slice(-4)
  return `SH-${digits.padStart(4, '0')}`
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('')
}
