import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/components/ui/Icon'
import { Sheet } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'

/* ---------------------------------------------------------------- */
/* Detection                                                         */
/* ---------------------------------------------------------------- */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
const promptListeners = new Set<() => void>()

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault() // we decide when to ask, not the browser
  deferredPrompt = event as BeforeInstallPromptEvent
  for (const listener of promptListeners) listener()
})

window.addEventListener('appinstalled', () => {
  deferredPrompt = null
  for (const listener of promptListeners) listener()
})

export type InstallPlatform = 'ios' | 'android' | 'desktop' | 'unsupported'

export function getPlatform(): InstallPlatform {
  if (typeof navigator === 'undefined') return 'unsupported'
  const ua = navigator.userAgent || ''
  const isIos = /iphone|ipad|ipod/i.test(ua)
  const isAndroid = /android/i.test(ua)
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (isStandalone) return 'unsupported'
  if (isIos) return 'ios'
  if (isAndroid) return 'android'
  if (deferredPrompt || 'onappinstalled' in window) return 'desktop'
  return 'unsupported'
}

const DISMISS_KEY = 'shuttlr:install-dismissed-at'
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000

export function wasRecentlyDismissed(): boolean {
  const ts = Number(localStorage.getItem(DISMISS_KEY) || 0)
  return Date.now() - ts < DISMISS_COOLDOWN_MS
}

export function markInstallDismissed(): void {
  localStorage.setItem(DISMISS_KEY, String(Date.now()))
}

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** True when the browser supports a native install prompt (Android/Chrome/Edge). */
export function useNativeInstallAvailable(): boolean {
  const [available, setAvailable] = useState(Boolean(deferredPrompt))
  useEffect(() => {
    const listener = () => setAvailable(Boolean(deferredPrompt))
    promptListeners.add(listener)
    listener()
    return () => {
      promptListeners.delete(listener)
    }
  }, [])
  return available
}

export function useIsInstalled(): boolean {
  const [installed, setIsInstalled] = useState(isStandalone())
  useEffect(() => {
    const onChange = () => setIsInstalled(isStandalone())
    const mql = window.matchMedia('(display-mode: standalone)')
    mql.addEventListener('change', onChange)
    window.addEventListener('appinstalled', onChange)
    return () => {
      mql.removeEventListener('change', onChange)
      window.removeEventListener('appinstalled', onChange)
    }
  }, [])
  return installed
}

/**
 * Fire the native prompt exactly once. Never called on page load —
 * only from an explicit user action.
 */
export function useInstallPrompt() {
  const platform = getPlatform()
  const nativeAvailable = useNativeInstallAvailable()
  const installed = useIsInstalled()
  const [busy, setBusy] = useState(false)

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable'
    setBusy(true)
    try {
      await deferredPrompt.prompt()
      const choice = await deferredPrompt.userChoice
      if (choice.outcome === 'accepted') deferredPrompt = null
      return choice.outcome
    } finally {
      setBusy(false)
      for (const listener of promptListeners) listener()
    }
  }, [])

  return { platform, nativeAvailable, installed, busy, promptInstall }
}

/* ---------------------------------------------------------------- */
/* UI: banner + iOS instructions sheet                                */
/* ------------------------------------------------------------------ */

const IOS_STEPS: { icon: Parameters<typeof Icon>[0]['name']; text: ReactNode }[] = [
  { icon: 'share', text: 'Tap the Share button in Safari' },
  { icon: 'layers', text: 'Choose “Add to Home Screen”' },
  { icon: 'check', text: 'Tap Add — Shuttlr appears on your home screen' },
]

export function InstallSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Install Shuttlr">
      <p className="text-caption">
        Shuttlr is a Progressive Web App — install it once and it opens like a native app, with
        offline tickets and push notifications.
      </p>
      <ol className="mt-4 space-y-3">
        {IOS_STEPS.map((step, i) => (
          <li key={i} className="flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand text-[13px] font-bold tnum">
              {i + 1}
            </span>
            <span className="flex-1 pt-1 text-[15px] leading-snug">{step.text}</span>
            <Icon name={step.icon} size={18} className="mt-1.5 shrink-0 text-muted" />
          </li>
        ))}
      </ol>
      <Button variant="soft" fullWidth size="md" className="mt-5" onClick={onClose}>
        Got it
      </Button>
    </Sheet>
  )
}

export interface InstallBannerProps {
  className?: string
  /** Render context — banner hides itself once installed or dismissed. */
  autoHideAfterInstall?: boolean
}

/**
 * Contextual install experience: never on first paint, never blocking,
 * dismissible with a long cooldown. Uses the native prompt where
 * available and shows Add-to-Home-Screen guidance on iOS.
 */
export function InstallBanner({ className }: InstallBannerProps) {
  const { platform, nativeAvailable, installed, busy, promptInstall } = useInstallPrompt()
  const [iosSheet, setIosSheet] = useState(false)
  const [visible, setVisible] = useState(false)
  const [hidden, setHidden] = useState(wasRecentlyDismissed())

  useEffect(() => {
    if (installed || hidden) {
      setVisible(false)
      return
    }
    if (platform === 'unsupported') return
    // Give the user a moment with the app before mentioning installation.
    const timer = window.setTimeout(() => setVisible(true), 4500)
    return () => window.clearTimeout(timer)
  }, [installed, hidden, platform])

  if (!visible || hidden) return null

  const dismiss = () => {
    markInstallDismissed()
    setHidden(true)
  }

  const handleAction = async () => {
    if (platform === 'ios') {
      setIosSheet(true)
      return
    }
    if (nativeAvailable) {
      const outcome = await promptInstall()
      if (outcome === 'accepted') {
        setVisible(false)
        return
      }
      if (outcome === 'unavailable') setIosSheet(true)
      return
    }
    setIosSheet(true)
  }

  return (
    <>
      <div
        className={cn(
          'flex items-start gap-3 rounded-card border border-brand-line bg-brand-soft p-3.5 shadow-card animate-slide-up',
          className,
        )}
        role="status"
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand" aria-hidden>
          <Icon name="download" size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-label">Install Shuttlr</p>
          <p className="mt-0.5 text-caption">
            One tap from your home screen — offline tickets, faster launch, ride updates.
          </p>
          <div className="mt-2.5 flex gap-2">
            <Button size="sm" variant="primary" loading={busy} onClick={handleAction}>
              {platform === 'ios' ? 'How to install' : 'Install'}
            </Button>
            <Button size="sm" variant="ghost" onClick={dismiss}>
              Not now
            </Button>
          </div>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss install suggestion"
          className="-mr-1 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:bg-black/5"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <InstallSheet open={iosSheet} onClose={() => setIosSheet(false)} />
    </>
  )
}
