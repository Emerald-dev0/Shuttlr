/**
 * Error contract shared by all Edge Functions (plan §7.2).
 * Mirrors the ApiError codes in src/server/shared.ts that the UI branches on.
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

/** JSON success response (bare resource, matching the mock's return shapes). */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** Map any thrown value to the `{code, message}` error envelope. */
export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return jsonResponse(
      { code: err.code, message: err.message },
      ERROR_HTTP_STATUS[err.code],
    )
  }
  // Never leak internals: log server-side, return a generic code the UI handles.
  console.error('unhandled edge error', err)
  return jsonResponse({ code: 'INVALID', message: 'Unexpected server error' }, 500)
}
