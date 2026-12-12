/**
 * Error contract and CORS allowlist helpers shared by all Edge Functions
 * (plan §7.2, §14). Mirrors the ApiError codes in src/server/shared.ts.
 * Framework-free: safe in Deno (Edge) and in Node tests.
 */

export type ApiErrorCode =
  | 'OFFLINE'
  | 'INVALID'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'FROZEN'
  | 'INSUFFICIENT'
  | 'EXPIRED'
  | 'RATE_LIMITED'

export class ApiError extends Error {
  code: ApiErrorCode

  constructor(code: ApiErrorCode, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export const ERROR_HTTP_STATUS: Record<ApiErrorCode, number> = {
  INVALID: 400,
  UNAUTHORIZED: 401,
  FROZEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INSUFFICIENT: 402,
  EXPIRED: 410,
  RATE_LIMITED: 429,
  // Client-side only in practice; mapped so the type is total.
  OFFLINE: 503,
}

/** Default dev origins matching `vite.config.ts` (`port: 5173`). Never wildcard `*`. */
export const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const

export const CORS_ALLOW_HEADERS =
  'authorization, apikey, content-type, x-client-info, idempotency-key'
export const CORS_ALLOW_METHODS = 'GET, POST, OPTIONS'

function readAllowedOriginsEnv(): string | undefined {
  const denoGlobal = (globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }).Deno
  return denoGlobal?.env?.get('ALLOWED_ORIGINS')
}

/** Parse comma-separated `ALLOWED_ORIGINS`, falling back to local dev origins only. */
export function resolveAllowedOrigins(rawEnv?: string): string[] {
  const raw = rawEnv ?? readAllowedOriginsEnv()
  if (!raw || raw.trim() === '') return [...DEFAULT_ALLOWED_ORIGINS]
  const parsed = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.length > 0 && o !== '*')
  return parsed.length > 0 ? parsed : [...DEFAULT_ALLOWED_ORIGINS]
}

/**
 * Build CORS response headers for a browser-called Edge Function.
 * Reflects `Origin` ONLY if it exactly matches `resolveAllowedOrigins()` (never `*`).
 * Always emits `Vary: Origin`.
 */
export function corsHeaders(req?: Request, allowedOriginsEnv?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
  }
  const origin = req?.headers.get('Origin')?.trim().replace(/\/+$/, '')
  if (origin) {
    const allowed = resolveAllowedOrigins(allowedOriginsEnv)
    if (allowed.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin
    }
  }
  return headers
}

/**
 * Handle CORS `OPTIONS` preflight before auth checks in browser-called Edge Functions.
 * Returns a 204 Response for `OPTIONS`, or `null` for all other methods.
 * Note: whether Supabase's Edge gateway permits unauthenticated `OPTIONS` through on
 * `verify_jwt=true` functions is UNVERIFIED locally and must be checked live.
 */
export function handleCorsPreflight(req: Request, allowedOriginsEnv?: string): Response | null {
  if (req.method !== 'OPTIONS') return null
  return new Response(null, {
    status: 204,
    headers: corsHeaders(req, allowedOriginsEnv),
  })
}

/** JSON success response (bare resource, matching the mock's return shapes). */
export function jsonResponse(body: unknown, status = 200, req?: Request): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(req ? corsHeaders(req) : {}),
  }
  return new Response(JSON.stringify(body), { status, headers })
}

/** Map any thrown value to the `{code, message}` error envelope (with CORS when `req` is passed). */
export function errorResponse(err: unknown, req?: Request): Response {
  if (err instanceof ApiError) {
    return jsonResponse(
      { code: err.code, message: err.message },
      ERROR_HTTP_STATUS[err.code],
      req,
    )
  }
  // Never leak internals: log server-side, return a generic code the UI handles.
  console.error('unhandled edge error', err)
  return jsonResponse({ code: 'INVALID', message: 'Unexpected server error' }, 500, req)
}
