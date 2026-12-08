import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { useWallet } from '@/state/wallet'
import { wallet as walletApi } from '@/server/client'
import { formatNaira, formatRelative } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { SkeletonList } from '@/components/ui/Spinner'
import { Banner, EmptyState } from '@/components/ui/Status'
import { Row, SectionLabel } from '@/components/ui/Card'

const TX_ICON: Record<string, { icon: Parameters<typeof Icon>[0]['name']; tone: 'brand' | 'ink' | 'success' | 'danger' | 'apricot' }> = {
  topup: { icon: 'walletAdd', tone: 'success' },
  'ticket-bundle': { icon: 'ticket', tone: 'brand' },
  ride: { icon: 'bus', tone: 'ink' },
  'gift-sent': { icon: 'send', tone: 'apricot' },
  'gift-received': { icon: 'gift', tone: 'success' },
  'gift-refund': { icon: 'refresh', tone: 'ink' },
  'ticket-recovery': { icon: 'shield', tone: 'apricot' },
}

export function Wallet() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const rider = profile?.role === 'rider' ? profile : null
  const { snapshot, transactions, refresh, refreshTransactions, fromCache, loading } = useWallet()
  const [pending, setPending] = useState<string | null>(null)

  useEffect(() => {
    if (!rider) return
    void refresh(rider.id)
    void refreshTransactions(rider.id)
    void walletApi
      .pendingTopUps(rider.id)
      .then((list) => setPending(list[0]?.id ?? null))
      .catch(() => setPending(null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rider?.id])

  const balance = snapshot?.balance ?? 0
  const tickets = snapshot?.tickets ?? 0
  const recent = transactions.slice(0, 5)

  return (
    <div>
      <RiderBar title="Wallet" right={<span className="text-[11px] font-semibold text-faint">OAU</span>} />

      <div className="px-5 pb-6 pt-2">
        {fromCache && (
          <Banner tone="muted" icon="wifiOff" className="mb-3" title="Saved balance">
            Showing your last known wallet from this device — top-ups and purchases need a connection.
          </Banner>
        )}

        {pending && (
          <button
            type="button"
            onClick={() => navigate(`/app/wallet/payment/${pending}`)}
            className="mb-3 flex w-full items-center gap-3 rounded-lg border border-brand-line bg-brand-soft p-3.5 text-left"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand/60">
              <Icon name="clock" size={19} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-bold">Payment waiting for confirmation</span>
              <span className="block text-caption">Tap to check your Novac payment status</span>
            </span>
            <Icon name="forward" size={17} className="shrink-0 text-muted" />
          </button>
        )}

        {/* balance card — brand yellow with perforation detail */}
        <section
          aria-label="Wallet balance"
          className="relative overflow-hidden rounded-card bg-brand p-5"
        >
          <div className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full border border-ink/10" aria-hidden />
          <div className="pointer-events-none absolute -bottom-12 -right-2 h-28 w-28 rounded-full border border-ink/10" aria-hidden />
          <p className="text-micro text-ink/60">Wallet balance</p>
          <p className="mt-1.5 text-[2.6rem] font-extrabold leading-none tracking-tight tnum">
            {formatNaira(balance)}
          </p>
          <div className="mt-5 flex items-end justify-between gap-4">
            <div>
              <p className="text-[12px] font-semibold text-ink/60">Tickets available</p>
              <p className="mt-0.5 text-[20px] font-extrabold leading-none tnum">
                {tickets}
                <span className="ml-1.5 text-[11px] font-bold uppercase tracking-wider text-ink/50">
                  ticket{tickets === 1 ? '' : 's'}
                </span>
              </p>
            </div>
            <Button
              variant="primary"
              size="md"
              iconLeft={<Icon name="plus" size={16} strokeWidth={2.5} />}
              onClick={() => navigate('/app/wallet/topup')}
            >
              Top up
            </Button>
          </div>
        </section>

        {/* quick actions */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => navigate('/app/store')}
            className="flex items-center gap-3 rounded-card border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-cream-deep">
              <Icon name="ticket" size={19} />
            </span>
            <span>
              <span className="block text-[14px] font-bold leading-tight">Ticket bundles</span>
              <span className="mt-0.5 block text-[11px] text-muted">Save with 5, 10 or 20</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/app/gift')}
            className="flex items-center gap-3 rounded-card border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-cream-deep">
              <Icon name="gift" size={19} />
            </span>
            <span>
              <span className="block text-[14px] font-bold leading-tight">Gift tickets</span>
              <span className="mt-0.5 block text-[11px] text-muted">Send to a friend, instantly</span>
            </span>
          </button>
        </div>

        {/* activity */}
        <div className="mt-6 flex items-center justify-between">
          <SectionLabel>Latest activity</SectionLabel>
          <button
            type="button"
            onClick={() => navigate('/app/activity?tab=transactions')}
            className="text-[13px] font-bold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
          >
            View all
          </button>
        </div>

        <div className="mt-2 divide-y divide-line rounded-card border border-line bg-surface px-2">
          {loading && transactions.length === 0 ? (
            <SkeletonList rows={4} className="p-4" />
          ) : recent.length === 0 ? (
            <EmptyState
              compact
              icon="receipt"
              title="No transactions yet"
              description="Top up your wallet or buy a bundle — receipts live here."
            />
          ) : (
            recent.map((tx) => {
              const meta = TX_ICON[tx.kind] ?? TX_ICON.ride
              const negative = tx.amount < 0
              return (
                <Row
                  key={tx.id}
                  icon={meta.icon}
                  iconTone={meta.tone}
                  title={tx.title}
                  meta={`${formatRelative(tx.at)} · ${tx.ref}`}
                  trailing={
                    <span className={negative ? 'text-ink' : 'text-success-ink'}>
                      {negative ? '−' : '+'}{formatNaira(Math.abs(tx.amount))}
                    </span>
                  }
                  onClick={() => navigate(`/app/activity?tab=transactions`)}
                />
              )
            })
          )}
        </div>

        <p className="mt-5 text-center text-[11px] leading-relaxed text-faint">
          Wallet transactions are verified by our payment partner before they post.
          <br />
          Shuttlr never stores card details on this device.
        </p>
      </div>
    </div>
  )
}

export default Wallet
