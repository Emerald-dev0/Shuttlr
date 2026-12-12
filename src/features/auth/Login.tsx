import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthLayout, AuthFooterLink, InlineError } from './AuthLayout'
import { Field, TextInput, PasswordInput } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { useSession } from '@/state/session'
import { validateEmail, validatePhone } from '@/lib/validation'
import { ApiError } from '@/server/shared'

const IS_SUPABASE = import.meta.env.VITE_API_MODE === 'supabase'

/** Quick-fill demo accounts — mock mode only (plan §9.6, §18 #8). */
const DEMO_ACCOUNTS = IS_SUPABASE
  ? []
  : [
      { label: 'Rider', identifier: 'adaeze@shuttle.campus', icon: 'user' as const },
      { label: 'Driver', identifier: '+2348035560490', icon: 'busFront' as const },
      { label: 'Admin', identifier: 'ops@shuttlr.ng', icon: 'dashboard' as const },
    ]

export function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from
  const signIn = useSession((s) => s.signIn)

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ identifier: string | null; password: string | null }>({
    identifier: null,
    password: null,
  })
  const [serverError, setServerError] = useState<string | null>(null)
  const [frozen, setFrozen] = useState(false)
  const [busy, setBusy] = useState(false)

  const identifierLooksValid = (value: string) => {
    const v = value.trim()
    return !validateEmail(v) || !validatePhone(v)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setServerError(null)
    setFrozen(false)
    const nextErrors = {
      identifier: identifierLooksValid(identifier) ? null : 'Enter the email or phone number for your account',
      password: password.length >= 8 ? null : 'Password must be at least 8 characters',
    }
    setErrors(nextErrors)
    if (nextErrors.identifier || nextErrors.password) return

    setBusy(true)
    try {
      const profile = await signIn(identifier.trim(), password)
      const destination =
        from ??
        (profile.role === 'driver' ? '/driver' : profile.role === 'admin' ? '/admin' : '/app')
      navigate(destination, { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'FROZEN') {
        setFrozen(true)
      } else {
        setServerError(err instanceof Error ? err.message : 'Could not log you in')
      }
    } finally {
      setBusy(false)
    }
  }

  const applyDemo = (demoIdentifier: string) => {
    if (IS_SUPABASE) return
    setIdentifier(demoIdentifier)
    setPassword('demo1234')
    setServerError(null)
    setErrors({ identifier: null, password: null })
  }

  return (
    <AuthLayout
      title="Welcome back."
      subtitle="Log in to pick up where you left off."
      footer={<AuthFooterLink prompt="New to Shuttlr?" action="Sign up" to="/signup" />}
    >
      <form onSubmit={handleSubmit} className="flex h-full flex-col gap-4" noValidate>
        {serverError && <InlineError>{serverError}</InlineError>}
        {frozen && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-apricot/40 bg-apricot-soft px-3.5 py-3 text-[14px] leading-snug text-apricot-ink"
          >
            <Icon name="shield" size={18} className="mt-0.5 shrink-0" />
            <span>
              This account is frozen. Sign-in, wallet and boarding are locked. Contact Shuttlr
              support to verify your identity and restore access, or{' '}
              <Link to="/account-frozen" className="font-bold underline underline-offset-2">
                view recovery details
              </Link>
              .
            </span>
          </div>
        )}

        <Field
          label="Email or phone number"
          htmlFor="login-identifier"
          error={errors.identifier}
          hint={
            IS_SUPABASE
              ? 'Riders & admins sign in with email · Drivers sign in with phone number'
              : 'Riders & admins use email · Drivers use phone number'
          }
        >
          <TextInput
            id="login-identifier"
            type="text"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            placeholder="you@example.com"
            icon="user"
            value={identifier}
            error={Boolean(errors.identifier)}
            onChange={(e) => setIdentifier(e.target.value)}
            required
          />
        </Field>

        <Field label="Password" htmlFor="login-password" error={errors.password}>
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            placeholder="Enter your password"
            icon="lock"
            value={password}
            error={Boolean(errors.password)}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>

        <div className="flex items-center justify-between">
          <label className="flex cursor-pointer items-center gap-2 text-caption text-muted">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#111111]"
              defaultChecked
              aria-label="Keep me signed in"
            />
            Keep me signed in
          </label>
          <Link
            to="/forgot-password"
            className="text-caption font-bold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
          >
            Forgot password?
          </Link>
        </div>

        <Button type="submit" variant="primary" fullWidth loading={busy}>
          Log in
        </Button>

        {/* Demo quick-fill — mock mode only (plan §9.6, §18 #8) */}
        {!IS_SUPABASE && (
        <details className="group rounded-lg border border-line bg-surface-dim open:shadow-card">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-[13px] font-semibold text-muted [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <Icon name="key" size={14} />
              Demo accounts
            </span>
            <Icon name="chevronDown" size={15} className="transition-transform group-open:rotate-180" />
          </summary>
          <div className="border-t border-line px-4 py-3">
            <p className="text-[12px] leading-snug text-faint">
              Tap to fill credentials — password is{' '}
              <kbd className="rounded bg-cream-deep px-1.5 py-0.5 font-mono font-bold text-ink">demo1234</kbd>
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.identifier}
                  type="button"
                  onClick={() => applyDemo(account.identifier)}
                  className="inline-flex h-9 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition-colors hover:border-ink"
                >
                  <Icon name={account.icon} size={14} />
                  {account.label}
                </button>
              ))}
            </div>
          </div>
        </details>
        )}

        <div className="mt-auto pt-1" />
      </form>
    </AuthLayout>
  )
}

export default Login
