import { Navigate, Route, Routes } from 'react-router-dom'
import { DriverShell } from './DriverShell'
import { Dashboard } from './Dashboard'
import { Scan } from './Scan'
import { OfflineQueue } from './OfflineQueue'
import { SyncComplete } from './SyncComplete'
import { DailyTrips } from './DailyTrips'
import { Earnings } from './Earnings'
import { RideHistory } from './RideHistory'

/** Driver surface — dashboard, scanner, offline reconciliation, shift history. */
export function DriverApp() {
  return (
    <Routes>
      <Route element={<DriverShell />}>
        <Route index element={<Dashboard />} />
        <Route path="scan" element={<Scan />} />
        <Route path="offline" element={<OfflineQueue />} />
        <Route path="synced" element={<SyncComplete />} />
        <Route path="trips" element={<DailyTrips />} />
        <Route path="earnings" element={<Earnings />} />
        <Route path="history" element={<RideHistory />} />
        <Route path="*" element={<Navigate to="/driver" replace />} />
      </Route>
    </Routes>
  )
}

export default DriverApp
