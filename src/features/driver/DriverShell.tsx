import { useEffect } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { AppBar, BottomNav, type NavItem } from '@/components/ui/Nav'
import { Icon } from '@/components/ui/Icon'
import { UpdateBanner } from '@/pwa/useAppUpdate'
import { useConnectivity } from '@/lib/connectivity'
import { cn } from '@/lib/cn'

const NAV_ITEMS: NavItem[] = [
  { key: 'home', label: 'Home', icon: 'home', to: '/driver' },
  { key: 'trips', label: 'Trips', icon: 'busFront', to: '/driver/trips' },
  { key: 'scan', label: 'Scan', icon: 'scan', to: '/driver/scan' },
  { key: 'history', label: 'History', icon: 'history', to: '/driver/history' },
]

function activeKeyFor(pathname: string): string {
  if (pathname.startsWith('/driver/scan')) return 'scan'
  if (pathname.startsWith('/driver/trips') || pathname.startsWith('/driver/earnings')) return 'trips'
  if (pathname.startsWith('/driver/history')) return 'history'
  return 'home'
}

/** Driver surface chrome — connectivity ribbon, nav, safe areas. */
export function DriverShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const connectivity = useConnectivity()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  const activeKey = activeKeyFor(location.pathname)

  return (
    <div className="min-h-[100dvh] bg-cream text-ink md:bg-[#efece4]">
      <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-[560px] flex-col bg-cream md:border-x md:border-line md:shadow-card">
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
              ? "You're offline — scans verify on-device and sync later."
              : 'Connection is unstable — retrying…'}
          </div>
        )}

        <UpdateBanner className="px-4 pt-3" />

        <main className="flex-1 pb-safe-nav">
          <Outlet />
        </main>

        <BottomNav items={NAV_ITEMS} activeKey={activeKey} onNavigate={(item) => navigate(item.to)} prominentKey="scan" />
      </div>
    </div>
  )
}

/** Back-affordance bar for driver sub-screens. */
export function DriverBar({
  title,
  subtitle,
  right,
}: {
  title: string
  subtitle?: string
  right?: React.ReactNode
}) {
  return <AppBar title={title} subtitle={subtitle} centerTitle right={right} />
}
