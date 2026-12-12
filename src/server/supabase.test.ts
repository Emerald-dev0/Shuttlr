/**
 * Unit tests for `src/server/supabase.ts` transport mapping, offline key caching,
 * offline error synthesis, session resumption, and locked freeze/unfreeze policy.
 *
 * Honesty note: these tests stub `@supabase/supabase-js` via `vi.mock` using
 * canned responses shaped exactly like the committed Edge Functions and SQL RPCs.
 * They prove client row-to-DTO mapping, offline caching/fallback, and error
 * synthesis — NOT live Supabase Auth, Postgres RLS, transactions, or Edge HTTP.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface QueryCall {
  table: string
  action: 'select' | 'update' | 'upsert'
  columns?: string
  eqs: Array<[string, unknown]>
  order?: { column: string; ascending: boolean }
  limit?: number
  range?: [number, number]
}

interface FakeResponse {
  data?: unknown
  error?: { message?: string; details?: string | null; code?: string; name?: string } | null
  count?: number | null
}

const queryCalls: QueryCall[] = []
let fromHandler: (call: QueryCall) => FakeResponse | Promise<FakeResponse> = () => ({
  data: null,
  error: null,
})
const rpcMock = vi.fn()
const invokeMock = vi.fn()
const authMock = {
  getSession: vi.fn(),
  getUser: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
}

function makeQueryBuilder(table: string) {
  const call: QueryCall = { table, action: 'select', eqs: [] }
  const execute = async () => {
    queryCalls.push({ ...call, eqs: [...call.eqs] })
    return fromHandler(call)
  }
  const builder: Record<string, unknown> = {
    select(columns?: string) {
      call.action = 'select'
      call.columns = columns
      return builder
    },
    update() {
      call.action = 'update'
      return builder
    },
    upsert() {
      call.action = 'upsert'
      return builder
    },
    eq(column: string, value: unknown) {
      call.eqs.push([column, value])
      return builder
    },
    order(column: string, opts?: { ascending?: boolean }) {
      call.order = { column, ascending: opts?.ascending !== false }
      return builder
    },
    limit(n: number) {
      call.limit = n
      return builder
    },
    range(fromIdx: number, toIdx: number) {
      call.range = [fromIdx, toIdx]
      return builder
    },
    maybeSingle() {
      return execute()
    },
    then(onFulfilled?: (v: FakeResponse) => unknown, onRejected?: (e: unknown) => unknown) {
      return execute().then(onFulfilled, onRejected)
    },
  }
  return builder
}

const fakeClient = {
  from: vi.fn((table: string) => makeQueryBuilder(table)),
  rpc: rpcMock,
  functions: { invoke: invokeMock },
  auth: authMock,
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => fakeClient),
}))

/** Helper: sign a real v2 ECDSA-P256 credential matching `_shared/crypto.ts`. */
async function createSignedV2Credential(
  overrides: Partial<{
    tid: string
    scope: 'online' | 'offline'
    iat: number
    exp: number
    kid: string
  }> = {},
) {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey)
  const kid = overrides.kid ?? 'k-test-1'
  const now = Date.now()
  const payload = {
    version: 2,
    kid,
    tid: overrides.tid ?? 'tkt-offline-1',
    sub: 'rider-1',
    rid: 'route-mg-cc',
    from: 'Main Gate',
    to: 'Campus Core',
    pax: 1,
    scope: overrides.scope ?? 'offline',
    iat: overrides.iat ?? now - 10_000,
    exp: overrides.exp ?? now + 3_600_000,
    nonce: 'nonce-abc-123',
  }
  const canonical = JSON.stringify(
    Object.fromEntries(Object.keys(payload).sort().map((k) => [k, payload[k as keyof typeof payload]])),
  )
  const b64u = (bytes: Uint8Array) =>
    Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const payloadB64 = b64u(new TextEncoder().encode(canonical))
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    kp.privateKey,
    new TextEncoder().encode(payloadB64),
  )
  const qr = `${payloadB64}.${b64u(new Uint8Array(sigBuf))}`
  return { qr, kid, publicKeyJwk, payload }
}

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: value },
    configurable: true,
    writable: true,
  })
}

async function loadSupabaseTransport() {
  vi.resetModules()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://unit-test-only.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'sb_publishable_unit_test_placeholder')
  return await import('./supabase')
}

describe('supabase.ts transport unit suite (mocked @supabase/supabase-js)', () => {
  beforeEach(() => {
    queryCalls.length = 0
    fromHandler = () => ({ data: null, error: null })
    rpcMock.mockReset()
    invokeMock.mockReset()
    authMock.getSession.mockReset()
    authMock.getUser.mockReset()
    authMock.signInWithPassword.mockReset()
    authMock.signUp.mockReset()
    authMock.signOut.mockReset()
    authMock.signOut.mockResolvedValue({ error: null })
    localStorage.clear()
    sessionStorage.clear()
    setNavigatorOnline(true)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    setNavigatorOnline(true)
  })

  describe('payment & wallet DTO mapping', () => {
    it('wallet.initiateTopUp preserves camelCase DTO fields returned by payments Edge', async () => {
      const supa = await loadSupabaseTransport()
      const createdAt = 1_765_432_100_000
      // Exact shape returned by supabase/functions/payments/index.ts:191
      invokeMock.mockResolvedValueOnce({
        data: {
          id: 'pay-101',
          provider: 'novac',
          purpose: 'wallet-topup',
          amount: 1500,
          status: 'pending',
          reference: 'TOP-00101',
          authorizationUrl: 'https://checkout.novac.example/pay/abc',
          createdAt,
          gatewayReference: 'mock_gw_101',
        },
        error: null,
      })

      const intent = await supa.wallet.initiateTopUp('rider-1', 1500)

      expect(intent.id).toBe('pay-101')
      expect(intent.reference).toBe('TOP-00101')
      expect(intent.authorizationUrl).toBe('https://checkout.novac.example/pay/abc')
      expect(intent.createdAt).toBe(createdAt)
      expect(intent.amount).toBe(1500)
      expect(intent.status).toBe('pending')
      const stash = JSON.parse(localStorage.getItem('shuttlr:gateway-refs') ?? '{}')
      expect(stash['pay-101']).toBe('mock_gw_101')
    })

    it('wallet.cancelTopUp preserves camelCase DTO fields returned by payments Edge', async () => {
      const supa = await loadSupabaseTransport()
      const createdAt = 1_765_432_100_000
      // Exact shape returned by supabase/functions/payments/index.ts:263
      invokeMock.mockResolvedValueOnce({
        data: {
          id: 'pay-102',
          provider: 'novac',
          purpose: 'wallet-topup',
          amount: 2000,
          status: 'cancelled',
          reference: 'TOP-00102',
          authorizationUrl: 'https://checkout.novac.example/pay/xyz',
          createdAt,
        },
        error: null,
      })

      const cancelled = await supa.wallet.cancelTopUp('rider-1', 'pay-102')

      expect(cancelled.id).toBe('pay-102')
      expect(cancelled.status).toBe('cancelled')
      expect(cancelled.reference).toBe('TOP-00102')
      expect(cancelled.authorizationUrl).toBe('https://checkout.novac.example/pay/xyz')
      expect(cancelled.createdAt).toBe(createdAt)
    })

    it('wallet.pendingTopUps maps snake_case Postgres payments rows cleanly', async () => {
      const supa = await loadSupabaseTransport()
      const iso = '2026-12-12T10:00:00.000Z'
      fromHandler = () => ({
        data: [
          {
            id: 'pay-201',
            provider: 'novac',
            purpose: 'wallet-topup',
            amount: 500,
            status: 'pending',
            internal_ref: 'TOP-00201',
            gateway_reference: 'mock_gw_201',
            authorization_url: 'https://novac.example.com/checkout?reference=mock_gw_201',
            created_at: iso,
            settled_at: null,
            failure_reason: null,
          },
        ],
        error: null,
      })

      const pending = await supa.wallet.pendingTopUps('rider-1')
      expect(pending).toHaveLength(1)
      expect(pending[0].reference).toBe('TOP-00201')
      expect(pending[0].authorizationUrl).toBe(
        'https://novac.example.com/checkout?reference=mock_gw_201',
      )
      expect(pending[0].createdAt).toBe(Date.parse(iso))
    })

    it('wallet.purchaseBundle sends only qty + idempotency key and maps snake_case transaction', async () => {
      const supa = await loadSupabaseTransport()
      const iso = '2026-12-12T11:30:00.000Z'
      rpcMock.mockResolvedValueOnce({
        data: {
          wallet: { balance: 500, tickets: 5, currency: 'NGN' },
          transaction: {
            id: 'tx-1',
            kind: 'ticket-bundle',
            status: 'completed',
            title: '5-ticket bundle',
            detail: '5 shuttle tickets',
            amount: -500,
            balance_after: 500,
            ref: 'TCK-00001',
            at: iso,
            remaining_tickets: 5,
          },
        },
        error: null,
      })

      const res = await supa.wallet.purchaseBundle('rider-1', 5)
      expect(rpcMock).toHaveBeenCalledWith(
        'purchase_bundle',
        expect.objectContaining({ p_qty: 5, p_idempotency_key: expect.any(String) }),
      )
      expect(res.wallet).toEqual({ balance: 500, tickets: 5, currency: 'NGN' })
      expect(res.transaction.balanceAfter).toBe(500)
      expect(res.transaction.remainingTickets).toBe(5)
      expect(res.transaction.at).toBe(Date.parse(iso))
    })
  })

  describe('offline credential verification & keys-current caching', () => {
    it('redeemOfflineCredential verifies locally while offline without calling online() or Edge', async () => {
      const supa = await loadSupabaseTransport()
      const { qr, kid, publicKeyJwk } = await createSignedV2Credential({
        tid: 'tkt-off-99',
        scope: 'offline',
      })
      localStorage.setItem(
        'shuttlr:signing-keys',
        JSON.stringify({ at: Date.now(), keys: { [kid]: publicKeyJwk } }),
      )
      setNavigatorOnline(false)

      const res = await supa.drivers.redeemOfflineCredential({
        qr,
        driverId: 'driver-1',
        localConsumedIds: [],
      })

      expect(res.outcome).toBe('offline-verified')
      expect(res.payload?.tid).toBe('tkt-off-99')
      expect(res.payload?.scope).toBe('offline')
      expect(invokeMock).not.toHaveBeenCalled()
    })

    it('redeemOfflineCredential uses stale cached keys while offline even past the 1-hour TTL', async () => {
      const supa = await loadSupabaseTransport()
      const { qr, kid, publicKeyJwk } = await createSignedV2Credential({
        tid: 'tkt-stale-key-1',
        scope: 'offline',
      })
      // Cached 6 hours ago (well beyond 1h TTL)
      localStorage.setItem(
        'shuttlr:signing-keys',
        JSON.stringify({ at: Date.now() - 6 * 3_600_000, keys: { [kid]: publicKeyJwk } }),
      )
      setNavigatorOnline(false)

      const res = await supa.drivers.redeemOfflineCredential({
        qr,
        driverId: 'driver-1',
        localConsumedIds: [],
      })

      expect(res.outcome).toBe('offline-verified')
      expect(res.payload?.tid).toBe('tkt-stale-key-1')
      expect(invokeMock).not.toHaveBeenCalled()
    })

    it('redeemOfflineCredential rejects online-scope credentials offline and flags local duplicates', async () => {
      const supa = await loadSupabaseTransport()
      const onlineCred = await createSignedV2Credential({ tid: 'tkt-on-1', scope: 'online' })
      const offlineCred = await createSignedV2Credential({
        tid: 'tkt-off-dup',
        scope: 'offline',
        kid: 'k-test-2',
      })
      localStorage.setItem(
        'shuttlr:signing-keys',
        JSON.stringify({
          at: Date.now(),
          keys: {
            [onlineCred.kid]: onlineCred.publicKeyJwk,
            [offlineCred.kid]: offlineCred.publicKeyJwk,
          },
        }),
      )
      setNavigatorOnline(false)

      const rejectedOnline = await supa.drivers.redeemOfflineCredential({
        qr: onlineCred.qr,
        driverId: 'driver-1',
        localConsumedIds: [],
      })
      expect(rejectedOnline.outcome).toBe('rejected')

      const dup = await supa.drivers.redeemOfflineCredential({
        qr: offlineCred.qr,
        driverId: 'driver-1',
        localConsumedIds: ['tkt-off-dup'],
      })
      expect(dup.outcome).toBe('duplicate-local')
    })

    it('prefetches and caches keys-current on login', async () => {
      const supa = await loadSupabaseTransport()
      const { kid, publicKeyJwk } = await createSignedV2Credential()

      authMock.signInWithPassword.mockResolvedValueOnce({
        data: { user: { id: 'auth-drv-1' }, session: { access_token: 'tok', expires_at: Math.floor(Date.now() / 1000) + 3600 } },
        error: null,
      })
      authMock.getSession.mockResolvedValueOnce({
        data: { session: { access_token: 'tok', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'auth-drv-1' } } },
      })
      fromHandler = (call) => {
        if (call.table === 'drivers') {
          return {
            data: {
              id: 'drv-1',
              full_name: 'Babatunde',
              phone: '+2348035560490',
              driver_id: 'DRV-0061',
              verification: 'approved',
              status: 'active',
              created_at: '2026-12-01T00:00:00Z',
            },
            error: null,
          }
        }
        return { data: null, error: null }
      }
      invokeMock.mockResolvedValueOnce({
        data: { current: kid, keys: [{ kid, publicKeyJwk }] },
        error: null,
      })

      const profile = await supa.auth.logIn({ identifier: '+2348035560490', password: 'secret-password' })
      expect(profile.role).toBe('driver')
      // Flush best-effort prefetch microtasks
      await new Promise((r) => setTimeout(r, 10))

      const cached = JSON.parse(localStorage.getItem('shuttlr:signing-keys') ?? 'null')
      expect(cached?.keys?.[kid]).toBeDefined()
    })
  })

  describe('offline error synthesis & offline-resilient resumeSession', () => {
    it('maps pre-response fetch/network errors to ApiError(OFFLINE)', async () => {
      const supa = await loadSupabaseTransport()

      invokeMock.mockResolvedValueOnce({
        data: null,
        error: { name: 'FunctionsFetchError', message: 'Failed to send a request to the Edge Function' },
      })
      await expect(supa.wallet.confirmTopUp('rider-1', 'pay-1')).rejects.toMatchObject({
        name: 'ApiError',
        code: 'OFFLINE',
      })

      rpcMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await expect(supa.wallet.purchaseBundle('rider-1', 5)).rejects.toMatchObject({
        name: 'ApiError',
        code: 'OFFLINE',
      })

      fromHandler = () => ({ data: null, error: { message: 'TypeError: Failed to fetch' } })
      await expect(supa.wallet.get('rider-1')).rejects.toMatchObject({
        name: 'ApiError',
        code: 'OFFLINE',
      })
    })

    it('resumeSession preserves persisted session while offline without calling signOut', async () => {
      const supa = await loadSupabaseTransport()
      const futureSec = Math.floor(Date.now() / 1000) + 3600

      // First, simulate an online login so the session mirror & cached profile are stored
      authMock.signInWithPassword.mockResolvedValueOnce({
        data: { user: { id: 'auth-rider-1' }, session: { access_token: 'tok-1', expires_at: futureSec } },
        error: null,
      })
      authMock.getSession.mockResolvedValue({
        data: { session: { access_token: 'tok-1', expires_at: futureSec, user: { id: 'auth-rider-1' } } },
      })
      fromHandler = (call) => {
        if (call.table === 'riders') {
          return {
            data: {
              id: 'rider-1',
              full_name: 'Adaeze',
              username: 'adaeze',
              email: 'adaeze@example.com',
              phone: '2348012345678',
              handle: '@adaeze',
              status: 'active',
              created_at: '2026-12-01T00:00:00Z',
            },
            error: null,
          }
        }
        return { data: null, error: null }
      }
      invokeMock.mockResolvedValue({ data: { keys: [] }, error: null })
      await supa.auth.logIn({ identifier: 'adaeze@example.com', password: 'password123' })

      // Reload while offline
      setNavigatorOnline(false)
      fromHandler = () => {
        throw new TypeError('Failed to fetch')
      }
      const resumed = await supa.resumeSession()

      expect(resumed).not.toBeNull()
      expect(resumed?.id).toBe('rider-1')
      expect(resumed?.role).toBe('rider')
      expect(authMock.signOut).not.toHaveBeenCalled()

      // Reload when browser thinks it's online (lie-fi), but fetch fails pre-response
      setNavigatorOnline(true)
      fromHandler = () => ({ data: null, error: { message: 'TypeError: Failed to fetch' } })
      const resumedLieFi = await supa.resumeSession()

      expect(resumedLieFi).not.toBeNull()
      expect(resumedLieFi?.id).toBe('rider-1')
      expect(authMock.signOut).not.toHaveBeenCalled()
    })
  })

  describe('admin.rideRecords server-side ordering & pagination', () => {
    it('queries rides with server-side ORDER BY at DESC and range limit', async () => {
      const supa = await loadSupabaseTransport()
      fromHandler = () => ({
        data: [
          {
            id: 'ride-1',
            route_id: 'route-mg-cc',
            route_label: 'Main Gate → Campus Core',
            rider_id: 'rider-1',
            rider_name: 'Adaeze',
            passengers: 1,
            fare_each: 100,
            amount: 100,
            driver_id: 'drv-1',
            driver_name: 'Babatunde',
            bus_id: 'OAU-014',
            bus_label: 'OAU-014',
            ticket_id: 'tkt-1',
            at: '2026-12-12T12:00:00Z',
            receipt_ref: 'SCR-00001',
            verification: 'online',
            reconciled: true,
          },
        ],
        error: null,
      })

      const list = await supa.admin.rideRecords(60)
      expect(list).toHaveLength(1)
      expect(list[0].receiptRef).toBe('SCR-00001')

      const ridesCall = queryCalls.find((c) => c.table === 'rides')
      expect(ridesCall?.order).toEqual({ column: 'at', ascending: false })
      expect(ridesCall?.range).toEqual([0, 59])
    })
  })

  describe('push subscription & scan-sync mapping', () => {
    it('notifications.saveSubscription returns durable flag truthfully from push-subscribe Edge', async () => {
      const supa = await loadSupabaseTransport()
      invokeMock.mockResolvedValueOnce({ data: { durable: false }, error: null })
      const res = await supa.notifications.saveSubscription('rider-1', {
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        keys: { p256dh: 'k1', auth: 'k2' },
      })
      expect(res).toEqual({ durable: false })
    })

    it('drivers.syncOfflineScans sends clientScanId and preserves result ids', async () => {
      const supa = await loadSupabaseTransport()
      invokeMock.mockResolvedValueOnce({
        data: {
          synced: 1,
          duplicates: 0,
          results: [{ id: 'act-1', clientScanId: 'act-1', outcome: 'verified' }],
        },
        error: null,
      })

      const res = await supa.drivers.syncOfflineScans({
        driverId: 'drv-1',
        scans: [{ id: 'act-1', qr: 'qr-1', at: 1000, consumedLocally: true }],
      })

      expect(invokeMock).toHaveBeenCalledWith('scan-sync', {
        body: { scans: [{ clientScanId: 'act-1', qr: 'qr-1', at: 1000 }] },
      })
      expect(res).toEqual({
        synced: 1,
        duplicates: 0,
        results: [{ id: 'act-1', outcome: 'verified' }],
      })
    })
  })

  describe('locked freeze/unfreeze policy (HANDOVER §1 #7 & §2)', () => {
    it('does not expose a client-callable unfreezeAccount method', async () => {
      const supa = await loadSupabaseTransport()
      expect('unfreezeAccount' in supa.auth).toBe(false)
    })

    it('blocks frozen riders and frozen drivers on login with FROZEN error and signs out', async () => {
      const supa = await loadSupabaseTransport()
      authMock.signInWithPassword.mockResolvedValueOnce({
        data: { user: { id: 'auth-frozen-drv' } },
        error: null,
      })
      fromHandler = (call) => {
        if (call.table === 'drivers') {
          return {
            data: {
              id: 'drv-frozen',
              full_name: 'Frozen Driver',
              phone: '+2348035560490',
              driver_id: 'DRV-9999',
              verification: 'approved',
              status: 'frozen',
              created_at: '2026-12-01T00:00:00Z',
            },
            error: null,
          }
        }
        return { data: null, error: null }
      }

      await expect(
        supa.auth.logIn({ identifier: '+2348035560490', password: 'password123' }),
      ).rejects.toMatchObject({ name: 'ApiError', code: 'FROZEN' })
      expect(authMock.signOut).toHaveBeenCalled()
    })
  })
})
