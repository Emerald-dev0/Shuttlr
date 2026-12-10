/*
 * Public catalog APIs — routes visible to riders, and support requests.
 */

import { loadServerState, mutateServer } from './db'
import { newId, nextRef, simulate, ApiError } from './shared'
import type { RouteInfo, SupportRequest, SupportTopic } from '@/types'

export const routes = {
  async listActive(): Promise<RouteInfo[]> {
    await simulate()
    const state = await loadServerState()
    return state.routes
      .filter((r) => r.status === 'active')
      .map((r) => ({ ...r }))
  },

  async get(routeId: string): Promise<RouteInfo | null> {
    await simulate()
    const state = await loadServerState()
    return state.routes.find((r) => r.id === routeId) ?? null
  },
}

export const support = {
  async submit(input: {
    userId: string
    topic: SupportTopic
    subject: string
    message: string
  }): Promise<SupportRequest> {
    await simulate()
    if (!input.message.trim()) throw new ApiError('INVALID', 'Describe the issue so we can help')
    return mutateServer((state) => {
      const request: SupportRequest = {
        id: newId('sup'),
        topic: input.topic,
        subject: input.subject.trim(),
        message: input.message.trim(),
        ref: nextRef(state, 'ref', 'SUP'),
        status: 'open',
        at: Date.now(),
      }
      state.support.unshift(request)
      return { ...request }
    })
  },

  async list(userId: string): Promise<SupportRequest[]> {
    await simulate()
    const state = await loadServerState()
    void userId
    return state.support.map((r) => ({ ...r }))
  },
}


export const directory = {
  /** Authoritative username check used by profile setup. */
  async checkUsername(username: string, exceptUserId?: string): Promise<'available' | 'taken'> {
    await simulate()
    const value = username.trim().toLowerCase()
    const state = await loadServerState()
    const taken = state.riders.some((u) => u.username === value && u.id !== exceptUserId)
    return taken ? 'taken' : 'available'
  },
}
