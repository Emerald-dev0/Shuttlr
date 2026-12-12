/**
 * Supabase clients for Edge Functions (Deno runtime).
 * SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
 * auto-injected by the platform. The service-role client bypasses RLS —
 * only use it after the function has authenticated/authorised the caller.
 */
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2.120.0'
import { ApiError, type ApiErrorCode } from './errors.ts'

export function serviceClient(): SupabaseClient {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
}

export function anonClient(): SupabaseClient {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
}

/**
 * Unwrap a PostgREST/RPC result, mapping the `{code,message}` contract:
 * RPCs raise with DETAIL = ApiError code (plan §7.2); unique violations
 * (`23505`) fall back to `CONFLICT`.
 */
export function unwrap<T>(
  result: { data: T | null; error: { message: string; details?: string; code?: string } | null },
  fallbackMessage = 'Request failed',
): T {
  if (result.error) {
    const detailCode = result.error.details as ApiErrorCode | undefined
    const known: ApiErrorCode[] = [
      'OFFLINE', 'INVALID', 'UNAUTHORIZED', 'NOT_FOUND', 'CONFLICT',
      'FROZEN', 'INSUFFICIENT', 'EXPIRED', 'RATE_LIMITED',
    ]
    let resolved: ApiErrorCode = 'INVALID'
    if (detailCode && known.includes(detailCode)) {
      resolved = detailCode
    } else if (result.error.code === '23505') {
      resolved = 'CONFLICT'
    }
    throw new ApiError(resolved, result.error.message || fallbackMessage)
  }
  return result.data as T
}
