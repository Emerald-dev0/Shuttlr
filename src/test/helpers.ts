/**
 * Small shared helpers for deterministic Vitest mock-backend tests.
 * Keeps state isolated between tests without modifying production code.
 */
import { vi } from 'vitest'
import { mutateServer, resetServerState } from '@/server/db'

const SESSION_KEY = 'shuttlr:session'
const realSetTimeout = globalThis.setTimeout
let paymentCounterOffset = 1000

/**
 * Enable fake timers for `setTimeout`/`clearTimeout`/`Date` only, leaving
 * real event-loop turns available so async WebCrypto (`crypto.subtle`)
 * worker-thread jobs can settle cleanly between simulated timers.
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
 * Run an async operation while advancing Vitest fake timers past mock
 * `simulate()` latencies (160–399 ms). When no fake timers are pending yet
 * (e.g. awaiting OpenSSL/WebCrypto worker thread under parallel CPU load),
 * yields briefly via captured `realSetTimeout` until settled or next timer arrives.
 */
export async function resolveWithFakeTimers<T>(
  operation: () => Promise<T>,
  stepMs = 500,
  maxSteps = 200,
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
    if (vi.getTimerCount() > 0) {
      await vi.advanceTimersByTimeAsync(stepMs)
    } else {
      await new Promise<void>((resolve) => realSetTimeout(resolve, 5))
    }
  }
  return promise
}
