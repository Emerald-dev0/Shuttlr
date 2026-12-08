import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { Icon, type IconName } from '@/components/ui/Icon'
import { TextInput } from '@/components/ui/Input'
import { Card } from '@/components/ui/Card'

interface SupportItem {
  id: string
  icon: IconName
  title: string
  detail: string
  to: string
}

const ITEMS: SupportItem[] = [
  {
    id: 'report',
    icon: 'flag',
    title: 'Report a problem',
    detail: 'Missing, damaged or wrongly rejected ticket, payment issues, crowds at the stop.',
    to: '/app/support/report?topic=report-problem',
  },
  {
    id: 'lost-phone',
    icon: 'shield',
    title: 'Lost your phone?',
    detail: 'Freeze your account in seconds so no one boards with your tickets.',
    to: '/app/account-safety',
  },
  {
    id: 'recovery',
    icon: 'accountRecovery',
    title: 'Ticket recovery',
    detail: 'Restore tickets that vanished after a crash or reinstall.',
    to: '/app/support/report?topic=ticket-recovery',
  },
  {
    id: 'payment',
    icon: 'card',
    title: 'Payment not reflecting',
    detail: 'Top-up deducted but wallet unchanged? Send us the reference.',
    to: '/app/support/report?topic=payment-issue',
  },
]

/** Help centre — every path lands on a real working flow. */
export function Support() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [query, setQuery] = useState(searchParams.get('q') ?? '')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return ITEMS
    return ITEMS.filter(
      (item) =>
        item.title.toLowerCase().includes(q) || item.detail.toLowerCase().includes(q),
    )
  }, [query])

  return (
    <div>
      <RiderBar title="Help centre" />

      <div className="px-5 pb-8 pt-2">
        <h1 className="text-h1">How can we help?</h1>
        <p className="mt-1.5 text-caption">Campus transport support · Mon–Sat, 07:00–19:00 WAT</p>

        <TextInput
          className="mt-5"
          icon="search"
          placeholder="Search help topics…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search help topics"
        />

        <div className="mt-5 space-y-2">
          {filtered.length === 0 && (
            <p className="rounded-lg border border-dashed border-line-strong p-5 text-center text-caption">
              Nothing matches “{query.trim()}”. Try a different word, or report the issue directly.
            </p>
          )}
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.to)}
              className="flex w-full items-start gap-3 rounded-card border border-line bg-surface p-4 text-left transition-colors hover:border-line-strong"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cream-deep text-ink">
                <Icon name={item.icon} size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold">{item.title}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted">{item.detail}</span>
              </span>
              <Icon name="forward" size={17} className="mt-1 shrink-0 text-faint" />
            </button>
          ))}
        </div>

        <Card tone="cream" className="mt-6">
          <p className="text-label">Still stuck?</p>
          <p className="mt-1 text-caption">
            The transport team answers in under a day — usually much faster.
          </p>
          <a
            href="mailto:support@shuttlr.ng?subject=Shuttlr%20support"
            className="mt-3 inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[14px] font-semibold text-cream"
          >
            <Icon name="message" size={16} />
            support@shuttlr.ng
          </a>
        </Card>
      </div>
    </div>
  )
}

export default Support
