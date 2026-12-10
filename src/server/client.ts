/**
 * Rider/driver API entrypoint. Transport is selected at build time:
 * VITE_API_MODE=mock (default, in-browser demo) or =supabase (real backend).
 * UI code imports from here unchanged in both modes (plan §9).
 */
import * as mock from './client.mock'
import * as supa from './supabase'

const transport = import.meta.env.VITE_API_MODE === 'supabase' ? supa : mock

export const auth = transport.auth
export const wallet = transport.wallet
export const tickets = transport.tickets
export const gifts = transport.gifts
export const rides = transport.rides
export const drivers = transport.drivers
export const resumeSession = transport.resumeSession
export const readPersistedSession = transport.readPersistedSession

export { ApiError } from './shared'
export type { Session } from './shared'
export type { WalletSnapshot, DriverDashboard } from '@/types'
