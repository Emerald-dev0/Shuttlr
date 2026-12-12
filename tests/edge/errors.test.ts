/**
 * Unit tests for `supabase/functions/_shared/errors.ts`.
 * Covers ApiErrorCode -> HTTP status mapping, JSON response envelopes,
 * unhandled error redaction, and CORS/OPTIONS defect pins.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as errorsMod from '../../supabase/functions/_shared/errors.ts'
import {
  ApiError,
  ERROR_HTTP_STATUS,
  errorResponse,
  jsonResponse,
} from '../../supabase/functions/_shared/errors.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('supabase/functions/_shared/errors.ts', () => {
  it('maps every ApiErrorCode to its configured HTTP status', () => {
    expect(ERROR_HTTP_STATUS).toEqual({
      INVALID: 400,
      UNAUTHORIZED: 401,
      FROZEN: 403,
      NOT_FOUND: 404,
      CONFLICT: 409,
      INSUFFICIENT: 402,
      EXPIRED: 410,
      RATE_LIMITED: 429,
      OFFLINE: 503,
    })
  })

  it('builds JSON success responses with bare payload and application/json content-type', async () => {
    const res = jsonResponse({ ok: true, count: 3 })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(await res.json()).toEqual({ ok: true, count: 3 })

    const created = jsonResponse({ id: 'x' }, 201)
    expect(created.status).toBe(201)
  })

  it('serializes ApiError instances to {code, message} with matching status', async () => {
    const res = errorResponse(new ApiError('INSUFFICIENT', 'Not enough tickets'))
    expect(res.status).toBe(402)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(await res.json()).toEqual({ code: 'INSUFFICIENT', message: 'Not enough tickets' })
  })

  it('redacts unexpected non-ApiError exceptions as 500 INVALID without leaking internals', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const res = errorResponse(new Error('sensitive postgres password detail'))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ code: 'INVALID', message: 'Unexpected server error' })
    expect(errSpy).toHaveBeenCalledTimes(1)
  })

  // Discrepancy requiring lead decision: BACKEND_PLAN §7.2 (L330) & §11 (L808) state wrong-role /
  // non-admin requests return HTTP 403 with code UNAUTHORIZED, whereas `_shared/errors.ts:30` maps
  // `UNAUTHORIZED` strictly to 401.
  it.todo(
    'wrong-role authorization errors return HTTP 403 with code UNAUTHORIZED (BACKEND_PLAN §7.2 vs _shared/errors.ts:30 — awaits lead decision)',
  )

  // Known defect (fixed in Task 5): supabase/functions/_shared/errors.ts:42-47 sets only
  // `content-type: application/json` and emits no CORS headers (`Access-Control-Allow-Origin` /
  // `Access-Control-Allow-Headers`), blocking browser `supabase.functions.invoke(...)` calls.
  it.fails('includes CORS headers on JSON responses for allowlisted origins', () => {
    const res = jsonResponse({ ok: true })
    expect(res.headers.get('access-control-allow-origin')).toBeTruthy()
    expect(res.headers.get('access-control-allow-headers')).toBeTruthy()
  })

  // Known defect (fixed in Task 5): supabase/functions/_shared/errors.ts:1-60 exports no
  // `OPTIONS` preflight handler for browser CORS requests across the 10 Edge Functions.
  it.fails('provides an OPTIONS CORS preflight handler in _shared/errors.ts', () => {
    const mod = errorsMod as Record<string, unknown>
    const hasPreflightHelper =
      typeof mod.corsPreflight === 'function' ||
      typeof mod.handleCors === 'function' ||
      typeof mod.optionsResponse === 'function'
    expect(hasPreflightHelper).toBe(true)
  })
})
