/**
 * Driver provisioning + account ban administration (plan §8.1, §8.7).
 * JWT-authenticated (verify_jwt default). The caller is resolved from the
 * Bearer token; service-role operations happen only after authorisation:
 *
 *  - approve-driver {applicationId, tempPassword?, busId?}  (admin only)
 *      Creates the phone Auth user, then calls admin_review_application
 *      RPC *as the admin* (user JWT) so is_admin() holds in SQL.
 *      Compensates by deleting the Auth user if the RPC fails.
 *      Returns the temporary password once for out-of-band handover.
 *  - ban-user {authId}   (self or admin)  — freeze companion (§8.1)
 *  - unban-user {authId} (admin only)
 */
import { createClient } from 'jsr:@supabase/supabase-js@2.120.0'
import {
  authorizeProvisionAction,
  banDurationForAction,
} from '../_shared/auth.ts'
import {
  ApiError,
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
} from '../_shared/errors.ts'
import { anonClient, serviceClient, unwrap } from '../_shared/supabase.ts'

type JsonRecord = Record<string, unknown>

function requireString(body: JsonRecord, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ApiError('INVALID', `Missing ${key}`)
  }
  return value
}

/** '+234 803...' / '+234803...' -> '234803...' (GoTrue phone format). */
function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, '')
}

/** Resolve the caller from the Authorization header via GoTrue. */
async function caller(req: Request) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token || token === Deno.env.get('SUPABASE_ANON_KEY')) {
    throw new ApiError('UNAUTHORIZED', 'Not signed in')
  }
  const client = anonClient()
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) throw new ApiError('UNAUTHORIZED', 'Invalid session')
  return { user: data.user, token }
}

/** A JWT-scoped client acting as the caller (RLS + is_admin() apply). */
function asUser(token: string) {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    },
  )
}

async function isAdminAuthUser(authUserId: string): Promise<boolean> {
  const service = serviceClient()
  const { data, error } = await service
    .from('admins')
    .select('id')
    .eq('auth_id', authUserId)
    .limit(1)
  if (error) throw new ApiError('INVALID', error.message)
  return Boolean(data && data.length > 0)
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as JsonRecord
    const action = requireString(body, 'action')
    const { user, token } = await caller(req)
    const service = serviceClient()

    if (action === 'approve-driver') {
      authorizeProvisionAction({
        action: 'approve-driver',
        callerAuthId: user.id,
        isAdmin: await isAdminAuthUser(user.id),
      })
      const applicationId = requireString(body, 'applicationId')
      const busId = typeof body.busId === 'string' ? body.busId : null
      const tempPassword =
        typeof body.tempPassword === 'string' && body.tempPassword.length >= 8
          ? body.tempPassword
          : `Tmp-${crypto.randomUUID().slice(0, 8)}!9x`

      const application = unwrap<Record<string, unknown> | null>(
        await service
          .from('driver_applications')
          .select('*')
          .eq('id', applicationId)
          .maybeSingle(),
      )
      if (!application) throw new ApiError('NOT_FOUND', 'Application not found')
      if (application.status !== 'pending') {
        throw new ApiError('CONFLICT', 'Application already reviewed')
      }
      const phone = phoneDigits(String(application.phone ?? ''))
      if (phone.length < 7) throw new ApiError('INVALID', 'Application has no usable phone')

      const { data: created, error: createError } =
        await service.auth.admin.createUser({
          phone,
          password: tempPassword,
          phone_confirm: true,
          user_metadata: {
            role: 'driver',
            full_name: String(application.full_name ?? ''),
          },
        })
      if (createError || !created.user) {
        throw new ApiError('INVALID', createError?.message ?? 'Could not provision driver login')
      }
      const authId = created.user.id

      try {
        const reviewed = unwrap<Record<string, unknown>>(
          await asUser(token).rpc('admin_review_application', {
            p_application_id: applicationId,
            p_decision: 'approved',
            p_auth_id: authId,
            p_bus_id: busId,
          }),
        )
        return jsonResponse(
          {
            approved: true,
            driverId: reviewed.driver_id,
            authId,
            // Returned once for out-of-band handover to the driver (§8.7).
            tempPassword,
          },
          200,
          req,
        )
      } catch (err) {
        // Compensation: no orphan login for an unapproved driver.
        await service.auth.admin.deleteUser(authId).catch(() => undefined)
        throw err
      }
    }

    if (action === 'ban-user' || action === 'unban-user') {
      const targetAuthId = requireString(body, 'authId')
      // Locked policy: unban-user is strictly admin-only; ban-user allows self or admin.
      authorizeProvisionAction({
        action,
        callerAuthId: user.id,
        targetAuthId,
        isAdmin: await isAdminAuthUser(user.id),
      })
      const { error } = await service.auth.admin.updateUserById(targetAuthId, {
        ban_duration: banDurationForAction(action),
      })
      if (error) throw new ApiError('INVALID', error.message)
      // On self-freeze, also revoke all existing sessions globally via GoTrue Admin signOut.
      // (When an admin freezes another user, GoTrue's ban_duration blocks refresh/re-login
      //  and RPCs/Edge functions re-check profile status='frozen' on every call.)
      if (action === 'ban-user' && user.id === targetAuthId) {
        await service.auth.admin.signOut(token, 'global').catch(() => undefined)
      }
      return jsonResponse(
        action === 'ban-user' ? { banned: true } : { banned: false },
        200,
        req,
      )
    }

    throw new ApiError('INVALID', `Unknown action: ${action}`)
  } catch (err) {
    return errorResponse(err, req)
  }
})
