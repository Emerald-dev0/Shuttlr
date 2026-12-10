/** Notifications entrypoint (mode-selected transport, see client.ts). */
import * as mock from './notifications.mock'
import * as supa from './supabase'

const transport = import.meta.env.VITE_API_MODE === 'supabase' ? supa : mock

export const notifications = transport.notifications
export { groupByDay, DEFAULT_PREFS } from './notifications.mock'
export type { InboxState } from './notifications.mock'
