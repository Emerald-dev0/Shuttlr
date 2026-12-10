import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AdminShell } from './AdminShell'
import { Overview } from './Overview'
import { Revenue } from './Revenue'
import { Demand } from './Demand'
import { RoutesPage } from './Routes'
import { Fares } from './Fares'
import { Drivers } from './Drivers'
import { Approvals } from './Approvals'
import { Buses } from './Buses'
import { RideRecords } from './RideRecords'
import { Flagged } from './Flagged'
import { admin } from '@/server/admin'

/** Operations console — monitoring, management and review surfaces. */
export function AdminApp() {
  const [badges, setBadges] = useState({ approvals: 0, flagged: 0 })

  useEffect(() => {
    let cancelled = false
    admin
      .counts()
      .then((c) => !cancelled && setBadges({ approvals: c.pendingApplications, flagged: c.openFlags }))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <Routes>
      <Route element={<AdminShell badges={badges} />}>
        <Route index element={<Overview />} />
        <Route path="revenue" element={<Revenue />} />
        <Route path="demand" element={<Demand />} />
        <Route path="routes" element={<RoutesPage />} />
        <Route path="fares" element={<Fares />} />
        <Route path="drivers" element={<Drivers />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="buses" element={<Buses />} />
        <Route path="rides" element={<RideRecords />} />
        <Route path="flagged" element={<Flagged />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
    </Routes>
  )
}

export default AdminApp
