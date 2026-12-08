import { useEffect, useState } from 'react'
import { subscribeToUpdates, type AppUpdate } from './register'
import { Banner } from '@/components/ui/Status'
import { Button } from '@/components/ui/Button'

/**
 * Watches for a waiting service worker and lets the user apply the
 * update explicitly — never reloads them mid-action without consent.
 */
export function useAppUpdate() {
  const [update, setUpdate] = useState<AppUpdate | null>(null)

  useEffect(() => subscribeToUpdates(setUpdate), [])

  return {
    updateAvailable: update !== null,
    applyUpdate: () => update?.apply(),
    dismiss: () => setUpdate(null),
  }
}

export function UpdateBanner({ className }: { className?: string }) {
  const { updateAvailable, applyUpdate, dismiss } = useAppUpdate()
  if (!updateAvailable) return null

  return (
    <div className={className}>
      <Banner
        tone="brand"
        title="Update ready"
        icon="refresh"
        onDismiss={dismiss}
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="primary" onClick={applyUpdate}>
              Restart now
            </Button>
            <Button size="sm" variant="ghost" onClick={dismiss}>
              Later
            </Button>
          </div>
        }
      >
        A newer version of Shuttlr is downloaded. Restart to get it.
      </Banner>
    </div>
  )
}
