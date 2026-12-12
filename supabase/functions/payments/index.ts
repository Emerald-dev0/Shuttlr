/**
 * Wallet top-up initiation/confirmation (plan §8.3). JWT-authenticated.
 * The wallet is never credited here: initiate only creates a pending
 * intent via the gateway adapter; confirm verifies with the gateway and
 * delegates the single credit path (settle_payment RPC, service role).
 *
 * Actions:
 *  - initiate   {amount}              -> PaymentIntent DTO
 *  - confirm    {paymentId}           -> {payment, confirmed, wallet?, transaction?}
 *  - cancel     {paymentId}           -> PaymentIntent DTO
 *  - dev-settle {reference, outcome}  -> {settled:true}   (mock mode only)
 */
import { createClient } from 'jsr:@supabase/supabase-js@2.120.0'
import {
  ApiError,
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
} from '../_shared/errors.ts'
import {
  MockNovacAdapter,
  resolveNovacAdapter,
  validateTopUpInput,
  type MockSettlementStore,
  type NovacAdapter,
} from '../_shared/novac.ts'
import { anonClient, serviceClient, unwrap } from '../_shared/supabase.ts'

type JsonRecord = Record<string, unknown>

interface PaymentRow {
  id: string
  provider: string
  purpose: string
  amount: number
  status: string
  internal_ref: string
  gateway_reference: string | null
  authorization_url: string | null
  created_at: string
  settled_at: string | null
  failure_reason: string | null
}

/** Persisted mock settlements (Edge instances are ephemeral). */
class DevSettlementStore implements MockSettlementStore {
  constructor(private readonly supabase: ReturnType<typeof serviceClient>) {}

  async get(gatewayReference: string) {
    const { data, error } = await this.supabase
      .from('dev_novac_settlements')
      .select('outcome, settled_at')
      .eq('gateway_reference', gatewayReference)
      .maybeSingle()
    if (error) throw new ApiError('INVALID', error.message)
    if (!data) return undefined
    return {
      outcome: data.outcome as 'success' | 'failed',
      settledAt: new Date(data.settled_at).getTime(),
    }
  }

  async set(gatewayReference: string, outcome: 'success' | 'failed', settledAt: number) {
    const { error } = await this.supabase.from('dev_novac_settlements').upsert(
      {
        gateway_reference: gatewayReference,
        outcome,
        settled_at: new Date(settledAt).toISOString(),
      },
      { onConflict: 'gateway_reference' },
    )
    if (error) throw new ApiError('INVALID', error.message)
  }
}

function paymentDto(row: PaymentRow) {
  return {
    id: row.id,
    provider: 'novac',
    purpose: row.purpose,
    amount: row.amount,
    status: row.status,
    reference: row.internal_ref,
    ...(row.authorization_url ? { authorizationUrl: row.authorization_url } : {}),
    createdAt: new Date(row.created_at).getTime(),
    ...(row.settled_at ? { settledAt: new Date(row.settled_at).getTime() } : {}),
    ...(row.failure_reason ? { failureReason: row.failure_reason } : {}),
  }
}

function transactionDto(tx: Record<string, unknown>) {
  return {
    id: tx.id,
    kind: tx.kind,
    status: tx.status,
    title: tx.title,
    detail: tx.detail,
    amount: tx.amount,
    balanceAfter: tx.balance_after ?? undefined,
    ref: tx.ref ?? undefined,
    at: new Date(String(tx.at)).getTime(),
    routeLabel: tx.route_label ?? undefined,
    passengers: tx.passengers ?? undefined,
    remainingTickets: tx.remaining_tickets ?? undefined,
  }
}

async function callerRider(req: Request) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token || token === Deno.env.get('SUPABASE_ANON_KEY')) {
    throw new ApiError('UNAUTHORIZED', 'Not signed in')
  }
  const { data, error } = await anonClient().auth.getUser(token)
  if (error || !data.user) throw new ApiError('UNAUTHORIZED', 'Invalid session')
  const service = serviceClient()
  const rider = unwrap<Record<string, unknown> | null>(
    await service
      .from('riders')
      .select('id, status')
      .eq('auth_id', data.user.id)
      .maybeSingle(),
  )
  if (!rider) throw new ApiError('UNAUTHORIZED', 'Not a rider account')
  return { token, riderId: String(rider.id), riderStatus: String(rider.status) }
}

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

async function walletSnapshot(riderId: string) {
  const row = unwrap<Record<string, unknown> | null>(
    await serviceClient()
      .from('wallets')
      .select('balance, tickets')
      .eq('rider_id', riderId)
      .maybeSingle(),
  )
  return {
    balance: Number(row?.balance ?? 0),
    tickets: Number(row?.tickets ?? 0),
    currency: 'NGN' as const,
  }
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const body = (await req.json().catch(() => {
      throw new ApiError('INVALID', 'JSON body required')
    })) as JsonRecord
    const action = body.action
    const service = serviceClient()
    const adapter: NovacAdapter = resolveNovacAdapter(
      {
        NOVAC_MODE: Deno.env.get('NOVAC_MODE'),
        NOVAC_BASE: Deno.env.get('NOVAC_BASE'),
        NOVAC_SECRET_KEY: Deno.env.get('NOVAC_SECRET_KEY'),
        NOVAC_WEBHOOK_SECRET: Deno.env.get('NOVAC_WEBHOOK_SECRET'),
        NOVAC_PUBLIC_KEY: Deno.env.get('NOVAC_PUBLIC_KEY'),
      },
      new DevSettlementStore(service),
    )

    if (action === 'initiate') {
      const { token, riderStatus } = await callerRider(req)
      if (riderStatus === 'frozen') {
        throw new ApiError('FROZEN', 'This account is frozen')
      }
      // Validate integer naira range (₦100–₦500,000) & currency BEFORE calling gateway.
      const amount = validateTopUpInput(body.amount, body.currency)
      // Gateway first: no intent row exists unless the provider accepted.
      const started = await adapter.initiate(amount, 'wallet-topup')
      const row = unwrap<PaymentRow>(
        await asUser(token).rpc('create_payment_intent', {
          p_amount: amount,
          p_gateway_reference: started.gatewayReference,
          p_authorization_url: started.authorizationUrl,
        }),
      )
      // gatewayReference is transport-only metadata: the staging mock
      // checkout needs it to call dev-settle; prod ignores it.
      return jsonResponse({ ...paymentDto(row), gatewayReference: started.gatewayReference }, 200, req)
    }

    if (action === 'confirm') {
      const { riderId } = await callerRider(req)
      const paymentId = body.paymentId
      if (typeof paymentId !== 'string' || !paymentId) {
        throw new ApiError('INVALID', 'Missing paymentId')
      }
      const load = () =>
        service
          .from('payments')
          .select('*')
          .eq('id', paymentId)
          .eq('rider_id', riderId)
          .maybeSingle()
      let row = unwrap<PaymentRow | null>(await load())
      if (!row) throw new ApiError('NOT_FOUND', 'Payment not found')

      if (row.status === 'completed') {
        return jsonResponse({
          payment: paymentDto(row),
          confirmed: true,
          wallet: await walletSnapshot(riderId),
        }, 200, req)
      }
      if (row.status === 'failed' || row.status === 'cancelled') {
        return jsonResponse({ payment: paymentDto(row), confirmed: false }, 200, req)
      }

      const verdict = await adapter.verify(row.gateway_reference ?? row.internal_ref)
      if (verdict.status === 'pending') {
        return jsonResponse({ payment: paymentDto(row), confirmed: false }, 200, req)
      }

      row = unwrap<PaymentRow>(
        await service.rpc('settle_payment', {
          p_payment_id: row.id,
          p_status: verdict.status,
          p_failure_reason: verdict.failureReason ?? null,
        }),
      )

      if (row.status !== 'completed') {
        return jsonResponse({ payment: paymentDto(row), confirmed: false }, 200, req)
      }
      const tx = unwrap<Record<string, unknown> | null>(
        await service
          .from('wallet_transactions')
          .select('*')
          .eq('payment_id', row.id)
          .order('at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      )
      return jsonResponse({
        payment: paymentDto(row),
        confirmed: true,
        wallet: await walletSnapshot(riderId),
        ...(tx ? { transaction: transactionDto(tx) } : {}),
      }, 200, req)
    }

    if (action === 'cancel') {
      const { token } = await callerRider(req)
      const paymentId = body.paymentId
      if (typeof paymentId !== 'string' || !paymentId) {
        throw new ApiError('INVALID', 'Missing paymentId')
      }
      const row = unwrap<PaymentRow>(
        await asUser(token).rpc('cancel_payment', { p_payment_id: paymentId }),
      )
      return jsonResponse(paymentDto(row), 200, req)
    }

    if (action === 'dev-settle') {
      await callerRider(req) // staging flows are authenticated, like the demo
      if (!(adapter instanceof MockNovacAdapter)) {
        throw new ApiError('NOT_FOUND', 'dev-settle is only available in mock mode')
      }
      const reference = body.reference
      const outcome = body.outcome
      if (typeof reference !== 'string' || !reference) {
        throw new ApiError('INVALID', 'Missing reference')
      }
      if (outcome !== 'success' && outcome !== 'failed') {
        throw new ApiError('INVALID', 'outcome must be success or failed')
      }
      await adapter.settle(reference, outcome)
      return jsonResponse({ settled: true }, 200, req)
    }

    throw new ApiError('INVALID', `Unknown action: ${String(action)}`)
  } catch (err) {
    return errorResponse(err, req)
  }
})
