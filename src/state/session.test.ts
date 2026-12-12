/**
 * Session store tests (`src/state/session.ts`):
 *  - Signup populates `profile` so `<RequireRole role="rider">` does not bounce
 *    `/verify-phone` back to `/login`.
 *  - Frozen sign-in rejects with `ApiError('FROZEN')` and keeps `profile` null.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from './session'
import { auth, resumeSession } from '@/server/client'
import { ApiError } from '@/server/shared'
import { resetMockBackend, resolveWithFakeTimers, useMockFakeTimers } from '@/test/helpers'

describe('session store (src/state/session.ts)', () => {
  beforeEach(async () => {
    useMockFakeTimers()
    await resetMockBackend()
    useSession.setState({
      profile: null,
      booting: false,
      signingIn: false,
      error: null,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('signUp populates session profile immediately so /verify-phone is not bounced to /login', async () => {
    const rider = await resolveWithFakeTimers(() =>
      useSession.getState().signUp({
        fullName: 'Kemi Balogun',
        username: 'kemi_b',
        email: 'kemi@shuttle.campus',
        phone: '+2348091112233',
        password: 'Password1',
      }),
    )

    const state = useSession.getState()
    expect(state.profile).not.toBeNull()
    expect(state.profile?.role).toBe('rider')
    expect(state.profile?.id).toBe(rider.id)
    expect(state.signingIn).toBe(false)

    // Persisted session survives reload on /verify-phone
    const resumed = await resolveWithFakeTimers(() => resumeSession())
    expect(resumed?.id).toBe(rider.id)
  })

  it('signIn rejects frozen accounts with FROZEN and leaves profile null', async () => {
    await resolveWithFakeTimers(() => auth.freezeAccount('rider-adaeze'))

    await expect(
      resolveWithFakeTimers(() =>
        useSession.getState().signIn('adaeze@shuttle.campus', 'demo1234'),
      ),
    ).rejects.toMatchObject({ name: 'ApiError', code: 'FROZEN' })

    expect(useSession.getState().profile).toBeNull()
    expect(useSession.getState().signingIn).toBe(false)
    expect(useSession.getState().error).toMatch(/frozen/i)
  })

  it('does not expose client-callable unfreezeAccount in mock mode either', () => {
    expect('unfreezeAccount' in auth).toBe(false)
    expect(ApiError).toBeDefined()
  })
})
