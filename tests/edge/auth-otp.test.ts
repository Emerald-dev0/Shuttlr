/**
 * Unit tests for `supabase/functions/_shared/auth.ts` (driver-provision &
 * issue-credential freeze/unban policy) and `supabase/functions/_shared/otp.ts`
 * (prod OTP_DEV_RETURN_CODE guard & hyphen-safe reset identifier normalization).
 */
import { describe, expect, it } from 'vitest'
import {
  assertRiderNotFrozen,
  authorizeProvisionAction,
  banDurationForAction,
} from '../../supabase/functions/_shared/auth.ts'
import {
  PROD_SUPABASE_PROJECT_REF,
  normalizeResetIdentifier,
  shouldReturnDevOtpCode,
} from '../../supabase/functions/_shared/otp.ts'

describe('supabase/functions/_shared/auth.ts — locked freeze/unban policy', () => {
  it('enforces admin-only unban-user (non-admin cannot unban self or others)', () => {
    // Non-admin attempting self-unban -> UNAUTHORIZED
    expect(() =>
      authorizeProvisionAction({
        action: 'unban-user',
        callerAuthId: 'user-1',
        targetAuthId: 'user-1',
        isAdmin: false,
      }),
    ).toThrow(/Admins only/)

    // Non-admin attempting approve-driver -> UNAUTHORIZED
    expect(() =>
      authorizeProvisionAction({
        action: 'approve-driver',
        callerAuthId: 'user-1',
        isAdmin: false,
      }),
    ).toThrow(/Admins only/)

    // Admin unban & approve allowed
    expect(() =>
      authorizeProvisionAction({
        action: 'unban-user',
        callerAuthId: 'admin-1',
        targetAuthId: 'user-1',
        isAdmin: true,
      }),
    ).not.toThrow()
    expect(() =>
      authorizeProvisionAction({
        action: 'approve-driver',
        callerAuthId: 'admin-1',
        isAdmin: true,
      }),
    ).not.toThrow()
  })

  it('allows self-ban or admin-ban, rejects non-admin banning another user', () => {
    expect(() =>
      authorizeProvisionAction({
        action: 'ban-user',
        callerAuthId: 'user-1',
        targetAuthId: 'user-1',
        isAdmin: false,
      }),
    ).not.toThrow()

    expect(() =>
      authorizeProvisionAction({
        action: 'ban-user',
        callerAuthId: 'admin-1',
        targetAuthId: 'user-1',
        isAdmin: true,
      }),
    ).not.toThrow()

    expect(() =>
      authorizeProvisionAction({
        action: 'ban-user',
        callerAuthId: 'user-1',
        targetAuthId: 'user-2',
        isAdmin: false,
      }),
    ).toThrow(/Admins only/)
  })

  it('uses GoTrue ban_duration none (not 0h) for unban-user and 876000h for ban-user', () => {
    expect(banDurationForAction('ban-user')).toBe('876000h')
    expect(banDurationForAction('unban-user')).toBe('none')
  })

  it('assertRiderNotFrozen rejects frozen riders (blocking issue & refresh) and allows active riders', () => {
    expect(() => assertRiderNotFrozen('frozen')).toThrow(/frozen/i)
    expect(() => assertRiderNotFrozen('active')).not.toThrow()
  })
})

describe('supabase/functions/_shared/otp.ts — prod guard & identifier normalization', () => {
  it('blocks OTP_DEV_RETURN_CODE on production project ref or SHUTTLR_ENV=prod while preserving dev console behavior', () => {
    // Dev project with console + OTP_DEV_RETURN_CODE=1 -> allowed
    expect(
      shouldReturnDevOtpCode({
        OTP_PROVIDER: 'console',
        OTP_DEV_RETURN_CODE: '1',
        SUPABASE_URL: 'https://bbbiwdawiojuujqqpzhp.supabase.co',
      }),
    ).toBe(true)

    // Production project ref -> ALWAYS blocked even if OTP_DEV_RETURN_CODE=1
    expect(
      shouldReturnDevOtpCode({
        OTP_PROVIDER: 'console',
        OTP_DEV_RETURN_CODE: '1',
        SUPABASE_URL: `https://${PROD_SUPABASE_PROJECT_REF}.supabase.co`,
      }),
    ).toBe(false)

    // Explicit SHUTTLR_ENV=prod / production -> ALWAYS blocked
    expect(
      shouldReturnDevOtpCode({
        OTP_PROVIDER: 'console',
        OTP_DEV_RETURN_CODE: '1',
        SUPABASE_URL: 'https://bbbiwdawiojuujqqpzhp.supabase.co',
        SHUTTLR_ENV: 'prod',
      }),
    ).toBe(false)
    expect(
      shouldReturnDevOtpCode({
        OTP_PROVIDER: 'console',
        OTP_DEV_RETURN_CODE: '1',
        SHUTTLR_ENV: 'production',
      }),
    ).toBe(false)

    // Unset OTP_DEV_RETURN_CODE or non-console provider -> false
    expect(shouldReturnDevOtpCode({ OTP_PROVIDER: 'console' })).toBe(false)
    expect(shouldReturnDevOtpCode({ OTP_PROVIDER: 'sms', OTP_DEV_RETURN_CODE: '1' })).toBe(false)
  })

  it('preserves hyphens in email addresses and strips spaces/hyphens only on phone numbers', () => {
    expect(normalizeResetIdentifier('  Ada-Eze.Okafor@OAU-Campus.edu.ng  ')).toEqual({
      column: 'email',
      value: 'ada-eze.okafor@oau-campus.edu.ng',
      tables: ['riders', 'admins'],
    })

    expect(normalizeResetIdentifier(' +234 803-556-0490 ')).toEqual({
      column: 'phone',
      value: '+2348035560490',
      tables: ['riders', 'drivers'],
    })

    expect(() => normalizeResetIdentifier('   ')).toThrow()
    expect(() => normalizeResetIdentifier('bad,filter@x.com')).toThrow()
  })
})
