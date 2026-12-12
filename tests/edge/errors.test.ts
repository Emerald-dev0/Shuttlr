/**
 * Unit tests for `supabase/functions/_shared/errors.ts`.
 * Covers ApiErrorCode -> HTTP status mapping, JSON response envelopes,
 * unhandled error redaction, CORS allowlist reflection, and OPTIONS preflight.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  CORS_ALLOW_HEADERS,
  DEFAULT_ALLOWED_ORIGINS,
  ERROR_HTTP_STATUS,
  corsHeaders,
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
  resolveAllowedOrigins,
} from '../../supabase/functions/_shared/errors.ts'

afterEach(() => {
  vi.unstubAllGlobals()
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

  it('includes CORS headers on JSON and error responses for allowlisted origins (never wildcard)', () => {
    expect(resolveAllowedOrigins(undefined)).toEqual([...DEFAULT_ALLOWED_ORIGINS])
    expect(resolveAllowedOrigins('https://app.shuttlr.ng, *, https://staging.shuttlr.ng/')).toEqual([
      'https://app.shuttlr.ng',
      'https://staging.shuttlr.ng',
    ])

    const allowedReq = new Request('https://edge.test/payments', {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173' },
    })
    const okRes = jsonResponse({ ok: true }, 200, allowedReq)
    expect(okRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(okRes.headers.get('vary')).toBe('Origin')
    expect(okRes.headers.get('access-control-allow-headers')).toBe(CORS_ALLOW_HEADERS)

    const errRes = errorResponse(new ApiError('FROZEN', 'Frozen'), allowedReq)
    expect(errRes.status).toBe(403)
    expect(errRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(errRes.headers.get('vary')).toBe('Origin')

    // Disallowed origin must never be reflected (and never '*')
    const evilReq = new Request('https://edge.test/payments', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    })
    const evilHeaders = corsHeaders(evilReq)
    expect(evilHeaders['Access-Control-Allow-Origin']).toBeUndefined()
    expect(evilHeaders.Vary).toBe('Origin')
  })

  it('provides an OPTIONS CORS preflight handler returning 204 before auth', () => {
    const preflightReq = new Request('https://edge.test/scan-verify', {
      method: 'OPTIONS',
      headers: { Origin: 'http://127.0.0.1:5173' },
    })
    const preflightRes = handleCorsPreflight(preflightReq)
    expect(preflightRes).not.toBeNull()
    expect(preflightRes?.status).toBe(204)
    expect(preflightRes?.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173')
    expect(preflightRes?.headers.get('access-control-allow-methods')).toContain('OPTIONS')
    expect(preflightRes?.headers.get('access-control-allow-headers')).toContain('idempotency-key')

    const postReq = new Request('https://edge.test/scan-verify', { method: 'POST' })
    expect(handleCorsPreflight(postReq)).toBeNull()
  })
})
