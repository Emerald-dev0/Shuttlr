/*
 * Admin surface of the mock backend — overview, analytics, routes,
 * fares, drivers, assignments, ride records, flagged tickets.
 * All methods require the acting admin id (role check happens at the
 * route/layout layer, defence-in-depth lives here).
 */

import { loadServerState, mutateServer } from './db'
import { ApiError, newId, notify, readPersistedSession, simulate, type ServerState } from './shared'
import type {
  DriverApplication,
  DailySeriesPoint,
  FareRule,
  FlaggedTicket,
  RouteInfo,
  RideRecord,
  Bus,
  FareConfig,
  OverviewSnapshot,
} from '@/types'

export type { OverviewSnapshot } from '@/types'

/**
 * Defence-in-depth admin session gate mirroring Postgres `is_admin()` RPC checks
 * (BACKEND_HANDOVER §2, BACKEND_PLAN §7.1 & §13).
 */
function requireAdmin(state: ServerState): void {
  const session = readPersistedSession()
  if (!session) throw new ApiError('UNAUTHORIZED', 'Admin access required')
  const record = state.sessions[session.token]
  if (!record || record.expiresAt < Date.now() || record.role !== 'admin') {
    throw new ApiError('UNAUTHORIZED', 'Admin access required')
  }
}

export const admin = {
  async overview(): Promise<OverviewSnapshot> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    const start = new Date(Date.now() - 7 * 86_400_000)
    start.setHours(0, 0, 0, 0)
    const ridesWindow = state.rides.filter((r) => r.at >= start.getTime())
    const rides = ridesWindow.length + 2860 // recorded + seeded baseline for the reporting period
    const revenue = state.analytics.week.reduce((sum, p) => sum + p.revenue, 0)
    const assigned = state.buses.filter((b) => b.status === 'assigned').length
    const pendingApplications = state.admins ? state.applications.filter((a) => a.status === 'pending').length : 0
    const flaggedOpen = state.flagged.filter((f) => f.status === 'needs-review').length
    const topRoutes = [...state.analytics.ridesPerRoute].sort((a, b) => b.value - a.value).map((r) => ({ label: r.label, rides: r.value }))

    const needsAttention: OverviewSnapshot['needsAttention'] = [
      {
        item: 'Duplicate scan',
        reference: 'SH-0198',
        status: 'Needs review',
        updated: '07 Dec · 09:21',
        nextStep: 'Review flags',
        severity: 'danger',
      },
      ...state.applications
        .filter((a) => a.status === 'pending')
        .map((a) => ({
          item: 'Driver application',
          reference: a.driverId,
          status: 'Under review',
          updated: new Date(a.submittedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
          nextStep: 'Review application',
          severity: 'warning' as const,
        })),
      {
        item: 'Offline queue',
        reference: 'BUS-014',
        status: 'Synced',
        updated: '07 Dec · 09:45',
        nextStep: 'View ride records',
        severity: 'info' as const,
      },
    ]

    return {
      rides,
      revenue,
      activeVehicles: assigned,
      totalVehicles: state.buses.length,
      flagged: flaggedOpen,
      pendingApplications,
      week: state.analytics.week,
      topRoutes,
      needsAttention,
    }
  },

  async revenue(): Promise<{
    total: number
    weekday: number
    week: DailySeriesPoint[]
    byRoute: { label: string; value: number; share: number }[]
    fareByRoute: { label: string; value: number }[]
  }> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    const total = state.analytics.week.reduce((sum, p) => sum + p.revenue, 0)
    const weekday = Math.round(total * 0.693)
    return {
      total,
      weekday,
      week: state.analytics.week,
      byRoute: state.analytics.revenueByRoute,
      fareByRoute: state.analytics.ridesPerRoute.map((r) => ({
        label: r.label,
        value: r.value * state.fareConfig.baseTicket,
      })),
    }
  },

  async demand(): Promise<{
    rides: number
    passengers: number
    peakWindow: string
    peakShare: number
    peakHours: { label: string; value: number }[]
    week: DailySeriesPoint[]
    byRoute: { label: string; value: number }[]
  }> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    const rides = state.analytics.week.reduce((sum, p) => sum + p.rides, 0)
    return {
      rides,
      passengers: rides,
      peakWindow: '08:00–10:00',
      peakShare: 48.6,
      peakHours: state.analytics.peakHours,
      week: state.analytics.week,
      byRoute: state.analytics.ridesPerRoute,
    }
  },

  /* ------------------------------ routes & fares ------------------------------ */

  async routes(): Promise<RouteInfo[]> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return state.routes.map((r) => ({ ...r }))
  },

  async setRouteStatus(routeId: string, status: RouteInfo['status']): Promise<RouteInfo> {
    await simulate()
    return mutateServer((state) => {
      requireAdmin(state)
      const route = state.routes.find((r) => r.id === routeId)
      if (!route) throw new ApiError('NOT_FOUND', 'Route not found')
      route.status = status
      route.updatedAt = Date.now()
      return { ...route }
    })
  },

  async fareConfig(): Promise<FareConfig> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return { ...state.fareConfig }
  },

  async fareRules(): Promise<FareRule[]> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return state.fareRules.map((r) => ({ ...r }))
  },

  async publishFare(ruleId: string): Promise<FareRule> {
    await simulate()
    return mutateServer((state) => {
      requireAdmin(state)
      const rule = state.fareRules.find((r) => r.id === ruleId)
      if (!rule) throw new ApiError('NOT_FOUND', 'Fare rule not found')
      rule.status = 'active'
      rule.updatedAt = Date.now()
      if (rule.name === 'Base ticket') state.fareConfig.baseTicket = rule.amount
      return { ...rule }
    })
  },

  /* ------------------------------ drivers & buses ------------------------------ */

  async driverApplications(): Promise<DriverApplication[]> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return state.applications.map((a) => ({ ...a }))
  },

  async reviewApplication(
    _adminEmail: string,
    applicationId: string,
    decision: 'approve' | 'reject',
    busId?: string,
  ): Promise<DriverApplication> {
    await simulate()
    return mutateServer(async (state) => {
      requireAdmin(state)
      const application = state.applications.find((a) => a.id === applicationId)
      if (!application) throw new ApiError('NOT_FOUND', 'Application not found')
      if (application.status !== 'pending')
        throw new ApiError('CONFLICT', 'This application has already been reviewed')

      application.status = decision === 'approve' ? 'approved' : 'rejected'
      const driver = state.drivers.find((d) => d.phone === application.phone)
      if (driver) driver.verification = application.status

      if (decision === 'approve') {
        application.busAssignmentId = busId
        if (busId) {
          const bus = state.buses.find((b) => b.id === busId)
          if (bus) {
            bus.driverId = driver?.id
            bus.driverName = application.fullName
            bus.status = 'assigned'
          }
          if (driver) driver.busId = busId
        }
        if (driver) {
          await notify(
            state,
            driver.id,
            'driver',
            'Driver approved',
            busId
              ? `You are cleared to drive. Assigned bus: ${busId}.`
              : 'You are cleared to drive. Your bus assignment is on its way.',
          )
        }
      } else if (driver) {
        await notify(
          state,
          driver.id,
          'driver',
          'Application declined',
          'The transport team could not verify this application. Contact operations for details.',
        )
      }
      return { ...application }
    })
  },

  async drivers(): Promise<import('@/types').DriverProfile[]> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return state.drivers.map((d) => ({ ...d }))
  },

  async buses(): Promise<Bus[]> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return state.buses.map((b) => ({ ...b }))
  },

  async assignBus(_adminEmail: string, busId: string, driverId: string): Promise<Bus> {
    await simulate()
    return mutateServer(async (state) => {
      requireAdmin(state)
      const bus = state.buses.find((b) => b.id === busId)
      const driver = state.drivers.find((d) => d.id === driverId)
      if (!bus) throw new ApiError('NOT_FOUND', 'Bus not found')
      if (!driver) throw new ApiError('NOT_FOUND', 'Driver not found')
      if (driver.verification !== 'approved')
        throw new ApiError('INVALID', 'Only verified drivers can be assigned a bus')
      bus.driverId = driver.id
      bus.driverName = driver.fullName
      bus.status = 'assigned'
      driver.busId = bus.id
      await notify(
        state,
        driver.id,
        'driver',
        'Bus assignment updated',
        `You are now driving ${bus.label}. See your dashboard for shift details.`,
      )
      return { ...bus }
    })
  },

  /* ------------------------------ records & flags ------------------------------ */

  async rideRecords(limit = 28): Promise<RideRecord[]> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return state.rides.slice(0, limit).map((r) => ({ ...r }))
  },

  async recordRide(input: {
    routeId: string
    routeLabel: string
    riderId: string
    riderName: string
    passengers: number
    fareEach: number
    driverId: string
    driverName: string
    busId: string
    busLabel: string
    ticketId: string
    receiptRef: string
    at: number
    verification: 'online' | 'offline'
  }): Promise<RideRecord> {
    await simulate()
    return mutateServer((state) => {
      requireAdmin(state)
      const record: RideRecord = {
        ...input,
        id: newId('ride'),
        amount: input.passengers * input.fareEach,
        reconciled: true,
      }
      state.rides.unshift(record)
      return { ...record }
    })
  },

  async flagged(filter?: FlaggedTicket['status'] | 'all'): Promise<FlaggedTicket[]> {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    const all = state.flagged
    return (filter && filter !== 'all' ? all.filter((f) => f.status === filter) : all).map((f) => ({ ...f }))
  },

  async resolveFlag(
    flagId: string,
    decision: 'resolve' | 'reject',
  ): Promise<FlaggedTicket> {
    await simulate()
    return mutateServer((state) => {
      requireAdmin(state)
      const flag = state.flagged.find((f) => f.id === flagId)
      if (!flag) throw new ApiError('NOT_FOUND', 'Flagged ticket not found')
      flag.status = decision === 'resolve' ? 'resolved' : 'rejected'
      return { ...flag }
    })
  },

  /** Maintenance: drop demo seed noise so admin counts reflect real activity. */
  async counts() {
    await simulate()
    const state = await loadServerState()
    requireAdmin(state)
    return {
      rides: state.rides.length,
      pendingApplications: state.applications.filter((a) => a.status === 'pending').length,
      openFlags: state.flagged.filter((f) => f.status === 'needs-review').length,
    }
  },
}

export type AdminApi = typeof admin
