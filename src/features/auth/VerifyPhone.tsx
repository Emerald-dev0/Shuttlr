import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AuthLayout, InlineError } from './AuthLayout'
import { Field, OtpInput } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { auth } from '@/server/client'
import { validateOtp } from '@/lib/validation'
import { cn } from '@/lib/cn'

const COOLDOWN_SECONDS = 60

export function VerifyPhone() {
  const navigate = useNavigate()
  const location = useLocation()
  const state = (location.state as { phone?: string; fullName?: string } | null) ?? null
  const phone = state?.phone

  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resending, setResending] = useState(false)
  const [cooldown, setCooldown] = useState(COOLDOWN_SECONDS)
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [sentAt, setSentAt] = useState(() => Date.now())

  // Request the (mock) code on mount — displays the demo hint so the
  // flow is honest about being simulated.
  useEffect(() => {
    let cancelled = false
    auth
      .requestOtp('phone', phone ?? '')
      .then((res) => {
        if (!cancelled) {
          setDemoCode(res.demoCode)
          setSentAt(Date.now())
          setCooldown(COOLDOWN_SECONDS)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Could not send verification code. Tap resend to try again.')
          setCooldown(0)
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [cooldown, sentAt])

  const masked = useMemo(() => {
    if (!phone) return 'your number'
    const digits = phone.replace(/\s/g, '')
    if (digits.length < 6) return digits
    return `${digits.slice(0, 5)} ••• ${digits.slice(-4)}`
  }, [phone])

  const handleResend = async () => {
    if (cooldown > 0 || resending) return
    setResending(true)
    setError(null)
    try {
      const res = await auth.requestOtp('phone', phone ?? '')
      setDemoCode(res.demoCode)
      setSentAt(Date.now())
      setCooldown(COOLDOWN_SECONDS)
      setCode('')
    } catch {
      setError('Could not resend the code. Check your connection.')
    } finally {
      setResending(false)
    }
  }

  const handleVerify = async (event?: React.FormEvent) => {
    event?.preventDefault()
    const validation = validateOtp(code)
    if (validation) {
      setError(validation)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const ok = await auth.verifyOtp('phone', phone ?? '', code)
      if (!ok) {
        setError('Incorrect code. Check the SMS and try again.')
        return
      }
      navigate('/profile-setup', { replace: true })
    } catch {
      setError('Could not verify right now. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      micro="Verify your phone · Step 1 of 2"
      title="Check your phone."
      subtitle={`We texted a 6-digit code to ${masked}. It expires in 5 minutes.`}
    >
      <form onSubmit={handleVerify} className="flex h-full flex-col gap-5" noValidate>
        {error && <InlineError>{error}</InlineError>}

        <Field label="Enter the 6-digit code" htmlFor="otp-0">
          <OtpInput
            value={code}
            onChange={(v) => {
              setCode(v)
              if (error) setError(null)
            }}
            autoFocus
            error={Boolean(error)}
          />
        </Field>

        {demoCode && (
          <p className="flex items-center gap-2 text-caption">
            <Icon name="info" size={14} className="text-faint" />
            Demo build — your code is{' '}
            <kbd className="rounded-md bg-cream-deep px-2 py-0.5 font-mono text-[13px] font-bold tracking-widest text-ink">
              {demoCode}
            </kbd>
          </p>
        )}

        <div className="flex items-center justify-between text-caption">
          <span>
            {cooldown > 0 ? (
              <>Resend available in <span className="tnum font-semibold text-ink">{String(Math.floor(cooldown / 60)).padStart(2, '0')}:{String(cooldown % 60).padStart(2, '0')}</span></>
            ) : (
              'You can request a new code now'
            )}
          </span>
          <button
            type="button"
            onClick={handleResend}
            disabled={cooldown > 0 || resending}
            className={cn(
              'font-bold underline underline-offset-4 decoration-line-strong transition-colors',
              cooldown > 0 || resending ? 'cursor-not-allowed text-faint' : 'text-ink hover:decoration-ink',
            )}
          >
            {resending ? 'Sending…' : 'Resend code'}
          </button>
        </div>

        <div className="mt-auto flex flex-col gap-2.5 pt-4">
          <Button type="submit" variant="primary" fullWidth loading={busy}>
            Verify number
          </Button>
          <button
            type="button"
            onClick={() => navigate('/signup', { replace: true })}
            className="text-center text-caption font-semibold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
          >
            Change phone number
          </button>
        </div>
      </form>
    </AuthLayout>
  )
}

export default VerifyPhone
