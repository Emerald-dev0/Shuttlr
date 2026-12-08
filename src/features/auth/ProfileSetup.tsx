import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthLayout, InlineError } from './AuthLayout'
import { Field, TextInput } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { useSession } from '@/state/session'
import { validateName, validateUsername } from '@/lib/validation'
import { auth } from '@/server/client'
import { directory } from '@/server/catalog'
import { cn } from '@/lib/cn'

type Availability = 'idle' | 'checking' | 'available' | 'taken' | 'invalid'

export function ProfileSetup() {
  const navigate = useNavigate()
  const { profile, setProfile } = useSession()

  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [errors, setErrors] = useState<{ fullName: string | null; username: string | null }>({
    fullName: null,
    username: null,
  })
  const [availability, setAvailability] = useState<Availability>('idle')
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  useEffect(() => {
    if (!profile || profile.role !== 'rider') {
      navigate('/signup', { replace: true })
      return
    }
    setFullName(profile.fullName)
    setUsername(profile.username)
    setAvailability('available')
  }, [profile, navigate])

  // debounced availability check against the directory
  useEffect(() => {
    const value = username.trim().toLowerCase()
    if (!validateUsername(value) && profile && 'username' in profile && value === profile.username) {
      setAvailability('available')
      return
    }
    const invalid = validateUsername(value)
    if (invalid) {
      setAvailability(value ? 'invalid' : 'idle')
      return
    }
    setAvailability('checking')
    const timer = window.setTimeout(async () => {
      try {
        const result = await directory.checkUsername(value, profile?.role === 'rider' ? profile.id : undefined)
        setAvailability(result)
      } catch {
        setAvailability('available') // authoritative check happens again on submit
      }
    }, 400)
    return () => window.clearTimeout(timer)
  }, [username, profile])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setServerError(null)
    const nameError = validateName(fullName)
    const usernameError = validateUsername(username)
    setErrors({ fullName: nameError, username: usernameError })
    if (nameError || usernameError) return
    setBusy(true)
    try {
      if (profile?.role === 'rider') {
        const updated = await auth.completeProfile({
          userId: profile.id,
          fullName: fullName.trim(),
          username: username.trim().toLowerCase(),
        })
        setProfile(updated)
      }
      navigate('/welcome-aboard', { replace: true })
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Could not save your profile')
    } finally {
      setBusy(false)
    }
  }

  const inputState = useMemo(() => {
    switch (availability) {
      case 'checking':
        return { icon: null, text: 'Checking availability…', tone: 'text-muted' }
      case 'available':
        return { icon: 'check' as const, text: 'Available', tone: 'text-success-ink' }
      case 'taken':
        return { icon: 'error' as const, text: 'That username is taken', tone: 'text-danger' }
      case 'invalid':
        return { icon: 'error' as const, text: 'Use 3–20 letters, numbers or underscores', tone: 'text-danger' }
      default:
        return { icon: null, text: '3–20 characters, lowercase', tone: 'text-muted' }
    }
  }, [availability])

  return (
    <AuthLayout
      micro="Your profile · Step 2 of 2"
      title="Make it yours."
      subtitle="This is how you appear to friends when you gift tickets."
    >
      <form onSubmit={handleSubmit} className="flex h-full flex-col gap-4" noValidate>
        {serverError && <InlineError>{serverError}</InlineError>}

        <Field label="Display name" htmlFor="profile-name" error={errors.fullName}>
          <TextInput
            id="profile-name"
            autoComplete="name"
            placeholder="Adaeze Okafor"
            icon="user"
            value={fullName}
            error={Boolean(errors.fullName)}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
        </Field>

        <Field label="Username" htmlFor="profile-username" error={errors.username}>
          <TextInput
            id="profile-username"
            autoCapitalize="none"
            autoComplete="username"
            placeholder="adaeze_o"
            icon="tag"
            value={username}
            error={Boolean(errors.username) || availability === 'taken'}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            required
            trailing={
              <span className={cn('flex shrink-0 items-center gap-1 text-[12px] font-semibold', inputState.tone)}>
                {inputState.icon && <Icon name={inputState.icon} size={13} strokeWidth={2.5} />}
                {inputState.text}
              </span>
            }
          />
        </Field>

        <div className="mt-auto pt-4">
          <Button type="submit" variant="primary" fullWidth loading={busy}>
            Finish setup
          </Button>
        </div>
      </form>
    </AuthLayout>
  )
}

export default ProfileSetup
