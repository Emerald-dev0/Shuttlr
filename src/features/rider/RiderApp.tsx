import { Navigate, Route, Routes } from 'react-router-dom'
import { RiderShell } from './RiderShell'
import { Home } from './Home'
import { ChooseRoute } from './booking/ChooseRoute'
import { Passengers } from './booking/Passengers'
import { Review } from './booking/Review'
import { BoardingPass } from './boarding/BoardingPass'
import { Tickets } from './boarding/Tickets'
import { Wallet } from './wallet/Wallet'
import { TopUp } from './wallet/TopUp'
import { NovacCheckout } from './wallet/NovacCheckout'
import { PaymentStatus } from './wallet/PaymentStatus'
import { Store } from './store/Store'
import { Gift } from './gift/Gift'
import { Activity } from './activity/Activity'
import { Receipt } from './activity/Receipt'
import { Support } from './support/Support'
import { ReportProblem } from './support/ReportProblem'
import { AccountSafety } from './support/AccountSafety'
import { Notifications } from './support/Notifications'
import { Settings } from './settings/Settings'

/**
 * Rider surface — mobile-first shell with bottom navigation.
 * Nested routes keep everything lazy-loadable from App.tsx.
 */
export function RiderApp() {
  return (
    <Routes>
      <Route element={<RiderShell />}>
        <Route index element={<Home />} />
        <Route path="ride" element={<ChooseRoute />} />
        <Route path="ride/passengers" element={<Passengers />} />
        <Route path="ride/review" element={<Review />} />
        <Route path="tickets" element={<Tickets />} />
        <Route path="tickets/:ticketId" element={<BoardingPass />} />
        <Route path="wallet" element={<Wallet />} />
        <Route path="wallet/topup" element={<TopUp />} />
        <Route path="wallet/checkout" element={<NovacCheckout />} />
        <Route path="wallet/payment/:paymentId" element={<PaymentStatus />} />
        <Route path="store" element={<Store />} />
        <Route path="gift" element={<Gift />} />
        <Route path="activity" element={<Activity />} />
        <Route path="receipt/:ticketId" element={<Receipt />} />
        <Route path="support" element={<Support />} />
        <Route path="support/report" element={<ReportProblem />} />
        <Route path="account-safety" element={<AccountSafety />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Route>
    </Routes>
  )
}

export default RiderApp
