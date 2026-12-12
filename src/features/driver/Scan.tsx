import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import jsQR from 'jsqr'
import { useSession } from '@/state/session'
import { drivers } from '@/server/client'
import { useConnectivity } from '@/lib/connectivity'
import {
  enqueueAction,
  getLocallyConsumedIds,
  getRedeemQueueSize,
  recordOfflineScan,
} from '@/lib/idb'
import { Icon } from '@/components/ui/Icon'
import { Spinner } from '@/components/ui/Spinner'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/cn'

type ScanState =
  | { kind: 'scanning' }
  | { kind: 'verifying' }
  | {
      kind: 'accepted'
      passRef: string
      riderName?: string
      passengers: number
      offline: boolean
      verifiedAt: number
    }
  | {
      kind: 'rejected'
      passRef: string
      reason: string
      previousScan?: string
    }

function passRefFor(ticketId: string): string {
  return `SH-${ticketId.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`
}

/** Preview buttons issue synthetic demo tickets — mock mode only (plan §9). */
const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

function vibrate(pattern: number | number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern)
    } catch {
      /* not critical */
    }
  }
}

/**
 * Boarding scanner. Camera + jsQR when permitted; honest frame fallback
 * when the browser blocks the camera. Verification is always server-side
 * when online; offline scans are verified against the local credential
 * cache, queued, and reconciled on sync.
 */
export function Scan() {
  const navigate = useNavigate()
  const connectivity = useConnectivity()
  const profile = useSession((s) => s.profile)
  const driver = profile?.role === 'driver' ? profile : null

  const [state, setState] = useState<ScanState>({ kind: 'scanning' })
  const [cameraState, setCameraState] = useState<'idle' | 'on' | 'denied' | 'unsupported'>('idle')
  const [queue, setQueue] = useState(0)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const stateRef = useRef(state)
  stateRef.current = state
  const lastQrRef = useRef<{ qr: string; at: number } | null>(null)

  /* ---------- queue count ---------- */
  const refreshQueue = useCallback(() => {
    getRedeemQueueSize().then(setQueue).catch(() => setQueue(0))
  }, [])
  useEffect(() => {
    refreshQueue()
  }, [refreshQueue, state.kind])

  /* ---------- camera lifecycle ---------- */
  useEffect(() => {
    if (state.kind !== 'scanning') return
    let cancelled = false

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('unsupported')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        setCameraState('on')
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => undefined)
        }
      } catch {
        if (!cancelled) setCameraState('denied')
      }
    }
    void start()

    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      setCameraState('idle')
    }
  }, [state.kind])

  /* ---------- jsQR decode loop ---------- */
  useEffect(() => {
    if (cameraState !== 'on' || state.kind !== 'scanning') return
    let raf = 0
    let lastScan = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const now = performance.now()
      if (now - lastScan < 220) return // ~4-5 fps decode is plenty
      lastScan = now
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas || video.readyState !== video.HAVE_ENOUGH_DATA) return
      const w = video.videoWidth
      const h = video.videoHeight
      if (!w || !h) return
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(video, 0, 0, w, h)
      const image = ctx.getImageData(0, 0, w, h)
      const code = jsQR(image.data, w, h, { inversionAttempts: 'dontInvert' })
      if (code?.data) {
        const last = lastQrRef.current
        if (last && last.qr === code.data && now - last.at < 2500) return
        lastQrRef.current = { qr: code.data, at: now }
        void processCredential(code.data)
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraState, state.kind])

  /* ---------- verification pipeline ---------- */
  const processCredential = async (qr: string) => {
    if (!driver || stateRef.current.kind === 'verifying') return
    setState({ kind: 'verifying' })
    try {
      if (connectivity !== 'online') {
        const localConsumedIds = await getLocallyConsumedIds()
        const res = await drivers.redeemOfflineCredential({ qr, driverId: driver.id, localConsumedIds })
        if (res.outcome === 'accepted' || res.outcome === 'offline-verified') {
          const at = Date.now()
          await recordOfflineScan({
            id: `scan-${at}-${Math.random().toString(36).slice(2, 8)}`,
            qr,
            result: 'offline-verified',
            payload: res.payload,
            at,
          })
          await enqueueAction({ kind: 'redeem-offline', qr, driverId: driver.id, at })
          vibrate(40)
          setState({
            kind: 'accepted',
            passRef: passRefFor(res.payload?.tid ?? 'unknown'),
            passengers: res.payload?.pax ?? 1,
            offline: true,
            verifiedAt: at,
          })
          return
        }
        vibrate([80, 60, 80])
        setState({
          kind: 'rejected',
          passRef: passRefFor(res.payload?.tid ?? 'unknown'),
          reason:
            res.outcome === 'duplicate-local'
              ? 'Already scanned on this device'
              : res.outcome === 'expired'
                ? 'Credential expired'
                : res.outcome === 'rejected'
                  ? res.message || 'This ticket cannot be redeemed offline'
                  : 'Not a valid credential',
        })
        return
      }

      const res = await drivers.verifyOnline({ qr, driverId: driver.id })
      if (res.outcome === 'accepted') {
        vibrate(40)
        setState({
          kind: 'accepted',
          passRef: passRefFor(res.ticket?.id ?? 'unknown'),
          riderName: res.ticket?.riderName,
          passengers: res.passengers ?? res.ticket?.passengers ?? 1,
          offline: false,
          verifiedAt: Date.now(),
        })
      } else {
        vibrate([80, 60, 80])
        const previous = res.message.match(/\d{2}:\d{2}/)?.[0]
        setState({
          kind: 'rejected',
          passRef: passRefFor(res.ticket?.id ?? 'unknown'),
          reason:
            res.outcome === 'already-used'
              ? 'Already used'
              : res.outcome === 'expired'
                ? 'Ticket expired'
                : res.outcome === 'rejected'
                  ? 'Flagged for review'
                  : 'Not a valid Shuttlr ticket',
          previousScan: previous,
        })
      }
    } catch (err) {
      vibrate([120, 80, 120])
      setState({
        kind: 'rejected',
        passRef: '—',
        reason: err instanceof Error ? err.message : 'Verification failed — try again',
      })
    }
  }

  const preview = async (accepted: boolean) => {
    if (!driver) return
    setState({ kind: 'verifying' })
    try {
      const { qr } = await drivers.issuePreviewCredential(!accepted)
      if (connectivity !== 'online') {
        // preview buttons must work offline too — reuse the offline pipeline
        await processCredential(qr)
        return
      }
      const res = await drivers.verifyOnline({ qr, driverId: driver.id })
      if (res.outcome === 'accepted') {
        vibrate(40)
        setState({
          kind: 'accepted',
          passRef: passRefFor(res.ticket?.id ?? 'preview'),
          riderName: res.ticket?.riderName ?? 'Preview Rider',
          passengers: res.passengers ?? 1,
          offline: false,
          verifiedAt: Date.now(),
        })
      } else {
        vibrate([80, 60, 80])
        setState({
          kind: 'rejected',
          passRef: passRefFor(res.ticket?.id ?? 'preview'),
          reason: res.outcome === 'already-used' ? 'Already used' : 'Not a valid Shuttlr ticket',
        })
      }
    } catch {
      setState({ kind: 'scanning' })
    }
  }

  const reset = () => {
    lastQrRef.current = null
    setState({ kind: 'scanning' })
  }

  /* ---------- result screens ---------- */
  if (state.kind === 'accepted') {
    return (
      <div className="flex min-h-[calc(100dvh-4rem)] flex-col bg-success-soft px-5 pb-8 pt-10 text-center">
        <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-success">
          <Icon name="check" size={38} strokeWidth={2.5} className="text-white" />
        </span>
        <p className="mt-6 text-micro text-success-ink">{state.offline ? 'ACCEPTED OFFLINE' : 'VERIFIED'}</p>
        <h1 className="mt-1 text-display leading-[1.05] text-ink">
          Board {state.passengers} passenger{state.passengers === 1 ? '' : 's'}
        </h1>
        <p className="mt-2 text-body text-ink/75">
          {state.offline
            ? 'Credential accepted on this device — it will sync when you’re back online.'
            : 'Ticket accepted. The group can board together.'}
        </p>

        <dl className="mt-7 divide-y divide-line overflow-hidden rounded-card border border-success/30 bg-surface text-left">
          <Row label="Pass" value={state.passRef} mono />
          {state.riderName && <Row label="Rider" value={state.riderName} />}
          <Row label="Tickets validated" value={String(state.passengers)} />
          <Row label="Time" value={formatTime(state.verifiedAt)} mono />
        </dl>

        <button
          type="button"
          onClick={reset}
          className="mt-7 inline-flex h-14 w-full items-center justify-center rounded-full bg-ink text-base font-semibold text-cream"
        >
          Scan next ticket
        </button>
      </div>
    )
  }

  if (state.kind === 'rejected') {
    return (
      <div className="flex min-h-[calc(100dvh-4rem)] flex-col bg-danger-soft/60 px-5 pb-8 pt-10 text-center">
        <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-danger">
          <Icon name="close" size={36} strokeWidth={2.5} className="text-white" />
        </span>
        <p className="mt-6 text-micro text-danger-ink">DO NOT BOARD</p>
        <h1 className="mt-1 text-display leading-[1.05] text-ink">Ticket rejected</h1>
        <p className="mt-2 text-body text-ink/75">{state.reason}. Ask the rider for a new ticket.</p>

        <dl className="mt-7 divide-y divide-line overflow-hidden rounded-card border border-danger/25 bg-surface text-left">
          <Row label="Pass" value={state.passRef} mono />
          <Row label="Reason" value={state.reason} />
          {state.previousScan && <Row label="Previous scan" value={state.previousScan} mono />}
        </dl>

        <button
          type="button"
          onClick={reset}
          className="mt-7 inline-flex h-14 w-full items-center justify-center rounded-full bg-ink text-base font-semibold text-cream"
        >
          Scan another ticket
        </button>
        <a
          href="mailto:support@shuttlr.ng?subject=Ticket%20verification%20issue"
          className="mt-2 inline-flex h-11 w-full items-center justify-center rounded-full text-[14px] font-semibold text-muted underline decoration-line-strong underline-offset-4"
        >
          Get help with this ticket
        </a>
      </div>
    )
  }

  /* ---------- scanning view ---------- */
  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col bg-ink text-cream">
      {/* header */}
      <div className="flex items-center justify-between px-5 pt-[max(env(safe-area-inset-top),0.75rem)]">
        <button type="button" onClick={() => navigate(-1)} aria-label="Go back" className="grid h-11 w-11 place-items-center rounded-full bg-white/5">
          <Icon name="back" size={22} />
        </button>
        <div className="text-center">
          <p className="text-micro text-cream/50">BOARDING</p>
          <p className="text-[13px] font-semibold text-cream/80">Shuttlr / Driver</p>
        </div>
        <div className="h-11 w-11" />
      </div>

      <h1 className="px-5 pt-5 text-h1 text-cream">Scan a ticket</h1>
      <p className="px-5 text-caption text-cream/55">Align the rider&apos;s QR inside the frame.</p>

      {/* viewfinder */}
      <div className="relative mx-5 mt-5 flex-1 overflow-hidden rounded-3xl border border-white/10 bg-black/60">
        <video
          ref={videoRef}
          playsInline
          muted
          className={cn('absolute inset-0 h-full w-full object-cover transition-opacity duration-500', cameraState === 'on' ? 'opacity-90' : 'opacity-0')}
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* finder chrome */}
        <div className="pointer-events-none absolute inset-0">
          <Corner className="left-6 top-6 border-l-[3px] border-t-[3px]" />
          <Corner className="right-6 top-6 border-r-[3px] border-t-[3px]" />
          <Corner className="bottom-16 left-6 border-b-[3px] border-l-[3px]" />
          <Corner className="bottom-16 right-6 border-b-[3px] border-r-[3px]" />
          {/* animated scan line */}
          {cameraState === 'on' && (
            <div className="absolute inset-x-8 h-0.5 animate-scanline bg-gradient-to-r from-transparent via-brand to-transparent shadow-[0_0_18px_rgba(247,181,0,0.75)]" />
          )}
          <div className="absolute inset-x-0 bottom-4 flex justify-center">
            <span className="rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-cream/80 backdrop-blur-sm">
              {cameraState === 'on'
                ? 'Camera live'
                : cameraState === 'denied'
                  ? 'Camera blocked — use preview below or allow camera access'
                  : cameraState === 'unsupported'
                    ? 'No camera on this device — use preview below'
                    : 'Demo camera preview'}
            </span>
          </div>
        </div>

        {/* verifying overlay */}
        {state.kind === 'verifying' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/70 backdrop-blur-sm">
            <Spinner size={34} className="text-brand" />
            <p className="text-[13px] font-semibold text-cream/85">Verifying ticket…</p>
          </div>
        )}
      </div>

      {/* offline queue chip */}
      <button
        type="button"
        onClick={() => navigate('/driver/offline')}
        className="mx-5 mt-4 flex h-12 items-center justify-between rounded-2xl border border-white/12 bg-white/5 px-4 text-left"
      >
        <span className="text-[13px] font-semibold text-cream/80">Offline queue</span>
        <span className="inline-flex items-center gap-2 text-[12px] font-bold text-brand">
          {queue} waiting <Icon name="forward" size={14} />
        </span>
      </button>

      {/* demo previews — honest labels, demo data only (mock mode only) */}
      {!IS_SUPABASE && (
      <div className="px-5 pb-6 pt-3">
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={() => void preview(true)}
            className="h-12 flex-1 rounded-full bg-brand text-[14px] font-bold text-ink transition-transform active:scale-[0.98]"
          >
            Preview accepted
          </button>
          <button
            type="button"
            onClick={() => void preview(false)}
            className="h-12 flex-1 rounded-full border border-white/20 bg-white/5 text-[14px] font-bold text-cream transition-colors active:bg-white/10"
          >
            Preview rejected
          </button>
        </div>
        <p className="mt-2 text-center text-[10px] uppercase tracking-[0.14em] text-cream/35">
          Preview buttons verify synthetic demo tickets
        </p>
      </div>
      )}
    </div>
  )
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <dt className="text-caption">{label}</dt>
      <dd className={cn('text-[14px] font-bold', mono && 'tabular-nums')}>{value}</dd>
    </div>
  )
}

function Corner({ className }: { className?: string }) {
  return <span className={cn('absolute h-10 w-10 rounded-sm border-brand', className)} />
}

export default Scan
