import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { useNotifications } from '@/state/notifications'
import { notifications as notificationsApi } from '@/server/notifications'
import { useInstallPrompt } from '@/pwa/useInstall'
import { getDb } from '@/lib/idb'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, useToast } from '@/components/ui/Overlay'
import { Icon } from '@/components/ui/Icon'
import { cn } from '@/lib/cn'
import type { NotificationPreferences } from '@/types'

const PREF_ROWS: { key: keyof NotificationPreferences; label: string; hint: string }[] = [
  { key: 'wallet', label: 'Wallet', hint: 'Top-ups confirmed, failed or pending' },
  { key: 'tickets', label: 'Tickets', hint: 'Issued, low balance, transfers received' },
  { key: 'rides', label: 'Rides', hint: 'Receipts and verification updates' },
  { key: 'account', label: 'Account & security', hint: 'Sign-ins, password changes, freezes' },
  { key: 'driver', label: 'Driver', hint: 'Approvals, assignments and system notices' },
  { key: 'system', label: 'Service', hint: 'Outages, maintenance and route changes' },
]

function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200',
        checked ? 'bg-ink' : 'bg-line-strong',
        disabled && 'cursor-not-allowed opacity-40',
      )}
    >
      <span
        className={cn(
          'absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all duration-200',
          checked ? 'left-6' : 'left-1',
        )}
      />
    </button>
  )
}

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'
const VAPID_PUBLIC_KEY =
  (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() ?? ''

type PushState =
  | 'unknown'
  | 'unsupported'
  | 'unavailable'
  | 'denied'
  | 'granted'
  | 'local'
  | 'prompting'

export function Settings() {
  const navigate = useNavigate()
  const location = useLocation()
  const { toast } = useToast()
  const profile = useSession((s) => s.profile)
  const logOut = useSession((s) => s.logOut)
  const rider = profile?.role === 'rider' ? profile : null
  const { prefs, savePrefs, loadPrefs } = useNotifications()
  const { platform, promptInstall } = useInstallPrompt()

  const [pushState, setPushState] = useState<PushState>('unknown')
  const [busyLogout, setBusyLogout] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)

  useEffect(() => {
    if (rider) void loadPrefs(rider.id)
    if (IS_SUPABASE && !VAPID_PUBLIC_KEY) setPushState('unavailable')
    else if (typeof Notification === 'undefined') setPushState('unsupported')
    else if (Notification.permission === 'granted') setPushState(IS_SUPABASE ? 'granted' : 'local')
    else if (Notification.permission === 'denied') setPushState('denied')
    else setPushState('unknown')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rider?.id])

  // scroll to #notifications when arriving from the notifications screen
  useEffect(() => {
    if (location.hash === '#notifications') {
      window.setTimeout(() => {
        document.getElementById('notifications')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 80)
    }
  }, [location.hash])

  const updatePref = (key: keyof NotificationPreferences, value: boolean) => {
    if (!rider) return
    void savePrefs(rider.id, { ...prefs, [key]: value })
  }

  const enablePush = async () => {
    if (!rider) return
    if (IS_SUPABASE && !VAPID_PUBLIC_KEY) {
      setPushState('unavailable')
      toast({
        tone: 'neutral',
        title: 'Push not available',
        description: 'Web push is not configured for this build. In-app alerts still work.',
      })
      return
    }
    if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
      setPushState('unsupported')
      return
    }
    setPushState('prompting')
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushState('denied')
        toast({
          tone: 'error',
          title: 'Notifications blocked',
          description: 'Enable notifications in your browser settings, then try again.',
        })
        return
      }
      const registration = await navigator.serviceWorker.ready
      if (VAPID_PUBLIC_KEY) {
        // Real web push — VAPID-based subscription sent to the backend.
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        })
        const { durable } = await notificationsApi.saveSubscription(
          rider.id,
          subscription.toJSON(),
        )
        if (durable) {
          setPushState('granted')
          toast({
            tone: 'success',
            title: 'Push enabled',
            description: 'You will receive ride and wallet alerts.',
          })
        } else {
          // Honest push (HANDOVER §1 #8, Plan §8.9 & §18 #9): never claim durable delivery when durable=false.
          setPushState('local')
          toast({
            tone: 'brand',
            title: 'Local delivery only',
            description:
              'Push server is not configured yet — alerts will appear in-app while Shuttlr is open.',
          })
        }
      } else {
        // Mock demo mode only — honest local delivery, no real push service.
        await notificationsApi.saveSubscription(rider.id, {
          demo: true,
          note: 'local-delivery',
          createdAt: Date.now(),
        })
        setPushState('local')
        toast({
          tone: 'brand',
          title: 'Demo notifications on',
          description: 'Delivered on this device while the demo runs — no push server behind it.',
        })
      }
      await updatePref('pushEnabled', true)
    } catch (err) {
      setPushState('unknown')
      toast({
        tone: 'error',
        title: 'Could not enable push',
        description: err instanceof Error ? err.message : 'Try again.',
      })
    }
  }

  const disablePush = async () => {
    if (!rider) return
    try {
      const registration = await navigator.serviceWorker.getRegistration()
      const existing = await registration?.pushManager.getSubscription()
      await existing?.unsubscribe().catch(() => undefined)
      await notificationsApi.removeSubscription(rider.id)
      await updatePref('pushEnabled', false)
      setPushState('unknown')
      toast({ tone: 'neutral', title: 'Push disabled' })
    } catch {
      /* keep state consistent anyway */
      await updatePref('pushEnabled', false)
    }
  }

  const handleInstall = async () => {
    if (platform === 'ios') {
      navigate('/app/settings#install')
      toast({
        tone: 'neutral',
        title: 'Install on iPhone',
        description: 'Tap Share in Safari, then “Add to Home Screen”.',
      })
      return
    }
    const outcome = await promptInstall()
    if (outcome === 'accepted') toast({ tone: 'success', title: 'Shuttlr installed' })
    else if (outcome === 'unavailable')
      toast({ tone: 'neutral', title: 'Install from your browser menu', description: 'Look for “Install app” in the browser menu.' })
  }

  const handleLogout = async () => {
    setBusyLogout(true)
    await logOut()
    navigate('/login', { replace: true })
  }

  const handleResetDemo = async () => {
    if (IS_SUPABASE) return
    setResetting(true)
    try {
      const { resetServerState } = await import('@/server/db')
      await resetServerState()
      const db = await getDb()
      await db.clear('tickets')
      await db.clear('transactions')
      await db.clear('routes')
      await db.clear('actions')
      await db.clear('scans')
      await db.clear('consumed')
      await db.clear('notifications')
      Object.keys(localStorage)
        .filter((k) => k.startsWith('shuttlr:'))
        .forEach((k) => localStorage.removeItem(k))
      window.location.assign('/')
    } finally {
      setResetting(false)
    }
  }

  return (
    <div>
      <RiderBar title="Settings" />

      <div className="space-y-7 px-5 pb-10 pt-2">
        {/* account summary */}
        <section className="flex items-center gap-3 rounded-card border border-line bg-surface p-4">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-ink text-lg font-bold text-cream">
            {rider?.fullName?.[0]?.toUpperCase() ?? 'S'}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] font-extrabold">{rider?.fullName}</p>
            <p className="text-caption">{rider?.handle} · {rider?.email}</p>
          </div>
          <Icon name="verified" size={22} className="shrink-0 text-success" aria-label="Verified rider" />
        </section>

        {/* notifications */}
        <section id="notifications" className="scroll-mt-20">
          <h2 className="text-micro text-faint">Notifications</h2>

          <div className="mt-2 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {PREF_ROWS.map((row) => (
              <div key={row.key} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold">{row.label}</p>
                  <p className="text-[12px] text-muted">{row.hint}</p>
                </div>
                <Toggle
                  label={row.label}
                  checked={Boolean(prefs[row.key])}
                  onChange={(value) => updatePref(row.key, value)}
                />
              </div>
            ))}
          </div>

          {/* push master switch */}
          <div className="mt-3 rounded-card border border-line bg-surface p-4">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-cream-deep">
                <Icon name="bell" size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-bold">Push notifications</p>
                <p className="text-[12px] text-muted">
                  {pushState === 'granted'
                    ? 'Enabled on this device'
                    : pushState === 'local'
                      ? 'Local delivery only (no push server configured)'
                      : pushState === 'unavailable'
                        ? 'Not available in this build'
                        : pushState === 'denied'
                          ? 'Blocked in browser settings'
                          : pushState === 'unsupported'
                            ? 'Not supported in this browser'
                            : 'Get alerts even when Shuttlr is closed'}
                </p>
              </div>
              {pushState === 'granted' || pushState === 'local' ? (
                <Button variant="soft" size="sm" onClick={disablePush}>Turn off</Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={enablePush}
                  disabled={
                    pushState === 'unsupported' ||
                    pushState === 'unavailable' ||
                    pushState === 'denied'
                  }
                  loading={pushState === 'prompting'}
                >
                  Enable
                </Button>
              )}
            </div>
            {pushState === 'denied' && (
              <p className="mt-2 text-[12px] leading-snug text-apricot-ink">
                To re-enable: open your browser settings → Site settings → Notifications → allow
                for this site, then reload.
              </p>
            )}
            {pushState === 'unavailable' && (
              <p className="mt-2 text-[11px] text-faint">
                Web push is not configured for this build. In-app notifications remain available.
              </p>
            )}
            {pushState !== 'granted' &&
              pushState !== 'local' &&
              pushState !== 'denied' &&
              pushState !== 'unavailable' && (
              <p className="mt-2 text-[11px] text-faint">
                {VAPID_PUBLIC_KEY
                  ? 'Subscribed via your browser push service when enabled.'
                  : 'Demo mode — delivered on this device; no push server is configured for this build.'}
              </p>
            )}
          </div>
        </section>

        {/* install */}
        <section id="install" className="scroll-mt-20">
          <h2 className="text-micro text-faint">App</h2>
          <button
            type="button"
            onClick={handleInstall}
            className="mt-2 flex w-full items-center gap-3 rounded-card border border-line bg-surface p-4 text-left transition-colors hover:border-line-strong"
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-soft">
              <Icon name="download" size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold">Install Shuttlr</span>
              <span className="text-[12px] text-muted">
                {platform === 'ios' ? 'Add to Home Screen via Safari share menu' : 'Launch faster, work offline'}
              </span>
            </span>
            <Icon name="forward" size={17} className="shrink-0 text-faint" />
          </button>
        </section>

        {/* account actions */}
        <section>
          <h2 className="text-micro text-faint">Account</h2>
          <div className="mt-2 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            <button
              type="button"
              onClick={() => navigate('/app/account-safety')}
              className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-dim"
            >
              <Icon name="shield" size={19} className="shrink-0 text-muted" />
              <span className="flex-1 text-[15px] font-semibold">Account safety</span>
              <Icon name="forward" size={16} className="shrink-0 text-faint" />
            </button>
            <button
              type="button"
              onClick={() => navigate('/app/support')}
              className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-dim"
            >
              <Icon name="help" size={19} className="shrink-0 text-muted" />
              <span className="flex-1 text-[15px] font-semibold">Help centre</span>
              <Icon name="forward" size={16} className="shrink-0 text-faint" />
            </button>
          </div>
          <Button variant="soft" fullWidth className="mt-3" loading={busyLogout} onClick={handleLogout} iconLeft={<Icon name="logout" size={17} />}>
            Log out
          </Button>
        </section>

        {/* danger zone — mock demo reset only (plan §9) */}
        {import.meta.env.VITE_API_MODE !== 'supabase' && (
        <section>
          <h2 className="text-micro text-faint">Demo data</h2>
          <div className="mt-2 rounded-card border border-danger/25 bg-danger-soft/50 p-4">
            <p className="text-[14px] font-bold text-danger-ink">Reset demo data</p>
            <p className="mt-1 text-[13px] leading-snug text-danger-ink/80">
              Restores the seeded demo (routes, fares, tickets, transactions). Anything you created
              is wiped.
            </p>
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="mt-3 h-10 rounded-full border border-danger/40 px-4 text-[13px] font-bold text-danger-ink transition-colors hover:bg-danger-soft"
            >
              Reset everything
            </button>
          </div>
        </section>
        )}

        <p className="text-center text-[11px] text-faint">Shuttlr 1.0.0 · OAU campus transport</p>
      </div>

      <ConfirmDialog
        open={resetOpen}
        title="Reset all demo data?"
        description="Seeded routes, tickets, transactions and notifications return to their original state. Your account and any changes are deleted from this device."
        confirmLabel="Reset everything"
        tone="danger"
        loading={resetting}
        onConfirm={handleResetDemo}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  )
}

function urlBase64ToUint8Array(base64String: string): BufferSource {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray.buffer
}

export default Settings
