/**
 * Unit tests for `supabase/functions/_shared/scan.ts` and
 * `supabase/functions/_shared/supabase.ts` (`unwrap`).
 *
 * Uses `vi.mock('jsr:@supabase/supabase-js@2')` + `vi.stubGlobal('Deno', ...)`
 * so all helpers run deterministically in Vitest under Node with zero network calls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type MockQueryResult = { data: unknown; error: { message: string; details?: string; code?: string } | null }

const mockGetUser = vi.fn()
const mockInsert = vi.fn()
const tableResults = new Map<string, MockQueryResult>()
const selectedColumnsByTable = new Map<string, string>()

function makeQueryBuilder(table: string) {
  const builder = {
    select(cols: string) {
      selectedColumnsByTable.set(table, cols)
      return builder
    },
    eq() {
      return builder
    },
    maybeSingle: async () => tableResults.get(table) ?? { data: null, error: null },
    insert: async (payload: unknown) => {
      mockInsert(table, payload)
      return tableResults.get(`${table}:insert`) ?? { data: null, error: null }
    },
    then(resolve: (value: MockQueryResult) => void) {
      resolve(tableResults.get(table) ?? { data: [], error: null })
    },
  }
  return builder
}

vi.mock('jsr:@supabase/supabase-js@2.120.0', () => ({
  createClient: vi.fn(() => ({
    auth: { getUser: mockGetUser },
    from: (table: string) => makeQueryBuilder(table),
  })),
}))

import { ApiError } from '../../supabase/functions/_shared/errors.ts'
import type { TicketCredentialV2 } from '../../supabase/functions/_shared/crypto.ts'
import { unwrap } from '../../supabase/functions/_shared/supabase.ts'
import {
  MAX_SYNC_BATCH_SIZE,
  callerDriver,
  classifyOfflineSyncScan,
  evaluateOnlineScan,
  flaggedRef,
  insertFlagged,
  loadPublicKeys,
  outcomeMessage,
  parseSyncScans,
  safeIsoTimestamp,
} from '../../supabase/functions/_shared/scan.ts'

beforeEach(() => {
  tableResults.clear()
  selectedColumnsByTable.clear()
  mockGetUser.mockReset()
  mockInsert.mockReset()
  vi.stubGlobal('Deno', {
    env: {
      get: (key: string) => {
        const map: Record<string, string> = {
          SUPABASE_URL: 'https://placeholder-test.supabase.co',
          SUPABASE_ANON_KEY: 'anon-key-test',
          SUPABASE_SERVICE_ROLE_KEY: 'service-key-test',
        }
        return map[key]
      },
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('supabase/functions/_shared/supabase.ts — unwrap', () => {
  it('returns data on success and maps known ApiErrorCode in error.details', () => {
    expect(unwrap({ data: { id: '1' }, error: null })).toEqual({ id: '1' })

    expect(() =>
      unwrap({ data: null, error: { message: 'Not enough funds', details: 'INSUFFICIENT' } }),
    ).toThrow(ApiError)
    try {
      unwrap({ data: null, error: { message: 'Account locked', details: 'FROZEN' } })
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('FROZEN')
      expect((err as ApiError).message).toBe('Account locked')
    }
  })

  it('falls back to INVALID and fallbackMessage when details are unknown or message is empty', () => {
    try {
      unwrap({ data: null, error: { message: '', details: 'SOMETHING_ELSE' } }, 'Fallback msg')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('INVALID')
      expect((err as ApiError).message).toBe('Fallback msg')
    }
  })

  it('maps SQLSTATE 23505 unique violations to ApiError(CONFLICT)', () => {
    try {
      unwrap({ data: null, error: { message: 'duplicate key value', code: '23505' } })
      expect.unreachable('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('CONFLICT')
    }
  })
})

describe('supabase/functions/_shared/scan.ts', () => {
  it('flaggedRef formats ticket ids to SH- prefix truncated to 9 uppercase chars', () => {
    expect(flaggedRef('tkt-abc123456789')).toBe('SH-ABC123')
    expect(flaggedRef('raw-99')).toBe('RAW-99')
  })

  it('outcomeMessage maps standard scan outcomes cleanly', () => {
    expect(outcomeMessage({ outcome: 'accepted' })).toBe('Board')
    expect(outcomeMessage({ outcome: 'expired' })).toBe('This ticket has expired')
    expect(outcomeMessage({ outcome: 'rejected' })).toBe('This ticket cannot be used')
    expect(outcomeMessage({ outcome: 'invalid' })).toBe('Unknown ticket')
    expect(outcomeMessage({ outcome: 'already-used' })).toBe('Already used')
  })

  it('formats already-used timestamp explicitly in Africa/Lagos timezone', () => {
    const spy = vi.spyOn(Date.prototype, 'toLocaleTimeString')
    const msg = outcomeMessage({
      outcome: 'already-used',
      used_at: '2026-12-10T08:15:00.000Z',
    })
    expect(spy).toHaveBeenCalledWith(
      'en-GB',
      expect.objectContaining({ timeZone: 'Africa/Lagos' }),
    )
    expect(msg).toBe('Already used at 09:15')
  })

  it('callerDriver enforces Bearer token, non-anon key, valid session, and approved driver status', async () => {
    // Missing auth header
    await expect(callerDriver(new Request('https://edge.test/scan'))).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    })

    // Anon key used as Bearer token
    await expect(
      callerDriver(
        new Request('https://edge.test/scan', {
          headers: { Authorization: 'Bearer anon-key-test' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    // Invalid JWT
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'bad jwt' } })
    await expect(
      callerDriver(
        new Request('https://edge.test/scan', {
          headers: { Authorization: 'Bearer user-jwt' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    // Pending (unapproved) driver rejected
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'auth-1' } }, error: null })
    tableResults.set('drivers', {
      data: { id: 'drv-1', full_name: 'Chinedu', verification: 'pending', bus_id: null },
      error: null,
    })
    await expect(
      callerDriver(
        new Request('https://edge.test/scan', {
          headers: { Authorization: 'Bearer user-jwt' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    // Approved driver with bus succeeds
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'auth-2' } }, error: null })
    tableResults.set('drivers', {
      data: { id: 'drv-2', full_name: 'Babatunde Adeyemi', verification: 'approved', bus_id: 'bus-1' },
      error: null,
    })
    tableResults.set('buses', { data: { label: 'OAU-014' }, error: null })
    const caller = await callerDriver(
      new Request('https://edge.test/scan', {
        headers: { Authorization: 'Bearer user-jwt' },
      }),
    )
    expect(caller).toEqual({
      driverId: 'drv-2',
      driverName: 'Babatunde Adeyemi',
      verification: 'approved',
      busLabel: 'OAU-014',
    })
  })

  it('callerDriver rejects a frozen approved driver with FROZEN', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'auth-frozen' } }, error: null })
    tableResults.set('drivers', {
      data: {
        id: 'drv-frozen',
        full_name: 'Frozen Driver',
        verification: 'approved',
        status: 'frozen',
        bus_id: null,
      },
      error: null,
    })
    await expect(
      callerDriver(
        new Request('https://edge.test/scan', {
          headers: { Authorization: 'Bearer user-jwt' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'FROZEN' })
    expect(selectedColumnsByTable.get('drivers')).toContain('status')
  })

  it('loadPublicKeys maps signing_keys rows into a kid -> JWK lookup', async () => {
    const jwk = { kty: 'EC', crv: 'P-256', x: 'aaa', y: 'bbb' }
    tableResults.set('signing_keys', {
      data: [{ kid: 'key-2026-1', public_key_jwk: jwk }],
      error: null,
    })
    expect(await loadPublicKeys()).toEqual({ 'key-2026-1': jwk })
  })

  it('insertFlagged writes normalized row to flagged_tickets', async () => {
    await insertFlagged({
      ticketId: 'tkt-999888777',
      ticketRefId: 'tkt-999888777',
      issue: 'offline-reconciliation',
      busLabel: null,
      driverName: 'Babatunde Adeyemi',
    })
    expect(mockInsert).toHaveBeenCalledWith('flagged_tickets', {
      ticket_ref: 'SH-999888',
      ticket_id: 'tkt-999888777',
      issue: 'offline-reconciliation',
      bus: '—',
      driver: 'Babatunde',
      status: 'needs-review',
    })
  })

  it('evaluateOnlineScan blocks tampered, wrong-scope, stale refreshed nonce, and expired QR on active refreshed ticket', () => {
    const now = 1_700_000_000_000
    const payload: TicketCredentialV2 = {
      version: 2,
      kid: 'key-1',
      tid: 'tkt-1',
      sub: 'rider-1',
      rid: 'route-1',
      from: 'A',
      to: 'B',
      pax: 1,
      scope: 'online',
      iat: now - 10_000,
      exp: now + 80_000,
      nonce: 'nonce-current',
    }
    const activeRow = {
      id: 'tkt-1',
      state: 'active',
      expires_at: new Date(now + 80_000).toISOString(),
      credential_payload: { nonce: 'nonce-current' },
    }

    // Valid matching nonce -> redeem
    expect(evaluateOnlineScan({ ok: true, payload }, activeRow, now).action).toBe('redeem')

    // Tampered -> invalid
    expect(evaluateOnlineScan({ ok: false, reason: 'bad-signature' }, activeRow, now)).toEqual({
      action: 'return',
      response: { outcome: 'invalid', message: 'This QR is not a valid Shuttlr credential' },
    })

    // Wrong scope -> invalid
    expect(
      evaluateOnlineScan(
        { ok: true, payload: { ...payload, scope: 'invalid-scope' as 'online' } },
        activeRow,
        now,
      ),
    ).toMatchObject({ action: 'return', response: { outcome: 'invalid' } })

    // Stale refreshed QR (old nonce) -> rejected as expired without redeeming
    expect(
      evaluateOnlineScan(
        { ok: true, payload: { ...payload, nonce: 'nonce-old' } },
        activeRow,
        now,
      ),
    ).toMatchObject({ action: 'return', response: { outcome: 'expired', ticketId: 'tkt-1' } })

    // Expired QR presented against refreshed active ticket -> rejected as expired without redeeming
    expect(
      evaluateOnlineScan(
        { ok: false, reason: 'expired', payload: { ...payload, exp: now - 1_000 } },
        activeRow,
        now,
      ),
    ).toMatchObject({ action: 'return', response: { outcome: 'expired', ticketId: 'tkt-1' } })

    // Already-used ticket still delegates to redeem_ticket so duplicate is flagged
    expect(
      evaluateOnlineScan(
        { ok: false, reason: 'expired', payload: { ...payload, nonce: 'nonce-old' } },
        { ...activeRow, state: 'used' },
        now,
      ).action,
    ).toBe('redeem')

    // Gifted/rejected ticket defensively returns rejected (avoids SQL scans.result CHECK bug)
    expect(
      evaluateOnlineScan({ ok: true, payload }, { ...activeRow, state: 'gifted' }, now),
    ).toMatchObject({ action: 'return', response: { outcome: 'rejected' } })
  })

  it('parseSyncScans enforces batch size cap, rejects null elements, and safeIsoTimestamp avoids RangeError', () => {
    expect(() => parseSyncScans({ scans: [null] })).toThrow(/must be an object/)
    const oversized = Array.from({ length: MAX_SYNC_BATCH_SIZE + 1 }, (_, i) => ({
      id: `s-${i}`,
      qr: 'a.b',
      at: 1_700_000_000_000,
    }))
    expect(() => parseSyncScans({ scans: oversized })).toThrow(/maximum/)

    const parsed = parseSyncScans({
      scans: [{ id: 'act-9', qr: 'qr.sig', at: 1_700_000_000_000 }],
    })
    expect(parsed).toEqual([{ clientScanId: 'act-9', qr: 'qr.sig', at: 1_700_000_000_000 }])

    // Out-of-range Date ms must not throw RangeError
    expect(safeIsoTimestamp(1e20, 1_700_000_000_000)).toBe(new Date(1_700_000_000_000).toISOString())
    expect(safeIsoTimestamp(1_700_000_000_000)).toBe(new Date(1_700_000_000_000).toISOString())
  })

  it('classifyOfflineSyncScan enforces scope=offline and [iat,exp] + 5m future bounds', () => {
    const now = 1_700_000_100_000
    const offlinePayload: TicketCredentialV2 = {
      version: 2,
      kid: 'key-1',
      tid: 'tkt-off',
      sub: 'rider-1',
      rid: 'route-1',
      from: 'A',
      to: 'B',
      pax: 1,
      scope: 'offline',
      iat: now - 60_000,
      exp: now + 60_000,
      nonce: 'n1',
    }

    // Online-scope QR rejected in offline sync
    expect(
      classifyOfflineSyncScan({ ok: true, payload: { ...offlinePayload, scope: 'online' } }, now, now).kind,
    ).toBe('rejected')

    // Valid offline scan within window -> redeem
    expect(classifyOfflineSyncScan({ ok: true, payload: offlinePayload }, now, now).kind).toBe('redeem')

    // Out-of-window (before iat, after exp, >5m future, or absurd timestamp 1e20) -> out-of-window
    expect(classifyOfflineSyncScan({ ok: true, payload: offlinePayload }, offlinePayload.iat - 1, now).kind).toBe(
      'out-of-window',
    )
    expect(classifyOfflineSyncScan({ ok: true, payload: offlinePayload }, 1e20, now).kind).toBe('out-of-window')
    expect(
      classifyOfflineSyncScan(
        { ok: true, payload: { ...offlinePayload, exp: now + 600_000 } },
        now + 6 * 60_000,
        now,
      ).kind,
    ).toBe('out-of-window')
  })
})
