/**
 * Push outbox drain (plan §8.9). Invoked every minute by pg_cron via
 * pg_net with the legacy service-role JWT from Vault (verify_jwt=true at
 * the gateway; the service_role claim check below is defence-in-depth).
 * Preference-gated:
 * a user without push enabled (or with the category off) gets inbox-only
 * delivery and the outbox row completes as sent. Dead subscriptions
 * (404/410) are pruned; transient failures retry up to 3 attempts.
 */
import { ApiError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { serviceClient, unwrap } from '../_shared/supabase.ts'
import {
  InvalidSubscriptionError,
  resolveVapidKeys,
  sendPush,
  type PushSubscription,
} from '../_shared/webpush.ts'

const MAX_ATTEMPTS = 3

Deno.serve(async (req) => {
  try {
    // verify_jwt=true (gateway): the Bearer legacy service-role JWT is
    // signature-verified by the platform before it reaches us; we then
    // require the service_role claim. (The injected SUPABASE_SERVICE_ROLE_KEY
    // env is a new-format secret key that external callers cannot know, so
    // bearer comparison against env does not work for cron — gateway JWT
    // verification is the intended gate.)
    const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    let authed = false
    if (bearer && bearer.split('.').length === 3) {
      try {
        const payload = JSON.parse(
          atob(bearer.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')),
        ) as Record<string, unknown>
        authed = payload.role === 'service_role'
      } catch {
        authed = false
      }
    }
    if (!authed) {
      throw new ApiError('UNAUTHORIZED', 'Invalid dispatch bearer')
    }

    const vapid = resolveVapidKeys({
      VAPID_PUBLIC_KEY: Deno.env.get('VAPID_PUBLIC_KEY'),
      VAPID_PRIVATE_KEY: Deno.env.get('VAPID_PRIVATE_KEY'),
      VAPID_SUBJECT: Deno.env.get('VAPID_SUBJECT'),
    })
    if (!vapid) {
      // Honest no-op: rows stay pending until VAPID exists (never fake-sent).
      return jsonResponse({ skipped: 'vapid not configured', processed: 0 })
    }

    const service = serviceClient()
    const rows = unwrap<Array<Record<string, unknown>>>(
      await service
        .from('push_outbox')
        .select('id, notification_id, user_id, attempts')
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .limit(50),
    )

    let sent = 0
    let dead = 0
    for (const row of rows) {
      const outboxId = String(row.id)
      const notification = unwrap<Record<string, unknown> | null>(
        await service
          .from('notifications')
          .select('category, title, body, url')
          .eq('id', String(row.notification_id))
          .maybeSingle(),
      )
      if (!notification) {
        await service.from('push_outbox').update({ status: 'dead' }).eq('id', outboxId)
        dead += 1
        continue
      }

      const prefs = unwrap<Record<string, unknown> | null>(
        await service
          .from('notification_preferences')
          .select('*')
          .eq('user_id', String(row.user_id))
          .maybeSingle(),
      )
      const category = String(notification.category)
      const pushEnabled = prefs ? prefs.push_enabled === true : false
      const categoryEnabled = prefs ? prefs[category] !== false : true
      if (!pushEnabled || !categoryEnabled) {
        await service.from('push_outbox').update({ status: 'sent' }).eq('id', outboxId)
        sent += 1
        continue
      }

      const subs = unwrap<Array<Record<string, unknown>>>(
        await service
          .from('push_subscriptions')
          .select('endpoint, keys')
          .eq('user_id', String(row.user_id)),
      )
      if (subs.length === 0) {
        await service.from('push_outbox').update({ status: 'sent' }).eq('id', outboxId)
        sent += 1
        continue
      }

      const payload = JSON.stringify({
        title: notification.title,
        body: notification.body,
        url: notification.url ?? '/app/notifications',
      })
      let allDelivered = true
      for (const sub of subs) {
        const subscription = {
          endpoint: String(sub.endpoint),
          keys: sub.keys as PushSubscription['keys'],
        }
        let status = 0
        try {
          status = await sendPush(subscription, payload, vapid)
        } catch (err) {
          if (err instanceof InvalidSubscriptionError) {
            // Permanently unusable keys: prune like a dead endpoint.
            await service
              .from('push_subscriptions')
              .delete()
              .eq('endpoint', subscription.endpoint)
              .eq('user_id', String(row.user_id))
            continue
          }
          status = 0
        }
        if (status >= 200 && status < 300) continue
        if (status === 404 || status === 410) {
          await service
            .from('push_subscriptions')
            .delete()
            .eq('endpoint', subscription.endpoint)
            .eq('user_id', String(row.user_id))
          continue
        }
        allDelivered = false
      }

      if (allDelivered) {
        await service.from('push_outbox').update({ status: 'sent' }).eq('id', outboxId)
        sent += 1
      } else {
        const attempts = Number(row.attempts ?? 0) + 1
        await service
          .from('push_outbox')
          .update(attempts >= MAX_ATTEMPTS ? { status: 'dead', attempts } : { attempts })
          .eq('id', outboxId)
        if (attempts >= MAX_ATTEMPTS) dead += 1
      }
    }

    return jsonResponse({ processed: rows.length, sent, dead })
  } catch (err) {
    return errorResponse(err)
  }
})
