/**
 * Pure safety & identifier helpers for the `otp` Edge Function (plan §8.1).
 * Keeps console OTP dev behavior intact while blocking `OTP_DEV_RETURN_CODE`
 * on production projects and preserving hyphens in email addresses.
 */
import { ApiError } from './errors.ts'

/** Public production Supabase project ref from `docs/RUNBOOK.md`. */
export const PROD_SUPABASE_PROJECT_REF = 'qdzpqokfczgpztvqnqzg'

/**
 * Determine whether `otp` (`action: 'request'`) may echo `demoCode` in the response.
 * Always returns `false` when:
 *  - `SHUTTLR_ENV` is `'prod'` or `'production'`
 *  - `SUPABASE_URL` points at the documented production project ref
 *  - `OTP_PROVIDER` is not `'console'`
 *  - `OTP_DEV_RETURN_CODE` is not `'1'`
 */
export function shouldReturnDevOtpCode(env: {
  OTP_PROVIDER?: string
  OTP_DEV_RETURN_CODE?: string
  SUPABASE_URL?: string
  SHUTTLR_ENV?: string
}): boolean {
  const shuttlrEnv = env.SHUTTLR_ENV?.trim().toLowerCase()
  if (shuttlrEnv === 'prod' || shuttlrEnv === 'production') return false
  if (env.SUPABASE_URL?.includes(PROD_SUPABASE_PROJECT_REF)) return false
  const provider = env.OTP_PROVIDER ?? 'console'
  return provider === 'console' && env.OTP_DEV_RETURN_CODE === '1'
}

export interface ResetIdentifierTarget {
  column: 'email' | 'phone'
  value: string
  tables: ReadonlyArray<'riders' | 'drivers' | 'admins'>
}

/**
 * Normalize a verified password-reset identifier without corrupting hyphenated
 * email addresses (e.g. `first-last@oau.edu.ng`), and pick only the tables that
 * actually possess the matching column (`drivers` has `phone` only; `admins` has `email` only).
 */
export function normalizeResetIdentifier(raw: string): ResetIdentifierTarget {
  const trimmed = raw.trim()
  if (!trimmed) throw new ApiError('INVALID', 'Invalid identifier')
  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase()
    if (!/^[^\s,()]+@[^\s,()]+$/.test(email)) {
      throw new ApiError('INVALID', 'Invalid identifier')
    }
    return { column: 'email', value: email, tables: ['riders', 'admins'] }
  }
  const phone = trimmed.replace(/[\s-]/g, '')
  if (!/^\+?[0-9]{7,15}$/.test(phone)) {
    throw new ApiError('INVALID', 'Invalid identifier')
  }
  return { column: 'phone', value: phone, tables: ['riders', 'drivers'] }
}
