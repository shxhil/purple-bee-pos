import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Banknote,
  CheckCircle2,
  Eye,
  ImageOff,
  LayoutGrid,
  List,
  Minus,
  PackagePlus,
  Plus,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  X
} from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import { fetchStoreCategories, fetchStoreItems, recordSale } from '../../lib/posService'
import { supabase } from '../../lib/supabase'
import {
  clampCartQuantity,
  computeCartSummary,
  computeCashChange,
  computeCashChangeSuggestions,
  formatMoney,
  getStockStatus,
  mergeDisplayCategories,
  parsePriceToPaise,
  sanitizeDecimalInput
} from '../../lib/validation'
import type { CartEntry, CatalogItem, PaymentMethod } from '../../types/api'
import { CategoryManagerModal } from '../../components/categories/CategoryManagerModal'
import { Badge, Button, Card, EmptyState, Modal, PageLoader } from '../../components/ui/UiPrimitives'

export function CatalogPosPage() {
  const { user, activeStore } = useAuth()
  const queryClient = useQueryClient()

  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('All')
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low'>('all')
  const [mobileView, setMobileView] = useState<'list' | 'grid'>(() => {
    try {
      return localStorage.getItem('pb_catalog_mobile_view') === 'grid' ? 'grid' : 'list'
    } catch {
      return 'list'
    }
  })
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({})
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [inspectItem, setInspectItem] = useState<CatalogItem | null>(null)
  const [inspectQty, setInspectQty] = useState(1)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash')
  const [discountInput, setDiscountInput] = useState('')
  const [cashReceivedInput, setCashReceivedInput] = useState('')
  const [saleNote, setSaleNote] = useState('')
  const [saleBanner, setSaleBanner] = useState<{
    subtotalPaise?: number
    discountPaise?: number
    totalPaise: number
    totalItems: number
    paymentMethod: PaymentMethod
    queuedOffline?: boolean
  } | null>(null)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [categoryModalOpen, setCategoryModalOpen] = useState(false)

  const storeId = activeStore?.id ?? ''
  const currency = activeStore?.currencySymbol ?? '₹'
  const isAdmin = activeStore?.role === 'Owner' || activeStore?.role === 'Manager'
  const canEditCategories =
    isAdmin ||
    Boolean(activeStore?.allowKeeperCatalogEdit)

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['items', storeId, false, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreItems(storeId, false, isAdmin),
    enabled: Boolean(storeId)
  })

  const { data: customCategories = [] } = useQuery({
    queryKey: ['categories', storeId],
    queryFn: () => fetchStoreCategories(storeId),
    enabled: Boolean(storeId)
  })

  // Clear cart and banners when switching stores
  useEffect(() => {
    setCartQuantities({})
    setDiscountInput('')
    setCashReceivedInput('')
    setSaleNote('')
    setCheckoutOpen(false)
    setInspectItem(null)
    setSaleBanner(null)
    setCheckoutError(null)
    setSelectedCategory('All')
  }, [storeId])

  // Live Realtime updates when another phone at the same stall edits stock, categories, or records a sale
  useEffect(() => {
    if (!storeId) return
    const channel = supabase
      .channel(`store-items:${storeId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'items', filter: `store_id=eq.${storeId}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['items', storeId] })
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'store_categories', filter: `store_id=eq.${storeId}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['categories', storeId] })
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [storeId, queryClient])

  const categories = useMemo(
    () => ['All', ...mergeDisplayCategories(customCategories, items)],
    [customCategories, items]
  )

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase()
    return items.filter((item) => {
      if (selectedCategory !== 'All' && item.category !== selectedCategory) return false
      if (stockFilter === 'in_stock' && item.quantity <= 0) return false
      if (stockFilter === 'low' && getStockStatus(item) !== 'low') return false
      if (!term) return true
      return (
        item.name.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term) ||
        (item.notes ?? '').toLowerCase().includes(term)
      )
    })
  }, [items, search, selectedCategory, stockFilter])

  const cartEntries: CartEntry[] = useMemo(() => {
    const itemMap = new Map(items.map((item) => [item.id, item]))
    const list: CartEntry[] = []
    for (const [itemId, qty] of Object.entries(cartQuantities)) {
      const item = itemMap.get(itemId)
      if (!item || qty <= 0) continue
      const clamped = clampCartQuantity(qty, item.quantity)
      if (clamped > 0) {
        list.push({ item, quantity: clamped })
      }
    }
    return list
  }, [items, cartQuantities])

  const cartSummary = useMemo(() => computeCartSummary(cartEntries), [cartEntries])

  const checkoutDiscountPaise = useMemo(() => {
    if (!discountInput.trim()) return 0
    const parsed = parsePriceToPaise(discountInput)
    if (!Number.isFinite(parsed) || parsed < 0) return 0
    return parsed
  }, [discountInput])

  const checkoutDiscountInvalid = checkoutDiscountPaise > cartSummary.totalPaise
  const checkoutFinalPaise = Math.max(0, cartSummary.totalPaise - checkoutDiscountPaise)

  const cashNoteSuggestionsPaise = useMemo(
    () =>
      paymentMethod === 'Cash'
        ? computeCashChangeSuggestions(checkoutFinalPaise).filter((amt) => amt > checkoutFinalPaise)
        : [],
    [paymentMethod, checkoutFinalPaise]
  )

  const cashReceivedPaise = useMemo(() => {
    if (!cashReceivedInput.trim()) return null
    const parsed = parsePriceToPaise(cashReceivedInput)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
  }, [cashReceivedInput])

  const cashChangeStatus = useMemo(
    () =>
      paymentMethod === 'Cash' && cashReceivedPaise !== null
        ? computeCashChange(checkoutFinalPaise, cashReceivedPaise)
        : null,
    [paymentMethod, checkoutFinalPaise, cashReceivedPaise]
  )

  const setItemQty = (item: CatalogItem, nextQty: number) => {
    const clamped = clampCartQuantity(nextQty, item.quantity)
    setCartQuantities((prev) => {
      const copy = { ...prev }
      if (clamped <= 0) {
        delete copy[item.id]
      } else {
        copy[item.id] = clamped
      }
      if (Object.keys(copy).length === 0) {
        setDiscountInput('')
        setCashReceivedInput('')
      }
      return copy
    })
  }

  const saleMutation = useMutation({
    mutationFn: async () => {
      if (!storeId) throw new Error('No store selected')
      if (checkoutDiscountInvalid) {
        throw new Error(`Discount cannot exceed the subtotal (${formatMoney(cartSummary.totalPaise, currency)}).`)
      }
      const actorName =
        (typeof user?.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()) ||
        user?.email?.split('@')[0] ||
        'Stall Keeper'
      return recordSale({
        storeId,
        paymentMethod,
        lines: cartEntries.map((entry) => ({
          itemId: entry.item.id,
          quantity: entry.quantity
        })),
        note: saleNote,
        soldByName: actorName,
        discountPaise: checkoutDiscountPaise
      })
    },
    onSuccess: (res) => {
      setSaleBanner(res)
      setCartQuantities({})
      setDiscountInput('')
      setCashReceivedInput('')
      setSaleNote('')
      setCheckoutError(null)
      setCheckoutOpen(false)
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
      queryClient.invalidateQueries({ queryKey: ['sales', storeId] })
      queryClient.invalidateQueries({ queryKey: ['stock-movements', storeId] })
    },
    onError: (err) => {
      setCheckoutError(err instanceof Error ? err.message : 'Failed to record sale')
    }
  })

  if (isLoading) return <PageLoader label="Loading visual catalog..." />

  return (
    <div className={cartEntries.length > 0 ? 'space-y-4 pb-24' : 'space-y-4'}>
      {/* Header & Quick Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">Visual Catalog &amp; Quick Sale</h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            See item photos &amp; prices instantly, then tap items to record a Cash or UPI sale.
          </p>
        </div>
        <Link to="/app/inventory" className="self-start sm:self-auto">
          <Button variant="outline" size="sm">
            <PackagePlus className="h-4 w-4 text-plum-700" />
            Add / Restock Items
          </Button>
        </Link>
      </div>

      {saleBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900 shadow-sm">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <div className="text-sm">
              <span className="font-bold">
                {saleBanner.queuedOffline ? 'Sale saved offline!' : 'Sale recorded!'}
              </span>{' '}
              <span>
                {saleBanner.totalItems} item{saleBanner.totalItems === 1 ? '' : 's'} ·{' '}
                <strong>{formatMoney(saleBanner.totalPaise, currency)}</strong> via{' '}
                <strong>{saleBanner.paymentMethod}</strong>
                {(saleBanner.discountPaise ?? 0) > 0 &&
                  ` (incl. ${formatMoney(saleBanner.discountPaise!, currency)} discount)`}
                {saleBanner.queuedOffline && ' · Will sync automatically when online'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSaleBanner(null)}
            className="text-xs font-bold text-emerald-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search & Filter Bar */}
      <Card className="p-3 sm:p-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item name, category, or notes..."
              className="w-full rounded-xl border border-plum-200 bg-plum-50/40 py-2.5 pl-10 pr-4 text-base outline-none transition focus:border-plum-500 focus:bg-white focus:ring-2 focus:ring-plum-200 sm:text-sm"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {[
                { id: 'all', label: 'All Items' },
                { id: 'in_stock', label: 'In Stock' },
                { id: 'low', label: 'Low Stock' }
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStockFilter(tab.id as typeof stockFilter)}
                  className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    stockFilter === tab.id
                      ? 'bg-plum-700 text-white'
                      : 'bg-plum-50 text-slate-600 hover:bg-plum-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="inline-flex shrink-0 rounded-xl border border-plum-200 bg-plum-50 p-0.5 sm:hidden">
              <button
                type="button"
                onClick={() => {
                  setMobileView('list')
                  try {
                    localStorage.setItem('pb_catalog_mobile_view', 'list')
                  } catch {
                    // ignore
                  }
                }}
                aria-label="Large card view"
                title="Large card view"
                className={`rounded-lg p-1.5 transition ${
                  mobileView === 'list' ? 'bg-plum-800 text-honey-300 shadow-sm' : 'text-slate-500'
                }`}
              >
                <List className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileView('grid')
                  try {
                    localStorage.setItem('pb_catalog_mobile_view', 'grid')
                  } catch {
                    // ignore
                  }
                }}
                aria-label="Grid view"
                title="Grid view"
                className={`rounded-lg p-1.5 transition ${
                  mobileView === 'grid' ? 'bg-plum-800 text-honey-300 shadow-sm' : 'text-slate-500'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {(categories.length > 1 || canEditCategories) && (
          <div className="no-scrollbar mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {categories.map((cat) => (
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
            {canEditCategories && (
              <button
                type="button"
                onClick={() => setCategoryModalOpen(true)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-plum-300 bg-plum-50/70 px-3 py-1.5 text-xs font-bold text-plum-800 transition hover:bg-plum-100"
              >
                <SlidersHorizontal className="h-3 w-3" />
                Categories
              </button>
            )}
          </div>
        )}
      </Card>

      {/* Visual Catalog Grid */}
      {items.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag className="h-7 w-7" />}
          title="Your stall catalog is empty"
          description="Add your first item with a photo, price, and starting quantity so stall keepers can look up prices and record sales."
          action={
            <Link to="/app/inventory">
              <Button>
                <PackagePlus className="h-4 w-4" />
                Add First Item
              </Button>
            </Link>
          }
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={<Search className="h-7 w-7" />}
          title="No matching items"
          description="Try clearing your search or category filter."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch('')
                setSelectedCategory('All')
                setStockFilter('all')
              }}
            >
              Reset Filters
            </Button>
          }
        />
      ) : (
        <div
          className={
            mobileView === 'list'
              ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
              : 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4'
          }
        >
          {filteredItems.map((item) => {
            const qtyInCart = cartQuantities[item.id] ?? 0
            const stockStatus = getStockStatus(item)
            const outOfStock = item.quantity <= 0
            const isMobileList = mobileView === 'list'

            return (
              <div
                key={item.id}
                className={`group flex overflow-hidden rounded-2xl border bg-white shadow-sm transition ${
                  isMobileList ? 'flex-row sm:flex-col' : 'flex-col'
                } ${
                  qtyInCart > 0
                    ? 'border-plum-800 ring-2 ring-honey-400/60'
                    : 'border-plum-200 hover:border-plum-400'
                } ${outOfStock ? 'opacity-75' : ''}`}
              >
                {/* Product Photo Area */}
                <div
                  className={`relative shrink-0 overflow-hidden bg-plum-50 ${
                    isMobileList
                      ? 'h-32 w-32 sm:aspect-square sm:h-auto sm:w-full'
                      : 'aspect-square w-full'
                  }`}
                >
                  <button
                    type="button"
                    disabled={outOfStock}
                    onClick={() => setItemQty(item, qtyInCart + 1)}
                    className="h-full w-full text-left focus:outline-none disabled:cursor-not-allowed"
                    aria-label={`Add ${item.name} to sale`}
                  >
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-plum-300">
                        <ImageOff className="h-8 w-8" />
                        <span className="text-[11px] font-semibold">No Photo</span>
                      </div>
                    )}
                  </button>

                  {/* Stock Badge */}
                  <div className="pointer-events-none absolute left-2 top-2">
                    {stockStatus === 'out' && <Badge tone="red">Sold out</Badge>}
                    {stockStatus === 'low' && <Badge tone="amber">Low: {item.quantity}</Badge>}
                    {stockStatus === 'ok' && <Badge tone="green">{item.quantity} left</Badge>}
                  </div>

                  {/* Quick Zoom / Price Lookup Button */}
                  <button
                    type="button"
                    onClick={() => {
                      setInspectItem(item)
                      setInspectQty(Math.max(1, qtyInCart || 1))
                    }}
                    title="View large photo & price"
                    className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-white/95 text-slate-800 shadow-sm backdrop-blur transition hover:bg-white hover:text-plum-950"
                  >
                    <Eye className="h-4 w-4" />
                  </button>

                  {/* In-Cart Count Badge */}
                  {qtyInCart > 0 && (
                    <div className="pointer-events-none absolute bottom-2 right-2 rounded-full bg-plum-900 px-2.5 py-0.5 text-xs font-extrabold text-honey-300 shadow">
                      ×{qtyInCart}
                    </div>
                  )}
                </div>

                {/* Item Name, Big Price & Stepper */}
                <div className="flex min-w-0 flex-1 flex-col justify-between p-3.5 sm:p-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wide text-honey-700">
                      {item.category}
                    </div>
                    <h3
                      className={`mt-0.5 line-clamp-2 font-extrabold leading-snug text-slate-900 ${
                        isMobileList ? 'text-base sm:text-sm' : 'text-sm'
                      }`}
                    >
                      {item.name}
                    </h3>
                  </div>

                  <div className={`mt-2 space-y-2 ${isMobileList ? 'flex items-end justify-between gap-2 space-y-0 sm:block sm:space-y-2' : ''}`}>
                    <div
                      className={`font-black tracking-tight text-plum-950 ${
                        isMobileList ? 'text-xl sm:text-lg' : 'text-lg'
                      }`}
                    >
                      {formatMoney(item.pricePaise, currency)}
                    </div>

                    {outOfStock ? (
                      <div className="rounded-xl bg-slate-100 px-3 py-2 text-center text-xs font-semibold text-slate-500 sm:py-1.5">
                        Out of Stock
                      </div>
                    ) : qtyInCart === 0 ? (
                      <Button
                        size={isMobileList ? 'md' : 'sm'}
                        className={isMobileList ? 'shrink-0 px-4 py-2 sm:w-full sm:py-1.5 sm:text-xs' : 'w-full'}
                        onClick={() => setItemQty(item, 1)}
                      >
                        <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        Add
                      </Button>
                    ) : (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-plum-300 bg-plum-50 p-1">
                        <button
                          type="button"
                          onClick={() => setItemQty(item, qtyInCart - 1)}
                          aria-label={`Decrease ${item.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-plum-900 shadow-sm hover:bg-plum-100 sm:h-7 sm:w-7"
                        >
                          <Minus className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                        <span className="min-w-[1.5rem] text-center text-base font-extrabold text-plum-950 sm:text-sm">
                          {qtyInCart}
                        </span>
                        <button
                          type="button"
                          disabled={qtyInCart >= item.quantity}
                          onClick={() => setItemQty(item, qtyInCart + 1)}
                          aria-label={`Increase ${item.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-plum-900 text-honey-300 shadow-sm hover:bg-plum-800 disabled:opacity-40 sm:h-7 sm:w-7"
                        >
                          <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Floating Sale Cart Bar */}
      {cartEntries.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.35rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-2xl px-3 sm:px-4 lg:bottom-5">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-plum-700 bg-plum-900 p-3 text-white shadow-2xl">
            <div className="min-w-0 pl-1">
              <div className="text-xs font-medium text-plum-200">
                {cartSummary.totalItems} item{cartSummary.totalItems === 1 ? '' : 's'} selected
              </div>
              <div className="text-lg font-extrabold tracking-tight">
                {formatMoney(cartSummary.totalPaise, currency)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCartQuantities({})
                  setDiscountInput('')
                }}
                className="rounded-xl px-3 py-2 text-xs font-semibold text-plum-200 hover:bg-white/10 hover:text-white"
              >
                Clear
              </button>
              <Button variant="secondary" size="md" onClick={() => setCheckoutOpen(true)}>
                Complete Sale
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Large Photo & Price Lookup Modal */}
      <Modal
        open={Boolean(inspectItem)}
        onClose={() => setInspectItem(null)}
        title={inspectItem?.name ?? ''}
        subtitle={inspectItem?.category}
      >
        {inspectItem && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-2xl bg-plum-50">
              {inspectItem.imageUrl ? (
                <img
                  src={inspectItem.imageUrl}
                  alt={inspectItem.name}
                  className="max-h-72 w-full object-contain"
                />
              ) : (
                <div className="flex h-48 flex-col items-center justify-center text-plum-300">
                  <ImageOff className="h-10 w-10" />
                  <span className="mt-1 text-xs font-semibold">No photo uploaded</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between rounded-2xl bg-plum-50 p-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Selling Price
                </div>
                <div className="text-2xl font-extrabold text-plum-950">
                  {formatMoney(inspectItem.pricePaise, currency)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  In Stock
                </div>
                <div className="text-lg font-bold text-slate-900">{inspectItem.quantity} pcs</div>
              </div>
            </div>

            {inspectItem.notes && (
              <p className="rounded-xl border border-plum-100 bg-white px-3.5 py-2.5 text-sm text-slate-600">
                {inspectItem.notes}
              </p>
            )}

            {inspectItem.quantity > 0 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 rounded-xl border border-plum-200 bg-white p-1">
                  <button
                    type="button"
                    onClick={() => setInspectQty((q) => Math.max(1, q - 1))}
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-plum-50 text-plum-800"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={inspectItem.quantity}
                    value={inspectQty}
                    onChange={(e) =>
                      setInspectQty(Math.max(1, clampCartQuantity(Number(e.target.value), inspectItem.quantity)))
                    }
                    className="w-12 text-center text-base font-bold text-slate-900 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setInspectQty((q) => Math.min(inspectItem.quantity, q + 1))}
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-plum-50 text-plum-800"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                <Button
                  className="flex-1"
                  size="lg"
                  onClick={() => {
                    setItemQty(inspectItem, inspectQty)
                    setInspectItem(null)
                    setCheckoutOpen(true)
                  }}
                >
                  Set {inspectQty} in Sale · {formatMoney(inspectItem.pricePaise * inspectQty, currency)}
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Checkout / Confirm Sale Modal */}
      <Modal
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        title="Confirm Stall Sale"
        subtitle={activeStore?.name}
      >
        <div className="space-y-4">
          <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {cartEntries.map(({ item, quantity }) => (
              <div
                key={item.id}
                className="flex flex-col gap-2.5 rounded-xl border border-plum-100 bg-plum-50/40 p-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="h-11 w-11 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-plum-100 text-plum-500">
                      <ShoppingBag className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-slate-900">{item.name}</div>
                    <div className="text-xs text-slate-500">
                      {formatMoney(item.pricePaise, currency)} each · {item.quantity} in stock
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pl-[3.375rem] sm:shrink-0 sm:justify-end sm:pl-0">
                  <div className="flex items-center rounded-lg border border-plum-200 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => setItemQty(item, quantity - 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-plum-50 sm:h-7 sm:w-7"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={item.quantity}
                      value={quantity}
                      onChange={(e) => setItemQty(item, Number(e.target.value))}
                      className="w-10 text-center text-sm font-bold outline-none"
                    />
                    <button
                      type="button"
                      disabled={quantity >= item.quantity}
                      onClick={() => setItemQty(item, quantity + 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-plum-50 disabled:opacity-40 sm:h-7 sm:w-7"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="min-w-[4rem] text-right text-sm font-bold text-slate-900">
                      {formatMoney(item.pricePaise * quantity, currency)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setItemQty(item, 0)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label={`Remove ${item.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Payment Method: Cash or UPI only */}
          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-slate-500">
              Payment Method
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPaymentMethod('Cash')}
                className={`flex items-center justify-center gap-2 rounded-2xl border-2 py-3 text-sm font-bold transition ${
                  paymentMethod === 'Cash'
                    ? 'border-plum-700 bg-plum-50 text-plum-900 shadow-sm'
                    : 'border-plum-100 bg-white text-slate-600 hover:border-plum-200'
                }`}
              >
                <Banknote className="h-5 w-5 text-emerald-600" />
                Cash
              </button>
              <button
                type="button"
                onClick={() => {
                  setPaymentMethod('UPI')
                  setCashReceivedInput('')
                }}
                className={`flex items-center justify-center gap-2 rounded-2xl border-2 py-3 text-sm font-bold transition ${
                  paymentMethod === 'UPI'
                    ? 'border-plum-700 bg-plum-50 text-plum-900 shadow-sm'
                    : 'border-plum-100 bg-white text-slate-600 hover:border-plum-200'
                }`}
              >
                <Smartphone className="h-5 w-5 text-plum-600" />
                UPI
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="checkout-discount-input"
                className="mb-1 block text-xs font-semibold text-slate-600"
              >
                Bargain Discount ({currency}, optional)
              </label>
              <div className="relative">
                <input
                  id="checkout-discount-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(sanitizeDecimalInput(e.target.value))}
                  onFocus={(e) => e.currentTarget.select()}
                  placeholder="0"
                  className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2 pr-9 text-base font-semibold outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
                />
                {discountInput && (
                  <button
                    type="button"
                    onClick={() => setDiscountInput('')}
                    aria-label="Clear discount"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-plum-50 hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {cartSummary.totalPaise >= 1000 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[10, 20, 50]
                    .filter((amt) => amt * 100 <= cartSummary.totalPaise)
                    .map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setDiscountInput(String(amt))}
                        className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold transition ${
                          discountInput === String(amt)
                            ? 'border-plum-700 bg-plum-100 text-plum-900'
                            : 'border-plum-200 bg-plum-50/70 text-slate-700 hover:bg-plum-100'
                        }`}
                      >
                        −{currency}{amt}
                      </button>
                    ))}
                </div>
              )}
            </div>
            <div>
              <label
                htmlFor="checkout-sale-note"
                className="mb-1 block text-xs font-semibold text-slate-600"
              >
                Sale Note (optional)
              </label>
              <input
                id="checkout-sale-note"
                type="text"
                value={saleNote}
                onChange={(e) => setSaleNote(e.target.value)}
                placeholder="e.g. Paid by GPay / bundle deal"
                className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2 text-base outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-2xl border-2 border-honey-400 bg-plum-950 px-4 py-3 text-white">
            <div>
              <span className="text-sm font-medium text-plum-200">
                Total ({cartSummary.totalItems} item{cartSummary.totalItems === 1 ? '' : 's'})
              </span>
              {checkoutDiscountPaise > 0 && !checkoutDiscountInvalid && (
                <div className="text-[11px] text-plum-300">
                  Subtotal {formatMoney(cartSummary.totalPaise, currency)} − Discount{' '}
                  {formatMoney(checkoutDiscountPaise, currency)}
                </div>
              )}
            </div>
            <span className="text-2xl font-extrabold">
              {formatMoney(checkoutFinalPaise, currency)}
            </span>
          </div>

          {paymentMethod === 'Cash' && checkoutFinalPaise > 0 && !checkoutDiscountInvalid && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="checkout-cash-received"
                  className="text-xs font-bold text-emerald-950"
                >
                  Quick Cash Change Calculator ({currency})
                </label>
                <span className="text-[11px] font-semibold text-emerald-800">
                  Bill: {formatMoney(checkoutFinalPaise, currency)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[130px] flex-1">
                  <input
                    id="checkout-cash-received"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={cashReceivedInput}
                    onChange={(e) => setCashReceivedInput(sanitizeDecimalInput(e.target.value))}
                    onFocus={(e) => e.currentTarget.select()}
                    placeholder="Cash given (optional)"
                    className="w-full rounded-xl border border-emerald-300 bg-white px-3 py-2 pr-8 text-base font-bold text-slate-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-200 sm:text-sm"
                  />
                  {cashReceivedInput && (
                    <button
                      type="button"
                      onClick={() => setCashReceivedInput('')}
                      aria-label="Clear cash received"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-emerald-50 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const val = checkoutFinalPaise / 100
                      setCashReceivedInput(Number.isInteger(val) ? String(val) : val.toFixed(2))
                    }}
                    className={`rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                      cashReceivedPaise === checkoutFinalPaise
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100'
                    }`}
                  >
                    Exact
                  </button>
                  {cashNoteSuggestionsPaise.map((amtPaise) => (
                    <button
                      key={amtPaise}
                      type="button"
                      onClick={() => {
                        const val = amtPaise / 100
                        setCashReceivedInput(Number.isInteger(val) ? String(val) : val.toFixed(2))
                      }}
                      className={`rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                        cashReceivedPaise === amtPaise
                          ? 'border-emerald-700 bg-emerald-700 text-white'
                          : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100'
                      }`}
                    >
                      {formatMoney(amtPaise, currency)}
                    </button>
                  ))}
                </div>
              </div>

              {cashChangeStatus && (
                <div
                  className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold ${
                    cashChangeStatus.shortPaise > 0
                      ? 'border border-amber-200 bg-amber-50 text-amber-900'
                      : 'border border-emerald-300 bg-white text-emerald-900'
                  }`}
                >
                  {cashChangeStatus.shortPaise > 0 ? (
                    <>
                      <span>Balance Short from Customer</span>
                      <span className="text-sm font-extrabold text-amber-800">
                        −{formatMoney(cashChangeStatus.shortPaise, currency)}
                      </span>
                    </>
                  ) : cashChangeStatus.isExact ? (
                    <>
                      <span>Exact Cash Received</span>
                      <span className="text-sm font-extrabold text-emerald-700">
                        {formatMoney(0, currency)} change
                      </span>
                    </>
                  ) : (
                    <>
                      <span>Return Change to Customer</span>
                      <span className="text-base font-extrabold text-emerald-700">
                        {formatMoney(cashChangeStatus.changePaise, currency)}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {checkoutDiscountInvalid && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">
              Discount cannot exceed the subtotal ({formatMoney(cartSummary.totalPaise, currency)}).
            </div>
          )}

          {checkoutError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {checkoutError}
            </div>
          )}

          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => setCheckoutOpen(false)}
              disabled={saleMutation.isPending}
            >
              Back
            </Button>
            <Button
              variant="secondary"
              className="flex-[2]"
              size="lg"
              loading={saleMutation.isPending}
              disabled={cartEntries.length === 0 || cartSummary.hasInvalidQty || checkoutDiscountInvalid}
              onClick={() => saleMutation.mutate()}
            >
              Record {paymentMethod} Sale
            </Button>
          </div>
        </div>
      </Modal>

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
        }}
        onCategoryDeleted={(oldName) => {
          if (selectedCategory.toLowerCase() === oldName.toLowerCase()) {
            setSelectedCategory('All')
          }
        }}
      />
    </div>
  )
}
