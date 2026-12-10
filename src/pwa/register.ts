/**
 * Service worker registration + update coordination.
 * Dev bypass: set VITE_DISABLE_SW=1 (e.g. for HMR-heavy work).
 */

export interface AppUpdate {
  apply: () => void
}

let waitingWorker: ServiceWorker | null = null
const updateListeners = new Set<(update: AppUpdate | null) => void>()

function emitUpdate() {
  for (const listener of updateListeners) {
    listener(waitingWorker ? { apply: applyUpdate } : null)
  }
}

export function subscribeToUpdates(listener: (update: AppUpdate | null) => void): () => void {
  updateListeners.add(listener)
  listener(waitingWorker ? { apply: applyUpdate } : null)
  return () => updateListeners.delete(listener)
}

function applyUpdate() {
  if (!waitingWorker) return
  waitingWorker.postMessage({ type: 'SKIP_WAITING' })
}

export function registerServiceWorker(): void {
  if (import.meta.env.VITE_DISABLE_SW === '1') return
  if (!('serviceWorker' in navigator)) return

  window.addEventListener('load', () => {
    void register()
  })
}

async function register(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' })

    // An update may already be waiting from a previous visit.
    if (registration.waiting && navigator.serviceWorker.controller) {
      waitingWorker = registration.waiting
      emitUpdate()
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing
      if (!installing) return
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          waitingWorker = installing
          emitUpdate()
        }
      })
    })

    let reloading = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return
      reloading = true
      window.location.reload()
    })

    // Push subscription lifecycle + deep links arrive as messages.
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data
      if (!data || typeof data !== 'object') return
      if (data.type === 'NOTIFICATION_CLICK' && typeof data.url === 'string') {
        // Handled by the app router via a custom event (see useNotificationClicks).
        window.dispatchEvent(new CustomEvent('shuttlr:notification-click', { detail: data.url }))
      }
      if (data.type === 'PUSH_SUBSCRIPTION_CHANGED') {
        window.dispatchEvent(new CustomEvent('shuttlr:push-subscription-changed'))
      }
      if (data.type === 'RUN_SYNC') {
        window.dispatchEvent(new CustomEvent('shuttlr:run-sync'))
      }
    })
  } catch (err) {
    // Registration failure must never break the app (e.g. unsupported context).
    console.warn('[shuttlr] service worker registration failed', err)
  }
}

/** Ask the waiting worker (if any) to take over immediately. */
export { applyUpdate }
