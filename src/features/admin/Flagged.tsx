import { useCallback, useEffect, useMemo, useState } from 'react'
import { admin } from '@/server/admin'
import type { FlaggedTicket } from '@/types'
import { PageHeader, StatCard, Panel, Table } from './ui'
import { StatusPill } from '@/components/ui/Status'
import { ConfirmDialog, useToast } from '@/components/ui/Overlay'
import { SkeletonList } from '@/components/ui/Spinner'
import { cn } from '@/lib/cn'

type FlagFilter = 'all' | 'needs-review' | 'resolved' | 'rejected'

const ISSUE_LABEL: Record<FlaggedTicket['issue'], string> = {
  'duplicate-redemption': 'Duplicate scan',
  'offline-reconciliation': 'Offline reconciliation',
  'expired-boarding': 'Expired boarding',
  'already-used': 'Already used',
}

/**
 * Exceptions queue — duplicate or conflicted redemptions flagged by the
 * pipeline. Resolving clears the flag; rejecting upholds it for the audit log.
 */
export function Flagged() {
  const { toast } = useToast()
  const [flags, setFlags] = useState<FlaggedTicket[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<FlagFilter>('all')
  const [target, setTarget] = useState<{ flag: FlaggedTicket; action: 'resolve' | 'reject' } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setFlags(await admin.flagged('all'))
  }, [])

  useEffect(() => {
    let cancelled = false
    load().finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [load])

  const filtered = useMemo(
    () => (flags ?? []).filter((f) => filter === 'all' || f.status === filter),
    [flags, filter],
  )
  const needsReview = flags?.filter((f) => f.status === 'needs-review').length ?? 0
  const resolved = flags?.filter((f) => f.status === 'resolved').length ?? 0

  const decide = async () => {
    if (!target) return
    setBusy(true)
    try {
      await admin.resolveFlag(target.flag.id, target.action)
      toast({
        tone: 'success',
        title: target.action === 'resolve' ? 'Flag cleared' : 'Flag upheld',
        description: `${target.flag.ticketRef} — ${target.action === 'resolve' ? 'marked resolved' : 'rejected, kept for audit'}.`,
      })
      setTarget(null)
      await load()
    } catch {
      toast({ tone: 'error', title: 'Could not update flag', description: 'Try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Flagged tickets"
        subtitle="Review flagged duplicate or exceptional tickets and confirm outcomes."
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            Review queue
          </span>
        }
      />

      {loading || !flags ? (
        <SkeletonList rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard icon="flag" label="Flagged tickets" value={flags.length} hint="Total in the selected period" accent />
            <StatCard icon="warning" label="Needs review" value={needsReview} hint="Unresolved verification checks" />
            <StatCard icon="check" label="Resolved" value={resolved} hint="Cleared by operations" />
          </div>

          <Panel
            className="mt-5"
            title="Ticket exceptions"
            subtitle="Duplicate scans and reconciliation conflicts"
            right={
              <div className="flex gap-1 rounded-full bg-cream-deep p-1" role="tablist" aria-label="Flag status">
                {(['all', 'needs-review', 'resolved', 'rejected'] as const).map((option) => (
                  <button
                    key={option}
                    role="tab"
                    aria-selected={filter === option}
                    onClick={() => setFilter(option)}
                    className={cn(
                      'h-8 rounded-full px-3 text-[11px] font-bold capitalize transition-colors',
                      filter === option ? 'bg-surface text-ink shadow-sm' : 'text-muted',
                    )}
                  >
                    {option === 'needs-review' ? 'Needs review' : option}
                  </button>
                ))}
              </div>
            }
          >
            <Table head={['Ref', 'Issue', 'Time', 'Bus', 'Driver', 'Status', '']} minWidth={760}>
              {filtered.map((flag) => (
                <tr key={flag.id} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3 font-bold tabular-nums">{flag.ticketRef}</td>
                  <td className="px-3 py-3 text-muted">{ISSUE_LABEL[flag.issue]}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{flag.time}</td>
                  <td className="px-3 py-3 tabular-nums text-muted">{flag.bus}</td>
                  <td className="px-3 py-3 text-muted">{flag.driver}</td>
                  <td className="px-3 py-3">
                    <StatusPill
                      size="sm"
                      tone={flag.status === 'needs-review' ? 'apricot' : flag.status === 'resolved' ? 'success' : 'danger'}
                    >
                      {flag.status === 'needs-review' ? 'Needs review' : flag.status === 'resolved' ? 'Resolved' : 'Rejected'}
                    </StatusPill>
                  </td>
                  <td className="px-3 py-3 text-right">
                    {flag.status === 'needs-review' && (
                      <span className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setTarget({ flag, action: 'resolve' })}
                          className="h-8 rounded-full border border-ink bg-ink px-3 text-[11px] font-bold uppercase tracking-wide text-cream hover:bg-ink-hover"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => setTarget({ flag, action: 'reject' })}
                          className="h-8 rounded-full border border-line-strong px-3 text-[11px] font-bold uppercase tracking-wide text-muted hover:text-ink"
                        >
                          Uphold
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-caption">
                    Nothing flagged under this filter.
                  </td>
                </tr>
              )}
            </Table>
          </Panel>
        </>
      )}

      <ConfirmDialog
        open={target !== null}
        title={target?.action === 'resolve' ? `Clear ${target.flag.ticketRef}?` : `Uphold flag on ${target?.flag.ticketRef}?`}
        description={
          target?.action === 'resolve'
            ? 'The ticket is marked resolved and leaves the review queue. The ride on file stands.'
            : 'The flag is rejected and kept in the audit log. The driver is not penalised automatically.'
        }
        confirmLabel={target?.action === 'resolve' ? 'Resolve flag' : 'Uphold flag'}
        tone={target?.action === 'resolve' ? 'default' : 'danger'}
        loading={busy}
        onConfirm={() => void decide()}
        onCancel={() => setTarget(null)}
      />
    </div>
  )
}

export default Flagged
