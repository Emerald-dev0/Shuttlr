import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthLayout, InlineError } from './AuthLayout'
import { Field, TextInput, PasswordInput, OtpInput } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { auth } from '@/server/client'
import { validateEmail, validatePhone, validatePassword, validateOtp } from '@/lib/validation'

type Step = 'identify' | 'code' | 'password' | 'done'

/**
 * Lost-phone / forgotten-password recovery.
 * Identifier → OTP → new password. Never reveals whether the account exists.
 */
export function ForgotPassword() {
  const navigate = useNavigate()
  const [step, setStep] = useState<Step>('identify')
  const [identifier, setIdentifier] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const validIdentifier = () =>
    !validateEmail(identifier.trim()) || !validatePhone(identifier.trim())

  const channelFor = (value: string): 'email' | 'phone' =>
    value.trim().includes('@') ? 'email' : 'phone'

  const requestCode = async () => {
    if (!validIdentifier()) {
      setError('Enter the email or phone number for your account')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const trimmed = identifier.trim()
      const res = await auth.requestOtp(channelFor(trimmed), trimmed, 'reset')
      setDemoCode(res.demoCode)
      setStep('code')
    } catch {
      setError('Could not send a reset code. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    const validation = validateOtp(code)
    if (validation) {
      setError(validation)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const trimmed = identifier.trim()
      const ok = await auth.verifyOtp(channelFor(trimmed), trimmed, code, 'reset')
      if (!ok) {
        setError('Incorrect code. Try again.')
        return
      }
      setStep('password')
    } catch {
      setError('Could not verify the code.')
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    const passwordError = validatePassword(newPassword)
    if (passwordError) {
      setError(passwordError)
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await auth.resetPassword({ identifier: identifier.trim(), newPassword })
      setStep('done')
    } catch {
      setError('Could not reset your password. Try again.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    setError(null)
  }, [step])

  if (step === 'done') {
    return (
      <AuthLayout
        showBack={false}
        title="Password updated."
        subtitle="You can log in with your new password now."
      >
        <div className="flex h-full flex-col items-center pt-4 text-center">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-success-soft">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-success">
              <Icon name="check" size={26} className="text-white" strokeWidth={3} />
            </span>
          </span>
          <p className="mt-6 max-w-[36ch] text-caption">
            If this was not you, freeze your account immediately from Account safety, or contact
            support with your receipt references.
          </p>
          <div className="mt-auto flex w-full flex-col gap-2.5 pb-2">
            <Button variant="primary" fullWidth onClick={() => navigate('/login', { replace: true })}>
              Back to log in
            </Button>
          </div>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="Recover your account."
      subtitle={
        step === 'identify'
          ? 'We will send a one-time code to your email or phone.'
          : step === 'code'
            ? 'Enter the 6-digit code we just sent.'
            : 'Choose a new password you have not used before.'
      }
    >
      <div className="flex h-full flex-col gap-4">
        {error && <InlineError>{error}</InlineError>}

        {step === 'identify' && (
          <>
            <Field label="Email or phone number" htmlFor="recover-identifier">
              <TextInput
                id="recover-identifier"
                inputMode="email"
                autoCapitalize="none"
                autoComplete="username"
                placeholder="you@example.com"
                icon="user"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                autoFocus
              />
            </Field>
            <div className="mt-auto">
              <Button type="button" variant="primary" fullWidth loading={busy} onClick={requestCode}>
                Send reset code
              </Button>
            </div>
          </>
        )}

        {step === 'code' && (
          <>
            <Field label="6-digit code" htmlFor="recover-code">
              <OtpInput value={code} onChange={setCode} autoFocus />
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
            <div className="mt-auto flex flex-col gap-2.5">
              <Button type="button" variant="primary" fullWidth loading={busy} onClick={verify}>
                Verify code
              </Button>
              <button
                type="button"
                className="text-center text-caption font-semibold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
                onClick={() => setStep('identify')}
              >
                Use a different email or phone
              </button>
            </div>
          </>
        )}

        {step === 'password' && (
          <>
            <Field label="New password" htmlFor="recover-password" hint="At least 8 characters, with a letter and a number.">
              <PasswordInput
                id="recover-password"
                autoComplete="new-password"
                placeholder="Create a new password"
                icon="lock"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoFocus
              />
            </Field>
            <Field label="Confirm new password" htmlFor="recover-confirm">
              <PasswordInput
                id="recover-confirm"
                autoComplete="new-password"
                placeholder="Repeat the new password"
                icon="lock"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </Field>
            <div className="mt-auto">
              <Button type="button" variant="primary" fullWidth loading={busy} onClick={save}>
                Reset password
              </Button>
            </div>
          </>
        )}
      </div>
    </AuthLayout>
  )
}

export default ForgotPassword
