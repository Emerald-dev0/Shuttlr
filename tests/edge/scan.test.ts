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

vi.mock('jsr:@supabase/supabase-js@2', () => ({
  createClient: vi.fn(() => ({
    auth: { getUser: mockGetUser },
    from: (table: string) => makeQueryBuilder(table),
  })),
}))

import { ApiError } from '../../supabase/functions/_shared/errors.ts'
import { unwrap } from '../../supabase/functions/_shared/supabase.ts'
import {
  callerDriver,
  flaggedRef,
  insertFlagged,
  loadPublicKeys,
  outcomeMessage,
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

  // Known defect (fixed in Task 5): supabase/functions/_shared/supabase.ts:35-42 ignores
  // `result.error.code` (SQLSTATE), mapping Postgres unique violations (`23505`) to `INVALID`
  // instead of `CONFLICT` as required by BACKEND_PLAN §7.2 (L324-325).
  it.fails('maps SQLSTATE 23505 unique violations to ApiError(CONFLICT)', () => {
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

  // Known defect (fixed in Task 5): supabase/functions/_shared/scan.ts:101-106 calls
  // `toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })` WITHOUT
  // `timeZone: 'Africa/Lagos'`, rendering UTC in Edge Functions instead of Lagos time
  // (BACKEND_PLAN §2.2 #14). Asserts the `timeZone` option directly so this check is
  // independent of the test host's local timezone.
  it.fails('formats already-used timestamp explicitly in Africa/Lagos timezone', () => {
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

  // Known defect (fixed in Task 5): supabase/functions/_shared/scan.ts:26-36 selects
  // `id, full_name, verification, bus_id` and checks `verification === 'approved'`,
  // but never selects or checks `drivers.status === 'frozen'` (BACKEND_PLAN §6.3, §8.1).
  it.fails('callerDriver rejects a frozen approved driver with FROZEN', async () => {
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
})
