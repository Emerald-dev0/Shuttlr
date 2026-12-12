/*
 * Shared internals for the Shuttlr mock backend — sessions, mutation
 * plumbing and notification fan-out. Imported by client.ts and admin.ts.
 */

import { loadServerState, mutateServer } from './db'
import type { Role, SessionProfile, NotificationCategory, WalletTransaction } from '@/types'

export class ApiError extends Error {
  code: ApiErrorCode
  constructor(code: ApiErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'ApiError'
  }
}

export type ApiErrorCode =
  | 'OFFLINE'
  | 'INVALID'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'FROZEN'
  | 'INSUFFICIENT'
  | 'EXPIRED'
  | 'RATE_LIMITED'

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const latencyMs = () => 160 + Math.floor(Math.random() * 240)

export async function simulate(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError('OFFLINE', 'You are offline')
  }
  await sleep(latencyMs())
}

export const genRef = (prefix: string, n: number) => `${prefix}-${String(n).padStart(5, '0')}`
export const nextRef = (
  state: { meta: { counters: Record<string, number> } },
  key: string,
  prefix: string,
) => {
  const current = state.meta.counters[key] ?? 0
  state.meta.counters[key] = current + 1
  return genRef(prefix, current)
}
export const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`

const SESSION_KEY = 'shuttlr:session'

export interface Session {
  token: string
  userId: string
  role: Role
  issuedAt: number
  expiresAt: number
}

export function readPersistedSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const session = JSON.parse(raw) as Session
    if (session.expiresAt < Date.now()) {
      localStorage.removeItem(SESSION_KEY)
      return null
    }
    return session
  } catch {
    return null
  }
}

export function persistSession(session: Session | null) {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  else localStorage.removeItem(SESSION_KEY)
}

export async function createSession(userId: string, role: Role): Promise<Session> {
  const token = `${newId('sess')}.${Math.random().toString(36).slice(2)}`
  const session: Session = {
    token,
    userId,
    role,
    issuedAt: Date.now(),
    expiresAt: Date.now() + 30 * 86_400_000,
  }
  await mutateServer((state) => {
    state.sessions[token] = { userId, role, expiresAt: session.expiresAt }
    for (const [key, value] of Object.entries(state.sessions)) {
      if (value.expiresAt < Date.now()) delete state.sessions[key]
    }
  })
  persistSession(session)
  return session
}

export async function profileFor(userId: string, role: Role): Promise<SessionProfile | null> {
  const state = await loadServerState()
  if (role === 'rider') return state.riders.find((u) => u.id === userId) ?? null
  if (role === 'driver') return state.drivers.find((u) => u.id === userId) ?? null
  return state.admins.find((u) => u.id === userId) ?? null
}

export async function resumeSession(): Promise<SessionProfile | null> {
  const session = readPersistedSession()
  if (!session) return null
  const state = await loadServerState()
  const record = state.sessions[session.token]
  if (!record || record.expiresAt < Date.now()) {
    persistSession(null)
    return null
  }
  const profile = await profileFor(record.userId, record.role)
  if (!profile || (profile.role === 'rider' && profile.status === 'frozen')) {
    persistSession(null)
    return null
  }
  return profile
}

export type ServerState = Awaited<ReturnType<typeof loadServerState>>

export async function notify(
  state: ServerState,
  userId: string,
  category: NotificationCategory,
  title: string,
  body: string,
  url?: string,
) {
  state.notifications.unshift({
    id: newId('ntf'),
    userId,
    category,
    title,
    body,
    at: Date.now(),
    read: false,
    url,
  })
  const mine = state.notifications.filter((n) => n.userId === userId)
  if (mine.length > 80) {
    const overflow = mine.length - 80
    let removed = 0
    state.notifications = state.notifications.filter((n) => {
      if (n.userId === userId && removed < overflow) {
        removed++
        return false
      }
      return true
    })
  }
}

export const pushTx = (
  state: ServerState,
  userId: string,
  tx: Omit<WalletTransaction, 'id' | 'at'> & { at?: number },
): WalletTransaction => {
  const record: WalletTransaction = { ...tx, id: newId('tx'), at: tx.at ?? Date.now() }
  state.transactions.unshift({ ...record, userId })
  return record
}

export async function walletOf(state: ServerState, userId: string) {
  if (!state.wallets[userId]) state.wallets[userId] = { balance: 0, tickets: 0 }
  return state.wallets[userId]
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}
