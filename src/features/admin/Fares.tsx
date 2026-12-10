import { useCallback, useEffect, useState } from 'react'
import { admin } from '@/server/admin'
import type { FareConfig, FareRule } from '@/types'
import { PageHeader, StatCard, Panel, Table } from './ui'
import { StatusPill } from '@/components/ui/Status'
import { ConfirmDialog, useToast } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { SkeletonList } from '@/components/ui/Spinner'
import { formatNaira, formatDate } from '@/lib/format'

/**
 * Fare management — the base ticket (₦100) plus draft route fares.
 * Publishing a draft rule activates it for every rider immediately.
 */
export function Fares() {
  const { toast } = useToast()
  const [config, setConfig] = useState<FareConfig | null>(null)
  const [rules, setRules] = useState<FareRule[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [publishAllOpen, setPublishAllOpen] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [publishingId, setPublishingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [cfg, r] = await Promise.all([admin.fareConfig(), admin.fareRules()])
    setConfig(cfg)
    setRules(r)
  }, [])

  useEffect(() => {
    let cancelled = false
    load().finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [load])

  const publish = async (ruleId?: string) => {
    setPublishing(true)
    try {
      const drafts = (rules ?? []).filter((r) => r.status === 'draft')
      const targets = ruleId ? drafts.filter((r) => r.id === ruleId) : drafts
      for (const rule of targets) {
        setPublishingId(rule.id)
        await admin.publishFare(rule.id)
      }
      await load()
      toast({
        tone: 'success',
        title: targets.length > 1 ? 'Fares published' : 'Fare published',
        description: 'Riders see the updated fares immediately.',
      })
    } catch {
      toast({ tone: 'error', title: 'Could not publish fare', description: 'Try again.' })
    } finally {
      setPublishing(false)
      setPublishingId(null)
      setPublishAllOpen(false)
    }
  }

  const draftCount = rules?.filter((r) => r.status === 'draft').length ?? 0

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <PageHeader
        title="Fare management"
        subtitle="Review the fares riders will pay per ride — one clear price everywhere on campus."
        right={
          <Button
            variant="primary"
            size="md"
            disabled={draftCount === 0}
            onClick={() => setPublishAllOpen(true)}
          >
            Publish fare updates
          </Button>
        }
      />

      {loading || !config || !rules ? (
        <SkeletonList rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
            <StatCard
              icon="tag"
              label="Base ticket"
              value={formatNaira(config.baseTicket)}
              hint="Riders pay per ride"
              accent
            />
            <StatCard icon="table" label="Fare rules" value={rules.length} hint="Active and draft fares" />
            <StatCard icon="edit" label="Awaiting review" value={draftCount} hint="Draft fares to publish" />
          </div>

          <Panel className="mt-5" title="Fare rules" subtitle="Passenger fare rules and price consistency">
            <Table head={['Rule', 'Route', 'Amount', 'Status', 'Updated', '']} minWidth={720}>
              {rules.map((rule) => (
                <tr key={rule.id} className="transition-colors hover:bg-surface-dim">
                  <td className="px-3 py-3 font-bold">{rule.name}</td>
                  <td className="px-3 py-3 text-muted">{rule.scope}</td>
                  <td className="px-3 py-3 tabular-nums">{formatNaira(rule.amount)}</td>
                  <td className="px-3 py-3">
                    <StatusPill size="sm" tone={rule.status === 'active' ? 'success' : 'apricot'} dot>
                      {rule.status === 'active' ? 'Active' : 'Draft'}
                    </StatusPill>
                  </td>
                  <td className="px-3 py-3 tabular-nums text-muted">{formatDate(rule.updatedAt)}</td>
                  <td className="px-3 py-3 text-right">
                    {rule.status === 'draft' ? (
                      <button
                        type="button"
                        disabled={publishing}
                        onClick={() => void publish(rule.id)}
                        className="h-8 rounded-full border border-ink px-3 text-[11px] font-bold uppercase tracking-wide text-ink hover:bg-ink hover:text-cream disabled:opacity-50"
                      >
                        {publishingId === rule.id ? 'Publishing…' : 'Publish'}
                      </button>
                    ) : (
                      <span className="text-[11px] font-bold uppercase tracking-wide text-faint">Live</span>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </Panel>

          <Panel className="mt-5" title="Passenger fare quantity" subtitle="One fare per ride, billable to the rider">
            <p className="max-w-[64ch] text-[13px] leading-relaxed text-muted">
              Every rule ships with an {formatNaira(config.baseTicket)} base fare — the single price approved for campus
              shuttle rides. Bundles expire at the counter only after a driver verifies the QR. Draft rules activate the
              moment you publish; there is no separate deploy step.
            </p>
          </Panel>
        </>
      )}

      <ConfirmDialog
        open={publishAllOpen}
        title={`Publish ${draftCount} draft fare${draftCount === 1 ? '' : 's'}?`}
        description="Draft fares become the live price for every rider buying or validating tickets. Double-check amounts before confirming."
        confirmLabel="Publish fares"
        loading={publishing}
        onConfirm={() => void publish()}
        onCancel={() => setPublishAllOpen(false)}
      />
    </div>
  )
}

export default Fares
