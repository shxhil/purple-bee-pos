import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Archive,
  Camera,
  ClipboardList,
  Copy,
  Edit3,
  ImageOff,
  Minus,
  Package,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2
} from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import {
  adjustItemStock,
  copyItemsToStore,
  createCatalogItem,
  deleteCatalogItem,
  fetchStoreCategories,
  fetchStoreItems,
  recordStockWriteOff,
  updateCatalogItem
} from '../../lib/posService'
import {
  computeUnitMargin,
  formatBytes,
  formatMoney,
  getStockStatus,
  mergeDisplayCategories,
  parseOptionalCostToPaise,
  parsePriceToPaise,
  sanitizeDecimalInput
} from '../../lib/validation'
import type { CatalogItem, StockLossType } from '../../types/api'
import { CategoryManagerModal } from '../../components/categories/CategoryManagerModal'
import { RestockShoppingListModal } from './RestockShoppingListModal'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Modal,
  PageLoader
} from '../../components/ui/UiPrimitives'

interface ItemFormState {
  name: string
  category: string
  price: string
  cost: string
  quantity: string
  lowStockThreshold: string
  notes: string
  imageFile: File | null
  removeImage: boolean
}

const EMPTY_FORM: ItemFormState = {
  name: '',
  category: '',
  price: '',
  cost: '',
  quantity: '10',
  lowStockThreshold: '5',
  notes: '',
  imageFile: null,
  removeImage: false
}

export function InventoryPage() {
  const { user, stores, activeStore } = useAuth()
  const queryClient = useQueryClient()

  const storeId = activeStore?.id ?? ''
  const currency = activeStore?.currencySymbol ?? '₹'
  const isAdmin = activeStore?.role === 'Owner' || activeStore?.role === 'Manager'
  const canEdit = isAdmin || Boolean(activeStore?.allowKeeperCatalogEdit)
  const canDelete = isAdmin

  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('All')
  const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'low_out' | 'out'>('all')
  const [showArchived, setShowArchived] = useState(false)
  const [categoryModalOpen, setCategoryModalOpen] = useState(false)
  const [restockListOpen, setRestockListOpen] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<CatalogItem | null>(null)
  const [form, setForm] = useState<ItemFormState>(EMPTY_FORM)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const [restockTarget, setRestockTarget] = useState<CatalogItem | null>(null)
  const [adjustMode, setAdjustMode] = useState<'add' | 'writeoff'>('add')
  const [restockDelta, setRestockDelta] = useState('10')
  const [lossType, setLossType] = useState<StockLossType>('Damaged')
  const [writeOffQty, setWriteOffQty] = useState('1')
  const [writeOffRecordExpense, setWriteOffRecordExpense] = useState(true)
  const [writeOffExpenseInput, setWriteOffExpenseInput] = useState('')
  const [writeOffNote, setWriteOffNote] = useState('')
  const [restockError, setRestockError] = useState<string | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<CatalogItem | null>(null)

  const [copyOpen, setCopyOpen] = useState(false)
  const [sourceStoreId, setSourceStoreId] = useState('')
  const [selectedCopyIds, setSelectedCopyIds] = useState<Record<string, boolean>>({})
  const [copyStartingQty, setCopyStartingQty] = useState('5')
  const [copyStatus, setCopyStatus] = useState<string | null>(null)

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['items', storeId, showArchived, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreItems(storeId, showArchived, isAdmin),
    enabled: Boolean(storeId)
  })

  const { data: customCategories = [] } = useQuery({
    queryKey: ['categories', storeId],
    queryFn: () => fetchStoreCategories(storeId),
    enabled: Boolean(storeId)
  })

  const availableCategories = useMemo(
    () => mergeDisplayCategories(customCategories, items),
    [customCategories, items]
  )

  const otherStores = useMemo(
    () => stores.filter((s) => s.id !== storeId),
    [stores, storeId]
  )

  const { data: sourceItems = [], isLoading: loadingSourceItems } = useQuery({
    queryKey: ['items', sourceStoreId, false, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreItems(sourceStoreId, false, isAdmin),
    enabled: Boolean(copyOpen && sourceStoreId)
  })

  useEffect(() => {
    if (!form.imageFile) {
      setPreviewUrl(editingItem && !form.removeImage ? editingItem.imageUrl : null)
      return
    }
    const url = URL.createObjectURL(form.imageFile)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [form.imageFile, form.removeImage, editingItem])

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase()
    return items.filter((i) => {
      if (selectedCategory !== 'All' && i.category !== selectedCategory) return false
      if (stockStatusFilter === 'low_out' && (!i.isActive || getStockStatus(i) === 'ok')) {
        return false
      }
      if (stockStatusFilter === 'out' && (!i.isActive || getStockStatus(i) !== 'out')) {
        return false
      }
      if (!term) return true
      return (
        i.name.toLowerCase().includes(term) ||
        i.category.toLowerCase().includes(term) ||
        (i.notes ?? '').toLowerCase().includes(term)
      )
    })
  }, [items, search, selectedCategory, stockStatusFilter])

  const stats = useMemo(() => {
    const active = items.filter((i) => i.isActive)
    let totalUnits = 0
    let lowCount = 0
    let outCount = 0
    let stockValuePaise = 0
    let stockCostPaise = 0
    let costedItemsCount = 0

    for (const item of active) {
      totalUnits += item.quantity
      stockValuePaise += item.pricePaise * item.quantity
      if (item.costPaise !== null && item.costPaise !== undefined) {
        costedItemsCount += 1
        stockCostPaise += item.costPaise * item.quantity
      }
      const st = getStockStatus(item)
      if (st === 'low') lowCount += 1
      if (st === 'out') outCount += 1
    }

    return {
      itemCount: active.length,
      totalUnits,
      lowCount,
      outCount,
      stockValuePaise,
      stockCostPaise,
      costedItemsCount
    }
  }, [items])

  const liveFormMargin = useMemo(() => {
    if (!isAdmin) return null
    const pricePaise = parsePriceToPaise(form.price)
    const costPaise = parseOptionalCostToPaise(form.cost)
    if (Number.isNaN(pricePaise) || costPaise === null || Number.isNaN(costPaise)) {
      return null
    }
    return computeUnitMargin(pricePaise, costPaise)
  }, [isAdmin, form.price, form.cost])

  const openCreateModal = () => {
    setEditingItem(null)
    setForm({
      ...EMPTY_FORM,
      category: availableCategories[0] ?? ''
    })
    setFormError(null)
    setEditorOpen(true)
  }

  const openEditModal = (item: CatalogItem) => {
    setEditingItem(item)
    setForm({
      name: item.name,
      category: item.category,
      price: (item.pricePaise / 100).toString(),
      cost: item.costPaise !== null && item.costPaise !== undefined ? (item.costPaise / 100).toString() : '',
      quantity: item.quantity.toString(),
      lowStockThreshold: item.lowStockThreshold.toString(),
      notes: item.notes ?? '',
      imageFile: null,
      removeImage: false
    })
    setFormError(null)
    setEditorOpen(true)
  }

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null
    if (file) {
      setForm((prev) => ({ ...prev, imageFile: file, removeImage: false }))
    }
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!storeId || !user) throw new Error('Store session missing')
      const pricePaise = parsePriceToPaise(form.price)
      if (Number.isNaN(pricePaise)) {
        throw new Error('Please enter a valid non-negative price')
      }
      const costPaise = isAdmin ? parseOptionalCostToPaise(form.cost) : undefined
      if (isAdmin && costPaise !== null && Number.isNaN(costPaise)) {
        throw new Error('Please enter a valid non-negative product cost')
      }
      const quantity = Math.max(0, Math.floor(Number(form.quantity)))
      if (!Number.isFinite(quantity)) {
        throw new Error('Please enter a valid stock quantity')
      }
      const lowStockThreshold = Math.max(0, Math.floor(Number(form.lowStockThreshold) || 0))
      if (form.name.trim().length < 1) {
        throw new Error('Please enter an item name')
      }

      if (editingItem) {
        return updateCatalogItem({
          item: editingItem,
          name: form.name,
          category: form.category,
          pricePaise,
          costPaise,
          canEditCost: isAdmin,
          quantity,
          lowStockThreshold,
          notes: form.notes,
          newImageFile: form.imageFile,
          removeImage: form.removeImage
        })
      }

      return createCatalogItem({
        storeId,
        userId: user.id,
        name: form.name,
        category: form.category,
        pricePaise,
        costPaise,
        canEditCost: isAdmin,
        quantity,
        lowStockThreshold,
        notes: form.notes,
        imageFile: form.imageFile
      })
    },
    onSuccess: () => {
      setEditorOpen(false)
      setFormError(null)
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
      queryClient.invalidateQueries({ queryKey: ['categories', storeId] })
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to save item')
    }
  })

  const restockMutation = useMutation({
    mutationFn: async ({ itemId, delta }: { itemId: string; delta: number }) => {
      const target = items.find((i) => i.id === itemId)
      const actorName =
        (typeof user?.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()) ||
        user?.email?.split('@')[0] ||
        'Staff'
      return adjustItemStock(itemId, delta, delta > 0 ? 'Restock' : 'ManualAdjust', {
        storeId,
        itemName: target?.name ?? 'Item',
        actorName
      })
    },
    onSuccess: () => {
      setRestockTarget(null)
      setRestockError(null)
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
      queryClient.invalidateQueries({ queryKey: ['stock-movements', storeId] })
    },
    onError: (err) => {
      setRestockError(err instanceof Error ? err.message : 'Unable to update stock')
    }
  })

  const writeOffMutation = useMutation({
    mutationFn: async (input: {
      itemId: string
      qtyRemoved: number
      lossType: StockLossType
      recordExpense: boolean
      expensePaise: number | null
      note: string
    }) => recordStockWriteOff(input),
    onSuccess: () => {
      setRestockTarget(null)
      setRestockError(null)
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
      queryClient.invalidateQueries({ queryKey: ['stock-movements', storeId] })
      queryClient.invalidateQueries({ queryKey: ['expenses', storeId] })
      queryClient.invalidateQueries({ queryKey: ['expense-types', storeId] })
    },
    onError: (err) => {
      setRestockError(err instanceof Error ? err.message : 'Unable to record stock write-off')
    }
  })

  const openAdjustModal = (item: CatalogItem, mode: 'add' | 'writeoff' = 'add') => {
    setRestockTarget(item)
    setAdjustMode(mode)
    setRestockDelta('10')
    setLossType('Damaged')
    setWriteOffQty('1')
    setWriteOffRecordExpense(true)
    if (isAdmin && item.costPaise !== null && item.costPaise !== undefined && item.costPaise > 0) {
      const val = item.costPaise / 100
      setWriteOffExpenseInput(Number.isInteger(val) ? String(val) : val.toFixed(2))
    } else {
      setWriteOffExpenseInput('')
    }
    setWriteOffNote('')
    setRestockError(null)
  }

  const archiveMutation = useMutation({
    mutationFn: async (item: CatalogItem) =>
      updateCatalogItem({
        item,
        name: item.name,
        category: item.category,
        pricePaise: item.pricePaise,
        quantity: item.quantity,
        lowStockThreshold: item.lowStockThreshold,
        notes: item.notes ?? undefined,
        isActive: !item.isActive
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
    }
  })

  const deleteMutation = useMutation({
    mutationFn: async (item: CatalogItem) => deleteCatalogItem(item),
    onSuccess: () => {
      setDeleteTarget(null)
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
    }
  })

  const copyMutation = useMutation({
    mutationFn: async () => {
      const ids = Object.entries(selectedCopyIds)
        .filter(([, checked]) => checked)
        .map(([id]) => id)
      if (!sourceStoreId || !storeId || ids.length === 0) {
        throw new Error('Select at least one item to copy')
      }
      return copyItemsToStore({
        sourceStoreId,
        targetStoreId: storeId,
        itemIds: ids,
        startingQuantity: Math.max(0, Math.floor(Number(copyStartingQty) || 0))
      })
    },
    onSuccess: (count) => {
      setCopyOpen(false)
      setSelectedCopyIds({})
      setCopyStatus(`Copied ${count} item${count === 1 ? '' : 's'} into ${activeStore?.name ?? 'this store'}.`)
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
    }
  })

  const handleSaveSubmit = (e: FormEvent) => {
    e.preventDefault()
    saveMutation.mutate()
  }

  if (isLoading) return <PageLoader label="Loading inventory..." />

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">Items &amp; Stock</h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Upload compressed photos, set stall prices, and restock quantities for{' '}
            <strong className="text-slate-700">{activeStore?.name}</strong>.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant={stats.lowCount + stats.outCount > 0 ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setRestockListOpen(true)}
          >
            <ClipboardList className="h-4 w-4" />
            Restock List
            {stats.lowCount + stats.outCount > 0 && (
              <span className="rounded-full bg-plum-900 px-1.5 py-0.5 text-[10px] font-extrabold text-honey-300">
                {stats.lowCount + stats.outCount}
              </span>
            )}
          </Button>
          {canEdit && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCategoryModalOpen(true)}
              >
                <SlidersHorizontal className="h-4 w-4 text-plum-600" />
                Categories
              </Button>
              {otherStores.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSourceStoreId(otherStores[0].id)
                    setSelectedCopyIds({})
                    setCopyOpen(true)
                  }}
                >
                  <Copy className="h-4 w-4 text-plum-600" />
                  Copy from Another Store
                </Button>
              )}
              <Button size="sm" onClick={openCreateModal}>
                <PackagePlus className="h-4 w-4" />
                Add Item
              </Button>
            </>
          )}
        </div>
      </div>

      {!canEdit && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          You are signed in as a <strong>Keeper</strong> with sell-only catalog permissions. Ask the store Owner to edit prices or add new items.
        </div>
      )}

      {copyStatus && (
        <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
          <span>{copyStatus}</span>
          <button type="button" onClick={() => setCopyStatus(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3.5">
          <div className="text-xs font-semibold text-slate-500">Active Items</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900">{stats.itemCount}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-xs font-semibold text-slate-500">Total Stock Units</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900">{stats.totalUnits}</div>
        </Card>
        <Card
          className={`p-3.5 transition ${
            stockStatusFilter === 'low_out'
              ? 'border-2 border-amber-500 bg-amber-50/70'
              : 'hover:border-amber-300'
          }`}
        >
          <div
            role="button"
            tabIndex={0}
            onClick={() =>
              setStockStatusFilter((prev) => (prev === 'low_out' ? 'all' : 'low_out'))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setStockStatusFilter((prev) => (prev === 'low_out' ? 'all' : 'low_out'))
              }
            }}
            className="cursor-pointer outline-none"
          >
            <div className="text-xs font-semibold text-slate-500">Low / Out of Stock</div>
            <div className="mt-1 flex items-center gap-2 text-xl font-extrabold text-amber-700">
              <span>{stats.lowCount + stats.outCount}</span>
              {stats.outCount > 0 && <Badge tone="red">{stats.outCount} out</Badge>}
            </div>
            <div className="mt-1 text-[11px] font-semibold text-plum-700">
              {stockStatusFilter === 'low_out' ? 'Showing low items (tap to reset)' : 'Tap to filter'}
            </div>
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-xs font-semibold text-slate-500">Retail Stock Value</div>
          <div className="mt-1 text-xl font-extrabold text-plum-900">
            {formatMoney(stats.stockValuePaise, currency)}
          </div>
          {isAdmin && stats.costedItemsCount > 0 && (
            <div className="mt-1 text-[11px] font-medium text-slate-500">
              Cost: {formatMoney(stats.stockCostPaise, currency)} · Est. Profit:{' '}
              <span className="font-bold text-emerald-700">
                {formatMoney(stats.stockValuePaise - stats.stockCostPaise, currency)}
              </span>
            </div>
          )}
        </Card>
      </div>

      {/* Search & Archive Toggle */}
      <Card className="p-3 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search items by name or category..."
              className="w-full rounded-xl border border-plum-200 bg-plum-50/40 py-2.5 pl-10 pr-4 text-base outline-none focus:border-plum-500 focus:bg-white sm:text-sm"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-plum-100 bg-plum-50/50 p-0.5">
              {(
                [
                  { id: 'all', label: 'All Stock' },
                  { id: 'low_out', label: `Low & Out (${stats.lowCount + stats.outCount})` },
                  { id: 'out', label: `Out (${stats.outCount})` }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStockStatusFilter(opt.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    stockStatusFilter === opt.id
                      ? 'bg-plum-800 text-honey-300'
                      : 'text-slate-600 hover:bg-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="h-4 w-4 rounded border-plum-300 text-plum-700 focus:ring-plum-500"
              />
              Show archived items
            </label>
          </div>
        </div>

        {(availableCategories.length > 0 || canEdit) && (
          <div className="no-scrollbar mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {['All', ...availableCategories].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                  selectedCategory === cat
                    ? 'border-plum-800 bg-plum-800 text-honey-300'
                    : 'border-plum-200 bg-white text-slate-700 hover:bg-plum-50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </Card>

      {filteredItems.length === 0 ? (
        <EmptyState
          icon={<Package className="h-7 w-7" />}
          title="No items found"
          description={
            items.length === 0
              ? 'Add your first stall item with photo, price, and starting quantity.'
              : 'No items match your search filter.'
          }
          action={
            canEdit && items.length === 0 ? (
              <Button onClick={openCreateModal}>
                <PackagePlus className="h-4 w-4" />
                Add First Item
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredItems.map((item) => {
            const st = getStockStatus(item)
            return (
              <Card
                key={item.id}
                className={`p-3.5 sm:p-4 ${!item.isActive ? 'opacity-60' : ''}`}
              >
                <div className="flex gap-3.5">
                  <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-plum-50 sm:h-28 sm:w-28">
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-plum-300">
                        <ImageOff className="h-7 w-7" />
                      </div>
                    )}
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-honey-700">
                            {item.category}
                          </div>
                          <h3 className="line-clamp-2 text-base font-extrabold leading-snug text-slate-900">
                            {item.name}
                          </h3>
                        </div>
                        <div className="shrink-0 text-lg font-black text-plum-950">
                          {formatMoney(item.pricePaise, currency)}
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {!item.isActive && <Badge tone="neutral">Archived</Badge>}
                        {st === 'out' && <Badge tone="red">Out of stock (0)</Badge>}
                        {st === 'low' && (
                          <Badge tone="amber">
                            <AlertTriangle className="h-3 w-3" />
                            Low: {item.quantity} left
                          </Badge>
                        )}
                        {st === 'ok' && <Badge tone="green">{item.quantity} in stock</Badge>}
                        <span className="text-[11px] font-medium text-slate-400">
                          Min alert: {item.lowStockThreshold}
                        </span>
                        {isAdmin &&
                          (item.costPaise !== null && item.costPaise !== undefined ? (
                            <Badge tone={item.pricePaise - item.costPaise >= 0 ? 'plum' : 'red'}>
                              Cost {formatMoney(item.costPaise, currency)} · Profit{' '}
                              {formatMoney(item.pricePaise - item.costPaise, currency)}
                            </Badge>
                          ) : (
                            <span className="text-[11px] font-medium text-slate-400">
                              Cost not set
                            </span>
                          ))}
                        {item.imageSizeBytes > 0 && (
                          <span className="text-[11px] text-slate-400">
                            {formatBytes(item.imageSizeBytes)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {canEdit && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-plum-100 pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openAdjustModal(item, 'add')}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Restock
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={item.quantity <= 0}
                        onClick={() => openAdjustModal(item, 'writeoff')}
                        className="border-rose-200 text-rose-700 hover:bg-rose-50"
                      >
                        <Minus className="h-3.5 w-3.5" />
                        Loss / Sample
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => openEditModal(item)}>
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => archiveMutation.mutate(item)}
                        title={item.isActive ? 'Archive item' : 'Restore item'}
                        className="rounded-lg p-2 text-slate-500 hover:bg-plum-100 hover:text-plum-900"
                      >
                        <Archive className="h-4 w-4" />
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          title="Delete item"
                          className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {/* Add / Edit Item Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingItem ? `Edit ${editingItem.name}` : 'Add Stall Item'}
        subtitle="Photos are compressed automatically in your browser to save free storage."
      >
        <form onSubmit={handleSaveSubmit} className="space-y-4">
          {/* Image Picker */}
          <div className="flex items-center gap-4">
            <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-plum-200 bg-plum-50">
              {previewUrl ? (
                <img src={previewUrl} alt="Preview" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center text-plum-400">
                  <Camera className="h-6 w-6" />
                  <span className="mt-1 text-[10px] font-semibold">Photo</span>
                </div>
              )}
            </div>
            <div className="flex-1 space-y-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-plum-200 bg-plum-50 px-3.5 py-2 text-xs font-bold text-plum-800 hover:bg-plum-100">
                <Camera className="h-4 w-4" />
                {previewUrl ? 'Change Photo' : 'Take or Upload Photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              {previewUrl && (
                <div>
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, imageFile: null, removeImage: true }))}
                    className="text-xs font-semibold text-rose-600 hover:underline"
                  >
                    Remove photo
                  </button>
                </div>
              )}
              <p className="text-[11px] text-slate-400">
                JPG, PNG, or WebP · Compressed to ~50–120 KB WebP before upload.
              </p>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Item Name *</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Pearl Butterfly Claw Clip"
              className="w-full rounded-xl border border-plum-200 px-3.5 py-2.5 text-sm outline-none focus:border-plum-500"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-700">Category</label>
              <button
                type="button"
                onClick={() => setCategoryModalOpen(true)}
                className="text-xs font-bold text-plum-700 hover:underline"
              >
                Customize categories
              </button>
            </div>
            <input
              type="text"
              value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              placeholder="Type your own category (e.g. Snacks, Accessories, Drinks)"
              className="w-full rounded-xl border border-plum-200 px-3.5 py-2 text-sm outline-none focus:border-plum-500"
            />
            {availableCategories.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, category: cat }))}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      form.category === cat
                        ? 'bg-plum-700 text-white'
                        : 'bg-plum-50 text-plum-700 hover:bg-plum-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-400">
                Any category name you type here will be saved to your store&apos;s custom category list.
              </p>
            )}
          </div>

          <div className={`grid gap-2.5 ${isAdmin ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Selling Price ({currency}) *
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                required
                value={form.price}
                onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
                placeholder="120"
                className="w-full rounded-xl border border-plum-200 px-3 py-2 text-sm font-bold outline-none focus:border-plum-500"
              />
            </div>
            {isAdmin && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Cost ({currency}) <span className="font-normal text-plum-600">· Admin</span>
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={form.cost}
                  onChange={(e) => setForm((p) => ({ ...p, cost: e.target.value }))}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-plum-200 px-3 py-2 text-sm font-bold outline-none focus:border-plum-500"
                />
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Quantity *</label>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                required
                value={form.quantity}
                onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))}
                className="w-full rounded-xl border border-plum-200 px-3 py-2 text-sm font-bold outline-none focus:border-plum-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Low Alert</label>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                value={form.lowStockThreshold}
                onChange={(e) => setForm((p) => ({ ...p, lowStockThreshold: e.target.value }))}
                className="w-full rounded-xl border border-plum-200 px-3 py-2 text-sm outline-none focus:border-plum-500"
              />
            </div>
          </div>

          {liveFormMargin && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                liveFormMargin.profitPaise >= 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {liveFormMargin.profitPaise >= 0 ? 'Profit per unit: ' : 'Loss per unit: '}
              <strong>{formatMoney(liveFormMargin.profitPaise, currency)}</strong> (
              {liveFormMargin.marginPercent.toFixed(1)}% margin) · Visible to Owners/Managers only
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Notes for Stall Keepers (optional)
            </label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="e.g. Box 2 · Matte pastel colors"
              className="w-full rounded-xl border border-plum-200 px-3.5 py-2 text-sm outline-none focus:border-plum-500"
            />
          </div>

          {formError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" type="button" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saveMutation.isPending}>
              {editingItem ? 'Save Changes' : 'Add to Catalog'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Restock & Damaged / Lost / Sample Stock Write-Off Modal */}
      <Modal
        open={Boolean(restockTarget)}
        onClose={() => setRestockTarget(null)}
        title={`Adjust Stock — ${restockTarget?.name ?? ''}`}
        subtitle={`Current stock: ${restockTarget?.quantity ?? 0} pcs · Low alert threshold: ${
          restockTarget?.lowStockThreshold ?? 5
        }`}
        maxWidth="max-w-md"
      >
        {restockTarget && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-plum-100 bg-plum-50/60 p-1">
              <button
                type="button"
                onClick={() => {
                  setAdjustMode('add')
                  setRestockError(null)
                }}
                className={`rounded-lg py-2 text-xs font-bold transition ${
                  adjustMode === 'add'
                    ? 'bg-plum-800 text-honey-300 shadow-sm'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                + Add Stock (Restock)
              </button>
              <button
                type="button"
                disabled={restockTarget.quantity <= 0}
                onClick={() => {
                  setAdjustMode('writeoff')
                  setRestockError(null)
                }}
                className={`rounded-lg py-2 text-xs font-bold transition disabled:opacity-40 ${
                  adjustMode === 'writeoff'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                − Damaged / Lost / Sample
              </button>
            </div>

            {adjustMode === 'add' ? (
              <>
                <div className="grid grid-cols-4 gap-2">
                  {[5, 10, 20, 50].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setRestockDelta(String(amt))}
                      className={`rounded-xl border py-2 text-xs font-bold transition ${
                        restockDelta === String(amt)
                          ? 'border-plum-700 bg-plum-100 text-plum-900'
                          : 'border-plum-200 bg-white text-slate-700 hover:bg-plum-50'
                      }`}
                    >
                      +{amt}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Quantity Change (use negative to subtract)
                  </label>
                  <input
                    type="number"
                    value={restockDelta}
                    onChange={(e) => setRestockDelta(e.target.value)}
                    className="w-full rounded-xl border border-plum-200 px-3.5 py-2.5 text-base font-bold outline-none focus:border-plum-500 sm:text-sm"
                  />
                </div>

                {restockError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {restockError}
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setRestockTarget(null)}>
                    Cancel
                  </Button>
                  <Button
                    loading={restockMutation.isPending}
                    onClick={() => {
                      const delta = Math.trunc(Number(restockDelta))
                      if (!Number.isFinite(delta) || delta === 0) {
                        setRestockError('Enter a non-zero quantity change')
                        return
                      }
                      restockMutation.mutate({ itemId: restockTarget.id, delta })
                    }}
                  >
                    Update Stock
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Reason for Stock Deduction
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'Damaged', label: 'Damaged / Broken' },
                        { id: 'Lost', label: 'Lost / Shrinkage' },
                        { id: 'Sample', label: 'Free Sample' },
                        { id: 'StallUse', label: 'Stall Use' },
                        { id: 'ManualAdjust', label: 'Count Fix' }
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setLossType(opt.id)
                          setWriteOffRecordExpense(opt.id !== 'ManualAdjust')
                        }}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                          lossType === opt.id
                            ? 'border-rose-700 bg-rose-600 text-white'
                            : 'border-plum-200 bg-white text-slate-700 hover:bg-rose-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="writeoff-qty-input"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Qty Removed (max {restockTarget.quantity})
                    </label>
                    <input
                      id="writeoff-qty-input"
                      type="number"
                      min={1}
                      max={restockTarget.quantity}
                      inputMode="numeric"
                      value={writeOffQty}
                      onChange={(e) => {
                        const raw = e.target.value
                        setWriteOffQty(raw)
                        const qtyNum = Math.max(0, Math.trunc(Number(raw) || 0))
                        if (
                          isAdmin &&
                          restockTarget.costPaise !== null &&
                          restockTarget.costPaise !== undefined &&
                          restockTarget.costPaise > 0
                        ) {
                          const totalCost = (restockTarget.costPaise * qtyNum) / 100
                          setWriteOffExpenseInput(
                            qtyNum > 0
                              ? Number.isInteger(totalCost)
                                ? String(totalCost)
                                : totalCost.toFixed(2)
                              : ''
                          )
                        }
                      }}
                      className="w-full rounded-xl border border-plum-200 px-3 py-2 text-base font-bold outline-none focus:border-plum-500 sm:text-sm"
                    />
                  </div>

                  {isAdmin && (
                    <div>
                      <label
                        htmlFor="writeoff-expense-input"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Expense Value ({currency})
                      </label>
                      <input
                        id="writeoff-expense-input"
                        type="text"
                        inputMode="decimal"
                        disabled={!writeOffRecordExpense}
                        value={writeOffExpenseInput}
                        onChange={(e) =>
                          setWriteOffExpenseInput(sanitizeDecimalInput(e.target.value))
                        }
                        onFocus={(e) => e.currentTarget.select()}
                        placeholder={
                          restockTarget.costPaise ? 'Auto from cost' : 'Enter cost (opt)'
                        }
                        className="w-full rounded-xl border border-plum-200 px-3 py-2 text-base font-bold outline-none focus:border-plum-500 disabled:bg-slate-100 sm:text-sm"
                      />
                    </div>
                  )}
                </div>

                {isAdmin && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-950">
                    <input
                      type="checkbox"
                      checked={writeOffRecordExpense}
                      onChange={(e) => setWriteOffRecordExpense(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-amber-400 text-plum-700"
                    />
                    <span>
                      <strong>Log cost loss into Manual Expenses &amp; Net Profit</strong>
                      <span className="block text-[11px] text-amber-800">
                        Deducts this cost automatically under Sales &amp; Reports (
                        {lossType === 'Damaged'
                          ? 'Damaged Stock'
                          : lossType === 'Lost'
                            ? 'Lost Stock'
                            : lossType === 'Sample'
                              ? 'Samples & Promo'
                              : lossType === 'StallUse'
                                ? 'Stall Supplies'
                                : 'Other'}
                        ).
                      </span>
                    </span>
                  </label>
                )}

                <div>
                  <label
                    htmlFor="writeoff-note-input"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Note (optional)
                  </label>
                  <input
                    id="writeoff-note-input"
                    type="text"
                    value={writeOffNote}
                    onChange={(e) => setWriteOffNote(e.target.value)}
                    placeholder="e.g. Damaged clip latch / given as customer sample"
                    className="w-full rounded-xl border border-plum-200 px-3.5 py-2 text-base outline-none focus:border-plum-500 sm:text-sm"
                  />
                </div>

                {restockError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {restockError}
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setRestockTarget(null)}>
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    loading={writeOffMutation.isPending}
                    onClick={() => {
                      const qtyRemoved = Math.trunc(Number(writeOffQty))
                      if (
                        !Number.isFinite(qtyRemoved) ||
                        qtyRemoved <= 0 ||
                        qtyRemoved > restockTarget.quantity
                      ) {
                        setRestockError(
                          `Enter a valid quantity between 1 and ${restockTarget.quantity}.`
                        )
                        return
                      }
                      let parsedExpense: number | null = null
                      if (isAdmin && writeOffRecordExpense && writeOffExpenseInput.trim()) {
                        const val = parsePriceToPaise(writeOffExpenseInput)
                        if (Number.isNaN(val) || val < 0) {
                          setRestockError('Enter a valid non-negative expense value.')
                          return
                        }
                        parsedExpense = val
                      }
                      writeOffMutation.mutate({
                        itemId: restockTarget.id,
                        qtyRemoved,
                        lossType,
                        recordExpense: isAdmin ? writeOffRecordExpense : true,
                        expensePaise: isAdmin ? parsedExpense : null,
                        note: writeOffNote
                      })
                    }}
                  >
                    Deduct {Math.max(0, Math.trunc(Number(writeOffQty) || 0))} pcs
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Copy Items Between Offline Stores Modal */}
      <Modal
        open={copyOpen}
        onClose={() => setCopyOpen(false)}
        title="Copy Catalog Items from Another Store"
        subtitle={`Imports item names, photos & prices into ${activeStore?.name ?? ''} without duplicating image storage.`}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Source Store</label>
              <select
                value={sourceStoreId}
                onChange={(e) => {
                  setSourceStoreId(e.target.value)
                  setSelectedCopyIds({})
                }}
                className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2 text-sm outline-none focus:border-plum-500"
              >
                {otherStores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Starting Qty Here
              </label>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                value={copyStartingQty}
                onChange={(e) => setCopyStartingQty(e.target.value)}
                className="w-full rounded-xl border border-plum-200 px-3 py-2 text-sm font-bold outline-none focus:border-plum-500"
              />
            </div>
          </div>

          <div className="max-h-60 space-y-2 overflow-y-auto rounded-xl border border-plum-100 p-2">
            {loadingSourceItems ? (
              <p className="p-4 text-center text-xs text-slate-400">Loading source items...</p>
            ) : sourceItems.length === 0 ? (
              <p className="p-4 text-center text-xs text-slate-400">
                No active items in that store yet.
              </p>
            ) : (
              sourceItems.map((si) => (
                <label
                  key={si.id}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-plum-50"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedCopyIds[si.id])}
                      onChange={(e) =>
                        setSelectedCopyIds((prev) => ({ ...prev, [si.id]: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-plum-300 text-plum-700"
                    />
                    <span className="truncate text-sm font-semibold text-slate-800">{si.name}</span>
                  </div>
                  <span className="text-xs font-bold text-plum-700">
                    {formatMoney(si.pricePaise, currency)}
                  </span>
                </label>
              ))
            )}
          </div>

          {copyMutation.isError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {copyMutation.error instanceof Error ? copyMutation.error.message : 'Copy failed'}
            </div>
          )}

          <div className="flex justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                const all: Record<string, boolean> = {}
                sourceItems.forEach((i) => {
                  all[i.id] = true
                })
                setSelectedCopyIds(all)
              }}
              className="text-xs font-bold text-plum-700 hover:underline"
            >
              Select All ({sourceItems.length})
            </button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setCopyOpen(false)}>
                Cancel
              </Button>
              <Button
                loading={copyMutation.isPending}
                onClick={() => copyMutation.mutate()}
              >
                Copy Selected
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Item Permanently?"
        description={`Delete "${deleteTarget?.name ?? ''}" from this store? Past sale receipts keep the item name snapshot, or you can Archive instead to hide it from the catalog.`}
        confirmLabel="Delete Item"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget)
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      <CategoryManagerModal
        open={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
        storeId={storeId}
        storeName={activeStore?.name}
        categories={customCategories}
        items={items}
        onCategoryRenamed={(oldName, newName) => {
          if (selectedCategory.toLowerCase() === oldName.toLowerCase()) {
            setSelectedCategory(newName)
          }
          if (form.category.toLowerCase() === oldName.toLowerCase()) {
            setForm((p) => ({ ...p, category: newName }))
          }
        }}
        onCategoryDeleted={(oldName) => {
          if (selectedCategory.toLowerCase() === oldName.toLowerCase()) {
            setSelectedCategory('All')
          }
        }}
      />

      <RestockShoppingListModal
        open={restockListOpen}
        items={items}
        storeId={storeId}
        storeName={activeStore?.name ?? 'Stall'}
        currency={currency}
        isAdmin={isAdmin}
        canEdit={canEdit}
        actorName={
          (typeof user?.user_metadata?.full_name === 'string' &&
            user.user_metadata.full_name.trim()) ||
          user?.email?.split('@')[0] ||
          'Staff'
        }
        onClose={() => setRestockListOpen(false)}
      />
    </div>
  )
}
