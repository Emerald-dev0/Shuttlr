import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { rides } from '@/server/client'
import { formatNaira, formatStamp, shortRef } from '@/lib/format'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Spinner'
import { ErrorState } from '@/components/ui/Status'
import { useToast } from '@/components/ui/Overlay'
import type { IssuedTicket, RideRecord } from '@/types'

/** Shareable ride receipt — push-tap target from ride notifications. */
export function Receipt() {
  const navigate = useNavigate()
  const { ticketId } = useParams<{ ticketId: string }>()
  const profile = useSession((s) => s.profile)
  const rider = profile?.role === 'rider' ? profile : null
  const { toast } = useToast()

  const [data, setData] = useState<{ ticket: IssuedTicket; ride?: RideRecord } | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    if (!rider || !ticketId) return
    let cancelled = false
    rides
      .receipt(rider.id, ticketId)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch(() => {
        if (!cancelled) setNotFound(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rider?.id, ticketId])

  const handleShare = async () => {
    if (!data) return
    const text = [
      `Shuttlr receipt · ${shortRef(data.ticket.id)}`,
      `${data.ticket.routeLabel} · ${formatStamp(data.ride?.at ?? data.ticket.issuedAt)}`,
      `Amount: ${formatNaira(data.ticket.amount)} · ${data.ticket.passengers} passenger${data.ticket.passengers > 1 ? 's' : ''}`,
      `Bus ${data.ride?.busLabel ?? '—'} · Receipt ${data.ride?.receiptRef ?? 'pending'}`,
    ].join('\n')
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Shuttlr ride receipt', text })
        return
      }
      await navigator.clipboard.writeText(text)
      toast({ tone: 'success', title: 'Receipt copied', description: 'Paste it anywhere to share.' })
    } catch {
      /* user dismissed the share sheet */
    }
  }

  if (loading) {
    return (
      <div>
        <RiderBar title="Ride receipt" />
        <div className="px-6 pt-6">
          <Skeleton className="mx-auto h-64 w-full max-w-[360px]" rounded="rounded-card" />
        </div>
      </div>
    )
  }

  if (notFound || !data) {
    return (
      <div>
        <RiderBar title="Ride receipt" />
        <ErrorState title="Receipt not found" description="This receipt doesn't exist on your account." />
      </div>
    )
  }

  const { ticket, ride } = data

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="Ride receipt" subtitle="OAU Campus shuttle" />

      <div className="flex flex-1 flex-col items-center px-6 pb-32 pt-6">
        <span className="grid h-20 w-20 place-items-center rounded-full bg-success-soft">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-success">
            <Icon name="check" size={26} className="text-white" strokeWidth={3} />
          </span>
        </span>
        <h1 className="mt-5 text-h2">{ticket.routeLabel}</h1>
        <p className="mt-1.5 font-display text-[2.25rem] font-extrabold leading-none tnum">
          {formatNaira(ticket.amount)}
        </p>
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-success-soft px-3 py-1 text-[12px] font-bold uppercase tracking-wide text-success-ink">
          <Icon name="check" size={12} strokeWidth={3} />
          Completed
        </p>

        <dl className="mt-6 w-full max-w-[400px] divide-y divide-line rounded-card border border-line bg-surface text-left text-[14px]">
          {[
            ['Receipt', data ? (ride?.receiptRef ?? shortRef(ticket.id)) : '—'],
            ['Date', formatStamp(ride?.at ?? ticket.issuedAt)],
            ['Bus', ride?.busLabel ?? '—'],
            ['Driver', ride?.driverName ?? ticket.usedByDriverName ?? '—'],
            ['Passengers', String(ticket.passengers)],
            ['Fare per ticket', formatNaira(ticket.fareEach)],
            ['Verification', ride?.verification === 'offline' ? 'Offline credential' : 'Online QR'],
          ].map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-3">
              <dt className="text-muted">{label}</dt>
              <dd className="text-right font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[560px] flex-col gap-2">
          <Button variant="primary" fullWidth iconLeft={<Icon name="share" size={17} />} onClick={handleShare}>
            Share receipt
          </Button>
          <Button variant="ghost" fullWidth onClick={() => navigate('/app/activity?tab=rides')}>
            Back to activity
          </Button>
        </div>
      </div>
    </div>
  )
}

export default Receipt
