import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RiderBar } from '../RiderShell'
import { useSession } from '@/state/session'
import { support as supportApi } from '@/server/catalog'
import { Button } from '@/components/ui/Button'
import { Field, Select, Textarea, TextInput } from '@/components/ui/Input'
import { InlineError } from '@/features/auth/AuthLayout'
import { Icon } from '@/components/ui/Icon'
import { useToast } from '@/components/ui/Overlay'
import type { SupportTopic } from '@/types'

const TOPICS: { value: SupportTopic; label: string }[] = [
  { value: 'report-problem', label: 'Report a problem' },
  { value: 'ticket-recovery', label: 'Ticket recovery' },
  { value: 'payment-issue', label: 'Payment issue' },
  { value: 'lost-phone', label: 'Lost my phone' },
  { value: 'account-freeze', label: 'Freeze my account' },
  { value: 'other', label: 'Something else' },
]

export function ReportProblem() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { toast } = useToast()
  const profile = useSession((s) => s.profile)
  const rider = profile?.role === 'rider' ? profile : null

  const [topic, setTopic] = useState<SupportTopic>(
    (searchParams.get('topic') as SupportTopic) ?? 'report-problem',
  )
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submittedRef, setSubmittedRef] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const canSubmit = message.trim().length >= 12 && subject.trim().length >= 3

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    if (message.trim().length < 12) {
      setError('Please describe the issue in a little more detail (at least 12 characters).')
      return
    }
    if (!rider) return
    setBusy(true)
    try {
      const payloadMessage = reference.trim()
        ? `${message.trim()}\n\nReference: ${reference.trim()}`
        : message.trim()
      const request = await supportApi.submit({
        userId: rider.id,
        topic,
        subject: subject.trim(),
        message: payloadMessage,
      })
      setSubmittedRef(request.ref)
      toast({ tone: 'success', title: 'Report received', description: `Reference ${request.ref}` })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your report')
    } finally {
      setBusy(false)
    }
  }

  if (submittedRef) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center px-6 pb-24 pt-16 text-center">
        <span className="grid h-20 w-20 place-items-center rounded-full bg-success-soft">
          <Icon name="check" size={30} className="text-success-ink" strokeWidth={3} />
        </span>
        <h1 className="mt-6 text-h1">Report received.</h1>
        <p className="mt-2 max-w-[36ch] text-caption">
          The transport team will review it shortly. Keep your reference handy.
        </p>
        <p className="mt-6 rounded-lg border border-line bg-surface px-6 py-3 font-mono text-[18px] font-bold tracking-widest">
          {submittedRef}
        </p>
        <div className="mt-8 flex flex-col gap-2">
          <Button variant="primary" onClick={() => navigate('/app/support', { replace: true })}>
            Back to help centre
          </Button>
          <Button variant="ghost" onClick={() => navigate('/app', { replace: true })}>
            Go home
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <RiderBar title="Report a problem" />

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 px-5 pb-10 pt-2">
        <h1 className="text-h1">Tell us what happened.</h1>
        <p className="text-caption">Include references (SH-…, SCR-…) if you have them — it helps us trace the issue.</p>

        {error && <InlineError>{error}</InlineError>}

        <Field label="Topic" htmlFor="report-topic">
          <Select
            id="report-topic"
            options={TOPICS}
            value={topic}
            onChange={(e) => setTopic(e.target.value as SupportTopic)}
          />
        </Field>

        <Field label="Subject" htmlFor="report-subject">
          <TextInput
            id="report-subject"
            placeholder="e.g. Driver refused my valid ticket"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            required
          />
        </Field>

        <Field label="What happened?" htmlFor="report-message">
          <Textarea
            id="report-message"
            placeholder="Time, bus ID, route, what the driver said or did…"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            required
            aria-describedby="report-message-hint"
          />
        </Field>
        <p id="report-message-hint" className="-mt-2 text-[11px] text-faint">
          {message.trim().length}/12+ characters
        </p>

        <Field
          label="Reference (optional)"
          htmlFor="report-reference"
          hint="Ticket ref SH-0123, receipt SCR-01802, payment TOP-00492…"
        >
          <TextInput
            id="report-reference"
            placeholder="SH-…"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            icon="tag"
          />
        </Field>

        <div className="mt-auto flex flex-col gap-2 pt-4">
          <Button type="submit" variant="primary" fullWidth loading={busy} disabled={!canSubmit && message.trim().length > 0}>
            Send report
          </Button>
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="text-center text-caption font-semibold text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
          >
            Back
          </button>
        </div>
      </form>
    </div>
  )
}

export default ReportProblem
