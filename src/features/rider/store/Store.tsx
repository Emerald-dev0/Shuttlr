import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { useWallet } from '@/state/wallet'
import { useConnectivity } from '@/lib/connectivity'
import { wallet as walletApi } from '@/server/client'
import { formatNaira } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Overlay'
import { Banner } from '@/components/ui/Status'
import { ApiError } from '@/server/shared'
import { cn } from '@/lib/cn'

const PACKS = [
  { qty: 1, note: 'For the occasional trip' },
  { qty: 5, note: 'Most popular' },
  { qty: 10, note: 'Great for weekly commuters' },
  { qty: 20, note: 'Best value for regulars' },
]

type Stage = 'choosing' | 'success'

export function Store() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const connectivity = useConnectivity()
  const { snapshot, refresh } = useWallet()

  const [selected, setSelected] = useState(5)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stage, setStage] = useState<Stage>('choosing')
  const [purchased, setPurchased] = useState<number | null>(null)

  const rider = profile?.role === 'rider' ? profile : null
  const balance = snapshot?.balance ?? 0
  const unit = 100 // base ticket price — from fare configuration
  const total = selected * unit
  const enough = balance >= total
  const offline = connectivity === 'offline'

  useEffect(() => {
    if (rider) void refresh(rider.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rider?.id])

  const handlePurchase = async () => {
    if (!rider || !enough) return
    setBusy(true)
    setError(null)
    try {
      const config = await walletApi.fareConfig()
      await walletApi.purchaseBundle(rider.id, selected, config)
      await refresh(rider.id)
      setPurchased(selected)
      setStage('success')
      setSheetOpen(false)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT') {
        setError('Your wallet balance is too low for this bundle.')
      } else {
        setError(err instanceof Error ? err.message : 'Purchase failed. Try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  /* ------------------------------ success ------------------------------ */
  if (stage === 'success' && purchased !== null) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center px-6 pb-28 pt-16 text-center">
        <span className="grid h-24 w-24 place-items-center rounded-full bg-success-soft">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-success">
            <Icon name="check" size={28} className="text-white" strokeWidth={3} />
          </span>
        </span>
        <h1 className="mt-6 text-h1">{purchased} ticket{purchased > 1 ? 's' : ''} added</h1>
        <p className="mt-2 max-w-[34ch] text-caption">
          Ready in your ticket wallet whenever you board. Tickets never expire while your account
          is active.
        </p>
        <dl className="mt-6 w-full max-w-[360px] divide-y divide-line rounded-card border border-line bg-surface text-left text-[15px]">
          <div className="flex items-center justify-between px-4 py-3">
            <dt className="text-muted">Tickets added</dt>
            <dd className="font-bold tnum">{purchased}</dd>
          </div>
          <div className="flex items-center justify-between px-4 py-3">
            <dt className="text-muted">Amount paid</dt>
            <dd className="font-bold tnum">{formatNaira(purchased * unit)}</dd>
          </div>
          <div className="flex items-center justify-between px-4 py-3">
            <dt className="text-muted">Wallet balance</dt>
            <dd className="font-bold tnum">{formatNaira(snapshot?.balance ?? balance)}</dd>
          </div>
        </dl>
        <div className="mt-auto w-full max-w-[360px] pt-8">
          <div className="flex flex-col gap-2">
            <Button variant="primary" fullWidth onClick={() => { setStage('choosing'); setPurchased(null) }}>
              Back to store
            </Button>
            <Button variant="soft" fullWidth onClick={() => navigate('/app/ride')}>
              Ride now
            </Button>
          </div>
        </div>
      </div>
    )
  }

  /* ------------------------------ store ------------------------------ */
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="Ticket store" />

      <div className="flex-1 px-5 pb-40 pt-2">
        <h1 className="text-h1">Ticket bundles.</h1>
        <p className="mt-1.5 max-w-[42ch] text-caption">
          Buy tickets now, use whenever. Base ticket price{' '}
          <span className="font-semibold text-ink">{formatNaira(unit)}</span> — set by campus transport.
        </p>

        {offline && (
          <Banner tone="muted" icon="wifiOff" className="mt-4" title="You're offline">
            Bundles can only be bought online. Tickets already in your wallet work offline.
          </Banner>
        )}

        {/* bundles */}
        <div className="mt-5 space-y-2.5" role="radiogroup" aria-label="Bundle size">
          {PACKS.map((pack) => {
            const active = pack.qty === selected
            const packTotal = pack.qty * unit
            return (
              <button
                key={pack.qty}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelected(pack.qty)}
                className={cn(
                  'flex w-full items-center gap-4 rounded-card border bg-surface p-4 text-left transition-all',
                  active ? 'border-ink ring-2 ring-ink/15 shadow-card' : 'border-line hover:border-line-strong',
                )}
              >
                <span
                  className={cn(
                    'grid h-14 w-14 shrink-0 place-items-center rounded-xl font-display text-[1.35rem] font-extrabold tnum',
                    active ? 'bg-brand text-ink' : 'bg-cream-deep text-muted',
                  )}
                >
                  {pack.qty}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[16px] font-bold">
                    {pack.qty} ticket{pack.qty > 1 ? 's' : ''}
                    {pack.qty === 5 && (
                      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink">
                        Popular
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[12px] text-muted">{pack.note}</span>
                </span>
                <span className="text-right">
                  <span className="block text-[17px] font-extrabold tnum">{formatNaira(packTotal)}</span>
                  <span className="block text-[11px] font-medium text-faint">{formatNaira(unit)} each</span>
                </span>
              </button>
            )
          })}
        </div>

        {/* wallet row */}
        <div className="mt-4 flex items-center justify-between rounded-lg border border-line bg-cream-deep px-4 py-3 text-[14px]">
          <span className="font-semibold text-muted">Wallet balance</span>
          <span className="font-extrabold tnum">{formatNaira(balance)}</span>
        </div>
      </div>

      {/* pinned buy CTA */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <div className="mx-auto w-full max-w-[560px]">
          <Button
            variant="primary"
            fullWidth
            disabled={offline}
            onClick={() => {
              setError(null)
              setSheetOpen(true)
            }}
          >
            Buy {selected} ticket{selected > 1 ? 's' : ''} · {formatNaira(total)}
          </Button>
        </div>
      </div>

      {/* confirm sheet */}
      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Confirm purchase">
        <div className="space-y-4">
          {error && <Banner tone="danger" role="alert" title="Purchase failed">{error}</Banner>}
          <div className="rounded-lg border border-line bg-surface-dim p-4">
            <div className="flex items-baseline justify-between text-[15px]">
              <span className="text-muted">Bundle</span>
              <span className="font-bold">{selected} ticket{selected > 1 ? 's' : ''} · {formatNaira(unit)} each</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between text-[15px]">
              <span className="text-muted">Total</span>
              <span className="font-extrabold tnum">{formatNaira(total)}</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between border-t border-line pt-2 text-[13px]">
              <span className="text-muted">Balance after</span>
              <span className={cn('font-bold tnum', balance - total < 0 && 'text-danger')}>
                {formatNaira(balance - total)}
              </span>
            </div>
          </div>

          {!enough ? (
            <>
              <Banner tone="apricot" icon="warning" title="Not enough balance">
                You need {formatNaira(total - balance)} more. Top up and your selection is saved.
              </Banner>
              <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
                <Button variant="soft" fullWidth onClick={() => setSheetOpen(false)}>
                  Keep shopping
                </Button>
                <Button variant="primary" fullWidth onClick={() => navigate('/app/wallet/topup')}>
                  Top up wallet
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
              <Button variant="soft" fullWidth onClick={() => setSheetOpen(false)} disabled={busy}>
                Not now
              </Button>
              <Button variant="primary" fullWidth loading={busy} onClick={handlePurchase}>
                Confirm · {formatNaira(total)}
              </Button>
            </div>
          )}
        </div>
      </Sheet>
    </div>
  )
}

export default Store
