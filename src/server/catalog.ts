/** Catalog entrypoint (mode-selected transport, see client.ts). */
import * as mock from './catalog.mock'
import * as supa from './supabase'

const transport = import.meta.env.VITE_API_MODE === 'supabase' ? supa : mock

export const routes = transport.routes
export const support = transport.support
export const directory = transport.directory
