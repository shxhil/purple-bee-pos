import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  CloudOff,
  LogOut,
  Package,
  Pencil,
  ReceiptIndianRupee,
  RefreshCw,
  ShoppingBag,
  Store as StoreIcon,
  UserCheck,
  WifiOff
} from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import {
  OFFLINE_QUEUE_EVENT,
  readOfflineQueue,
  removeOfflineAction
} from '../../lib/offlineVault'
import { syncStoreOfflineQueue, updateStoreSettings } from '../../lib/posService'
import type { PendingOfflineAction } from '../../types/api'
import { Badge, Button, Modal } from '../ui/UiPrimitives'

const NAV_ITEMS = [
  { to: '/app/catalog', label: 'Catalog & Sell', shortLabel: 'Catalog', icon: ShoppingBag },
  { to: '/app/inventory', label: 'Items & Stock', shortLabel: 'Items', icon: Package },
  { to: '/app/sales', label: 'Sales & Reports', shortLabel: 'Sales', icon: ReceiptIndianRupee },
  { to: '/app/stores', label: 'Stores & Accounts', shortLabel: 'Stores', icon: StoreIcon }
]

export function AppLayout({ children }: { children: ReactNode }) {
  const { user, stores, activeStore, selectStore, refreshStores, signOut } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [storeMenuOpen, setStoreMenuOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [renameSaving, setRenameSaving] = useState(false)
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [pendingQueue, setPendingQueue] = useState<PendingOfflineAction[]>([])
  const [isSyncing, setIsSyncing] = useState(false)

  const storeId = activeStore?.id ?? ''
  const canEditStoreName = activeStore?.role === 'Owner' || activeStore?.role === 'Manager'

  const openRenameModal = () => {
    if (!activeStore) return
    setRenameValue(activeStore.name)
    setRenameError(null)
    setStoreMenuOpen(false)
    setRenameOpen(true)
  }

  const handleRenameSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!activeStore) return
    const clean = renameValue.trim()
    if (clean.length < 2) {
      setRenameError('Store name must be at least 2 characters.')
      return
    }
    setRenameSaving(true)
    setRenameError(null)
    try {
      await updateStoreSettings(activeStore.id, {
        name: clean,
        location: activeStore.location,
        currencySymbol: activeStore.currencySymbol,
        allowKeeperCatalogEdit: activeStore.allowKeeperCatalogEdit
      })
      await refreshStores(activeStore.id)
      setRenameOpen(false)
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : 'Unable to rename store.')
    } finally {
      setRenameSaving(false)
    }
  }

  const refreshQueueState = useCallback(() => {
    if (!storeId) {
      setPendingQueue([])
      return
    }
    setPendingQueue(readOfflineQueue(storeId))
  }, [storeId])

  const triggerSync = useCallback(async () => {
    if (!storeId || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
    const queued = readOfflineQueue(storeId)
    if (queued.length === 0) return
    setIsSyncing(true)
    try {
      const result = await syncStoreOfflineQueue(storeId)
      refreshQueueState()
      if (result.syncedCount > 0) {
        queryClient.invalidateQueries({ queryKey: ['items', storeId] })
        queryClient.invalidateQueries({ queryKey: ['sales', storeId] })
        queryClient.invalidateQueries({ queryKey: ['stock-movements', storeId] })
      }
    } finally {
      setIsSyncing(false)
    }
  }, [storeId, queryClient, refreshQueueState])

  useEffect(() => {
    refreshQueueState()
    if (isOnline) {
      void triggerSync()
    }
  }, [storeId, isOnline, refreshQueueState, triggerSync])

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true)
      void triggerSync()
    }
    const handleOffline = () => {
      setIsOnline(false)
    }
    const handleQueueChange = () => {
      refreshQueueState()
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener(OFFLINE_QUEUE_EVENT, handleQueueChange)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener(OFFLINE_QUEUE_EVENT, handleQueueChange)
    }
  }, [refreshQueueState, triggerSync])

  const failedQueueItems = pendingQueue.filter((item) => Boolean(item.syncError))

  const handleSignOut = async () => {
    await signOut()
    navigate('/login')
  }

  return (
    <div className="min-h-screen overflow-x-clip bg-plum-50/40 text-slate-900">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b-2 border-honey-400 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2.5 px-3.5 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <img
              src="/popspot-logo.png"
              alt="POPSPOT"
              className="h-10 w-10 shrink-0 rounded-xl border border-plum-900 bg-black object-contain shadow-sm"
            />
            <div className="min-w-0">
              {activeStore ? (
                <div className="relative flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setStoreMenuOpen((prev) => !prev)}
                    className="inline-flex max-w-[200px] items-center gap-1.5 rounded-xl bg-plum-50 px-2.5 py-1.5 text-left text-sm font-extrabold tracking-tight text-plum-950 transition hover:bg-plum-100 sm:max-w-xs sm:text-base"
                  >
                    <StoreIcon className="h-4 w-4 shrink-0 text-plum-700" />
                    <span className="truncate">{activeStore.name}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-plum-500" />
                  </button>
                  {canEditStoreName && (
                    <button
                      type="button"
                      onClick={openRenameModal}
                      title="Edit store name"
                      aria-label="Edit store name"
                      className="shrink-0 rounded-lg p-1.5 text-plum-500 transition hover:bg-plum-100 hover:text-plum-800"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  )}

                  {storeMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-20"
                        onClick={() => setStoreMenuOpen(false)}
                      />
                      <div className="absolute left-0 top-full z-30 mt-1.5 w-72 rounded-2xl border border-plum-100 bg-white p-2 shadow-xl">
                        <div className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                          Switch Offline Store ({stores.length})
                        </div>
                        <div className="max-h-64 space-y-1 overflow-y-auto">
                          {stores.map((store) => {
                            const selected = store.id === activeStore.id
                            return (
                              <button
                                key={store.id}
                                type="button"
                                onClick={() => {
                                  selectStore(store.id)
                                  setStoreMenuOpen(false)
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition ${
                                  selected
                                    ? 'bg-plum-700 text-white'
                                    : 'text-slate-700 hover:bg-plum-50'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-semibold">{store.name}</div>
                                  {store.location && (
                                    <div
                                      className={`truncate text-xs ${
                                        selected ? 'text-plum-200' : 'text-slate-400'
                                      }`}
                                    >
                                      {store.location}
                                    </div>
                                  )}
                                </div>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    selected
                                      ? 'bg-white/20 text-white'
                                      : 'bg-plum-100 text-plum-800'
                                  }`}
                                >
                                  {store.role}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                        <div className="mt-2 space-y-1 border-t border-plum-100 pt-2">
                          {canEditStoreName && (
                            <button
                              type="button"
                              onClick={openRenameModal}
                              className="flex w-full items-center gap-1.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-plum-50"
                            >
                              <Pencil className="h-3.5 w-3.5 text-plum-600" />
                              Edit store name
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setStoreMenuOpen(false)
                              navigate('/app/stores')
                            }}
                            className="w-full rounded-xl px-3 py-2 text-left text-xs font-semibold text-plum-700 hover:bg-plum-50"
                          >
                            + Add store or switch account
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <span className="truncate text-base font-extrabold tracking-tight text-plum-950">
                  POPSPOT
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {!isOnline && (
              <Badge tone="amber">
                <WifiOff className="h-3 w-3" />
                Offline
              </Badge>
            )}
            {activeStore && (
              <Badge tone="plum" className="hidden sm:inline-flex">
                <UserCheck className="h-3 w-3" />
                {activeStore.role}
              </Badge>
            )}
            <span className="hidden max-w-[160px] truncate text-xs text-slate-500 md:inline">
              {user?.email}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              title="Switch account / Sign out"
              className="inline-flex items-center gap-1.5 rounded-xl border border-plum-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-plum-50"
            >
              <LogOut className="h-3.5 w-3.5 text-plum-600" />
              <span className="hidden sm:inline">Switch / Sign Out</span>
            </button>
          </div>
        </div>

        {(!isOnline || pendingQueue.length > 0) && (
          <div
            className={`border-t px-4 py-2 text-xs ${
              failedQueueItems.length > 0
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : !isOnline
                  ? 'border-amber-200 bg-amber-50 text-amber-950'
                  : 'border-plum-100 bg-plum-50 text-plum-900'
            }`}
          >
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                {!isOnline ? (
                  <>
                    <CloudOff className="h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      <strong>Offline Mode:</strong> Cached catalog, photos &amp; Cash/UPI sales work without internet.
                      {pendingQueue.length > 0 && ` (${pendingQueue.length} pending sync)`}
                    </span>
                  </>
                ) : failedQueueItems.length > 0 ? (
                  <span>
                    <strong>Sync attention needed:</strong> {failedQueueItems[0].syncError}
                  </span>
                ) : (
                  <span>
                    {isSyncing
                      ? `Syncing ${pendingQueue.length} offline update(s)...`
                      : `${pendingQueue.length} offline update(s) waiting to sync.`}
                  </span>
                )}
              </div>

              {isOnline && pendingQueue.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => void triggerSync()}
                    className="inline-flex items-center gap-1 rounded-lg bg-plum-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-plum-800 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${isSyncing ? 'animate-spin' : ''}`} />
                    Sync Now
                  </button>
                  {failedQueueItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        for (const failed of failedQueueItems) {
                          removeOfflineAction(storeId, failed.id)
                        }
                        refreshQueueState()
                        queryClient.invalidateQueries({ queryKey: ['items', storeId] })
                        queryClient.invalidateQueries({ queryKey: ['sales', storeId] })
                      }}
                      className="text-[11px] font-bold text-rose-700 hover:underline"
                    >
                      Discard Failed
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      <div className="mx-auto flex max-w-7xl gap-6 px-3 pb-24 pt-4 sm:px-6 lg:pb-10">
        {/* Desktop Sidebar */}
        <aside className="hidden w-56 shrink-0 lg:block">
          <nav className="sticky top-20 space-y-1.5 rounded-2xl border border-plum-100 bg-white p-2.5 shadow-sm">
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                    isActive
                      ? 'bg-plum-800 text-honey-300 shadow-sm'
                      : 'text-slate-600 hover:bg-plum-100 hover:text-plum-900'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="min-w-0 flex-1">{children}</main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="pb-safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-plum-100 bg-white/95 backdrop-blur-md lg:hidden">
        <div className="mx-auto grid max-w-lg grid-cols-4 gap-1 px-2 pt-1.5">
          {NAV_ITEMS.map(({ to, shortLabel, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold transition ${
                  isActive
                    ? 'bg-honey-100 text-plum-950'
                    : 'text-slate-500 hover:text-plum-900'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span>{shortLabel}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Edit Store Name"
        subtitle="Update your stall or store display name everywhere in the app."
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Store Name *</label>
            <input
              type="text"
              required
              minLength={2}
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="e.g. POPSPOT - MG Road Stall"
              className="w-full rounded-xl border border-plum-200 px-3.5 py-2.5 text-sm outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
            />
          </div>
          {renameError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {renameError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={renameSaving}>
              Save Name
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
