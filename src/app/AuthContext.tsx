import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import {
  clearOfflineAuthSnapshot,
  isLikelyNetworkError,
  readOfflineAuthSnapshot,
  writeOfflineAuthSnapshot
} from '../lib/offlineVault'
import {
  createOfflineStore,
  fetchMyStores,
  joinStoreWithCode,
  syncProfile
} from '../lib/posService'
import type { Store } from '../types/api'

const ACTIVE_STORE_STORAGE_KEY = 'pb_active_store_id'
const RECENT_ACCOUNTS_STORAGE_KEY = 'pb_recent_accounts'

export interface RecentAccountHint {
  email: string
  name: string
}

interface AuthContextValue {
  session: Session | null
  user: User | null
  stores: Store[]
  activeStore: Store | null
  isLoading: boolean
  isConfigured: boolean
  recentAccounts: RecentAccountHint[]
  selectStore: (storeId: string) => void
  refreshStores: (preferredStoreId?: string) => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function readRecentAccounts(): RecentAccountHint[] {
  try {
    const raw = localStorage.getItem(RECENT_ACCOUNTS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is RecentAccountHint =>
        Boolean(item && typeof item.email === 'string' && typeof item.name === 'string')
    )
  } catch {
    return []
  }
}

function saveRecentAccount(user: User) {
  if (!user.email) return
  const name =
    (typeof user.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()) ||
    user.email.split('@')[0]
  const current = readRecentAccounts().filter(
    (entry) => entry.email.toLowerCase() !== user.email!.toLowerCase()
  )
  const next = [{ email: user.email, name }, ...current].slice(0, 6)
  try {
    localStorage.setItem(RECENT_ACCOUNTS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore storage quota errors
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [offlineUser, setOfflineUser] = useState<User | null>(null)
  const [stores, setStores] = useState<Store[]>([])
  const [activeStoreId, setActiveStoreId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_STORE_STORAGE_KEY)
    } catch {
      return null
    }
  })
  const [recentAccounts, setRecentAccounts] = useState<RecentAccountHint[]>(() => readRecentAccounts())
  const [isLoading, setIsLoading] = useState(true)
  const bootstrapInFlightRef = useRef<Map<string, Promise<void>>>(new Map())

  const loadStoresForUser = useCallback(async (user: User, preferredStoreId?: string) => {
    const existingBootstrap = bootstrapInFlightRef.current.get(user.id)
    if (existingBootstrap) {
      await existingBootstrap
    }

    const restoreCachedStores = () => {
      const snap = readOfflineAuthSnapshot()
      if (snap && snap.userId === user.id && snap.stores.length > 0) {
        setStores(snap.stores)
        setActiveStoreId((prev) => {
          const candidate = preferredStoreId ?? prev
          if (candidate && snap.stores.some((s) => s.id === candidate)) return candidate
          return snap.stores[0]?.id ?? null
        })
        return true
      }
      return false
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      restoreCachedStores()
      return
    }

    try {
      await syncProfile()
    } catch {
      // non-fatal if profile sync already ran
    }

    let fetched: Store[]
    try {
      fetched = await fetchMyStores(user.id)
    } catch (err) {
      if (isLikelyNetworkError(err) && restoreCachedStores()) {
        return
      }
      throw err
    }

    if (
      fetched.length === 0 &&
      (user.user_metadata?.pending_store_name || user.user_metadata?.pending_join_code)
    ) {
      const task = (async () => {
        try {
          const fullName =
            typeof user.user_metadata?.full_name === 'string'
              ? user.user_metadata.full_name
              : undefined

          if (typeof user.user_metadata?.pending_store_name === 'string' && user.user_metadata.pending_store_name.trim()) {
            await createOfflineStore({
              name: user.user_metadata.pending_store_name.trim(),
              location:
                typeof user.user_metadata?.pending_location === 'string'
                  ? user.user_metadata.pending_location
                  : undefined,
              currencySymbol: '₹',
              fullName
            })
          } else if (
            typeof user.user_metadata?.pending_join_code === 'string' &&
            user.user_metadata.pending_join_code.trim()
          ) {
            await joinStoreWithCode(user.user_metadata.pending_join_code.trim(), fullName)
          }

          await supabase.auth.updateUser({
            data: {
              pending_store_name: null,
              pending_location: null,
              pending_join_code: null
            }
          })
        } finally {
          bootstrapInFlightRef.current.delete(user.id)
        }
      })()

      bootstrapInFlightRef.current.set(user.id, task)
      await task
      fetched = await fetchMyStores(user.id)
    }

    setStores(fetched)
    saveRecentAccount(user)
    setRecentAccounts(readRecentAccounts())
    writeOfflineAuthSnapshot({
      userId: user.id,
      email: user.email ?? null,
      fullName:
        (typeof user.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()) ||
        user.email?.split('@')[0] ||
        'Stall Keeper',
      stores: fetched,
      updatedAt: new Date().toISOString()
    })

    setActiveStoreId((prev) => {
      const candidate = preferredStoreId ?? prev
      if (candidate && fetched.some((s) => s.id === candidate)) {
        try {
          localStorage.setItem(ACTIVE_STORE_STORAGE_KEY, candidate)
        } catch {
          // ignore
        }
        return candidate
      }
      const fallback = fetched[0]?.id ?? null
      try {
        if (fallback) localStorage.setItem(ACTIVE_STORE_STORAGE_KEY, fallback)
        else localStorage.removeItem(ACTIVE_STORE_STORAGE_KEY)
      } catch {
        // ignore
      }
      return fallback
    })
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setIsLoading(false)
      return
    }

    let mounted = true

    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return
      if (data.session?.user) {
        setSession(data.session)
        setOfflineUser(null)
        try {
          await loadStoresForUser(data.session.user)
        } catch (err) {
          console.error('Failed to load stores:', err)
        }
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const snap = readOfflineAuthSnapshot()
        if (snap && snap.stores.length > 0) {
          setOfflineUser({
            id: snap.userId,
            email: snap.email ?? undefined,
            app_metadata: {},
            user_metadata: { full_name: snap.fullName },
            aud: 'authenticated',
            created_at: snap.updatedAt
          } as User)
          setStores(snap.stores)
        }
      }
      if (mounted) setIsLoading(false)
    })

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (!mounted) return
      if (nextSession?.user) {
        setSession(nextSession)
        setOfflineUser(null)
        try {
          await loadStoresForUser(nextSession.user)
        } catch (err) {
          console.error('Failed to refresh stores on auth change:', err)
        }
      } else if (event === 'SIGNED_OUT' || typeof navigator === 'undefined' || navigator.onLine !== false) {
        setSession(null)
        setOfflineUser(null)
        setStores([])
        setActiveStoreId(null)
      }
      if (mounted) setIsLoading(false)
    })

    const handleOnline = () => {
      supabase.auth.getSession().then(async ({ data }) => {
        if (!mounted) return
        if (data.session?.user) {
          setSession(data.session)
          setOfflineUser(null)
          await loadStoresForUser(data.session.user).catch(() => null)
        }
      })
    }

    window.addEventListener('online', handleOnline)

    return () => {
      mounted = false
      sub.subscription.unsubscribe()
      window.removeEventListener('online', handleOnline)
    }
  }, [loadStoresForUser])

  const selectStore = useCallback((storeId: string) => {
    setActiveStoreId(storeId)
    try {
      localStorage.setItem(ACTIVE_STORE_STORAGE_KEY, storeId)
    } catch {
      // ignore
    }
  }, [])

  const effectiveUser = session?.user ?? offlineUser

  const refreshStores = useCallback(
    async (preferredStoreId?: string) => {
      if (!effectiveUser) return
      await loadStoresForUser(effectiveUser, preferredStoreId)
    },
    [loadStoresForUser, effectiveUser]
  )

  const signOut = useCallback(async () => {
    await supabase.auth.signOut().catch(() => null)
    clearOfflineAuthSnapshot()
    setSession(null)
    setOfflineUser(null)
    setStores([])
    setActiveStoreId(null)
    try {
      localStorage.removeItem(ACTIVE_STORE_STORAGE_KEY)
    } catch {
      // ignore
    }
  }, [])

  const activeStore = useMemo(
    () => stores.find((s) => s.id === activeStoreId) ?? stores[0] ?? null,
    [stores, activeStoreId]
  )

  useEffect(() => {
    if (typeof document === 'undefined') return
    document.title = activeStore?.name
      ? `${activeStore.name} · POPSPOT`
      : 'POPSPOT · Stall Catalog & Sales'
  }, [activeStore?.name])

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: effectiveUser,
      stores,
      activeStore,
      isLoading,
      isConfigured: isSupabaseConfigured,
      recentAccounts,
      selectStore,
      refreshStores,
      signOut
    }),
    [session, effectiveUser, stores, activeStore, isLoading, recentAccounts, selectStore, refreshStores, signOut]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return ctx
}
