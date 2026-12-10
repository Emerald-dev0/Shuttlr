import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogoLockup } from '@/components/brand/Logo'
import { Field, TextInput } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { Banner } from '@/components/ui/Status'
import { useToast } from '@/components/ui/Overlay'
import { drivers } from '@/server/client'
import { ApiError } from '@/server/client'
import type { DriverApplication } from '@/types'

/**
 * Standalone driver application — no session required.
 * Credentials upload is demo-only (no file leaves the device).
 */
export function RegisterDriver() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [driverId, setDriverId] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ready = fullName.trim().length >= 2 && phone.replace(/\D/g, '').length >= 10 && driverId.trim().length >= 4

  const handleSubmit = async () => {
    setBusy(true)
    setError(null)
    try {
      const application: DriverApplication = await drivers.register({ fullName, phone, driverId })
      navigate('/driver/pending', { state: { application } })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit — check your connection and try again.')
      setBusy(false)
    }
  }

  return (
    <div className="min-h-[100dvh] bg-cream">
      <div className="mx-auto w-full max-w-[560px] px-5 pb-10 pt-[max(env(safe-area-inset-top),1rem)]">
        <div className="flex items-center justify-between">
          <p className="text-micro text-faint">OAU CAMPUS</p>
          <LogoLockup size={30} />
        </div>

        <h1 className="mt-7 text-h1">Register to drive</h1>
        <p className="mt-1.5 max-w-[46ch] text-body">
          Get verified to scan and accept Shuttlr tickets on campus.
        </p>

        <div className="mt-6 space-y-4">
          <Field label="Full name" htmlFor="reg-name">
            <TextInput
              id="reg-name"
              autoComplete="name"
              placeholder="Chinedu Nwosu"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </Field>
          <Field label="Phone number" htmlFor="reg-phone" hint="The number the transport team will call.">
            <TextInput
              id="reg-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+234 805 555 0490"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <Field label="Driver ID" htmlFor="reg-driverid" hint="Issued by your transport operator.">
            <TextInput
              id="reg-driverid"
              autoCapitalize="characters"
              placeholder="DRV-0061"
              value={driverId}
              onChange={(e) => setDriverId(e.target.value)}
            />
          </Field>

          {/* credential upload — demo only */}
          <div className="rounded-card border border-line bg-surface p-4">
            <p className="text-[13px] font-bold">Driver credential</p>
            <p className="mt-0.5 text-caption">
              Upload the credential issued by your transport operator. Stays on this device — nothing is uploaded in the demo.
            </p>
            <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-cream-deep/50 px-4 py-6 text-center transition-colors hover:border-ink/40">
              <input
                type="file"
                accept="image/*,.pdf"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) {
                    setFileName(file.name)
                    toast({ tone: 'neutral', title: 'Credential attached', description: `${file.name} (demo — not uploaded)` })
                  }
                }}
              />
              <Icon name={fileName ? 'file' : 'upload'} size={26} className="text-muted" />
              <span className="mt-2 max-w-[38ch] truncate text-[13px] font-semibold text-ink">
                {fileName ?? 'Attach credential'}
              </span>
              <span className="mt-0.5 text-[11px] text-faint">JPG, PNG or PDF</span>
            </label>
          </div>
        </div>

        {error && (
          <Banner tone="danger" role="alert" icon="error" className="mt-4" title="Couldn't submit">
            {error}
          </Banner>
        )}

        <Button
          variant="primary"
          fullWidth
          className="mt-6"
          loading={busy}
          disabled={!ready}
          onClick={handleSubmit}
        >
          Submit for verification
        </Button>
      </div>
    </div>
  )
}

export default RegisterDriver
