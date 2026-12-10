/** Admin API entrypoint (mode-selected transport, see client.ts). */
import * as mock from './admin.mock'
import * as supa from './supabase'

const transport = import.meta.env.VITE_API_MODE === 'supabase' ? supa : mock

export const admin = transport.admin
export type { OverviewSnapshot } from '@/types'
export type AdminApi = typeof mock.admin
