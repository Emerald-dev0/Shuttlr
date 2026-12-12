/**
 * Small shared helpers for deterministic Vitest mock-backend tests.
 * Keeps state isolated between tests without modifying production code.
 */
import { vi } from 'vitest'
import { mutateServer, resetServerState } from '@/server/db'

const SESSION_KEY = 'shuttlr:session'
let paymentCounterOffset = 1000

/**
 * Enable fake timers for `setTimeout`/`clearTimeout`/`Date` only, leaving
 * `setImmediate` real so async WebCrypto (`crypto.subtle`) worker-thread jobs
 * can settle between simulated timers without deadlocking.
 */
export function useMockFakeTimers(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
}

/**
 * Reset the in-memory + localStorage mock backend and clear any persisted session.
 * Also advances `meta.counters.payment` to a fresh range so the module-level
 * `pendingSettlements` Map in `src/services/novac.ts` cannot collide with
 * references settled by earlier tests.
 */
export async function resetMockBackend(): Promise<void> {
  localStorage.removeItem(SESSION_KEY)
  await resetServerState()
  paymentCounterOffset += 100
  await mutateServer((state) => {
    state.meta.counters.payment = paymentCounterOffset
  })
}

/**
 * Run an async operation while iteratively advancing Vitest fake timers past
 * mock `simulate()` latencies (160–399 ms), yielding to the real event loop
 * via `setImmediate` so WebCrypto work completes cleanly between timers.
 */
export async function resolveWithFakeTimers<T>(
  operation: () => Promise<T>,
  stepMs = 500,
  maxSteps = 50,
): Promise<T> {
  let settled = false
  const promise = operation()
  promise.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  for (let i = 0; i < maxSteps && !settled; i++) {
    await vi.advanceTimersByTimeAsync(stepMs)
    if (!settled) {
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  }
  return promise
}
