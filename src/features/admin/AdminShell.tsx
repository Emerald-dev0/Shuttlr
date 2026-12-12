import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useSession } from '@/state/session'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Mark } from '@/components/brand/Logo'
import { cn } from '@/lib/cn'
import type { AdminProfile } from '@/types'

interface NavEntry {
  to: string
  label: string
  icon: IconName
  end?: boolean
  badgeKey?: 'approvals' | 'flagged'
}

const SECTIONS: { label: string; entries: NavEntry[] }[] = [
  {
    label: 'Monitor',
    entries: [
      { to: '/admin', label: 'Overview', icon: 'dashboard', end: true },
      { to: '/admin/revenue', label: 'Revenue analytics', icon: 'chartLine' },
      { to: '/admin/demand', label: 'Demand analytics', icon: 'chartBar' },
    ],
  },
  {
    label: 'Manage',
    entries: [
      { to: '/admin/routes', label: 'Route management', icon: 'route' },
      { to: '/admin/fares', label: 'Fare management', icon: 'tag' },
      { to: '/admin/drivers', label: 'Driver management', icon: 'users' },
      { to: '/admin/approvals', label: 'Driver approval', icon: 'userCheck', badgeKey: 'approvals' },
      { to: '/admin/buses', label: 'Bus assignments', icon: 'busFront' },
    ],
  },
  {
    label: 'Review',
    entries: [
      { to: '/admin/rides', label: 'Ride records', icon: 'clipboard' },
      { to: '/admin/flagged', label: 'Flagged tickets', icon: 'flag', badgeKey: 'flagged' },
    ],
  },
]

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

/**
 * Operations console — desktop-first admin surface.
 * Sidebar on lg+, slide-over navigation on smaller screens.
 */
export function AdminShell({ badges }: { badges: { approvals: number; flagged: number } }) {
  const location = useLocation()
  const navigate = useNavigate()
  const profile = useSession((s) => s.profile)
  const admin = profile?.role === 'admin' ? (profile as AdminProfile) : null
  const logOut = useSession((s) => s.logOut)
  const [drawerOpen, setDrawerOpen] = useState(false)

  useEffect(() => {
    setDrawerOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const sidebar = (
    <aside className="flex h-full w-[264px] shrink-0 flex-col bg-ink text-cream">
      {/* brand */}
      <div className="px-5 pb-4 pt-5">
        <div className="flex items-center gap-2.5">
          <Mark size={34} mono />
          <div className="leading-tight">
            <p className="text-[19px] font-extrabold tracking-tight">Shuttlr</p>
            <p className="text-[9px] font-semibold uppercase tracking-[0.22em] text-cream/45">
              Campus operations
            </p>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-full border border-white/10 bg-white/5 py-1 pl-2 pr-3">
          <span className="h-1.5 w-1.5 rounded-full bg-brand" />
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-cream/70">
            {IS_SUPABASE ? 'Live data · Transport team' : 'Sample data · Transport team'}
          </span>
        </div>
      </div>

      {/* nav */}
      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Admin sections">
        {SECTIONS.map((section) => (
          <div key={section.label} className="mt-4 first:mt-1">
            <p className="px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-cream/35">
              {section.label}
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {section.entries.map((entry) => {
                const badge = entry.badgeKey ? badges[entry.badgeKey] : 0
                return (
                  <li key={entry.to}>
                    <NavLink
                      to={entry.to}
                      end={entry.end}
                      className={({ isActive }) =>
                        cn(
                          'group flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-semibold transition-colors',
                          isActive ? 'bg-brand text-ink' : 'text-cream/75 hover:bg-white/5 hover:text-cream',
                        )
                      }
                    >
                      <Icon name={entry.icon} size={17} className="shrink-0 opacity-90" />
                      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                      {badge > 0 && (
                        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
                          {badge > 9 ? '9+' : badge}
                        </span>
                      )}
                    </NavLink>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* footer */}
      <div className="border-t border-white/10 px-5 py-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-cream/40">Today</p>
        <p className="mt-0.5 text-[13px] font-semibold text-cream/85">
          {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
        </p>
        <p className="text-[11px] text-cream/45">OAU · Ile-Ife, NG</p>
        <button
          type="button"
          onClick={() => {
            void logOut().then(() => navigate('/login'))
          }}
          className="mt-3 flex items-center gap-2 text-[12px] font-semibold text-cream/55 transition-colors hover:text-cream"
        >
          <Icon name="logout" size={14} /> Sign out{admin?.fullName ? ` — ${admin.fullName}` : ''}
        </button>
      </div>
    </aside>
  )

  return (
    <div className="flex min-h-[100dvh] bg-[#f4f1e8] text-ink">
      {/* desktop sidebar */}
      <div className="sticky top-0 hidden h-[100dvh] lg:block">{sidebar}</div>

      {/* mobile top bar */}
      <div className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 border-b border-line bg-cream/95 px-4 backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open admin navigation"
          className="grid h-10 w-10 place-items-center rounded-lg"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
            <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        <p className="text-[15px] font-extrabold tracking-tight">Shuttlr <span className="font-semibold text-muted">/ Campus operations</span></p>
        <span className="ml-auto rounded-full border border-line bg-surface px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-muted">
          {IS_SUPABASE ? 'Live' : 'Sample data'}
        </span>
      </div>

      {/* drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-ink/60 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 animate-slide-up">{sidebar}</div>
        </div>
      )}

      <main className="min-w-0 flex-1 pt-14 lg:pt-0">
        <Outlet />
      </main>
    </div>
  )
}

export default AdminShell
