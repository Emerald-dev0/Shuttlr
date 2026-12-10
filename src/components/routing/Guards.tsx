import { useEffect, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useSession } from '@/state/session'
import { LoadingScreen } from '@/components/ui/Spinner'
import type { Role } from '@/types'
import { runSync } from '@/services/sync'
import { useWallet } from '@/state/wallet'

/** Boots the session once per app lifetime. */
export function SessionBoot() {
  const boot = useSession((s) => s.boot)
  useEffect(() => {
    void boot()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

/** Syncs queued offline work on boot + whenever connectivity returns. */
export function SyncBoot() {
  const profile = useSession((s) => s.profile)
  const warmOfflineCache = useWallet((s) => s.warmOfflineCache)

  useEffect(() => {
    const driverId = profile?.role === 'driver' ? profile.id : undefined
    void runSync(driverId)
    if (profile?.role === 'rider') void warmOfflineCache(profile.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, profile?.role])

  useEffect(() => {
    const handler = () => {
      const p = useSession.getState().profile
      void runSync(p?.role === 'driver' ? p.id : undefined)
    }
    window.addEventListener('shuttlr:run-sync', handler)
    window.addEventListener('online', handler)
    return () => {
      window.removeEventListener('shuttlr:run-sync', handler)
      window.removeEventListener('online', handler)
    }
  }, [])

  return null
}

const HOME_BY_ROLE: Record<Role, string> = {
  rider: '/app',
  driver: '/driver',
  admin: '/admin',
}

export function homeForRole(role: Role): string {
  return HOME_BY_ROLE[role]
}

/** Gate a subtree behind an authenticated session with a specific role. */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const location = useLocation()
  const { profile, booting } = useSession()

  if (booting) return <LoadingScreen label="Restoring your session…" />
  if (!profile) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  if (profile.role !== role) {
    // signed in as someone else — send them to their own surface
    return <Navigate to={HOME_BY_ROLE[profile.role]} replace />
  }
  return <>{children}</>
}
