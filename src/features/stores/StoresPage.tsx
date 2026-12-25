import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Store as StoreIcon,
  Trash2,
  Users
} from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import {
  createOfflineStore,
  fetchStoreItems,
  fetchStoreMembers,
  joinStoreWithCode,
  regenerateStoreJoinCode,
  removeStoreMember,
  updateMemberPassword,
  updateMyPassword,
  updateStoreMember,
  updateStoreSettings
} from '../../lib/posService'
import { formatBytes, normalizeJoinCode } from '../../lib/validation'
import type { StoreMember, StoreRole } from '../../types/api'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Modal,
  PageLoader,
  PasswordInput
} from '../../components/ui/UiPrimitives'

export function StoresPage() {
  const { user, stores, activeStore, selectStore, refreshStores } = useAuth()
  const queryClient = useQueryClient()

  const storeId = activeStore?.id ?? ''
  const isOwner = activeStore?.role === 'Owner'
  const canEditStore = activeStore?.role === 'Owner' || activeStore?.role === 'Manager'

  const [copiedCode, setCopiedCode] = useState(false)
  const [settingsName, setSettingsName] = useState(activeStore?.name ?? '')
  const [settingsLocation, setSettingsLocation] = useState(activeStore?.location ?? '')
  const [settingsCurrency, setSettingsCurrency] = useState(activeStore?.currencySymbol ?? '₹')
  const [allowKeeperEdit, setAllowKeeperEdit] = useState(
    Boolean(activeStore?.allowKeeperCatalogEdit)
  )
  const [settingsSaved, setSettingsSaved] = useState(false)
  const [settingsError, setSettingsError] = useState<string | null>(null)

  const [myNewPassword, setMyNewPassword] = useState('')
  const [myConfirmPassword, setMyConfirmPassword] = useState('')
  const [myPasswordMsg, setMyPasswordMsg] = useState<string | null>(null)
  const [myPasswordError, setMyPasswordError] = useState<string | null>(null)

  const [passwordMember, setPasswordMember] = useState<StoreMember | null>(null)
  const [memberNewPassword, setMemberNewPassword] = useState('')
  const [memberConfirmPassword, setMemberConfirmPassword] = useState('')
  const [memberPasswordError, setMemberPasswordError] = useState<string | null>(null)

  const [renameTargetOpen, setRenameTargetOpen] = useState(false)
  const [quickRenameValue, setQuickRenameValue] = useState('')
  const [quickRenameError, setQuickRenameError] = useState<string | null>(null)

  const [newStoreOpen, setNewStoreOpen] = useState(false)
  const [newStoreName, setNewStoreName] = useState('')
  const [newStoreLocation, setNewStoreLocation] = useState('')
  const [newStoreCurrency, setNewStoreCurrency] = useState('₹')

  const [joinOpen, setJoinOpen] = useState(false)
  const [joinCodeInput, setJoinCodeInput] = useState('')
  const [memberToRemove, setMemberToRemove] = useState<StoreMember | null>(null)

  const { data: members = [], isLoading: loadingMembers } = useQuery({
    queryKey: ['store-members', storeId],
    queryFn: () => fetchStoreMembers(storeId),
    enabled: Boolean(storeId)
  })

  const { data: items = [] } = useQuery({
    queryKey: ['items', storeId, true],
    queryFn: () => fetchStoreItems(storeId, true),
    enabled: Boolean(storeId)
  })

  const totalStorageBytes = items.reduce((acc, i) => acc + i.imageSizeBytes, 0)
  const storagePercent = Math.min(100, (totalStorageBytes / (1024 * 1024 * 1024)) * 100)

  const syncSettingsFields = (store: NonNullable<typeof activeStore>) => {
    setSettingsName(store.name)
    setSettingsLocation(store.location ?? '')
    setSettingsCurrency(store.currencySymbol)
    setAllowKeeperEdit(store.allowKeeperCatalogEdit)
    setSettingsSaved(false)
    setSettingsError(null)
  }

  useEffect(() => {
    if (activeStore) {
      syncSettingsFields(activeStore)
    }
  }, [activeStore])

  const updateSettingsMutation = useMutation({
    mutationFn: async () => {
      if (!storeId) throw new Error('No store selected')
      const cleanName = settingsName.trim()
      if (cleanName.length < 2) {
        throw new Error('Store name must be at least 2 characters.')
      }
      await updateStoreSettings(storeId, {
        name: cleanName,
        location: settingsLocation || null,
        currencySymbol: settingsCurrency,
        allowKeeperCatalogEdit: allowKeeperEdit
      })
      await refreshStores(storeId)
    },
    onSuccess: () => {
      setSettingsError(null)
      setSettingsSaved(true)
    },
    onError: (err) => {
      setSettingsSaved(false)
      setSettingsError(err instanceof Error ? err.message : 'Unable to save store settings.')
    }
  })

  const quickRenameMutation = useMutation({
    mutationFn: async () => {
      if (!activeStore) throw new Error('No store selected')
      const cleanName = quickRenameValue.trim()
      if (cleanName.length < 2) {
        throw new Error('Store name must be at least 2 characters.')
      }
      await updateStoreSettings(activeStore.id, {
        name: cleanName,
        location: activeStore.location,
        currencySymbol: activeStore.currencySymbol,
        allowKeeperCatalogEdit: activeStore.allowKeeperCatalogEdit
      })
      await refreshStores(activeStore.id)
    },
    onSuccess: () => {
      setRenameTargetOpen(false)
      setQuickRenameError(null)
    },
    onError: (err) => {
      setQuickRenameError(err instanceof Error ? err.message : 'Unable to update store name.')
    }
  })

  const myPasswordMutation = useMutation({
    mutationFn: async () => {
      if (myNewPassword.length < 6) {
        throw new Error('Password must be at least 6 characters.')
      }
      if (myNewPassword !== myConfirmPassword) {
        throw new Error('Passwords do not match.')
      }
      await updateMyPassword(myNewPassword)
    },
    onSuccess: () => {
      setMyNewPassword('')
      setMyConfirmPassword('')
      setMyPasswordError(null)
      setMyPasswordMsg('Password updated successfully!')
    },
    onError: (err) => {
      setMyPasswordMsg(null)
      setMyPasswordError(err instanceof Error ? err.message : 'Unable to update password.')
    }
  })

  const memberPasswordMutation = useMutation({
    mutationFn: async () => {
      if (!passwordMember || !storeId) throw new Error('Select a store account first.')
      if (memberNewPassword.length < 6) {
        throw new Error('Password must be at least 6 characters.')
      }
      if (memberNewPassword !== memberConfirmPassword) {
        throw new Error('Passwords do not match.')
      }
      await updateMemberPassword({
        storeId,
        targetUserId: passwordMember.userId,
        newPassword: memberNewPassword
      })
    },
    onSuccess: () => {
      setPasswordMember(null)
      setMemberNewPassword('')
      setMemberConfirmPassword('')
      setMemberPasswordError(null)
    },
    onError: (err) => {
      setMemberPasswordError(err instanceof Error ? err.message : 'Unable to update password.')
    }
  })

  const regenerateCodeMutation = useMutation({
    mutationFn: () => regenerateStoreJoinCode(storeId),
    onSuccess: () => refreshStores(storeId)
  })

  const createStoreMutation = useMutation({
    mutationFn: async () => {
      const id = await createOfflineStore({
        name: newStoreName,
        location: newStoreLocation,
        currencySymbol: newStoreCurrency
      })
      await refreshStores(id)
    },
    onSuccess: () => {
      setNewStoreOpen(false)
      setNewStoreName('')
      setNewStoreLocation('')
    }
  })

  const joinStoreMutation = useMutation({
    mutationFn: async () => {
      const id = await joinStoreWithCode(normalizeJoinCode(joinCodeInput))
      await refreshStores(id)
    },
    onSuccess: () => {
      setJoinOpen(false)
      setJoinCodeInput('')
    }
  })

  const memberUpdateMutation = useMutation({
    mutationFn: ({ id, role, isActive }: { id: string; role?: StoreRole; isActive?: boolean }) =>
      updateStoreMember(id, { role, isActive }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['store-members', storeId] })
    }
  })

  const removeMemberMutation = useMutation({
    mutationFn: (id: string) => removeStoreMember(id),
    onSuccess: () => {
      setMemberToRemove(null)
      queryClient.invalidateQueries({ queryKey: ['store-members', storeId] })
    }
  })

  const handleCopyCode = async () => {
    if (!activeStore?.joinCode) return
    await navigator.clipboard.writeText(activeStore.joinCode)
    setCopiedCode(true)
    setTimeout(() => setCopiedCode(false), 2000)
  }

  const handleSaveSettings = (e: FormEvent) => {
    e.preventDefault()
    updateSettingsMutation.mutate()
  }

  if (loadingMembers) return <PageLoader label="Loading store accounts..." />

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
            Offline Stores &amp; Accounts
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Manage multiple offline stall branches, switch stores, and add keeper accounts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setJoinOpen(true)}>
            <KeyRound className="h-4 w-4 text-plum-700" />
            Join Store with Code
          </Button>
          <Button size="sm" onClick={() => setNewStoreOpen(true)}>
            <Plus className="h-4 w-4" />
            Add Offline Store
          </Button>
        </div>
      </div>

      {/* Store Switcher Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {stores.map((store) => {
          const isActive = store.id === activeStore?.id
          return (
            <Card
              key={store.id}
              className={`p-4 transition ${
                isActive ? 'border-plum-600 ring-2 ring-plum-500/20' : 'hover:border-plum-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      isActive ? 'bg-plum-700 text-white' : 'bg-plum-100 text-plum-700'
                    }`}
                  >
                    <StoreIcon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-bold text-slate-900">{store.name}</span>
                      {isActive && canEditStore && (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickRenameValue(store.name)
                            setQuickRenameError(null)
                            setRenameTargetOpen(true)
                          }}
                          title="Edit store name"
                          aria-label="Edit store name"
                          className="shrink-0 rounded-md p-1 text-plum-500 transition hover:bg-plum-100 hover:text-plum-800"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {store.location || 'No location set'}
                    </div>
                  </div>
                </div>
                <Badge tone={store.role === 'Owner' ? 'plum' : 'neutral'}>{store.role}</Badge>
              </div>
              <div className="mt-4">
                {isActive ? (
                  <div className="rounded-xl bg-plum-50 py-1.5 text-center text-xs font-bold text-plum-800">
                    Active Store
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => {
                      selectStore(store.id)
                      syncSettingsFields(store)
                    }}
                  >
                    Switch to This Store
                  </Button>
                )}
              </div>
            </Card>
          )
        })}
      </div>

      {/* Store Join Code for Multiple Keeper Accounts */}
      {activeStore && (
        <Card className="border-plum-200 bg-gradient-to-r from-plum-50/70 to-honey-50/60 p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-sm font-extrabold text-plum-950">
                <KeyRound className="h-4 w-4 text-plum-700" />
                Keeper Join Code for {activeStore.name}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                To add another stall keeper account for this offline store, have them open{' '}
                <strong>Create account → Join Existing Store</strong> and enter this code.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-xl border border-plum-300 bg-white px-4 py-2 font-mono text-base font-extrabold tracking-widest text-plum-900">
                {activeStore.joinCode}
              </div>
              <Button variant="outline" size="sm" onClick={handleCopyCode}>
                {copiedCode ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                {copiedCode ? 'Copied' : 'Copy'}
              </Button>
              {isOwner && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={regenerateCodeMutation.isPending}
                  onClick={() => regenerateCodeMutation.mutate()}
                  title="Generate new join code"
                >
                  <RefreshCw className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Store Members + Settings */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2">
            <Users className="h-5 w-5 text-plum-700" />
            <h2 className="text-base font-bold text-slate-900">
              Accounts in This Store ({members.length})
            </h2>
          </div>

          <div className="space-y-2.5">
            {members.map((member) => {
              const isSelf = member.userId === user?.id
              return (
                <div
                  key={member.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-plum-100 bg-plum-50/30 p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-slate-900">
                        {member.fullName}
                      </span>
                      {isSelf && <Badge tone="plum">You</Badge>}
                      {!member.isActive && <Badge tone="red">Disabled</Badge>}
                    </div>
                    {member.email && (
                      <div className="truncate text-xs text-slate-500">{member.email}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {isOwner && !isSelf ? (
                      <>
                        <select
                          value={member.role}
                          onChange={(e) =>
                            memberUpdateMutation.mutate({
                              id: member.id,
                              role: e.target.value as StoreRole
                            })
                          }
                          className="rounded-lg border border-plum-200 bg-white px-2 py-1 text-xs font-semibold"
                        >
                          <option value="Owner">Owner</option>
                          <option value="Manager">Manager</option>
                          <option value="Keeper">Keeper</option>
                        </select>
                        {member.role !== 'Owner' && (
                          <button
                            type="button"
                            onClick={() => {
                              setPasswordMember(member)
                              setMemberNewPassword('')
                              setMemberConfirmPassword('')
                              setMemberPasswordError(null)
                            }}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-plum-100 hover:text-plum-800"
                            title="Change password"
                            aria-label={`Change password for ${member.fullName}`}
                          >
                            <Lock className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setMemberToRemove(member)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove from store"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    ) : (
                      <Badge tone={member.role === 'Owner' ? 'plum' : 'neutral'}>
                        {member.role}
                      </Badge>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>

        {activeStore && (
          <Card className="p-5">
            <div className="mb-4 flex items-center gap-2">
              <Shield className="h-5 w-5 text-plum-700" />
              <h2 className="text-base font-bold text-slate-900">Store Settings &amp; Storage</h2>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Store Name *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  disabled={!canEditStore}
                  value={settingsName}
                  onChange={(e) => {
                    setSettingsName(e.target.value)
                    setSettingsSaved(false)
                  }}
                  className="w-full rounded-xl border border-plum-200 px-3.5 py-2 text-sm outline-none focus:border-plum-500 disabled:bg-slate-50"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Location
                  </label>
                  <input
                    type="text"
                    disabled={!canEditStore}
                    value={settingsLocation}
                    onChange={(e) => {
                      setSettingsLocation(e.target.value)
                      setSettingsSaved(false)
                    }}
                    placeholder="e.g. Evening Bazaar"
                    className="w-full rounded-xl border border-plum-200 px-3.5 py-2 text-sm outline-none focus:border-plum-500 disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Currency
                  </label>
                  <input
                    type="text"
                    disabled={!canEditStore}
                    maxLength={4}
                    value={settingsCurrency}
                    onChange={(e) => {
                      setSettingsCurrency(e.target.value)
                      setSettingsSaved(false)
                    }}
                    className="w-full rounded-xl border border-plum-200 px-3 py-2 text-sm font-bold outline-none focus:border-plum-500 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-plum-100 bg-plum-50/40 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  disabled={!canEditStore}
                  checked={allowKeeperEdit}
                  onChange={(e) => {
                    setAllowKeeperEdit(e.target.checked)
                    setSettingsSaved(false)
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-plum-300 text-plum-700"
                />
                <span>
                  <strong>Allow Keepers to add/edit items &amp; restock</strong>
                  <span className="mt-0.5 block text-slate-500">
                    When unchecked, Keepers can view catalog prices and record Cash/UPI sales only.
                  </span>
                </span>
              </label>

              {settingsError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                  {settingsError}
                </div>
              )}

              {canEditStore && (
                <div className="flex items-center justify-between">
                  {settingsSaved ? (
                    <span className="text-xs font-semibold text-emerald-700">Settings saved!</span>
                  ) : (
                    <span />
                  )}
                  <Button type="submit" size="sm" loading={updateSettingsMutation.isPending}>
                    Save Store Settings
                  </Button>
                </div>
              )}
            </form>

            {/* Free-Tier Storage Tracker */}
            <div className="mt-5 border-t border-plum-100 pt-4">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                <span>Catalog Photo Storage (Free Tier)</span>
                <span>{formatBytes(totalStorageBytes)} / 1024 MB</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-plum-100">
                <div
                  className="h-full rounded-full bg-plum-600"
                  style={{ width: `${Math.max(storagePercent, totalStorageBytes > 0 ? 2 : 0)}%` }}
                />
              </div>
            </div>
          </Card>
        )}
      </div>

      {/* My Account Password Card */}
      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2">
          <Lock className="h-5 w-5 text-plum-700" />
          <div>
            <h2 className="text-base font-bold text-slate-900">Your Account Password</h2>
            <p className="text-xs text-slate-500">
              Signed in as <strong className="text-slate-700">{user?.email ?? '—'}</strong>. Use the eye icon to view or hide your password while typing.
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            myPasswordMutation.mutate()
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:items-end"
        >
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">New Password</label>
            <PasswordInput
              required
              minLength={6}
              autoComplete="new-password"
              value={myNewPassword}
              onChange={(e) => {
                setMyNewPassword(e.target.value)
                setMyPasswordMsg(null)
              }}
              placeholder="At least 6 characters"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Confirm Password</label>
            <PasswordInput
              required
              minLength={6}
              autoComplete="new-password"
              value={myConfirmPassword}
              onChange={(e) => {
                setMyConfirmPassword(e.target.value)
                setMyPasswordMsg(null)
              }}
              placeholder="Re-enter new password"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Button type="submit" loading={myPasswordMutation.isPending} className="w-full sm:w-auto">
              Update Password
            </Button>
          </div>
        </form>

        {myPasswordError && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {myPasswordError}
          </div>
        )}
        {myPasswordMsg && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
            {myPasswordMsg}
          </div>
        )}
      </Card>

      {/* Add New Offline Store Modal */}
      <Modal
        open={newStoreOpen}
        onClose={() => setNewStoreOpen(false)}
        title="Add New Offline Store"
        subtitle="Creates a separate store inventory, sales log, and Keeper Join Code."
        maxWidth="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createStoreMutation.mutate()
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Store Name *</label>
            <input
              type="text"
              required
              value={newStoreName}
              onChange={(e) => setNewStoreName(e.target.value)}
              placeholder="e.g. POPSPOT - Sunday Flea Stall"
              className="w-full rounded-xl border border-plum-200 px-3.5 py-2.5 text-sm outline-none focus:border-plum-500"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">Location</label>
              <input
                type="text"
                value={newStoreLocation}
                onChange={(e) => setNewStoreLocation(e.target.value)}
                placeholder="e.g. Market Square"
                className="w-full rounded-xl border border-plum-200 px-3.5 py-2 text-sm outline-none focus:border-plum-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Currency</label>
              <input
                type="text"
                value={newStoreCurrency}
                onChange={(e) => setNewStoreCurrency(e.target.value)}
                className="w-full rounded-xl border border-plum-200 px-3 py-2 text-sm font-bold outline-none focus:border-plum-500"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" type="button" onClick={() => setNewStoreOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createStoreMutation.isPending}>
              Create Store
            </Button>
          </div>
        </form>
      </Modal>

      {/* Join Store with Code Modal */}
      <Modal
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        title="Join Another Offline Store"
        subtitle="Enter the Store Join Code shared by that store's Owner."
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            joinStoreMutation.mutate()
          }}
          className="space-y-4"
        >
          <input
            type="text"
            required
            value={joinCodeInput}
            onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
            placeholder="PB-XXXXXX"
            className="w-full rounded-xl border border-plum-200 px-3.5 py-2.5 font-mono text-base uppercase tracking-widest outline-none focus:border-plum-500"
          />
          {joinStoreMutation.isError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {joinStoreMutation.error instanceof Error
                ? joinStoreMutation.error.message
                : 'Invalid join code'}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setJoinOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={joinStoreMutation.isPending}>
              Join Store
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(memberToRemove)}
        title="Remove Store Account?"
        description={`Remove ${memberToRemove?.fullName ?? ''} from ${activeStore?.name ?? ''}? They will lose access to this store immediately.`}
        confirmLabel="Remove Access"
        loading={removeMemberMutation.isPending}
        onConfirm={() => {
          if (memberToRemove) removeMemberMutation.mutate(memberToRemove.id)
        }}
        onCancel={() => setMemberToRemove(null)}
      />

      {/* Quick Edit Store Name Modal */}
      <Modal
        open={renameTargetOpen}
        onClose={() => setRenameTargetOpen(false)}
        title="Edit Store Name"
        subtitle="Update your offline store display name across all pages and reports."
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            quickRenameMutation.mutate()
          }}
          className="space-y-4"
        >
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Store Name *</label>
            <input
              type="text"
              required
              minLength={2}
              autoFocus
              value={quickRenameValue}
              onChange={(e) => setQuickRenameValue(e.target.value)}
              className="w-full rounded-xl border border-plum-200 px-3.5 py-2.5 text-sm outline-none focus:border-plum-500"
            />
          </div>
          {quickRenameError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {quickRenameError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setRenameTargetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={quickRenameMutation.isPending}>
              Save Name
            </Button>
          </div>
        </form>
      </Modal>

      {/* Owner Edit Member Password Modal */}
      <Modal
        open={Boolean(passwordMember)}
        onClose={() => setPasswordMember(null)}
        title={`Change Password · ${passwordMember?.fullName ?? ''}`}
        subtitle={passwordMember?.email ? `Account: ${passwordMember.email}` : 'Set a new password for this store account.'}
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            memberPasswordMutation.mutate()
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">New Password *</label>
            <PasswordInput
              required
              minLength={6}
              autoComplete="new-password"
              value={memberNewPassword}
              onChange={(e) => setMemberNewPassword(e.target.value)}
              placeholder="At least 6 characters"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Confirm Password *</label>
            <PasswordInput
              required
              minLength={6}
              autoComplete="new-password"
              value={memberConfirmPassword}
              onChange={(e) => setMemberConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
            />
          </div>
          {memberPasswordError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {memberPasswordError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" type="button" onClick={() => setPasswordMember(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={memberPasswordMutation.isPending}>
              Save Password
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
