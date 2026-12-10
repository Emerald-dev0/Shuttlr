/* ==========================================================================
 * Shuttlr domain model
 * One source of truth for the rider / driver / admin experiences.
 * ========================================================================== */

export type Role = 'rider' | 'driver' | 'admin'

/* ------------------------------ Users ------------------------------ */

export type AccountStatus = 'pending-verification' | 'active' | 'frozen'
export type DriverVerification = 'pending' | 'approved' | 'rejected'

export interface RiderProfile {
  id: string
  role: 'rider'
  fullName: string
  username: string
  email: string
  phone: string
  handle: string
  status: AccountStatus
  createdAt: number
}

export interface DriverProfile {
  id: string
  role: 'driver'
  fullName: string
  phone: string
  driverId: string
  verification: DriverVerification
  busId?: string
  createdAt: number
}

export interface AdminProfile {
  id: string
  role: 'admin'
  fullName: string
  email: string
  title: string
}

export type SessionProfile = RiderProfile | DriverProfile | AdminProfile

/* ------------------------------ Routes ------------------------------ */

export type RouteStatus = 'active' | 'draft'
export type Direction = 'outbound' | 'inbound'

export interface RouteInfo {
  id: string
  label: string // "Main Gate → Campus Core"
  from: string
  to: string
  direction: Direction
  fare: number // kobo-free naira, e.g. 100
  status: RouteStatus
  stops?: string[]
  weekdayPassengers: number
  busIds: string[]
  updatedAt: number
}

/* ------------------------------ Fare config ------------------------------ */

export interface FareConfig {
  baseTicket: number // naira, e.g. 100
  bundles: { qty: number; label: string }[]
  updatedAt: number
  changedBy: string
  note?: string
}

export interface FareRule {
  id: string
  name: string // "Base ticket"
  scope: string // "Campus shuttle"
  amount: number
  status: 'active' | 'draft'
  updatedAt: number
}

/* ------------------------------ Tickets ------------------------------ */

/**
 * Ticket credential — the anti-forgery payload inside the QR.
 * Signed by the shuttle authority (server side); offline scopes lock the
 * fare at issuance. The browser never holds the signing key.
 */
export type CredentialScope = 'online' | 'offline'

export interface TicketCredential {
  version: 1
  tid: string // ticket id
  sub: string // rider id
  rid: string // route id
  from: string
  to: string
  pax: number // passengers (1–4)
  scope: CredentialScope
  iat: number
  exp: number // ms epoch
  nonce: string
}

/** Everything the app stores to re-create the QR for a saved ticket. */
export interface SignedCredential {
  payload: TicketCredential
  signature: string // base64url ECDSA-P256 (or HMAC when WebCrypto unavailable)
  algorithm: 'ECDSA-P256' | 'HMAC-SHA256'
  issuedAt: number
}

export type TicketState = 'active' | 'offline-ready' | 'used' | 'expired' | 'rejected' | 'gifted'

export interface IssuedTicket {
  id: string
  credential?: SignedCredential
  routeId: string
  routeLabel: string
  from: string
  to: string
  passengers: number
  fareEach: number
  amount: number
  state: TicketState
  source: 'ride' | 'bundle' | 'gift-received' | 'issued-offline'
  riderId: string
  riderName: string
  issuedAt: number
  expiresAt: number
  usedAt?: number
  usedByDriverId?: string
  usedByDriverName?: string
  usedByBus?: string
  giftFromName?: string
}

/** Wallet-level ticket inventory record (a bundle purchase or gift receipt). */
export interface TicketCredit {
  id: string
  qty: number
  reason: 'bundle-purchase' | 'gift-received' | 'ride-refund' | 'initial'
  riderId: string
  at: number
  ref: string
}

/* ------------------------------ Boarding pass usage ------------------------------ */

export type BoardingState =
  | 'active' // signed credential valid (online window)
  | 'offline-ready' // pre-authorised, works without network
  | 'used'
  | 'expired'
  | 'rejected'

/* ------------------------------ Wallet & payments ------------------------------ */

export type TransactionKind =
  | 'topup'
  | 'ticket-bundle'
  | 'ride'
  | 'gift-sent'
  | 'gift-received'
  | 'gift-refund'
  | 'ticket-recovery'
  | 'freeze-adjustment'

export type TransactionStatus = 'pending' | 'completed' | 'failed' | 'cancelled'

export interface WalletTransaction {
  id: string
  kind: TransactionKind
  status: TransactionStatus
  title: string
  detail: string
  amount: number // signed: positive credit, negative debit
  balanceAfter?: number
  ref: string
  at: number
  routeLabel?: string
  passengers?: number
  remainingTickets?: number
}

export type PaymentProvider = 'novac'
export type PaymentStatus = 'pending' | 'completed' | 'failed' | 'cancelled'

export interface PaymentIntent {
  id: string
  provider: PaymentProvider
  purpose: 'wallet-topup'
  amount: number
  status: PaymentStatus
  reference: string
  authorizationUrl?: string
  createdAt: number
  settledAt?: number
  failureReason?: string
}

/* ------------------------------ Gifting ------------------------------ */

export type GiftStatus = 'sent' | 'received' | 'refunded'

export interface GiftTransfer {
  id: string
  fromId: string
  fromName: string
  toId: string
  toName: string
  toHandle: string
  qty: number
  unitFare: number
  ref: string
  status: GiftStatus
  at: number
}

/* ------------------------------ Rides & scans ------------------------------ */

export interface RideRecord {
  id: string
  routeId: string
  routeLabel: string
  riderId: string
  riderName: string
  passengers: number
  fareEach: number
  amount: number
  driverId: string
  driverName: string
  busId: string
  busLabel: string
  ticketId: string
  at: number
  receiptRef: string
  verification: 'online' | 'offline'
  reconciled: boolean
}

export interface ScanAttempt {
  id: string
  driverId: string
  ticketId: string
  at: number
  result: 'verified' | 'already-used' | 'expired' | 'invalid' | 'duplicate-local' | 'offline-verified'
  passengers: number
  offline: boolean
}

/* ------------------------------ Driver ops ------------------------------ */

export interface Bus {
  id: string
  label: string // OAU-014
  capacity: number
  routeId?: string
  routeLabel?: string
  driverId?: string
  driverName?: string
  shift?: string
  status: 'assigned' | 'available' | 'pending'
}

export interface DriverApplication {
  id: string
  fullName: string
  phone: string
  driverId: string
  status: DriverVerification
  submittedAt: number
  busAssignmentId?: string
  notes?: string
}

/* ------------------------------ Admin analytics ------------------------------ */

export interface DailySeriesPoint {
  day: string // Mon 01 Dec
  rides: number
  revenue: number
}

export interface FlaggedTicket {
  id: string
  ticketRef: string
  issue: 'duplicate-redemption' | 'offline-reconciliation' | 'expired-boarding' | 'already-used'
  time: string
  bus: string
  driver: string
  status: 'needs-review' | 'resolved' | 'rejected'
  raisedAt: number
}

/* ------------------------------ Notifications ------------------------------ */

export type NotificationCategory =
  | 'wallet'
  | 'tickets'
  | 'rides'
  | 'account'
  | 'driver'
  | 'system'

export interface AppNotification {
  id: string
  category: NotificationCategory
  title: string
  body: string
  at: number
  read: boolean
  /** Deep link handled by the router when tapped. */
  url?: string
}

export interface NotificationPreferences {
  wallet: boolean
  tickets: boolean
  rides: boolean
  account: boolean
  driver: boolean
  system: boolean
  pushEnabled: boolean
}

/* ------------------------------ Support ------------------------------ */

export type SupportTopic =
  | 'report-problem'
  | 'lost-phone'
  | 'ticket-recovery'
  | 'account-freeze'
  | 'payment-issue'
  | 'other'

export interface SupportRequest {
  id: string
  topic: SupportTopic
  subject: string
  message: string
  ref: string
  status: 'open' | 'in-review' | 'resolved'
  at: number
}

/* ------------------------------ Transport DTOs ------------------------------
 * Extracted from the mock server modules so mock and supabase transports
 * share one shape (plan §9.3). */

export interface WalletSnapshot {
  balance: number
  tickets: number
  currency: 'NGN'
}

export interface DriverDashboard {
  driver: DriverProfile
  bus?: Bus
  routeLabel?: string
  tripsToday: number
  earningsToday: number
  queueSize: number
  historyCount: number
}

export interface OverviewSnapshot {
  rides: number
  revenue: number
  activeVehicles: number
  totalVehicles: number
  flagged: number
  pendingApplications: number
  week: DailySeriesPoint[]
  topRoutes: { label: string; rides: number }[]
  needsAttention: {
    item: string
    reference: string
    updated: string
    status: string
    nextStep: string
    severity: 'warning' | 'info' | 'danger'
  }[]
}
