import { Suspense, lazy } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { LoadingScreen } from '@/components/ui/Spinner'

const Splash = lazy(() =>
  import('@/features/welcome/Splash').then((m) => ({ default: m.Splash })),
)

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<LoadingScreen label="Loading Shuttlr…" />}>
        <Routes>
          <Route path="/" element={<Splash />} />
          {/* Feature routes are added per phase; unknown paths land home for now. */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
