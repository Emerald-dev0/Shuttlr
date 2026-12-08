import { useEffect } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { AppBar, BottomNav, type NavItem } from '@/components/ui/Nav'
import { Icon } from '@/components/ui/Icon'
import { UpdateBanner } from '@/pwa/useAppUpdate'
import { useConnectivity } from '@/lib/connectivity'
import { cn } from '@/lib/cn'

const NAV_ITEMS: NavItem[] = [
  { key: 'home', label: 'Home', icon: 'home', to: '/app' },
  { key: 'wallet', label: 'Wallet', icon: 'wallet', to: '/app/wallet' },
  { key: 'ride', label: 'Ride', icon: 'busFront', to: '/app/ride' },
  { key: 'activity', label: 'Activity', icon: 'history', to: '/app/activity' },
  { key: 'help', label: 'Help', icon: 'help', to: '/app/support' },
]

function activeKeyFor(pathname: string): string {
  if (pathname.startsWith('/app/wallet')) return 'wallet'
  if (pathname.startsWith('/app/ride')) return 'ride'
  if (pathname.startsWith('/app/activity')) return 'activity'
  if (pathname.startsWith('/app/support')) return 'help'
  return 'home'
}

/** Shared chrome for the rider surface: connectivity ribbon, nav, safe areas. */
export function RiderShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const connectivity = useConnectivity()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  const activeKey = activeKeyFor(location.pathname)

  return (
    <div className="min-h-[100dvh] bg-cream text-ink md:bg-[#efece4]">
      {/* app column — mobile-first, centred on larger screens */}
      <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-[560px] flex-col bg-cream md:border-x md:border-line md:shadow-card">
        {/* offline ribbon — subtle, never blocks, always truthful */}
        {connectivity !== 'online' && (
          <div
            role="status"
            className={cn(
              'flex items-center justify-center gap-2 px-4 py-1.5 text-[12px] font-semibold',
              connectivity === 'offline' ? 'bg-ink text-cream' : 'bg-apricot-soft text-apricot-ink',
            )}
          >
            <Icon name={connectivity === 'offline' ? 'wifiOff' : 'wifiError'} size={13} />
            {connectivity === 'offline'
              ? "You're offline — showing saved data. Tickets still board."
              : 'Connection is unstable — retrying…'}
          </div>
        )}

        <UpdateBanner className="px-4 pt-3" />

        <main className="flex-1 pb-safe-nav">
          <Outlet />
        </main>

        <BottomNav
          items={NAV_ITEMS}
          activeKey={activeKey}
          onNavigate={(item) => navigate(item.to)}
        />
      </div>
    </div>
  )
}

/** Simple back-affordance bar for rider sub-screens. */
export function RiderBar({
  title,
  subtitle,
  right,
}: {
  title: string
  subtitle?: string
  right?: React.ReactNode
}) {
  return (
    <AppBar
      title={title}
      subtitle={subtitle}
      centerTitle
      right={right}
    />
  )
}
