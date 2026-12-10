/*
 * Connectivity model.
 * navigator.onLine is only the first signal — we also confirm with a
 * lightweight same-origin ping and expose a flapping-resistant status.
 */

import { useEffect, useState } from 'react'

export type Connectivity = 'online' | 'degraded' | 'offline'

async function probe(): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 3500)
    const res = await fetch(`/favicon.svg?ping=${Date.now()}`, {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller.signal,
    })
    window.clearTimeout(timer)
    return res.ok
  } catch {
    return false
  }
}

export function subscribeToConnectivity(listener: (status: Connectivity) => void): () => void {
  let current: Connectivity = navigator.onLine ? 'online' : 'offline'
  let pending: number | null = null
  const timers: number[] = []

  const publish = (next: Connectivity) => {
    if (next === current) return
    current = next
    listener(current)
  }

  const check = async () => {
    if (!navigator.onLine) {
      publish('offline')
      return
    }
    const ok = await probe()
    publish(ok ? 'online' : 'degraded')
  }

  const onOnline = () => {
    publish('degraded')
    if (pending) window.clearTimeout(pending)
    pending = window.setTimeout(() => void check(), 150)
  }
  const onOffline = () => publish('offline')

  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  const interval = window.setInterval(() => void check(), 30_000)
  timers.push(interval)

  void check()
  listener(current)

  return () => {
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
    timers.forEach((t) => window.clearInterval(t))
    if (pending) window.clearTimeout(pending)
  }
}

export function useConnectivity(): Connectivity {
  const [status, setStatus] = useState<Connectivity>(() =>
    typeof navigator === 'undefined' ? 'online' : navigator.onLine ? 'online' : 'offline',
  )
  useEffect(() => subscribeToConnectivity(setStatus), [])
  return status
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}
