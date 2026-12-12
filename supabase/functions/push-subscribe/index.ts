/**
 * Browser push subscription management (plan §8.9). JWT-authenticated.
 * Honest durability: `durable` is true only when VAPID is configured AND
 * the subscription was stored — otherwise the UI keeps its "local
 * delivery" copy and we never fake a remote push.
 */
import {
  ApiError,
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
} from '../_shared/errors.ts'
import { unwrap, anonClient, serviceClient } from '../_shared/supabase.ts'
import { resolveVapidKeys, validatePushEndpoint } from '../_shared/webpush.ts'

type JsonRecord = Record<string, unknown>

async function callerProfileId(req: Request): Promise<string> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token || token === Deno.env.get('SUPABASE_ANON_KEY')) {
    throw new ApiError('UNAUTHORIZED', 'Not signed in')
  }
  const { data, error } = await anonClient().auth.getUser(token)
  if (error || !data.user) throw new ApiError('UNAUTHORIZED', 'Invalid session')
  const service = serviceClient()
  for (const table of ['riders', 'drivers', 'admins'] as const) {
    const row = unwrap<Record<string, unknown> | null>(
      await service.from(table).select('id').eq('auth_id', data.user.id).maybeSingle(),
    )
    if (row) return String(row.id)
  }
  throw new ApiError('UNAUTHORIZED', 'No profile for this account')
}

function requireString(body: JsonRecord, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || value === '') {
    throw new ApiError('INVALID', `Missing ${key}`)
  }
  return value
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as JsonRecord
    const action = body.action
    const userId = await callerProfileId(req)
    const service = serviceClient()
    const vapidReady = resolveVapidKeys({
      VAPID_PUBLIC_KEY: Deno.env.get('VAPID_PUBLIC_KEY'),
      VAPID_PRIVATE_KEY: Deno.env.get('VAPID_PRIVATE_KEY'),
      VAPID_SUBJECT: Deno.env.get('VAPID_SUBJECT'),
    }) !== null

    if (action === 'subscribe') {
      const subscription = body.subscription as JsonRecord | undefined
      if (!subscription || typeof subscription !== 'object') {
        throw new ApiError('INVALID', 'Missing subscription')
      }
      const endpoint = requireString(subscription, 'endpoint')
      // SSRF guard: https only, no private/localhost IPs, allowlisted push host suffixes.
      validatePushEndpoint(endpoint)
      const keys = subscription.keys as JsonRecord | undefined
      if (!keys || typeof keys !== 'object') {
        throw new ApiError('INVALID', 'Missing subscription keys')
      }
      const p256dh = requireString(keys, 'p256dh')
      const auth = requireString(keys, 'auth')
      // Validate shapes eagerly: p256dh must be a 65-byte uncompressed P-256
      // point (importable), auth a 16-byte secret. Garbage rows would
      // otherwise poison dispatch retries for days.
      try {
        const decode = (s: string) =>
          Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
        const raw = decode(p256dh)
        if (raw.length !== 65 || raw[0] !== 4) throw new Error('bad p256dh length')
        await crypto.subtle.importKey(
          'raw',
          raw as BufferSource,
          { name: 'ECDH', namedCurve: 'P-256' },
          false,
          [],
        )
        if (decode(auth).length !== 16) throw new Error('bad auth length')
      } catch {
        throw new ApiError('INVALID', 'Invalid subscription keys')
      }

      const { error } = await service.from('push_subscriptions').upsert(
        { user_id: userId, endpoint, keys: { p256dh, auth } },
        { onConflict: 'endpoint' },
      )
      if (error) throw new ApiError('INVALID', error.message)
      return jsonResponse({ durable: vapidReady }, 200, req)
    }

    if (action === 'unsubscribe') {
      const endpoint = requireString(body, 'endpoint')
      const { error } = await service
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', endpoint)
        .eq('user_id', userId)
      if (error) throw new ApiError('INVALID', error.message)
      return jsonResponse({ durable: vapidReady }, 200, req)
    }

    throw new ApiError('INVALID', `Unknown action: ${String(action)}`)
  } catch (err) {
    return errorResponse(err, req)
  }
})
