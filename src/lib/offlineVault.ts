import type {
  CatalogItem,
  PendingOfflineAction,
  SaleRecord,
  StockMovement,
  Store,
  StoreCashClosing,
  StoreCashMovement,
  StoreCategory,
  StoreCostSettlement,
  StoreExpense,
  StoreExpenseType
} from '../types/api'

const AUTH_SNAPSHOT_KEY = 'pb_auth_snapshot_v1'
const STORE_CACHE_PREFIX = 'pb_store_cache_v1_'
const OFFLINE_QUEUE_PREFIX = 'pb_offline_queue_v1_'
export const OFFLINE_IMAGE_CACHE_NAME = 'pb-catalog-images-v1'
export const OFFLINE_QUEUE_EVENT = 'pb-offline-queue-changed'

export interface OfflineAuthSnapshot {
  userId: string
  email: string | null
  fullName: string
  stores: Store[]
  updatedAt: string
}

export interface CachedStoreSnapshot {
  items: CatalogItem[]
  categories: StoreCategory[]
  sales: SaleRecord[]
  movements: StockMovement[]
  expenses: StoreExpense[]
  expenseTypes: StoreExpenseType[]
  settlements: StoreCostSettlement[]
  cashClosings: StoreCashClosing[]
  cashMovements: StoreCashMovement[]
  updatedAt: string
}

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage quota errors
  }
}

function emitQueueChanged(storeId: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT, { detail: { storeId } }))
  }
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true
  }
  const msg = (
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err ?? '')
  ).toLowerCase()

  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('fetch')
  )
}

export function readOfflineAuthSnapshot(): OfflineAuthSnapshot | null {
  return safeReadJson<OfflineAuthSnapshot>(AUTH_SNAPSHOT_KEY)
}

export function writeOfflineAuthSnapshot(snapshot: OfflineAuthSnapshot): void {
  safeWriteJson(AUTH_SNAPSHOT_KEY, snapshot)
}

export function clearOfflineAuthSnapshot(): void {
  try {
    localStorage.removeItem(AUTH_SNAPSHOT_KEY)
  } catch {
    // ignore
  }
}

export function readStoreCache(storeId: string): CachedStoreSnapshot {
  const cached = safeReadJson<Partial<CachedStoreSnapshot>>(`${STORE_CACHE_PREFIX}${storeId}`)
  return {
    items: Array.isArray(cached?.items) ? cached.items : [],
    categories: Array.isArray(cached?.categories) ? cached.categories : [],
    sales: Array.isArray(cached?.sales) ? cached.sales : [],
    movements: Array.isArray(cached?.movements) ? cached.movements : [],
    expenses: Array.isArray(cached?.expenses) ? cached.expenses : [],
    expenseTypes: Array.isArray(cached?.expenseTypes) ? cached.expenseTypes : [],
    settlements: Array.isArray(cached?.settlements) ? cached.settlements : [],
    cashClosings: Array.isArray(cached?.cashClosings) ? cached.cashClosings : [],
    cashMovements: Array.isArray(cached?.cashMovements) ? cached.cashMovements : [],
    updatedAt: cached?.updatedAt ?? ''
  }
}

export function updateStoreCache(
  storeId: string,
  patch: Partial<Omit<CachedStoreSnapshot, 'updatedAt'>>
): void {
  if (!storeId) return
  const current = readStoreCache(storeId)
  safeWriteJson(`${STORE_CACHE_PREFIX}${storeId}`, {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString()
  })
}

export function readOfflineQueue(storeId: string): PendingOfflineAction[] {
  if (!storeId) return []
  const queue = safeReadJson<PendingOfflineAction[]>(`${OFFLINE_QUEUE_PREFIX}${storeId}`)
  return Array.isArray(queue) ? queue : []
}

export function writeOfflineQueue(storeId: string, queue: PendingOfflineAction[]): void {
  if (!storeId) return
  safeWriteJson(`${OFFLINE_QUEUE_PREFIX}${storeId}`, queue)
  emitQueueChanged(storeId)
}

export function enqueueOfflineAction(action: PendingOfflineAction): PendingOfflineAction[] {
  const queue = readOfflineQueue(action.storeId)
  const next = [...queue, action]
  writeOfflineQueue(action.storeId, next)
  return next
}

export function removeOfflineAction(storeId: string, actionId: string): PendingOfflineAction[] {
  const next = readOfflineQueue(storeId).filter((item) => item.id !== actionId)
  writeOfflineQueue(storeId, next)
  return next
}

export function updatePendingOfflineSale(
  storeId: string,
  actionId: string,
  patch: {
    paymentMethod: 'Cash' | 'UPI'
    discountPaise: number
    note: string | null
    lines?: {
      itemId: string
      itemName: string
      unitPricePaise: number
      unitCostPaise?: number | null
      quantity: number
    }[]
  }
): PendingOfflineAction[] {
  const next = readOfflineQueue(storeId).map((item) => {
    if (item.id !== actionId || item.type !== 'sale') return item
    const nextLines = patch.lines ?? item.lines
    const subtotalPaise = nextLines.reduce((acc, line) => acc + line.unitPricePaise * line.quantity, 0)
    const discountPaise = Math.max(0, Math.min(patch.discountPaise, subtotalPaise))
    const totalPaise = subtotalPaise - discountPaise
    const totalItems = nextLines.reduce((acc, line) => acc + line.quantity, 0)
    let hasCost = false
    let totalCostPaise = 0
    for (const line of nextLines) {
      if (line.unitCostPaise !== null && line.unitCostPaise !== undefined) {
        hasCost = true
        totalCostPaise += line.unitCostPaise * line.quantity
      }
    }
    return {
      ...item,
      paymentMethod: patch.paymentMethod,
      lines: nextLines,
      subtotalPaise,
      discountPaise,
      totalPaise,
      totalCostPaise: hasCost ? totalCostPaise : null,
      totalItems,
      note: patch.note
    }
  })
  writeOfflineQueue(storeId, next)
  return next
}

export function setOfflineActionError(
  storeId: string,
  actionId: string,
  errorMessage: string | null
): PendingOfflineAction[] {
  const next = readOfflineQueue(storeId).map((item) =>
    item.id === actionId ? { ...item, syncError: errorMessage } : item
  )
  writeOfflineQueue(storeId, next)
  return next
}

export function applyPendingQueueToItems(
  baseItems: CatalogItem[],
  queue: PendingOfflineAction[]
): CatalogItem[] {
  if (queue.length === 0) return baseItems

  const deltaByItem = new Map<string, number>()
  for (const action of queue) {
    if (action.type === 'sale') {
      for (const line of action.lines) {
        deltaByItem.set(line.itemId, (deltaByItem.get(line.itemId) ?? 0) - line.quantity)
      }
    } else if (action.type === 'restock') {
      deltaByItem.set(action.itemId, (deltaByItem.get(action.itemId) ?? 0) + action.delta)
    }
  }

  return baseItems.map((item) => {
    const delta = deltaByItem.get(item.id)
    if (!delta) return item
    return {
      ...item,
      quantity: Math.max(0, item.quantity + delta)
    }
  })
}

export function buildPendingSaleRecords(
  queue: PendingOfflineAction[],
  includeCost = true
): SaleRecord[] {
  return queue
    .filter((a): a is Extract<PendingOfflineAction, { type: 'sale' }> => a.type === 'sale')
    .slice()
    .reverse()
    .map((action) => ({
      id: `offline-${action.id}`,
      storeId: action.storeId,
      soldByName: action.soldByName,
      paymentMethod: action.paymentMethod,
      subtotalPaise: action.subtotalPaise ?? action.totalPaise + (action.discountPaise ?? 0),
      discountPaise: action.discountPaise ?? 0,
      totalPaise: action.totalPaise,
      totalCostPaise: includeCost ? (action.totalCostPaise ?? null) : null,
      totalItems: action.totalItems,
      note: action.note,
      status: 'Completed',
      voidedAt: null,
      createdAt: action.createdAt,
      isPendingSync: true,
      syncError: action.syncError,
      items: action.lines.map((line, index) => ({
        id: `offline-line-${action.id}-${index}`,
        saleId: `offline-${action.id}`,
        itemId: line.itemId,
        itemNameSnapshot: line.itemName,
        unitPricePaise: line.unitPricePaise,
        unitCostPaise: includeCost ? (line.unitCostPaise ?? null) : null,
        quantity: line.quantity,
        lineTotalPaise: line.unitPricePaise * line.quantity,
        lineCostPaise:
          includeCost && line.unitCostPaise !== null && line.unitCostPaise !== undefined
            ? line.unitCostPaise * line.quantity
            : null
      }))
    }))
}

export function buildPendingMovementRecords(
  baseItems: CatalogItem[],
  queue: PendingOfflineAction[]
): StockMovement[] {
  const balances = new Map<string, number>(baseItems.map((i) => [i.id, i.quantity]))
  const pending: StockMovement[] = []

  for (const action of queue) {
    if (action.type === 'sale') {
      for (let i = 0; i < action.lines.length; i++) {
        const line = action.lines[i]
        const nextQty = Math.max(0, (balances.get(line.itemId) ?? 0) - line.quantity)
        balances.set(line.itemId, nextQty)
        pending.push({
          id: `offline-mv-${action.id}-${i}`,
          storeId: action.storeId,
          itemId: line.itemId,
          itemNameSnapshot: line.itemName,
          actorName: action.soldByName,
          delta: -line.quantity,
          balanceAfter: nextQty,
          reason: 'Sale',
          referenceSaleId: `offline-${action.id}`,
          createdAt: action.createdAt,
          isPendingSync: true
        })
      }
    } else if (action.type === 'restock') {
      const nextQty = Math.max(0, (balances.get(action.itemId) ?? 0) + action.delta)
      balances.set(action.itemId, nextQty)
      pending.push({
        id: `offline-mv-${action.id}`,
        storeId: action.storeId,
        itemId: action.itemId,
        itemNameSnapshot: action.itemName,
        actorName: action.actorName,
        delta: action.delta,
        balanceAfter: nextQty,
        reason: action.reason,
        referenceSaleId: null,
        createdAt: action.createdAt,
        isPendingSync: true
      })
    }
  }

  return pending.reverse()
}

export async function cacheCatalogImages(urls: (string | null)[]): Promise<number> {
  if (typeof window === 'undefined' || !('caches' in window)) return 0
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0

  const validUrls = Array.from(
    new Set(urls.filter((u): u is string => Boolean(u && (u.startsWith('http://') || u.startsWith('https://')))))
  )
  if (validUrls.length === 0) return 0

  try {
    const cache = await caches.open(OFFLINE_IMAGE_CACHE_NAME)
    let cachedCount = 0
    await Promise.all(
      validUrls.map(async (url) => {
        const existing = await cache.match(url)
        if (existing) {
          cachedCount += 1
          return
        }
        try {
          const response = await fetch(url, { mode: 'cors' })
          if (response.ok) {
            await cache.put(url, response)
            cachedCount += 1
          }
        } catch {
          // ignore individual image cache errors while offline
        }
      })
    )
    return cachedCount
  } catch {
    return 0
  }
}
