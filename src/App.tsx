import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './app/AuthContext'
import { AppLayout } from './components/layout/AppLayout'
import { PageLoader } from './components/ui/UiPrimitives'
import { LoginPage, RegisterPage, StoreOnboardingPage } from './features/auth/AuthPages'
import { CatalogPosPage } from './features/catalog/CatalogPosPage'
import { InventoryPage } from './features/inventory/InventoryPage'
import { SalesPage } from './features/sales/SalesPage'
import { StoresPage } from './features/stores/StoresPage'

function ProtectedAppRoute({ children }: { children: React.ReactNode }) {
  const { user, activeStore, isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-plum-50/40">
        <PageLoader />
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  if (!activeStore) {
    return <Navigate to="/onboarding" replace />
  }

  return <AppLayout>{children}</AppLayout>
}

function PublicAuthRoute({ children }: { children: React.ReactNode }) {
  const { user, activeStore, isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-plum-50/40">
        <PageLoader />
      </div>
    )
  }

  if (user) {
    return <Navigate to={activeStore ? '/app/catalog' : '/onboarding'} replace />
  }

  return <>{children}</>
}

function OnboardingRoute() {
  const { user, activeStore, isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-plum-50/40">
        <PageLoader />
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  if (activeStore) {
    return <Navigate to="/app/catalog" replace />
  }

  return <StoreOnboardingPage />
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/app/catalog" replace />} />
      <Route
        path="/login"
        element={
          <PublicAuthRoute>
            <LoginPage />
          </PublicAuthRoute>
        }
      />
      <Route
        path="/register"
        element={
          <PublicAuthRoute>
            <RegisterPage />
          </PublicAuthRoute>
        }
      />
      <Route path="/onboarding" element={<OnboardingRoute />} />
      <Route
        path="/app/catalog"
        element={
          <ProtectedAppRoute>
            <CatalogPosPage />
          </ProtectedAppRoute>
        }
      />
      <Route
        path="/app/inventory"
        element={
          <ProtectedAppRoute>
            <InventoryPage />
          </ProtectedAppRoute>
        }
      />
      <Route
        path="/app/sales"
        element={
          <ProtectedAppRoute>
            <SalesPage />
          </ProtectedAppRoute>
        }
      />
      <Route
        path="/app/stores"
        element={
          <ProtectedAppRoute>
            <StoresPage />
          </ProtectedAppRoute>
        }
      />
      <Route path="*" element={<Navigate to="/app/catalog" replace />} />
    </Routes>
  )
}
