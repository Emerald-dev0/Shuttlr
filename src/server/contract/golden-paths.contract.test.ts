/**
 * Dual-mode golden-path contract suite (BACKEND_PLAN §13).
 *
 * Written exclusively against the `@/server/*` transport interface (the same
 * surface UI code imports). Parameterized by mode:
 *  - `mock`: ALWAYS runs locally in Vitest (zero network calls).
 *  - `supabase`: Opt-in ONLY when `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
 *    and `SHUTTLR_CONTRACT_TARGET=dev` are all set. Otherwise explicitly SKIPPED
 *    via `describe.skipIf`.
 *
 * Safety guard: refuses to target the production Supabase project ref
 * (`qdzpqokfczgpztvqnqzg`, documented in `docs/RUNBOOK.md`).
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, auth, drivers, resumeSession, tickets, wallet } from '@/server/client'
import { admin } from '@/server/admin'
import { serializeCredential } from '@/server/crypto'
import { settleMockPayment } from '@/services/novac'
import { resetMockBackend, resolveWithFakeTimers, useMockFakeTimers } from '@/test/helpers'

/** Public production project ref from docs/RUNBOOK.md — never a contract test target. */
export const PROD_SUPABASE_PROJECT_REF = 'qdzpqokfczgpztvqnqzg'

export interface ContractEnv {
  VITE_API_MODE?: string
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
  SHUTTLR_CONTRACT_TARGET?: string
}

/**
 * Validate whether the Supabase-mode contract suite may run.
 * Throws if production project ref or prod target is detected (hard safety guard).
 */
export function evaluateSupabaseContractGuard(env: ContractEnv): {
  enabled: boolean
  reason?: string
} {
  const mode = env.VITE_API_MODE?.trim().toLowerCase()
  const target = env.SHUTTLR_CONTRACT_TARGET?.trim().toLowerCase()
  const url = env.VITE_SUPABASE_URL?.trim() ?? ''
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim() ?? ''

  if (url.includes(PROD_SUPABASE_PROJECT_REF)) {
    throw new Error(
      `Refusing to run contract tests against production Supabase project (${PROD_SUPABASE_PROJECT_REF}). Use the dev project only.`,
    )
  }
  if (target === 'prod' || target === 'production') {
    throw new Error('Refusing to run contract tests with SHUTTLR_CONTRACT_TARGET=prod.')
  }
  if (mode !== 'supabase' || target !== 'dev' || !url || !anonKey) {
    return {
      enabled: false,
      reason:
        'Requires VITE_API_MODE=supabase, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and SHUTTLR_CONTRACT_TARGET=dev',
    }
  }
  return { enabled: true }
}

/** Per-run throwaway prefix for hosted-dev contract isolation (BACKEND_PLAN §13). */
export function makeContractRunPrefix(): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `contract-${Date.now()}-${rand}`
}

const supabaseGuard = evaluateSupabaseContractGuard({
  VITE_API_MODE: process.env.VITE_API_MODE,
  VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
  SHUTTLR_CONTRACT_TARGET: process.env.SHUTTLR_CONTRACT_TARGET,
})

describe('contract harness safety guard', () => {
  it('refuses to run against the documented production project ref', () => {
    expect(() =>
      evaluateSupabaseContractGuard({
        VITE_API_MODE: 'supabase',
        VITE_SUPABASE_URL: `https://${PROD_SUPABASE_PROJECT_REF}.supabase.co`,
        VITE_SUPABASE_ANON_KEY: 'placeholder-anon-key',
        SHUTTLR_CONTRACT_TARGET: 'dev',
      }),
    ).toThrow(/production Supabase project/i)
  })

  it('refuses SHUTTLR_CONTRACT_TARGET=prod', () => {
    expect(() =>
      evaluateSupabaseContractGuard({
        VITE_API_MODE: 'supabase',
        VITE_SUPABASE_URL: 'https://example-dev.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'placeholder-anon-key',
        SHUTTLR_CONTRACT_TARGET: 'prod',
      }),
    ).toThrow(/prod/i)
  })

  it('skips cleanly when required env vars are absent', () => {
    const decision = evaluateSupabaseContractGuard({})
    expect(decision.enabled).toBe(false)
    expect(decision.reason).toContain('SHUTTLR_CONTRACT_TARGET=dev')
  })

  it('enables only when supabase mode, dev target, URL, and anon key are all present', () => {
    const decision = evaluateSupabaseContractGuard({
      VITE_API_MODE: 'supabase',
      VITE_SUPABASE_URL: 'https://bbbiwdawiojuujqqpzhp.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'placeholder-anon-key',
      SHUTTLR_CONTRACT_TARGET: 'dev',
    })
    expect(decision.enabled).toBe(true)
  })
})

function registerGoldenPathSuite(mode: 'mock' | 'supabase') {
  const isMock = mode === 'mock'
  const runPrefix = makeContractRunPrefix()
  const cleanupTasks: Array<() => Promise<void>> = []

  const run = async <T>(fn: () => Promise<T>, advanceMs = 500): Promise<T> =>
    isMock ? resolveWithFakeTimers(fn, advanceMs) : fn()

  const settle = async (reference: string) => {
    if (isMock) {
      settleMockPayment(reference, 'success')
      vi.advanceTimersByTime(1250)
    } else {
      await wallet.settleMockTopUp(reference, 'success')
    }
  }

  beforeEach(async () => {
    if (isMock) {
      useMockFakeTimers()
      await resetMockBackend()
    }
  })

  afterEach(() => {
    if (isMock) vi.useRealTimers()
  })

  afterAll(async () => {
    for (const task of cleanupTasks.reverse()) {
      await task().catch(() => undefined)
    }
    if (!isMock) {
      await auth.logOut().catch(() => undefined)
    }
  })

  it(`[${mode}] login: rider authenticates and resumeSession returns profile`, async () => {
    const profile = await run(() =>
      auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
    )
    expect(profile.role).toBe('rider')
    const resumed = await resumeSession()
    expect(resumed?.id).toBe(profile.id)
    expect(runPrefix).toMatch(/^contract-/)
  })

  it(`[${mode}] top-up: initiate leaves balance unchanged, confirm credits exactly once`, async () => {
    const rider = await run(() =>
      auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
    )
    const before = await run(() => wallet.get(rider.id))
    const intent = await run(() => wallet.initiateTopUp(rider.id, 500))
    expect(intent.status).toBe('pending')

    const mid = await run(() => wallet.get(rider.id))
    expect(mid.balance).toBe(before.balance)

    await settle(intent.reference)

    const first = await run(() => wallet.confirmTopUp(rider.id, intent.id))
    expect(first.confirmed).toBe(true)
    const afterFirst = await run(() => wallet.get(rider.id))
    expect(afterFirst.balance).toBe(before.balance + 500)

    const second = await run(() => wallet.confirmTopUp(rider.id, intent.id))
    expect(second.confirmed).toBe(true)
    const afterSecond = await run(() => wallet.get(rider.id))
    expect(afterSecond.balance).toBe(before.balance + 500)
  })

  it(`[${mode}] buy bundle: debits wallet by qty * baseTicket and credits ticket inventory`, async () => {
    const rider = await run(() =>
      auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
    )
    const cfg = await run(() => wallet.fareConfig())
    const qty = cfg.bundles[1]?.qty ?? 5

    // Ensure sufficient balance first
    const topup = await run(() => wallet.initiateTopUp(rider.id, qty * cfg.baseTicket + 500))
    await settle(topup.reference)
    await run(() => wallet.confirmTopUp(rider.id, topup.id))

    const before = await run(() => wallet.get(rider.id))
    const purchase = await run(() => wallet.purchaseBundle(rider.id, qty, cfg))

    expect(purchase.wallet.balance).toBe(before.balance - qty * cfg.baseTicket)
    expect(purchase.wallet.tickets).toBe(before.tickets + qty)
    expect(purchase.transaction.kind).toBe('ticket-bundle')
    expect(purchase.transaction.amount).toBe(-(qty * cfg.baseTicket))
  })

  it(`[${mode}] issue ticket and redeem once: inventory debited on issue, second scan returns already-used`, async () => {
    const rider = await run(() =>
      auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }),
    )
    const before = await run(() => wallet.get(rider.id))
    const ticket = await run(() =>
      tickets.issueRideCredential(rider.id, {
        routeId: 'route-mg-cc',
        passengers: 1,
        scope: 'online',
      }),
    )
    expect(ticket.state).toBe('active')
    expect(ticket.credential).toBeDefined()

    const afterIssue = await run(() => wallet.get(rider.id))
    expect(afterIssue.tickets).toBe(before.tickets - 1)

    const qr = serializeCredential(ticket.credential!)
    const driver = await run(() =>
      auth.logIn({ identifier: '+2348035560490', password: 'demo1234' }),
    )

    const accepted = await run(() => drivers.verifyOnline({ qr, driverId: driver.id }))
    expect(accepted.outcome).toBe('accepted')
    expect(accepted.passengers).toBe(1)

    const duplicate = await run(() => drivers.verifyOnline({ qr, driverId: driver.id }))
    expect(duplicate.outcome).toBe('already-used')
  })

  // Known defect in mock mode: `src/server/admin.mock.ts:24-332` does not check
  // session role on admin methods (unlike Postgres RPCs which enforce `is_admin()`).
  // Marked `it.fails` in mock mode; asserts full UNAUTHORIZED rejection in supabase mode.
  const adminAuthzTest = isMock ? it.fails : it
  adminAuthzTest(`[${mode}] admin endpoint rejects rider with UNAUTHORIZED (403 contract)`, async () => {
    await run(() => auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' }))
    await expect(run(() => admin.overview())).rejects.toMatchObject({
      name: 'ApiError',
      code: 'UNAUTHORIZED',
    } satisfies Partial<ApiError>)
  })
}

describe('dual-mode contract suite — mock mode', () => {
  registerGoldenPathSuite('mock')
})

describe.skipIf(!supabaseGuard.enabled)(
  `dual-mode contract suite — supabase mode (${supabaseGuard.reason ?? 'enabled'})`,
  () => {
    registerGoldenPathSuite('supabase')
  },
)
