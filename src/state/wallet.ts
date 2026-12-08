import { create } from 'zustand'
import { wallet, tickets as ticketsApi, type WalletSnapshot } from '@/server/client'
import { routes } from '@/server/catalog'
import { isOnline } from '@/lib/connectivity'
import { getCachedTransactions, cacheTransactions, cacheTickets, cacheRoutes } from '@/lib/idb'
import type { WalletTransaction } from '@/types'

interface WalletStore {
  snapshot: WalletSnapshot | null
  transactions: WalletTransaction[]
  loading: boolean
  /** true when the data on screen came from IndexedDB, not the network */
  fromCache: boolean
  error: string | null

  refresh: (userId: string) => Promise<void>
  refreshTransactions: (userId: string) => Promise<void>
  /** Pull tickets + routes into IndexedDB so boarding works offline. */
  warmOfflineCache: (userId: string) => Promise<void>
  reset: () => void
}

export const useWallet = create<WalletStore>((set, get) => ({
  snapshot: null,
  transactions: [],
  loading: false,
  fromCache: false,
  error: null,

  refresh: async (userId) => {
    set({ loading: true, error: null })
    try {
      if (!isOnline()) {
        const cached = await getCachedTransactions()
        set({ transactions: cached, loading: false, fromCache: true })
        return
      }
      const snapshot = await wallet.get(userId)
      set({ snapshot, loading: false, fromCache: false, error: null })
    } catch {
      const cached = await getCachedTransactions()
      set({
        transactions: cached.length ? cached : get().transactions,
        loading: false,
        fromCache: cached.length > 0,
        error: cached.length ? null : 'Wallet unavailable offline',
      })
    }
  },

  refreshTransactions: async (userId) => {
    try {
      if (!isOnline()) {
        set({ transactions: await getCachedTransactions(), fromCache: true })
        return
      }
      const txs = await wallet.transactions(userId)
      set({ transactions: txs, fromCache: false })
      await cacheTransactions(txs).catch(() => undefined)
    } catch {
      const cached = await getCachedTransactions()
      if (cached.length) set({ transactions: cached, fromCache: true })
    }
  },

  warmOfflineCache: async (userId) => {
    if (!isOnline()) return
    try {
      const [myTickets, activeRoutes, txs] = await Promise.all([
        ticketsApi.listForRider(userId),
        routes.listActive(),
        wallet.transactions(userId),
      ])
      await Promise.all([
        cacheTickets(myTickets),
        cacheRoutes(activeRoutes),
        cacheTransactions(txs),
      ])
    } catch {
      /* cache warming is best-effort; rendered state stays consistent */
    }
  },

  reset: () => set({ snapshot: null, transactions: [], loading: false, fromCache: false, error: null }),
}))
