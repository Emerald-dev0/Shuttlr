import { Suspense, lazy, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { LoadingScreen } from '@/components/ui/Spinner'
import { RequireRole, SessionBoot, SyncBoot } from '@/components/routing/Guards'

const Splash = lazy(() => import('@/features/welcome/Splash'))
const Onboarding = lazy(() => import('@/features/onboarding/Onboarding'))
const Signup = lazy(() => import('@/features/auth/Signup'))
const Login = lazy(() => import('@/features/auth/Login'))
const VerifyPhone = lazy(() => import('@/features/auth/VerifyPhone'))
const ProfileSetup = lazy(() => import('@/features/auth/ProfileSetup'))
const WelcomeAboard = lazy(() => import('@/features/auth/WelcomeAboard'))
const ForgotPassword = lazy(() => import('@/features/auth/ForgotPassword'))
const AccountFrozen = lazy(() =>
  import('@/features/rider/support/AccountSafety').then((m) => ({ default: m.AccountFrozen })),
)
const RiderApp = lazy(() => import('@/features/rider/RiderApp'))
const RegisterDriver = lazy(() => import('@/features/driver/RegisterDriver'))
const PendingVerification = lazy(() => import('@/features/driver/PendingVerification'))
const DriverApp = lazy(() => import('@/features/driver/DriverApp'))
const AdminApp = lazy(() => import('@/features/admin/AdminApp'))

/** Deep links from notification taps land here. */
function NotificationDeepLinks() {
  const navigate = useNavigate()
  useEffect(() => {
    const handler = (event: Event) => {
      const url = (event as CustomEvent<string>).detail
      if (typeof url === 'string') navigate(url)
    }
    window.addEventListener('shuttlr:notification-click', handler)
    return () => window.removeEventListener('shuttlr:notification-click', handler)
  }, [navigate])
  return null
}

export function App() {
  return (
    <BrowserRouter>
      <SessionBoot />
      <SyncBoot />
      <NotificationDeepLinks />
      <Suspense fallback={<LoadingScreen label="Loading Shuttlr…" />}>
        <Routes>
          <Route path="/" element={<Splash />} />
          <Route path="/onboarding" element={<Onboarding />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/account-frozen" element={<AccountFrozen />} />
          <Route
            path="/verify-phone"
            element={
              <RequireRole role="rider">
                <VerifyPhone />
              </RequireRole>
            }
          />
          <Route
            path="/profile-setup"
            element={
              <RequireRole role="rider">
                <ProfileSetup />
              </RequireRole>
            }
          />
          <Route
            path="/welcome-aboard"
            element={
              <RequireRole role="rider">
                <WelcomeAboard />
              </RequireRole>
            }
          />
          {/* Rider app */}
          <Route
            path="/app/*"
            element={
              <RequireRole role="rider">
                <RiderApp />
              </RequireRole>
            }
          />
          {/* Driver application — public */}
          <Route path="/driver/register" element={<RegisterDriver />} />
          <Route path="/driver/pending" element={<PendingVerification />} />
          {/* Driver app */}
          <Route
            path="/driver/*"
            element={
              <RequireRole role="driver">
                <DriverApp />
              </RequireRole>
            }
          />
          {/* Admin console */}
          <Route
            path="/admin/*"
            element={
              <RequireRole role="admin">
                <AdminApp />
              </RequireRole>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
