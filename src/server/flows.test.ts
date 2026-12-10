import '@/test/storage'
import { beforeAll, describe, expect, it } from 'vitest'
import { auth, drivers, tickets, wallet } from './client'
import { settleMockPayment } from '@/services/novac'
import { serializeCredential } from './crypto'
import { loadServerState, resetServerState } from './db'

/**
 * End-to-end behaviour of the simulated backend, in the exact order the
 * app exercises it. Tests share one persisted server state per file.
 */

beforeAll(async () => {
  await resetServerState()
})

describe('seeded backend', () => {
  it('seeds routes, fare config and demo users', async () => {
    const state = await loadServerState()
    expect(state.routes.length).toBeGreaterThanOrEqual(3)
    expect(state.fareConfig.baseTicket).toBe(100)
    expect(state.riders.some((r) => r.id === 'rider-adaeze')).toBe(true)
    expect(state.drivers.some((d) => d.id === 'driver-babatunde')).toBe(true)
  })

  it('verifies demo credentials for rider, driver and admin', async () => {
    const rider = await auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'demo1234' })
    expect(rider.role).toBe('rider')
    const driver = await auth.logIn({ identifier: '+2348035560490', password: 'demo1234' })
    expect(driver.role).toBe('driver')
    const admin = await auth.logIn({ identifier: 'ops@shuttlr.ng', password: 'demo1234' })
    expect(admin.role).toBe('admin')
  })

  it('rejects a wrong password', async () => {
    await expect(auth.logIn({ identifier: 'adaeze@shuttle.campus', password: 'wrong' })).rejects.toThrow(
      /Incorrect password/i,
    )
  })
})

describe('wallet top-up — verify-then-fulfil, exactly once', () => {
  it('credits only after a trusted confirmation, and never twice', async () => {
    const before = await wallet.get('rider-adaeze')
    const intent = await wallet.initiateTopUp('rider-adaeze', 500)
    expect(intent.status).toBe('pending')

    // settlement happens out of band; reaching here the wallet must be untouched
    const mid = await wallet.get('rider-adaeze')
    expect(mid.balance).toBe(before.balance)

    settleMockPayment(intent.reference, 'success')
    await new Promise((r) => setTimeout(r, 1300)) // bank-like delay in the mock

    const first = await wallet.confirmTopUp('rider-adaeze', intent.id)
    expect(first.confirmed).toBe(true)
    const after = await wallet.get('rider-adaeze')
    expect(after.balance).toBe(before.balance + 500)

    // idempotent: polling confirm again must not double-credit
    await wallet.confirmTopUp('rider-adaeze', intent.id)
    const final = await wallet.get('rider-adaeze')
    expect(final.balance).toBe(before.balance + 500)
  })
})

describe('boarding lifecycle — issue → scan → already-used', () => {
  it('issues a ride credential and enforces single redemption', async () => {
    const before = await wallet.get('rider-adaeze')
    expect(before.tickets).toBeGreaterThanOrEqual(1)

    const ticket = await tickets.issueRideCredential('rider-adaeze', {
      routeId: 'route-mg-cc',
      passengers: 2,
      scope: 'online',
    })
    expect(ticket.state).toBe('active')
    expect(ticket.passengers).toBe(2)
    expect(ticket.credential).toBeDefined()

    const qrCredential = serializeCredential(ticket.credential!)

    const accepted = await drivers.verifyOnline({ qr: qrCredential, driverId: 'driver-babatunde' })
    expect(accepted.outcome).toBe('accepted')
    expect(accepted.passengers).toBe(2)

    const again = await drivers.verifyOnline({ qr: qrCredential, driverId: 'driver-babatunde' })
    expect(again.outcome).toBe('already-used')
  })
})
