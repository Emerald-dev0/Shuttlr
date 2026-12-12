/**
 * Pure authorization & freeze/unban policy helpers shared by Edge Functions
 * (`driver-provision`, `issue-credential`).
 *
 * Locked policy (BACKEND_HANDOVER.md §1 #7 & §2):
 *  - Unfreeze (`unban-user`) is strictly admin-only. A user must NEVER unban themselves.
 *  - Freeze (`ban-user`) may be initiated by self or an admin.
 *  - Frozen riders cannot issue OR refresh credentials.
 */
import { ApiError } from './errors.ts'

export type ProvisionAction = 'approve-driver' | 'ban-user' | 'unban-user'

/** Assert caller is authorized for a `driver-provision` action. */
export function authorizeProvisionAction(input: {
  action: ProvisionAction
  callerAuthId: string
  targetAuthId?: string
  isAdmin: boolean
}): void {
  if (input.action === 'approve-driver' || input.action === 'unban-user') {
    if (!input.isAdmin) {
      throw new ApiError('UNAUTHORIZED', 'Admins only')
    }
    return
  }
  if (input.action === 'ban-user') {
    if (!input.isAdmin && input.callerAuthId !== input.targetAuthId) {
      throw new ApiError('UNAUTHORIZED', 'Admins only')
    }
  }
}

/**
 * GoTrue `AdminUserAttributes.ban_duration` value (verified against
 * `@supabase/auth-js` `types.d.ts:503-505`: `'none'` lifts the ban).
 */
export function banDurationForAction(action: 'ban-user' | 'unban-user'): string {
  return action === 'ban-user' ? '876000h' : 'none'
}

/** Assert rider is not frozen before issuing or refreshing ticket credentials. */
export function assertRiderNotFrozen(riderStatus: string): void {
  if (riderStatus === 'frozen') {
    throw new ApiError('FROZEN', 'This account is frozen')
  }
}
