import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { KeyRound, Store, UserPlus } from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import { createOfflineStore, joinStoreWithCode } from '../../lib/posService'
import { SUPABASE_ANON_KEY, SUPABASE_URL, isSupabaseConfigured, supabase } from '../../lib/supabase'
import { normalizeJoinCode } from '../../lib/validation'
import { Button, Card } from '../../components/ui/UiPrimitives'

function ConfigWarningBanner() {
  if (isSupabaseConfigured) return null
  return (
    <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
      <p className="font-bold">Supabase setup required before signing in</p>
      <p className="mt-1 text-amber-800">
        Copy <code className="rounded bg-amber-100 px-1 py-0.5">.env.example</code> to{' '}
        <code className="rounded bg-amber-100 px-1 py-0.5">.env</code> with your Supabase project URL and publishable/anon key, and run{' '}
        <code className="rounded bg-amber-100 px-1 py-0.5">supabase/migrations/001_initial_schema.sql</code> in SQL Editor.
      </p>
    </div>
  )
}

function AuthShell({
  title,
  subtitle,
  children
}: {
  title: string
  subtitle: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-plum-100/70 via-plum-50/40 to-honey-50/40 px-4 py-8">
      <div className="mb-6 flex flex-col items-center text-center">
        <img src="/icon.svg" alt="Purple Bee" className="mb-3 h-14 w-14 rounded-2xl shadow-md" />
        <h1 className="text-2xl font-extrabold tracking-tight text-plum-950">Purple Bee Stall POS</h1>
        <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-plum-700">
          @purple.bee___ · Catalog &amp; Offline Store Sales
        </p>
      </div>
      <Card className="w-full max-w-md p-6 sm:p-7">
        <ConfigWarningBanner />
        <h2 className="text-xl font-bold text-slate-900">{title}</h2>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
        <div className="mt-5">{children}</div>
      </Card>
    </div>
  )
}

export function LoginPage() {
  const { recentAccounts, refreshStores } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!isSupabaseConfigured) {
      setError('Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.')
      return
    }
    setLoading(true)
    try {
      const { error: authErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      })
      if (authErr) throw authErr
      await refreshStores()
      navigate('/app/catalog')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      title="Sign in to your store"
      subtitle="Access your visual item catalog, remaining stock, and Cash/UPI sales."
    >
      {recentAccounts.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Quick select saved stall account
          </p>
          <div className="flex flex-wrap gap-1.5">
            {recentAccounts.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => setEmail(acc.email)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  email.toLowerCase() === acc.email.toLowerCase()
                    ? 'border-plum-600 bg-plum-50 text-plum-800'
                    : 'border-plum-200 bg-white text-slate-700 hover:bg-plum-50'
                }`}
              >
                {acc.name} · {acc.email}
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">Email</label>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="keeper@purplebee.in"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">Password</label>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <Button type="submit" loading={loading} className="w-full" size="lg">
          Sign In
        </Button>
      </form>

      <p className="mt-5 text-center text-sm text-slate-500">
        New offline store or stall keeper?{' '}
        <Link to="/register" className="font-semibold text-plum-700 hover:underline">
          Create account
        </Link>
      </p>
    </AuthShell>
  )
}

export function RegisterPage() {
  const { refreshStores } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState<'create' | 'join'>('create')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [storeName, setStoreName] = useState('')
  const [location, setLocation] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!isSupabaseConfigured) {
      setError('Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.')
      return
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.')
      return
    }
    if (mode === 'create' && storeName.trim().length < 2) {
      setError('Please enter an offline store name (e.g. Purple Bee - Market Stall).')
      return
    }
    if (mode === 'join' && normalizeJoinCode(joinCode).length < 4) {
      setError('Please enter the Store Join Code shared by the owner.')
      return
    }

    setLoading(true)
    try {
      const registerUrl = `${SUPABASE_URL}/functions/v1/register-account`
      const res = await fetch(registerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY
        },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          mode,
          storeName: mode === 'create' ? storeName.trim() : undefined,
          location: mode === 'create' ? location.trim() : undefined,
          joinCode: mode === 'join' ? normalizeJoinCode(joinCode) : undefined
        })
      })

      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        storeId?: string
      }

      if (!res.ok) {
        throw new Error(body.error || 'Unable to register account')
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      })
      if (signInErr) throw signInErr

      await refreshStores(body.storeId)
      navigate('/app/catalog')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to register account'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      title="Create store or keeper account"
      subtitle="Start a new offline stall store or join an existing store with a Join Code."
    >
      <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-plum-50 p-1">
        <button
          type="button"
          onClick={() => setMode('create')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
            mode === 'create'
              ? 'bg-white text-plum-900 shadow-sm'
              : 'text-slate-600 hover:text-plum-800'
          }`}
        >
          <Store className="h-3.5 w-3.5" />
          New Offline Store
        </button>
        <button
          type="button"
          onClick={() => setMode('join')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
            mode === 'join'
              ? 'bg-white text-plum-900 shadow-sm'
              : 'text-slate-600 hover:text-plum-800'
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" />
          Join Existing Store
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Your Name</label>
          <input
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g. Mariyam"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
          />
        </div>

        {mode === 'create' ? (
          <>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Offline Store Name
              </label>
              <input
                type="text"
                required
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="e.g. Purple Bee - MG Road Stall"
                className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Stall Location (optional)
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Evening Bazaar Gate 2"
                className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
              />
            </div>
          </>
        ) : (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Store Join Code
            </label>
            <input
              type="text"
              required
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="PB-XXXXXX"
              className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
            />
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="store1@purplebee.in"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Password</label>
          <input
            type="password"
            required
            minLength={6}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 6 characters"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <Button type="submit" loading={loading} className="w-full" size="lg">
          <UserPlus className="h-4 w-4" />
          {mode === 'create' ? 'Create Account & Store' : 'Create Account & Join Store'}
        </Button>
      </form>

      <p className="mt-5 text-center text-sm text-slate-500">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-plum-700 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  )
}

export function StoreOnboardingPage() {
  const { user, refreshStores, signOut } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState<'create' | 'join'>('create')
  const [storeName, setStoreName] = useState('')
  const [location, setLocation] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      if (mode === 'create') {
        const storeId = await createOfflineStore({
          name: storeName.trim(),
          location: location.trim(),
          currencySymbol: '₹'
        })
        await refreshStores(storeId)
      } else {
        const storeId = await joinStoreWithCode(normalizeJoinCode(joinCode))
        await refreshStores(storeId)
      }
      navigate('/app/catalog')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finish store setup')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      title="Set up your offline store"
      subtitle={`Signed in as ${user?.email ?? ''}. Create a new store or join one using a Join Code.`}
    >
      <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-plum-50 p-1">
        <button
          type="button"
          onClick={() => setMode('create')}
          className={`rounded-lg py-2 text-xs font-bold transition ${
            mode === 'create' ? 'bg-white text-plum-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          New Store
        </button>
        <button
          type="button"
          onClick={() => setMode('join')}
          className={`rounded-lg py-2 text-xs font-bold transition ${
            mode === 'join' ? 'bg-white text-plum-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Join with Code
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === 'create' ? (
          <>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Store Name</label>
              <input
                type="text"
                required
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="e.g. Purple Bee - Stall 1"
                className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Location (optional)
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Beach Road"
                className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500"
              />
            </div>
          </>
        ) : (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Store Join Code</label>
            <input
              type="text"
              required
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="PB-XXXXXX"
              className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider outline-none focus:border-plum-500"
            />
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <Button type="submit" loading={loading} className="w-full" size="lg">
          Continue to Catalog
        </Button>
      </form>

      <button
        type="button"
        onClick={signOut}
        className="mt-4 w-full text-center text-xs font-semibold text-slate-500 hover:text-plum-700"
      >
        Sign out and use another account
      </button>
    </AuthShell>
  )
}
