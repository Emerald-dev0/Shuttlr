/*
 * Persistent mock "database" for the Shuttlr demo backend.
 * Everything is stored in localStorage under a namespaced key so the
 * experience survives reloads and behaves like a real service —
 * but the data never leaves this browser. Reset restores the seed.
 */

import { clearMockSettlements } from '@/services/novac'
import { buildSeed, type ServerState } from './seed'

const STATE_KEY = 'shuttlr:server:state:v3'

let cache: ServerState | null = null

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function hashPassword(password: string, salt: string): Promise<string> {
  return sha256(`${salt}:${password}`)
}

async function ensureSeedPasswords(state: ServerState): Promise<void> {
  if (Object.keys(state.passwordHashes).length > 0) return
  const demo = 'demo1234'
  const salt = 'shuttlr-demo-salt'
  for (const user of [...state.riders, ...state.drivers, ...state.admins]) {
    state.passwordHashes[user.id] = await hashPassword(demo, salt)
  }
}

export async function loadServerState(): Promise<ServerState> {
  if (cache) return cache
  try {
    const raw = localStorage.getItem(STATE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as ServerState
      if (parsed && parsed.version === 3) {
        cache = parsed
        return cache
      }
    }
  } catch {
    /* corrupted state — fall through to reseed */
  }
  const seeded = buildSeed()
  await ensureSeedPasswords(seeded)
  cache = seeded
  persistServerState(seeded)
  return seeded
}

export function persistServerState(state: ServerState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state))
  } catch (err) {
    console.warn('[shuttlr] could not persist server state', err)
  }
}

/** Mutate + persist. Returns the mutated state (same reference). */
export async function mutateServer<T>(fn: (state: ServerState) => T | Promise<T>): Promise<T> {
  const state = await loadServerState()
  const result = await fn(state)
  persistServerState(state)
  return result
}

export async function verifyPassword(state: ServerState, userId: string, password: string): Promise<boolean> {
  const stored = state.passwordHashes[userId]
  if (!stored) return false
  return (await hashPassword(password, 'shuttlr-demo-salt')) === stored
}

/** Wipe the demo database and re-seed (used from settings → reset demo). */
export async function resetServerState(): Promise<void> {
  localStorage.removeItem(STATE_KEY)
  cache = null
  clearMockSettlements()
  await loadServerState()
}
