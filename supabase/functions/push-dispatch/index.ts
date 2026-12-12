/**
 * Push outbox drain (plan §8.9). Invoked every minute by pg_cron via
 * pg_net with the legacy service-role JWT from Vault (`push_dispatch_bearer`).
 *
 * SECURITY / GATEWAY RELIANCE:
 *   `supabase/config.jsonc:487-489` sets `verify_jwt: true` for this function.
 *   Never deploy `push-dispatch` with `--no-verify-jwt` — this function relies on
 *   Supabase's Edge gateway to signature-verify the Bearer JWT before executing,
 *   and then checks `payload.role === 'service_role'` as defence-in-depth.
 *   (The platform-injected `SUPABASE_SERVICE_ROLE_KEY` env differs from the
 *   legacy Vault JWT used by pg_cron, so direct env-string comparison would break
 *   the cron caller; see `20261210161000_fix_push_cron_auth.sql`.)
 *
 * RACE MITIGATION:
 *   Before sending each outbox item, this worker performs a conditional
 *   optimistic claim (`UPDATE push_outbox SET attempts = prev + 1 WHERE id = $1
 *   AND status = 'pending' AND attempts = $prev RETURNING id`) so overlapping
 *   cron invocations skip already-claimed rows. True `FOR UPDATE SKIP LOCKED`
 *   batch claiming requires a SQL RPC (tracked under SQL-dependent items).
 */
import { ApiError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { serviceClient, unwrap } from '../_shared/supabase.ts'
import {
  InvalidSubscriptionError,
  isServiceRoleDispatchBearer,
  resolveVapidKeys,
  sendPush,
  type PushSubscription,
} from '../_shared/webpush.ts'

const MAX_ATTEMPTS = 3

function checkWriteError(context: string, error: { message: string } | null): void {
  if (error) {
    console.error(`[push-dispatch] DB write failed (${context}):`, error.message)
    throw new ApiError('INVALID', `Push outbox update failed (${context})`)
  }
}

Deno.serve(async (req) => {
  try {
    if (!isServiceRoleDispatchBearer(req.headers.get('Authorization'))) {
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
    let skipped = 0
    for (const row of rows) {
      const outboxId = String(row.id)
      const prevAttempts = Number(row.attempts ?? 0)
      const nextAttempts = prevAttempts + 1

      // Optimistic conditional claim before sending to prevent overlapping cron double-sends.
      const claimed = unwrap<{ id: string } | null>(
        await service
          .from('push_outbox')
          .update({ attempts: nextAttempts })
          .eq('id', outboxId)
          .eq('status', 'pending')
          .eq('attempts', prevAttempts)
          .select('id')
          .maybeSingle(),
      )
      if (!claimed) {
        skipped += 1
        continue
      }

      const notification = unwrap<Record<string, unknown> | null>(
        await service
          .from('notifications')
          .select('category, title, body, url')
          .eq('id', String(row.notification_id))
          .maybeSingle(),
      )
      if (!notification) {
        const { error } = await service
          .from('push_outbox')
          .update({ status: 'dead' })
          .eq('id', outboxId)
          .eq('status', 'pending')
        checkWriteError('mark-missing-notification-dead', error)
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
        const { error } = await service
          .from('push_outbox')
          .update({ status: 'sent' })
          .eq('id', outboxId)
          .eq('status', 'pending')
        checkWriteError('mark-pref-gated-sent', error)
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
        const { error } = await service
          .from('push_outbox')
          .update({ status: 'sent' })
          .eq('id', outboxId)
          .eq('status', 'pending')
        checkWriteError('mark-no-subs-sent', error)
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
            const { error } = await service
              .from('push_subscriptions')
              .delete()
              .eq('endpoint', subscription.endpoint)
              .eq('user_id', String(row.user_id))
            checkWriteError('prune-invalid-sub', error)
            continue
          }
          status = 0
        }
        if (status >= 200 && status < 300) continue
        if (status === 404 || status === 410) {
          const { error } = await service
            .from('push_subscriptions')
            .delete()
            .eq('endpoint', subscription.endpoint)
            .eq('user_id', String(row.user_id))
          checkWriteError('prune-dead-sub', error)
          continue
        }
        allDelivered = false
      }

      if (allDelivered) {
        const { error } = await service
          .from('push_outbox')
          .update({ status: 'sent' })
          .eq('id', outboxId)
          .eq('status', 'pending')
        checkWriteError('mark-delivered-sent', error)
        sent += 1
      } else if (nextAttempts >= MAX_ATTEMPTS) {
        const { error } = await service
          .from('push_outbox')
          .update({ status: 'dead' })
          .eq('id', outboxId)
          .eq('status', 'pending')
        checkWriteError('mark-exhausted-dead', error)
        dead += 1
      }
    }

    return jsonResponse({ processed: rows.length - skipped, sent, dead, skipped })
  } catch (err) {
    return errorResponse(err)
  }
})
