/*
 * Demo seed for the simulated backend.
 * Routes/fares come from the uploaded admin designs; nothing here invents
 * official OAU policy — fares are the configured ₦100 base ticket.
 */

import type {
  AdminProfile,
  AppNotification,
  Bus,
  DailySeriesPoint,
  DriverApplication,
  DriverProfile,
  IssuedTicket,
  RouteInfo,
  RideRecord,
  RiderProfile,
  WalletTransaction,
  FareRule,
  FareConfig,
  FlaggedTicket,
} from '@/types'

export interface ServerState {
  version: number
  seededAt: number
  riders: RiderProfile[]
  drivers: DriverProfile[]
  admins: AdminProfile[]
  /** userId → salted SHA-256 hex of the password (mock-grade, not production) */
  passwordHashes: Record<string, string>
  sessions: Record<string, { userId: string; role: 'rider' | 'driver' | 'admin'; expiresAt: number }>
  routes: RouteInfo[]
  fareConfig: FareConfig
  fareRules: FareRule[]
  wallets: Record<string, { balance: number; tickets: number }>
  transactions: (WalletTransaction & { userId?: string })[]
  tickets: IssuedTicket[]
  payments: import('@/types').PaymentIntent[]
  gifts: import('@/types').GiftTransfer[]
  rides: RideRecord[]
  scans: import('@/types').ScanAttempt[]
  buses: Bus[]
  applications: DriverApplication[]
  notifications: (AppNotification & { userId: string })[]
  support: import('@/types').SupportRequest[]
  flagged: FlaggedTicket[]
  analytics: {
    week: DailySeriesPoint[]
    peakHours: { label: string; value: number }[]
    revenueByRoute: { label: string; value: number; share: number }[]
    ridesPerRoute: { label: string; value: number }[]
  }
  meta: { id: string; counters: Record<string, number> }
}

const DAY = 86_400_000
export const BASE_TICKET = 100 // ₦100 base fare (official base ticket price)
const NOW = Date.now()

function daysAgo(n: number, hour = 10, minute = 0): number {
  const d = new Date(NOW - n * DAY)
  d.setHours(hour, minute, 0, 0)
  return d.getTime()
}

function dayLabel(offset: number): string {
  const d = new Date(NOW - (6 - offset) * DAY)
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
}

function routeId(direction: string) {
  return direction
}

export function buildSeed(): ServerState {
  const week: DailySeriesPoint[] = [380, 640, 560, 705, 795, 298, 420].map((rides, i) => ({
    day: dayLabel(i),
    rides,
    revenue: rides * BASE_TICKET,
  }))

  const riders: RiderProfile[] = [
    {
      id: 'rider-adaeze',
      role: 'rider',
      fullName: 'Adaeze Okafor',
      username: 'adaeze_o',
      email: 'adaeze@shuttle.campus',
      phone: '+234 801 234 5678',
      handle: '@adaeze_o',
      status: 'active',
      createdAt: daysAgo(64, 9, 12),
    },
    {
      id: 'rider-tomi',
      role: 'rider',
      fullName: 'Tomi Adeyemi',
      username: 'tomi_ade',
      email: 'tomi@shuttle.campus',
      phone: '+234 802 345 6789',
      handle: '@tomi_ade',
      status: 'active',
      createdAt: daysAgo(120, 14, 30),
    },
  ]

  const drivers: DriverProfile[] = [
    {
      id: 'driver-babatunde',
      role: 'driver',
      fullName: 'Babatunde Adeyemi',
      phone: '+234 803 556 0490',
      driverId: 'DRV-0061',
      verification: 'approved',
      busId: 'OAU-014',
      createdAt: daysAgo(400, 8, 0),
    },
    {
      id: 'driver-sade',
      role: 'driver',
      fullName: 'Sade Olugunwa',
      phone: '+234 805 771 2290',
      driverId: 'DRV-0062',
      verification: 'approved',
      busId: 'OAU-011',
      createdAt: daysAgo(380, 10, 0),
    },
    {
      id: 'driver-chinedu',
      role: 'driver',
      fullName: 'Chinedu Nwosu',
      phone: '+234 809 555 0490',
      driverId: 'DRV-0061',
      verification: 'pending',
      createdAt: daysAgo(1, 16, 40),
    },
    {
      id: 'driver-kosiso',
      role: 'driver',
      fullName: 'Kosiso Uche',
      phone: '+234 810 442 8813',
      driverId: 'DRV-0064',
      verification: 'pending',
      createdAt: daysAgo(2, 11, 5),
    },
  ]

  const admins: AdminProfile[] = [
    {
      id: 'admin-ops',
      role: 'admin',
      fullName: 'Transport Operations',
      email: 'ops@shuttlr.ng',
      title: 'Campus operations',
    },
  ]

  const routes: RouteInfo[] = [
    {
      id: 'route-mg-cc',
      label: 'Main Gate → Campus Core',
      from: 'Main Gate',
      to: 'Campus Core',
      direction: 'outbound',
      fare: BASE_TICKET,
      status: 'active',
      stops: ['Main Gate', 'SUB', 'Library', 'Campus Core'],
      weekdayPassengers: 1480,
      busIds: ['OAU-014'],
      updatedAt: daysAgo(3, 9, 0),
    },
    {
      id: 'route-cc-mg',
      label: 'Campus Core → Main Gate',
      from: 'Campus Core',
      to: 'Main Gate',
      direction: 'inbound',
      fare: BASE_TICKET,
      status: 'active',
      stops: ['Campus Core', 'Library', 'SUB', 'Main Gate'],
      weekdayPassengers: 1270,
      busIds: ['OAU-014'],
      updatedAt: daysAgo(3, 9, 0),
    },
    {
      id: 'route-cc-res',
      label: 'Campus Core → Residence Zone',
      from: 'Campus Core',
      to: 'Residence Zone',
      direction: 'outbound',
      fare: BASE_TICKET,
      status: 'draft',
      stops: ['Campus Core', 'Health Centre', 'Residence Zone'],
      weekdayPassengers: 550,
      busIds: ['OAU-011'],
      updatedAt: daysAgo(6, 14, 0),
    },
  ]

  const fareRules: FareRule[] = [
    {
      id: 'fare-base',
      name: 'Base ticket',
      scope: 'Campus shuttle',
      amount: BASE_TICKET,
      status: 'active',
      updatedAt: daysAgo(40, 9, 0),
    },
    {
      id: 'fare-outbound',
      name: 'Outbound fare',
      scope: 'Main Gate → Campus Core',
      amount: BASE_TICKET,
      status: 'draft',
      updatedAt: daysAgo(1, 16, 30),
    },
    {
      id: 'fare-inbound',
      name: 'Inbound fare',
      scope: 'Campus Core → Main Gate',
      amount: BASE_TICKET,
      status: 'draft',
      updatedAt: daysAgo(1, 16, 30),
    },
  ]

  const buses: Bus[] = [
    { id: 'OAU-014', label: 'OAU-014', capacity: 32, routeId: 'route-mg-cc', routeLabel: 'Main Gate → Campus Core', driverId: 'driver-babatunde', driverName: 'Babatunde Adeyemi', shift: '07:00–14:00', status: 'assigned' },
    { id: 'OAU-009', label: 'OAU-009', capacity: 32, status: 'available' },
    { id: 'OAU-011', label: 'OAU-011', capacity: 24, routeId: 'route-cc-res', routeLabel: 'Campus Core → Residence Zone', driverId: 'driver-sade', driverName: 'Sade Olugunwa', shift: '09:00–16:00', status: 'assigned' },
    { id: 'OAU-016', label: 'OAU-016', capacity: 24, status: 'pending' },
  ]

  const applications: DriverApplication[] = [
    {
      id: 'app-1',
      fullName: 'Chinedu Nwosu',
      phone: '+234 809 555 0490',
      driverId: 'DRV-0061',
      status: 'pending',
      submittedAt: daysAgo(0, 16, 40),
      notes: 'Credential uploaded · transport operator review',
    },
    {
      id: 'app-2',
      fullName: 'Kosiso Uche',
      phone: '+234 810 442 8813',
      driverId: 'DRV-0064',
      status: 'pending',
      submittedAt: daysAgo(2, 11, 5),
    },
  ]

  const rides: RideRecord[] = []
  const routePool: [string, string, number][] = [
    ['route-mg-cc', 'Main Gate → Campus Core', 7],
    ['route-cc-mg', 'Campus Core → Main Gate', 5],
    ['route-cc-res', 'Campus Core → Residence Zone', 3],
  ]
  let receiptNo = 1802
  for (let day = 0; day < 7; day++) {
    for (const [routeIdValue, routeLabel, count] of routePool) {
      for (let i = 0; i < count; i++) {
        const id = `ride-${day}-${routeId(routeLabel).length}-${i}`
        rides.push({
          id,
          routeId: routeIdValue,
          routeLabel,
          riderId: 'rider-adaeze',
          riderName: 'Adaeze Okafor',
          passengers: 1,
          fareEach: BASE_TICKET,
          amount: BASE_TICKET,
          driverId: routeIdValue === 'route-cc-res' ? 'driver-sade' : 'driver-babatunde',
          driverName: routeIdValue === 'route-cc-res' ? 'Sade Olugunwa' : 'Babatunde Adeyemi',
          busId: routeIdValue === 'route-cc-res' ? 'OAU-011' : 'OAU-014',
          busLabel: routeIdValue === 'route-cc-res' ? 'OAU-011' : 'OAU-014',
          ticketId: `tkt-seed-${day}-${i}`,
          at: daysAgo(6 - day, 7 + ((i * 2) % 11), (i * 17) % 60),
          receiptRef: `SCR-${String(receiptNo--).padStart(5, '0')}`,
          verification: 'online',
          reconciled: true,
        })
      }
    }
  }

  const tickets: IssuedTicket[] = [
    {
      id: 'tkt-seed-used-1',
      routeId: 'route-mg-cc',
      routeLabel: 'Main Gate → Campus Core',
      from: 'Main Gate',
      to: 'Campus Core',
      passengers: 1,
      fareEach: BASE_TICKET,
      amount: BASE_TICKET,
      state: 'used',
      source: 'ride',
      riderId: 'rider-adaeze',
      riderName: 'Adaeze Okafor',
      issuedAt: daysAgo(0, 8, 24),
      expiresAt: daysAgo(0, 9, 24),
      usedAt: daysAgo(0, 8, 26),
      usedByDriverId: 'driver-babatunde',
      usedByDriverName: 'Babatunde Adeyemi',
      usedByBus: 'OAU-014',
    },
    {
      id: 'tkt-seed-used-2',
      routeId: 'route-cc-mg',
      routeLabel: 'Campus Core → Main Gate',
      from: 'Campus Core',
      to: 'Main Gate',
      passengers: 1,
      fareEach: BASE_TICKET,
      amount: BASE_TICKET,
      state: 'used',
      source: 'ride',
      riderId: 'rider-adaeze',
      riderName: 'Adaeze Okafor',
      issuedAt: daysAgo(1, 10, 58),
      expiresAt: daysAgo(1, 11, 58),
      usedAt: daysAgo(1, 11, 2),
      usedByDriverId: 'driver-babatunde',
      usedByDriverName: 'Babatunde Adeyemi',
      usedByBus: 'OAU-014',
    },
  ]

  const transactions: (WalletTransaction & { userId?: string })[] = [
    {
      id: 'tx-1',
      userId: 'rider-adaeze',
      kind: 'topup',
      status: 'completed',
      title: 'Wallet top-up',
      detail: 'Top-up via Novac · TOP-00492',
      amount: 500,
      balanceAfter: 1250,
      ref: 'TOP-00492',
      at: daysAgo(0, 8, 47),
    },
    {
      id: 'tx-2',
      userId: 'rider-adaeze',
      kind: 'ticket-bundle',
      status: 'completed',
      title: 'Ticket bundle · 5 tickets',
      detail: 'Ticket store · ₦100 per ticket',
      amount: -500,
      balanceAfter: 750,
      ref: 'TCK-10321',
      at: daysAgo(1, 6, 30),
      remainingTickets: 2,
    },
    {
      id: 'tx-3',
      userId: 'rider-adaeze',
      kind: 'topup',
      status: 'completed',
      title: 'Wallet top-up',
      detail: 'Top-up via Novac · TOP-00411',
      amount: 1250,
      balanceAfter: 1250,
      ref: 'TOP-00411',
      at: daysAgo(3, 9, 15),
    },
    {
      id: 'tx-4',
      userId: 'rider-adaeze',
      kind: 'ride',
      status: 'completed',
      title: 'Ride · Main Gate → Campus Core',
      detail: 'OAU-014 · 1 passenger',
      amount: -100,
      balanceAfter: 750,
      ref: 'RIDE-00912',
      at: daysAgo(0, 8, 26),
      routeLabel: 'Main Gate → Campus Core',
      passengers: 1,
    },
  ]

  const notifications: (AppNotification & { userId: string })[] = [
    { id: 'ntf-1', userId: 'rider-adaeze', category: 'wallet', title: 'Top-up confirmed', body: '₦500.00 added to your wallet.', at: daysAgo(0, 8, 47), read: false, url: '/app/wallet' },
    { id: 'ntf-2', userId: 'rider-adaeze', category: 'tickets', title: 'Tickets running low', body: 'You have 2 tickets left. Top up before you run out.', at: daysAgo(0, 6, 30), read: false, url: '/app/store' },
    { id: 'ntf-3', userId: 'rider-adaeze', category: 'rides', title: 'Ride receipt available', body: 'Main Gate → Campus Core · receipt SCR-01802.', at: daysAgo(0, 8, 26), read: true, url: '/app/activity' },
    { id: 'ntf-4', userId: 'rider-adaeze', category: 'wallet', title: 'Transfer received', body: 'Tomi Adeyemi sent you 2 tickets.', at: daysAgo(2, 9, 5), read: true, url: '/app/wallet' },
  ]

  const flagged: FlaggedTicket[] = [
    { id: 'fl-1', ticketRef: 'SH-0198', issue: 'duplicate-redemption', time: '07 Dec · 09:21', bus: 'OAU-014', driver: 'Babatunde', status: 'needs-review', raisedAt: daysAgo(0, 9, 21) },
    { id: 'fl-2', ticketRef: 'SH-0231', issue: 'offline-reconciliation', time: '06 Dec · 18:24', bus: 'OAU-011', driver: 'Sade', status: 'needs-review', raisedAt: daysAgo(1, 18, 24) },
    { id: 'fl-3', ticketRef: 'SH-0177', issue: 'expired-boarding', time: '05 Dec · 14:02', bus: '—', driver: 'Sade', status: 'resolved', raisedAt: daysAgo(2, 14, 2) },
    { id: 'fl-4', ticketRef: 'SH-0122', issue: 'duplicate-redemption', time: '03 Dec · 17:54', bus: 'OAU-014', driver: 'Babatunde', status: 'resolved', raisedAt: daysAgo(4, 17, 54) },
    { id: 'fl-5', ticketRef: 'SH-0091', issue: 'already-used', time: '02 Dec · 07:24', bus: 'OAU-009', driver: 'Ade', status: 'rejected', raisedAt: daysAgo(5, 7, 24) },
    { id: 'fl-6', ticketRef: 'SH-0042', issue: 'offline-reconciliation', time: '01 Dec · 15:12', bus: 'OAU-011', driver: 'Sade', status: 'resolved', raisedAt: daysAgo(6, 15, 12) },
  ]

  return {
    version: 3,
    seededAt: NOW,
    riders,
    drivers,
    admins,
    passwordHashes: {}, // filled at first boot — see ensureSeed()
    sessions: {},
    routes,
    fareConfig: {
      baseTicket: BASE_TICKET,
      bundles: [
        { qty: 1, label: '1 ticket' },
        { qty: 5, label: '5 tickets' },
        { qty: 10, label: '10 tickets' },
        { qty: 20, label: '20 tickets' },
      ],
      updatedAt: daysAgo(40, 9, 0),
      changedBy: 'Transport operations',
    },
    fareRules,
    wallets: {
      'rider-adaeze': { balance: 1250, tickets: 2 },
      'rider-tomi': { balance: 800, tickets: 4 },
      'driver-babatunde': { balance: 0, tickets: 0 },
      'driver-sade': { balance: 0, tickets: 0 },
      'admin-ops': { balance: 0, tickets: 0 },
    },
    transactions,
    tickets,
    payments: [],
    gifts: [],
    rides,
    scans: [],
    buses,
    applications,
    notifications,
    support: [],
    flagged,
    analytics: {
      week,
      peakHours: [
        { label: '06:00', value: 820 },
        { label: '07:00', value: 1450 },
        { label: '08:00', value: 1380 },
        { label: '09:00', value: 690 },
        { label: '10:00', value: 420 },
        { label: '12:00', value: 380 },
        { label: '14:00', value: 510 },
        { label: '16:00', value: 760 },
      ],
      revenueByRoute: [
        { label: 'Main Gate → Campus Core', value: 148000, share: 48.6 },
        { label: 'Campus Core → Main Gate', value: 120200, share: 39.4 },
        { label: 'Campus Core → Residence Zone', value: 36500, share: 12 },
      ],
      ridesPerRoute: [
        { label: 'Main Gate → Campus Core', value: 1480 },
        { label: 'Campus Core → Main Gate', value: 1270 },
        { label: 'Campus Core → Residence Zone', value: 550 },
      ],
    },
    // Seeded history already uses TOP-00492 and SCR-01802; nextRef() post-increments.
    meta: { id: 'seed', counters: { ticket: 248, receipt: 1803, gift: 62, payment: 493, ref: 9000 } },
  }
}
