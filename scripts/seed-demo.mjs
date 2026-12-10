#!/usr/bin/env node
/*
 * Seed demo accounts into a DEV or STAGING Supabase project (plan §6.4).
 *
 * Creates Auth users + profile rows mirroring src/server/seed.ts demo data
 * (riders adaeze/tomi, approved drivers Babatunde/Sade, pending drivers,
 * admin ops@shuttlr.ng; password for every demo account: demo1234) and
 * assigns the seeded buses. Reference data (routes/fares/buses) is NOT
 * here — it ships as a migration (20261210151500_reference_seed.sql).
 *
 * Usage:
 *   SHUTTLR_SEED_TARGET=dev \
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=<service role key> \
 *   node scripts/seed-demo.mjs
 *
 * Requires SHUTTLR_SEED_TARGET=dev|staging explicitly — refuses to run
 * against prod. Idempotent: re-running reuses/updates existing rows.
 * Note: the mock seed reuses driverId DRV-0061 for pending driver Chinedu;
 * corrected to DRV-0063 here (drivers.driver_id is UNIQUE in production).
 */

const URL_BASE = process.env.SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const TARGET = process.env.SHUTTLR_SEED_TARGET
const PASSWORD = process.env.DEMO_PASSWORD ?? 'demo1234'

if (TARGET !== 'dev' && TARGET !== 'staging') {
  console.error('Refusing to seed: set SHUTTLR_SEED_TARGET=dev|staging (never prod).')
  process.exit(1)
}
if (!URL_BASE || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY env vars.')
  process.exit(1)
}

const digits = (phone) => phone.replace(/\D/g, '')

async function call(path, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${URL_BASE}${path}`, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'content-type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}: ${JSON.stringify(data).slice(0, 300)}`)
  }
  return data
}

/** Find an Auth user by email or phone (digits, no '+') via Admin listUsers. */
async function findAuthUser({ email, phone }) {
  for (let page = 1; page <= 10; page++) {
    const data = await call(`/auth/v1/admin/users?page=${page}&per_page=1000`)
    const users = data.users ?? []
    const hit = users.find(
      (u) =>
        (email && u.email?.toLowerCase() === email.toLowerCase()) ||
        (phone && u.phone === digits(phone)),
    )
    if (hit) return hit
    if (users.length < 1000) break
  }
  return null
}

async function createAuthUser(body) {
  return call('/auth/v1/admin/users', { method: 'POST', body })
}

async function getOne(table, query) {
  const rows = await call(`/rest/v1/${table}?${query}`)
  return rows[0] ?? null
}

async function upsert(table, row, onConflict) {
  return call(`/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    body: row,
    prefer: 'resolution=merge-duplicates,return=representation',
  })
}

async function patch(table, query, body) {
  return call(`/rest/v1/${table}?${query}`, {
    method: 'PATCH',
    body,
    prefer: 'return=representation',
  })
}

/**
 * Riders get their mock ids (rider-adaeze, ...) for demo parity: the signup
 * trigger provisions a random-id profile, so replace it with the seeded id.
 */
async function ensureRider({ id, email, username, fullName, phone, balance, tickets }) {
  const existing = await getOne('riders', `email=eq.${encodeURIComponent(email)}`)
  if (existing) {
    await upsert('wallets', { rider_id: existing.id, balance, tickets }, 'rider_id')
    console.log(`rider exists: ${email} (${existing.id})`)
    return existing.id
  }
  const authUser = await createAuthUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { role: 'rider', full_name: fullName, username, phone },
  })
  const triggered = await getOne('riders', `auth_id=eq.${authUser.id}`)
  if (triggered) {
    await call(`/rest/v1/wallets?rider_id=eq.${triggered.id}`, { method: 'DELETE' })
    await call(`/rest/v1/riders?id=eq.${triggered.id}`, { method: 'DELETE' })
  }
  await call('/rest/v1/riders', {
    method: 'POST',
    body: {
      id, auth_id: authUser.id, full_name: fullName, username, email,
      phone, handle: `@${username}`, status: 'active',
    },
  })
  await call('/rest/v1/wallets', { method: 'POST', body: { rider_id: id, balance, tickets } })
  console.log(`rider seeded: ${email} (${id}, ₦${balance}, ${tickets} tickets)`)
  return id
}

async function ensureApprovedDriver({ id, fullName, phone, driverId }) {
  let driver = await getOne('drivers', `phone=eq.${encodeURIComponent(phone)}`)
  if (driver) {
    console.log(`driver exists: ${driverId} (${driver.id})`)
    return driver.id
  }
  const authUser = await createAuthUser({
    phone: digits(phone),
    password: PASSWORD,
    phone_confirm: true,
    user_metadata: { role: 'driver', full_name: fullName },
  })
  await call('/rest/v1/drivers', {
    method: 'POST',
    body: {
      id, auth_id: authUser.id, full_name: fullName, phone,
      driver_id: driverId, verification: 'approved', status: 'active',
    },
  })
  console.log(`driver seeded: ${driverId} (${id}, approved)`)
  return id
}

async function ensurePendingDriver({ id, fullName, phone, driverId, applicationId, notes }) {
  const existing = await getOne('drivers', `id=eq.${id}`)
  if (!existing) {
    await call('/rest/v1/drivers', {
      method: 'POST',
      body: {
        id, auth_id: null, full_name: fullName, phone,
        driver_id: driverId, verification: 'pending', status: 'active',
      },
    })
    console.log(`pending driver seeded: ${driverId} (${id})`)
  }
  const app = await getOne('driver_applications', `id=eq.${applicationId}`)
  if (!app) {
    await call('/rest/v1/driver_applications', {
      method: 'POST',
      body: {
        id: applicationId, full_name: fullName, phone,
        driver_id: driverId, status: 'pending', notes: notes ?? null,
      },
    })
    console.log(`application seeded: ${applicationId} (${driverId}, pending)`)
  }
}

async function ensureAdmin({ id, email, fullName, title }) {
  const existing = await getOne('admins', `email=eq.${encodeURIComponent(email)}`)
  if (existing) {
    console.log(`admin exists: ${email} (${existing.id})`)
    return existing.id
  }
  const authUser = await createAuthUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { role: 'admin' },
  })
  await call('/rest/v1/admins', {
    method: 'POST',
    body: { id, auth_id: authUser.id, full_name: fullName, email, title },
  })
  console.log(`admin seeded: ${email} (${id})`)
  return id
}

async function assignBus(driverProfileId, busLabel) {
  await patch('buses', `label=eq.${busLabel}`, { driver_id: driverProfileId, status: 'assigned' })
  await patch('drivers', `id=eq.${driverProfileId}`, { bus_id: busLabel })
  console.log(`bus ${busLabel} -> ${driverProfileId}`)
}

async function main() {
  console.log(`Seeding demo accounts into ${TARGET} project (${new URL(URL_BASE).host})…`)

  await ensureRider({
    id: 'rider-adaeze', email: 'adaeze@shuttle.campus', username: 'adaeze_o',
    fullName: 'Adaeze Okafor', phone: '+2348012345678', balance: 1250, tickets: 2,
  })
  await ensureRider({
    id: 'rider-tomi', email: 'tomi@shuttle.campus', username: 'tomi_ade',
    fullName: 'Tomi Adeyemi', phone: '+2348023456789', balance: 800, tickets: 4,
  })

  const babatunde = await ensureApprovedDriver({
    id: 'driver-babatunde', fullName: 'Babatunde Adeyemi',
    phone: '+2348035560490', driverId: 'DRV-0061',
  })
  const sade = await ensureApprovedDriver({
    id: 'driver-sade', fullName: 'Sade Olugunwa',
    phone: '+2348057712290', driverId: 'DRV-0062',
  })
  await assignBus(babatunde, 'OAU-014')
  await assignBus(sade, 'OAU-011')

  await ensurePendingDriver({
    id: 'driver-chinedu', fullName: 'Chinedu Nwosu', phone: '+2348095550490',
    driverId: 'DRV-0063', applicationId: 'app-1',
    notes: 'Credential uploaded · transport operator review',
  })
  await ensurePendingDriver({
    id: 'driver-kosiso', fullName: 'Kosiso Uche', phone: '+2348104428813',
    driverId: 'DRV-0064', applicationId: 'app-2',
  })

  await ensureAdmin({
    id: 'admin-ops', email: 'ops@shuttlr.ng',
    fullName: 'Transport Operations', title: 'Campus operations',
  })

  console.log('Seed complete. Demo password for all accounts:', PASSWORD)
}

main().catch((err) => {
  console.error('Seed failed:', err.message)
  process.exit(1)
})
