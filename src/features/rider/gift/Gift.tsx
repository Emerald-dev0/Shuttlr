import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { useWallet } from '@/state/wallet'
import { gifts } from '@/server/client'
import { useConnectivity } from '@/lib/connectivity'
import { formatNaira, initials } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Input'
import { Sheet, useToast } from '@/components/ui/Overlay'
import { Banner, EmptyState } from '@/components/ui/Status'
import { Spinner } from '@/components/ui/Spinner'
import { cn } from '@/lib/cn'
import { ApiError } from '@/server/shared'
import type { GiftTransfer, RiderProfile } from '@/types'

type Stage = 'find' | 'quantity' | 'done'

export function Gift() {
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const connectivity = useConnectivity()
  const { toast } = useToast()
  const { snapshot, refresh } = useWallet()

  const me = profile?.role === 'rider' ? profile : null
  const balance = snapshot?.tickets ?? 0

  const [stage, setStage] = useState<Stage>('find')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<RiderProfile[]>([])
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [recipient, setRecipient] = useState<RiderProfile | null>(null)
  const [qty, setQty] = useState(2)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [transfer, setTransfer] = useState<GiftTransfer | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (me) void refresh(me.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id])

  // debounced directory search
  useEffect(() => {
    const q = query.trim().replace(/^@/, '')
    if (stage !== 'find') return
    if (q.length < 2) {
      setResults([])
      setSearching(false)
      setSearched(false)
      return
    }
    setSearching(true)
    const timer = window.setTimeout(async () => {
      try {
        const found = await gifts.findRecipient(q)
        setResults(found.filter((r) => r.id !== me?.id))
        setSearched(true)
      } catch {
        setResults([])
        setSearched(true)
      } finally {
        setSearching(false)
      }
    }, 300)
    return () => window.clearTimeout(timer)
  }, [query, stage, me?.id])

  const remaining = balance - qty

  const handleSend = async () => {
    if (!me || !recipient) return
    setSending(true)
    setSendError(null)
    try {
      const result = await gifts.send(me.id, recipient.id, qty)
      await refresh(me.id)
      setTransfer(result)
      setConfirmOpen(false)
      setStage('done')
    } catch (err) {
      setSendError(
        err instanceof ApiError ? err.message : 'Could not send the tickets. Try again.',
      )
    } finally {
      setSending(false)
    }
  }

  const reset = () => {
    setStage('find')
    setQuery('')
    setResults([])
    setRecipient(null)
    setSearched(false)
    setQty(2)
    setTransfer(null)
    setSendError(null)
  }

  /* ------------------------------ done ------------------------------ */
  if (stage === 'done' && transfer) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center px-6 pb-28 pt-16 text-center">
        <span className="grid h-24 w-24 place-items-center rounded-full bg-success-soft">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-success">
            <Icon name="check" size={28} className="text-white" strokeWidth={3} />
          </span>
        </span>
        <h1 className="mt-6 text-h1">Tickets sent!</h1>
        <p className="mt-2 max-w-[36ch] text-caption">
          {transfer.qty} ticket{transfer.qty > 1 ? 's' : ''} delivered to{' '}
          <span className="font-bold text-ink">{transfer.toName}</span>. They can board straight away.
        </p>
        <dl className="mt-6 w-full max-w-[340px] divide-y divide-line rounded-card border border-line bg-surface text-left text-[15px]">
          <div className="flex items-baseline justify-between px-4 py-3">
            <dt className="text-muted">Reference</dt>
            <dd className="font-semibold tnum">{transfer.ref}</dd>
          </div>
          <div className="flex items-baseline justify-between px-4 py-3">
            <dt className="text-muted">Recipient</dt>
            <dd className="font-semibold">{transfer.toHandle}</dd>
          </div>
          <div className="flex items-baseline justify-between px-4 py-3">
            <dt className="text-muted">Your tickets</dt>
            <dd className="font-semibold tnum">{snapshot?.tickets ?? '—'} left</dd>
          </div>
        </dl>
        <div className="mt-auto flex w-full max-w-[340px] flex-col gap-2 pt-8">
          <Button variant="primary" fullWidth onClick={() => navigate('/app', { replace: true })}>
            Done
          </Button>
          <Button variant="ghost" fullWidth onClick={reset}>
            Send more tickets
          </Button>
        </div>
      </div>
    )
  }

  /* ------------------------------ quantity ------------------------------ */
  if (stage === 'quantity' && recipient) {
    const unit = 100
    return (
      <div className="flex min-h-[100dvh] flex-col">
        <RiderBar title="Send tickets" subtitle="Step 2 of 3" />

        <div className="flex-1 px-5 pb-36 pt-2">
          <h1 className="text-h1">How many tickets?</h1>
          <p className="mt-1.5 text-caption">
            Each ticket is {formatNaira(unit)} — sent instantly, no fees.
          </p>

          {connectivity === 'offline' && (
            <Banner tone="muted" icon="wifiOff" className="mt-4" title="You're offline">
              Gifting needs a connection to move tickets between wallets.
            </Banner>
          )}

          {/* recipient card */}
          <div className="mt-6 flex items-center gap-3 rounded-card border border-line bg-surface p-4">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-ink text-[15px] font-bold text-cream">
              {initials(recipient.fullName)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[16px] font-bold">{recipient.fullName}</p>
              <p className="text-caption">{recipient.handle} · verified rider</p>
            </div>
            <button
              type="button"
              onClick={() => setStage('find')}
              className="text-[13px] font-bold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
            >
              Change
            </button>
          </div>

          {/* stepper */}
          <div className="mt-6 rounded-card border border-line bg-surface p-6">
            <p className="text-micro text-faint">Tickets to send</p>
            <div className="mt-3 flex items-center justify-between gap-4">
              <button
                type="button"
                aria-label="One fewer ticket"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                disabled={qty === 1}
                className={cn(
                  'grid h-14 w-14 place-items-center rounded-full border transition-all',
                  qty === 1 ? 'cursor-not-allowed border-line text-faint' : 'border-line-strong bg-cream-deep hover:border-ink active:scale-95',
                )}
              >
                <Icon name="minus" size={22} strokeWidth={2.5} />
              </button>
              <p className="text-[4rem] font-extrabold leading-none tnum">{qty}</p>
              <button
                type="button"
                aria-label="One more ticket"
                onClick={() => setQty((q) => Math.min(Math.min(10, balance), q + 1))}
                disabled={qty >= Math.min(10, balance)}
                className={cn(
                  'grid h-14 w-14 place-items-center rounded-full border transition-all',
                  qty >= Math.min(10, balance) ? 'cursor-not-allowed border-line text-faint' : 'border-line-strong bg-cream-deep hover:border-ink active:scale-95',
                )}
              >
                <Icon name="plus" size={22} strokeWidth={2.5} />
              </button>
            </div>
            <div className="mt-5 space-y-2 border-t border-line pt-4 text-[14px]">
              <div className="flex items-baseline justify-between">
                <span className="text-muted">Sending</span>
                <span className="font-semibold tnum">{qty} × {formatNaira(unit)} = {formatNaira(qty * unit)}</span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-muted">Your tickets after</span>
                <span className={cn('font-semibold tnum', remaining < 0 && 'text-danger')}>{remaining} left</span>
              </div>
            </div>
          </div>

          {balance === 0 && (
            <Banner
              tone="apricot"
              className="mt-4"
              title="You have no tickets"
              action={<Button size="sm" variant="primary" onClick={() => navigate('/app/store')}>Buy tickets</Button>}
            >
              Bundle up first, then gift a ride.
            </Banner>
          )}
        </div>

        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
          <div className="mx-auto w-full max-w-[560px]">
            <Button
              variant="primary"
              fullWidth
              disabled={balance < 1 || connectivity === 'offline'}
              onClick={() => {
                setSendError(null)
                setConfirmOpen(true)
              }}
              iconRight={<Icon name="arrowRight" size={18} />}
            >
              Review transfer
            </Button>
          </div>
        </div>

        {/* confirm sheet */}
        <Sheet open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Confirm transfer">
          <div className="space-y-4">
            {sendError && <Banner tone="danger" role="alert" title="Transfer failed">{sendError}</Banner>}
            <p className="text-caption">
              Check you&apos;re sending to the right person. Tickets are credited the moment you
              confirm — gifts can&apos;t be reversed.
            </p>
            <div className="rounded-lg border border-line bg-surface-dim p-4 text-[15px]">
              {[
                ['Recipient', `${recipient.fullName} · ${recipient.handle}`],
                ['Amount', `${qty} ticket${qty > 1 ? 's' : ''}`],
                ['Value', formatNaira(qty * 100)],
                ['Your balance after', `${Math.max(0, remaining)} ticket${remaining === 1 ? '' : 's'}`],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-0">
                  <span className="text-muted">{label}</span>
                  <span className="text-right font-semibold">{value}</span>
                </div>
              ))}
            </div>
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
              <Button variant="soft" fullWidth onClick={() => setConfirmOpen(false)} disabled={sending}>
                Cancel
              </Button>
              <Button variant="primary" fullWidth loading={sending} onClick={handleSend}>
                Send {qty} ticket{qty > 1 ? 's' : ''}
              </Button>
            </div>
          </div>
        </Sheet>
      </div>
    )
  }

  /* ------------------------------ find ------------------------------ */
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="Send tickets" subtitle="Step 1 of 3 · Find recipient" />

      <div className="flex-1 px-5 pb-10 pt-2">
        <h1 className="text-h1">Gift a ticket.</h1>
        <p className="mt-1.5 max-w-[42ch] text-caption">
          Send shuttle tickets to another Shuttlr rider — they&apos;re ready before the recipient
          reaches the stop.
        </p>

        <FieldLookup
          query={query}
          setQuery={setQuery}
          inputRef={inputRef}
          searching={searching}
        />

        {/* balance hint */}
        <p className="mt-3 text-[12px] font-semibold text-muted">
          You have <span className="text-ink tnum">{balance} ticket{balance === 1 ? '' : 's'}</span> to give
        </p>

        {/* results */}
        <div className="mt-4">
          {searching && (
            <p className="flex items-center gap-2 py-6 text-caption">
              <Spinner size={15} className="text-ink" /> Searching the directory…
            </p>
          )}

          {!searching && searched && results.length === 0 && (
            <EmptyState
              compact
              icon="search"
              title="No rider found"
              description={`No Shuttlr account matches “${query.trim()}”. Try their username or phone number.`}
            />
          )}

          {!searching && results.length > 0 && (
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {results.map((result) => (
                <li key={result.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setRecipient(result)
                      setStage('quantity')
                    }}
                    className="flex w-full items-center gap-3 p-3.5 text-left transition-colors hover:bg-surface-dim"
                  >
                    <span className="grid h-11 w-11 place-items-center rounded-full bg-cream-deep text-[13px] font-bold text-ink">
                      {initials(result.fullName)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold">{result.fullName}</span>
                      <span className="block text-[12px] text-muted">{result.handle}</span>
                    </span>
                    <Icon name="forward" size={17} className="shrink-0 text-faint" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {!searching && !searched && query.trim().length < 2 && (
            <div className="rounded-card border border-dashed border-line-strong p-5 text-center">
              <Icon name="users" size={26} className="mx-auto text-faint" />
              <p className="mt-2 text-[14px] font-semibold text-muted">
                Search by username, phone or name
              </p>
              <p className="mt-1 text-[12px] text-faint">Both of you need a Shuttlr account.</p>
            </div>
          )}
        </div>

        <Button
          variant="ghost"
          fullWidth
          className="mt-6"
          onClick={() => {
            toast({
              tone: 'neutral',
              title: 'Sharing your handle',
              description: `Friends can find you as ${me?.handle ?? '@you'}.`,
            })
          }}
          iconLeft={<Icon name="share" size={17} />}
        >
          Share my handle
        </Button>
      </div>
    </div>
  )
}

function FieldLookup({
  query,
  setQuery,
  inputRef,
  searching,
}: {
  query: string
  setQuery: (value: string) => void
  inputRef: React.RefObject<HTMLInputElement | null>
  searching: boolean
}) {
  return (
    <div className="relative mt-6">
      <TextInput
        ref={inputRef}
        autoFocus
        icon="search"
        placeholder="Username, phone or name…"
        value={query}
        autoCapitalize="none"
        autoComplete="off"
        aria-label="Find a rider"
        onChange={(e) => setQuery(e.target.value)}
        trailing={
          searching ? (
            <Spinner size={17} className="shrink-0 text-muted" />
          ) : query ? (
            <button
              type="button"
              aria-label="Clear search"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-cream-deep"
              onClick={() => setQuery('')}
            >
              <Icon name="close" size={15} />
            </button>
          ) : undefined
        }
      />
    </div>
  )
}

export default Gift
