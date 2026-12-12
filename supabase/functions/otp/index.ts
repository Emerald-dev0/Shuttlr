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
import {
  ApiError,
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
} from '../_shared/errors.ts'
import {
  normalizeResetIdentifier,
  shouldReturnDevOtpCode,
} from '../_shared/otp.ts'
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
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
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
      // Fail loudly BEFORE creating a challenge when delivery cannot work.
      if (provider === 'sms') {
        if (!Deno.env.get('TERMII_API_KEY') || !Deno.env.get('TERMII_SENDER_ID')) {
          throw new ApiError('INVALID', 'OTP delivery not configured')
        }
      } else if (provider === 'email') {
        if (!Deno.env.get('RESEND_API_KEY') || !Deno.env.get('OTP_FROM_EMAIL')) {
          throw new ApiError('INVALID', 'OTP delivery not configured')
        }
      } else if (provider !== 'console') {
        throw new ApiError('INVALID', 'OTP delivery not configured')
      }

      const created = unwrap<{ challenge_id: string; code: string }>(
        await supabase.rpc('otp_create_challenge', {
          p_identifier: target,
          p_channel: channel,
          p_purpose: purpose,
        }),
      )

      if (provider === 'console') {
        // Console provider: delivery = server log (dev/staging only).
        console.log(`[otp:${channel}:${purpose}] code for ${target}: ${created.code}`)
      } else if (provider === 'sms') {
        const digits = target.replace(/\D/g, '')
        const to = digits.startsWith('0') ? `234${digits.slice(1)}` : digits
        const res = await fetch('https://api.ng.termii.com/api/sms/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: Deno.env.get('TERMII_API_KEY'),
            to,
            from: Deno.env.get('TERMII_SENDER_ID'),
            sms: `Your Shuttlr code is ${created.code}. It expires in 5 minutes.`,
            type: 'plain',
            channel: 'generic',
          }),
        })
        if (!res.ok) throw new ApiError('INVALID', 'Could not send the code. Try again.')
      } else {
        // email via Resend
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: Deno.env.get('OTP_FROM_EMAIL'),
            to: [target],
            subject: 'Your Shuttlr code',
            text: `Your Shuttlr code is ${created.code}. It expires in 5 minutes.`,
          }),
        })
        if (!res.ok) throw new ApiError('INVALID', 'Could not send the code. Try again.')
      }

      const includeDemoCode = shouldReturnDevOtpCode({
        OTP_PROVIDER: provider,
        OTP_DEV_RETURN_CODE: Deno.env.get('OTP_DEV_RETURN_CODE'),
        SUPABASE_URL: Deno.env.get('SUPABASE_URL'),
        SHUTTLR_ENV: Deno.env.get('SHUTTLR_ENV'),
      })
      return jsonResponse(
        {
          sent: true,
          ...(includeDemoCode ? { demoCode: created.code } : {}),
        },
        200,
        req,
      )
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
      return jsonResponse(
        {
          verified: result.verified === true,
          ...(result.grant_token ? { grantToken: result.grant_token } : {}),
        },
        200,
        req,
      )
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
      // Preserves hyphens in emails (e.g. a-b@oau.edu.ng) and uses parameterized .eq()
      // against only tables that have the matching column.
      const target = normalizeResetIdentifier(grant.identifier)

      let authId: string | null = null
      for (const table of target.tables) {
        const { data, error } = await supabase
          .from(table)
          .select('auth_id')
          .eq(target.column, target.value)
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
      return jsonResponse({ reset: true }, 200, req)
    }

    throw new ApiError('INVALID', `Unknown action: ${action}`)
  } catch (err) {
    return errorResponse(err, req)
  }
})
