import { create } from 'zustand'
import { auth, resumeSession } from '@/server/client'
import type { RiderProfile, SessionProfile } from '@/types'

export type SessionRole = SessionProfile['role']

interface SessionStore {
  profile: SessionProfile | null
  /** true until the first resume attempt resolves */
  booting: boolean
  signingIn: boolean
  error: string | null

  /** Called once on app boot — resumes a persisted session if valid. */
  boot: () => Promise<void>
  signIn: (identifier: string, password: string) => Promise<SessionProfile>
  signUp: (input: {
    fullName: string
    username: string
    email: string
    phone: string
    password: string
  }) => Promise<RiderProfile>
  completeProfile: (fullName: string, username: string) => Promise<void>
  logOut: () => Promise<void>
  setProfile: (profile: SessionProfile) => void
  clearError: () => void
}

export const useSession = create<SessionStore>((set, get) => ({
  profile: null,
  booting: true,
  signingIn: false,
  error: null,

  boot: async () => {
    try {
      const profile = await resumeSession()
      set({ profile, booting: false })
    } catch {
      set({ profile: null, booting: false })
    }
  },

  signIn: async (identifier, password) => {
    set({ signingIn: true, error: null })
    try {
      const profile = await auth.logIn({ identifier, password })
      set({ profile, signingIn: false })
      return profile
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not sign you in'
      set({ error: message, signingIn: false })
      throw err
    }
  },

  signUp: async (input) => {
    set({ signingIn: true, error: null })
    try {
      const rider = await auth.signUp(input)
      // Populate profile so <RequireRole role="rider"> allows /verify-phone & /profile-setup.
      set({ profile: rider, signingIn: false })
      return rider
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create your account'
      set({ error: message, signingIn: false })
      throw err
    }
  },

  completeProfile: async (fullName, username) => {
    const { profile } = get()
    if (!profile || profile.role !== 'rider') return
    const updated = await auth.completeProfile({ userId: profile.id, fullName, username })
    set({ profile: updated })
  },

  logOut: async () => {
    await auth.logOut()
    set({ profile: null })
  },

  setProfile: (profile) => set({ profile }),
  clearError: () => set({ error: null }),
}))
