/*
 * Shuttlr service worker
 * ----------------------
 * - App-shell caching with an offline fallback (SPA routes work offline)
 * - Cache-first for immutable build assets, network-first for navigations
 * - Web Push: showNotification + notificationclick deep links
 * - Background sync signal for the IndexedDB queue
 * - Coordinated updates via SKIP_WAITING (the app prompts the user)
 *
 * NOTE: this file is served from /public, so it is plain JS with no bundler.
 */
const VERSION = 'shuttlr-v1'
const SHELL_CACHE = `${VERSION}-shell`
const PAGE_CACHE = `${VERSION}-pages`
const ASSET_CACHE = `${VERSION}-assets`
const KNOWN_CACHES = [SHELL_CACHE, PAGE_CACHE, ASSET_CACHE]

const SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .catch(() => undefined), // icons may 404 during first setup — never block install
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names.filter((n) => n.startsWith('shuttlr-') && !KNOWN_CACHES.includes(n)).map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || typeof data !== 'object') return
  if (data.type === 'SKIP_WAITING') self.skipWaiting()
  if (data.type === 'PING') event.ports?.[0]?.postMessage({ type: 'PONG', version: VERSION })
})

/* ---------------------------------------------------------------- */
/* Fetch strategies                                                  */
/* ---------------------------------------------------------------- */

const IMMUTABLE = /\/assets\/|\/icons\/|\/fonts\/|\.(?:woff2?|png|jpg|svg|webp)$/

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return // never touch cross-origin

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request))
    return
  }
  if (IMMUTABLE.test(url.pathname) || url.pathname === '/manifest.webmanifest') {
    event.respondWith(cacheFirst(request, ASSET_CACHE))
    return
  }
  // default: stale-while-revalidate
  event.respondWith(staleWhileRevalidate(request, PAGE_CACHE))
})

async function networkFirstNavigation(request) {
  const pageCache = await caches.open(PAGE_CACHE)
  try {
    const fresh = await fetch(request)
    if (fresh && fresh.ok) {
      pageCache.put(request, fresh.clone()).catch(() => undefined)
      trimCache(PAGE_CACHE, 32)
    }
    return fresh
  } catch {
    const cached = await pageCache.match(request)
    if (cached) return cached
    // Offline fallback: the cached app shell boots at the requested URL.
    const shell = await caches.open(SHELL_CACHE)
    const fallback = (await shell.match('/')) || (await shell.match('/index.html'))
    if (fallback) return fallback
    return new Response('You are offline. Reconnect to use Shuttlr.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request)
  if (cached) return cached
  try {
    const res = await fetch(request)
    if (res && res.ok) {
      const cache = await caches.open(cacheName)
      cache.put(request, res.clone()).catch(() => undefined)
    }
    return res
  } catch (err) {
    const fallback = await caches.match(request, { ignoreSearch: true })
    if (fallback) return fallback
    throw err
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName)
  const cached = await cache.match(request)
  const network = fetch(request)
    .then((res) => {
      if (res && res.ok) cache.put(request, res.clone()).catch(() => undefined)
      return res
    })
    .catch(() => undefined)
  if (cached) return cached
  const res = await network
  if (res) return res
  return new Response('', { status: 504 })
}

async function trimCache(name, maxEntries) {
  const cache = await caches.open(name)
  const keys = await cache.keys()
  if (keys.length <= maxEntries) return
  await Promise.all(keys.slice(0, keys.length - maxEntries).map((k) => cache.delete(k)))
}

/* ---------------------------------------------------------------- */
/* Web Push                                                          */
/* ---------------------------------------------------------------- */

self.addEventListener('push', (event) => {
  let payload = { title: 'Shuttlr', body: '', url: '/app/notifications' }
  try {
    const data = event.data ? event.data.json() : {}
    payload = { ...payload, ...data }
  } catch {
    payload.body = event.data ? event.data.text() : ''
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag || 'shuttlr',
      renotify: Boolean(payload.tag),
      data: { url: payload.url || '/app/notifications' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = (event.notification.data && event.notification.data.url) || '/app/notifications'
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus()
          client.postMessage({ type: 'NOTIFICATION_CLICK', url: target })
          return
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target)
    })(),
  )
})

self.addEventListener('pushsubscriptionchange', (event) => {
  // The page re-subscribes with fresh keys when it learns about this.
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' })
    })(),
  )
})

/* ---------------------------------------------------------------- */
/* Background sync                                                   */
/* ---------------------------------------------------------------- */

self.addEventListener('sync', (event) => {
  if (event.tag === 'shuttlr-sync') {
    event.waitUntil(
      (async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        for (const client of windows) client.postMessage({ type: 'RUN_SYNC' })
      })(),
    )
  }
})
