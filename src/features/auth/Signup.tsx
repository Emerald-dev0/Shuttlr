import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthLayout, AuthFooterLink, InlineError } from './AuthLayout'
import { Field, TextInput, PasswordInput } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { useSession } from '@/state/session'
import {
  validateEmail,
  validateName,
  validatePassword,
  validatePhone,
} from '@/lib/validation'
import { ApiError } from '@/server/shared'

const freshErrors = { fullName: null, email: null, phone: null, password: null } as Record<
  'fullName' | 'email' | 'phone' | 'password',
  string | null
>

export function Signup() {
  const navigate = useNavigate()
  const signUp = useSession((s) => s.signUp)

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState(freshErrors)
  const [serverError, setServerError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState<Record<string, boolean>>({})

  const liveErrors = useMemo(
    () => ({
      fullName: touched.fullName ? validateName(fullName) : null,
      email: touched.email ? validateEmail(email) : null,
      phone: touched.phone ? validatePhone(phone) : null,
      password: touched.password ? validatePassword(password) : null,
    }),
    [fullName, email, phone, password, touched],
  )

  const validateAll = () => {
    const next = {
      fullName: validateName(fullName),
      email: validateEmail(email),
      phone: validatePhone(phone),
      password: validatePassword(password),
    }
    setErrors(next)
    return Object.values(next).every((e) => !e)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setServerError(null)
    setTouched({ fullName: true, email: true, phone: true, password: true })
    if (!validateAll()) return
    setBusy(true)
    try {
      const rider = await signUp({
        fullName: fullName.trim(),
        username: email.trim().split('@')[0].replace(/[^a-z0-9_]/gi, '').toLowerCase().slice(0, 20) || 'rider',
        email: email.trim(),
        phone: phone.trim(),
        password,
      })
      // account + session exist now; verification step confirms the phone
      navigate('/verify-phone', {
        state: { phone: rider.phone, fullName: rider.fullName },
        replace: true,
      })
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : 'Could not create your account. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      micro="Shuttlr · Create account"
      title="Create your account."
      subtitle="One account for shuttle rides, your wallet and offline tickets."
      footer={<AuthFooterLink prompt="Already have an account?" action="Log in" to="/login" />}
    >
      <form onSubmit={handleSubmit} className="flex h-full flex-col gap-4" noValidate>
        {serverError && <InlineError>{serverError}</InlineError>}

        <Field
          label="Full name"
          htmlFor="signup-name"
          error={errors.fullName ?? liveErrors.fullName}
        >
          <TextInput
            id="signup-name"
            autoComplete="name"
            placeholder="Adaeze Okafor"
            icon="user"
            value={fullName}
            error={Boolean(errors.fullName ?? liveErrors.fullName)}
            onBlur={() => setTouched((t) => ({ ...t, fullName: true }))}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
        </Field>

        <Field label="Email address" htmlFor="signup-email" error={errors.email ?? liveErrors.email}>
          <TextInput
            id="signup-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            icon="message"
            value={email}
            error={Boolean(errors.email ?? liveErrors.email)}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </Field>

        <Field
          label="Phone number"
          htmlFor="signup-phone"
          error={errors.phone ?? liveErrors.phone}
          hint="We send ride receipts and recovery codes here."
        >
          <TextInput
            id="signup-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0801 234 5678"
            icon="bellPlain"
            value={phone}
            error={Boolean(errors.phone ?? liveErrors.phone)}
            onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
        </Field>

        <Field
          label="Password"
          htmlFor="signup-password"
          error={errors.password ?? liveErrors.password}
          hint="At least 8 characters, with a letter and a number."
        >
          <PasswordInput
            id="signup-password"
            autoComplete="new-password"
            placeholder="Create a password"
            icon="lock"
            value={password}
            error={Boolean(errors.password ?? liveErrors.password)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>

        <div className="mt-auto pt-2">
          <Button type="submit" variant="primary" fullWidth loading={busy}>
            Create account
          </Button>
          <p className="mt-3 text-center text-[12px] leading-relaxed text-faint">
            By continuing you agree to the campus transport terms and our privacy notice.
          </p>
        </div>
      </form>
    </AuthLayout>
  )
}

export default Signup
