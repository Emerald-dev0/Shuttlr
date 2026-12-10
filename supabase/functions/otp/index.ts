/**
 * OTP + password-reset Edge function (plan §8.1). Public (verify_jwt=false):
 * signup phone-verification and forgot-password run before authentication.
 * All state lives in Postgres RPCs; this function only delivers codes and
 * performs the Auth-Admin password update after a verified reset grant.
 *
 * Actions:
 *  - request        {channel, target, purpose} -> {sent, demoCode?}
 *  - verify         {channel, target, purpose, code} -> {verified, grantToken?}
 *  - reset-complete {grantToken, newPassword} -> {reset:true}
 */
import { ApiError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { serviceClient, unwrap } from '../_shared/supabase.ts'

type OtpChannel = 'phone' | 'email'
type OtpPurpose = 'verify' | 'reset'

function requireString(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ApiError('INVALID', `Missing ${key}`)
  }
  return value
}

function parseChannel(body: Record<string, unknown>): OtpChannel {
  const channel = requireString(body, 'channel')
  if (channel !== 'phone' && channel !== 'email') {
    throw new ApiError('INVALID', 'channel must be phone or email')
  }
  return channel
}

function parsePurpose(body: Record<string, unknown>): OtpPurpose {
  const purpose = typeof body.purpose === 'string' ? body.purpose : 'verify'
  if (purpose !== 'verify' && purpose !== 'reset') {
    throw new ApiError('INVALID', 'purpose must be verify or reset')
  }
  return purpose
}

Deno.serve(async (req) => {
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as Record<string, unknown>
    const action = requireString(body, 'action')
    const supabase = serviceClient()

    if (action === 'request') {
      const channel = parseChannel(body)
      const target = requireString(body, 'target')
      const purpose = parsePurpose(body)
      const provider = Deno.env.get('OTP_PROVIDER') ?? 'console'
      if (provider !== 'console') {
        // Real SMS/email providers land in Phase 11; fail loudly instead of
        // silently accepting codes nobody received (plan §8.1).
        throw new ApiError('INVALID', 'OTP delivery not configured')
      }

      const created = unwrap<{ challenge_id: string; code: string }>(
        await supabase.rpc('otp_create_challenge', {
          p_identifier: target,
          p_channel: channel,
          p_purpose: purpose,
        }),
      )
      // Console provider: delivery = server log (dev/staging only).
      console.log(`[otp:${channel}:${purpose}] code for ${target}: ${created.code}`)

      const devReturnCode = Deno.env.get('OTP_DEV_RETURN_CODE') === '1'
      return jsonResponse({
        sent: true,
        ...(devReturnCode ? { demoCode: created.code } : {}),
      })
    }

    if (action === 'verify') {
      const channel = parseChannel(body)
      const target = requireString(body, 'target')
      const purpose = parsePurpose(body)
      const code = requireString(body, 'code')
      const result = unwrap<{ verified: boolean; grant_token?: string }>(
        await supabase.rpc('otp_verify', {
          p_identifier: target,
          p_channel: channel,
          p_purpose: purpose,
          p_code: code,
        }),
      )
      return jsonResponse({
        verified: result.verified === true,
        ...(result.grant_token ? { grantToken: result.grant_token } : {}),
      })
    }

    if (action === 'reset-complete') {
      const grantToken = requireString(body, 'grantToken')
      const newPassword = requireString(body, 'newPassword')
      if (newPassword.length < 8) {
        throw new ApiError('INVALID', 'Password must be at least 8 characters')
      }

      const grant = unwrap<{ identifier: string }>(
        await supabase.rpc('consume_reset_grant', { p_token: grantToken }),
      )
      const identifier = grant.identifier.replace(/[\s-]/g, '')
      if (!/^[^\s,()]+$/.test(identifier)) {
        throw new ApiError('INVALID', 'Invalid identifier')
      }

      // Resolve identifier -> Auth user (email for riders/admins, phone for drivers).
      let authId: string | null = null
      for (const table of ['riders', 'drivers', 'admins'] as const) {
        const { data, error } = await supabase
          .from(table)
          .select('auth_id')
          .or(`email.eq.${identifier},phone.eq.${identifier}`)
          .not('auth_id', 'is', null)
          .limit(1)
        if (error) throw new ApiError('INVALID', error.message)
        authId = (data?.[0]?.auth_id as string | undefined) ?? null
        if (authId) break
      }
      if (!authId) {
        // Enumeration-safe: never reveal whether the account exists.
        throw new ApiError('UNAUTHORIZED', 'Reset link expired or already used')
      }

      const { error } = await supabase.auth.admin.updateUserById(authId, {
        password: newPassword,
      })
      if (error) throw new ApiError('INVALID', error.message)
      return jsonResponse({ reset: true })
    }

    throw new ApiError('INVALID', `Unknown action: ${action}`)
  } catch (err) {
    return errorResponse(err)
  }
})
