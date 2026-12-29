import { Component, type ErrorInfo, type ReactNode } from 'react'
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

interface ErrorBoundaryState {
  errorMessage: string | null
  errorDetail: string | null
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    errorMessage: null,
    errorDetail: null
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      errorMessage: error.message || String(error),
      errorDetail: error.stack || null
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('POPSPOT UI error:', error, info)
    this.setState({
      errorMessage: error.message || String(error),
      errorDetail: [error.stack, info.componentStack].filter(Boolean).join('\n')
    })
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-plum-50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-white p-6 shadow-xl">
            <h1 className="text-lg font-extrabold text-rose-900">Unable to display this screen</h1>
            <p className="mt-1 text-sm text-slate-700">{this.state.errorMessage}</p>
            {this.state.errorDetail && (
              <pre className="mt-3 max-h-48 overflow-auto rounded-xl bg-slate-100 p-3 text-[11px] text-slate-700">
                {this.state.errorDetail}
              </pre>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-xl bg-plum-700 px-4 py-2 text-xs font-bold text-white hover:bg-plum-800"
              >
                Reload App
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    Object.keys(localStorage).forEach((k) => {
                      if (k.startsWith('pb_store_cache_v1_')) localStorage.removeItem(k)
                    })
                  } catch {
                    // ignore
                  }
                  window.location.reload()
                }}
                className="rounded-xl border border-plum-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-plum-50"
              >
                Clear Cache &amp; Reload
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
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
    </AppErrorBoundary>
  )
}
