import {
  STORAGE_BUCKET,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  getPublicCatalogImageUrl,
  supabase
} from './supabase'
import { compressCatalogImage } from './imageCompression'
import {
  applyPendingQueueToItems,
  buildPendingMovementRecords,
  buildPendingSaleRecords,
  cacheCatalogImages,
  enqueueOfflineAction,
  isLikelyNetworkError,
  readOfflineAuthSnapshot,
  readOfflineQueue,
  readStoreCache,
  removeOfflineAction,
  setOfflineActionError,
  updatePendingOfflineSale,
  updateStoreCache
} from './offlineVault'
import { normalizeCategoryName, normalizeExpenseTypeName } from './validation'
import type {
  CashMovementType,
  CatalogItem,
  LedgerPaymentMethod,
  PaymentMethod,
  SaleRecord,
  StockLossType,
  StockMovement,
  Store,
  StoreCashClosing,
  StoreCashMovement,
  StoreCategory,
  StoreCostSettlement,
  StoreExpense,
  StoreExpenseType,
  StoreMember,
  StoreRole
} from '../types/api'

interface RawStoreMemberRow {
  role: StoreRole
  is_active: boolean
  stores: {
    id: string
    name: string
    slug: string
    location: string | null
    currency_symbol: string
    join_code: string
    allow_keeper_catalog_edit: boolean
    created_at: string
  } | null
}

function mapItem(row: Record<string, unknown>, includeCost = true): CatalogItem {
  const imagePath = (row.image_path as string | null) ?? null
  return {
    id: String(row.id),
    storeId: String(row.store_id),
    name: String(row.name),
    category: String(row.category ?? 'General'),
    pricePaise: Number(row.price_paise ?? 0),
    costPaise:
      includeCost && row.cost_paise !== null && row.cost_paise !== undefined
        ? Number(row.cost_paise)
        : null,
    quantity: Number(row.quantity ?? 0),
    lowStockThreshold: Number(row.low_stock_threshold ?? 5),
    imagePath,
    imageUrl: getPublicCatalogImageUrl(imagePath),
    imageSizeBytes: Number(row.image_size_bytes ?? 0),
    notes: (row.notes as string | null) ?? null,
    isActive: Boolean(row.is_active ?? true),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  }
}

export async function syncProfile(fullName?: string): Promise<void> {
  const { error } = await supabase.rpc('sync_my_profile', {
    p_full_name: fullName?.trim() || null
  })
  if (error) throw error
}

export async function fetchMyStores(userId: string): Promise<Store[]> {
  const { data, error } = await supabase
    .from('store_members')
    .select(
      'role, is_active, stores (id, name, slug, location, currency_symbol, join_code, allow_keeper_catalog_edit, created_at)'
    )
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('created_at', { ascending: true })

  if (error) throw error

  const rows = (data ?? []) as unknown as RawStoreMemberRow[]
  return rows
    .filter((row) => row.stores !== null)
    .map((row) => ({
      id: row.stores!.id,
      name: row.stores!.name,
      slug: row.stores!.slug,
      location: row.stores!.location,
      currencySymbol: row.stores!.currency_symbol || '₹',
      joinCode: row.stores!.join_code,
      allowKeeperCatalogEdit: row.stores!.allow_keeper_catalog_edit,
      role: row.role,
      createdAt: row.stores!.created_at
    }))
}

export async function createOfflineStore(input: {
  name: string
  location?: string
  currencySymbol?: string
  allowKeeperCatalogEdit?: boolean
  fullName?: string
}): Promise<string> {
  const { data, error } = await supabase.rpc('create_offline_store', {
    p_store_name: input.name,
    p_location: input.location?.trim() || null,
    p_currency_symbol: input.currencySymbol?.trim() || '₹',
    p_allow_keeper_catalog_edit: Boolean(input.allowKeeperCatalogEdit),
    p_full_name: input.fullName?.trim() || null
  })
  if (error) throw error
  return String(data)
}

export async function joinStoreWithCode(joinCode: string, fullName?: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_store_with_code', {
    p_join_code: joinCode,
    p_full_name: fullName?.trim() || null
  })
  if (error) throw error
  return String(data)
}

export async function updateStoreSettings(
  storeId: string,
  updates: {
    name: string
    location: string | null
    currencySymbol: string
    allowKeeperCatalogEdit: boolean
  }
): Promise<void> {
  const { error } = await supabase
    .from('stores')
    .update({
      name: updates.name.trim(),
      location: updates.location?.trim() || null,
      currency_symbol: updates.currencySymbol.trim() || '₹',
      allow_keeper_catalog_edit: updates.allowKeeperCatalogEdit,
      updated_at: new Date().toISOString()
    })
    .eq('id', storeId)

  if (error) throw error
}

export async function regenerateStoreJoinCode(storeId: string): Promise<string> {
  const { data, error } = await supabase.rpc('regenerate_store_join_code', {
    p_store_id: storeId
  })
  if (error) throw error
  return String(data)
}

export async function fetchStoreMembers(storeId: string): Promise<StoreMember[]> {
  const { data: members, error } = await supabase
    .from('store_members')
    .select('id, store_id, user_id, role, is_active, created_at')
    .eq('store_id', storeId)
    .order('created_at', { ascending: true })

  if (error) throw error

  const userIds = (members ?? []).map((m) => String(m.user_id))
  const profileMap = new Map<string, { fullName: string; email: string | null }>()

  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name, email')
      .in('id', userIds)

    for (const p of profiles ?? []) {
      profileMap.set(String(p.id), {
        fullName: String(p.full_name || 'Keeper'),
        email: (p.email as string | null) ?? null
      })
    }
  }

  return (members ?? []).map((m) => {
    const profile = profileMap.get(String(m.user_id))
    return {
      id: String(m.id),
      storeId: String(m.store_id),
      userId: String(m.user_id),
      fullName: profile?.fullName ?? 'Stall Keeper',
      email: profile?.email ?? null,
      role: m.role as StoreRole,
      isActive: Boolean(m.is_active),
      createdAt: String(m.created_at)
    }
  })
}

export async function updateStoreMember(
  memberId: string,
  updates: { role?: StoreRole; isActive?: boolean }
): Promise<void> {
  const payload: Record<string, unknown> = {}
  if (updates.role !== undefined) payload.role = updates.role
  if (updates.isActive !== undefined) payload.is_active = updates.isActive

  const { error } = await supabase
    .from('store_members')
    .update(payload)
    .eq('id', memberId)

  if (error) throw error
}

export async function updateMyPassword(newPassword: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You must be online to change your password.')
  }
  if (newPassword.length < 6) {
    throw new Error('Password must be at least 6 characters.')
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) throw error
}

export async function updateMemberPassword(input: {
  storeId: string
  targetUserId: string
  newPassword: string
}): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You must be online to update a team member password.')
  }
  if (input.newPassword.length < 6) {
    throw new Error('Password must be at least 6 characters.')
  }

  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  if (!token) {
    throw new Error('Please sign in again before changing a member password.')
  }

  const url = `${SUPABASE_URL}/functions/v1/update-member-password`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      storeId: input.storeId,
      targetUserId: input.targetUserId,
      newPassword: input.newPassword
    })
  })

  const body = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) {
    throw new Error(
      body.error ||
        'Could not update member password. Ensure the update-member-password Edge Function is deployed.'
    )
  }
}

export async function removeStoreMember(memberId: string): Promise<void> {
  const { error } = await supabase
    .from('store_members')
    .delete()
    .eq('id', memberId)

  if (error) throw error
}

export async function fetchStoreCategories(storeId: string): Promise<StoreCategory[]> {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return readStoreCache(storeId).categories
    }

    const { data, error } = await supabase
      .from('store_categories')
      .select('id, store_id, name, sort_order, created_at')
      .eq('store_id', storeId)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })

    if (error) throw error
    const categories = (data ?? []).map((row) => ({
      id: String(row.id),
      storeId: String(row.store_id),
      name: String(row.name),
      sortOrder: Number(row.sort_order ?? 0),
      createdAt: String(row.created_at)
    }))
    updateStoreCache(storeId, { categories })
    return categories
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return readStoreCache(storeId).categories
    }
    throw err
  }
}

export async function ensureStoreCategory(storeId: string, name: string): Promise<string> {
  const clean = normalizeCategoryName(name)
  const { data, error } = await supabase.rpc('ensure_store_category', {
    p_store_id: storeId,
    p_name: clean
  })
  if (error) throw error
  return String(data)
}

export async function renameStoreCategory(categoryId: string, newName: string): Promise<void> {
  const clean = normalizeCategoryName(newName)
  const { error } = await supabase.rpc('rename_store_category', {
    p_category_id: categoryId,
    p_new_name: clean
  })
  if (error) throw error
}

export async function reorderStoreCategories(
  orderedIds: string[]
): Promise<void> {
  await Promise.all(
    orderedIds.map(async (id, index) => {
      const { error } = await supabase
        .from('store_categories')
        .update({ sort_order: index })
        .eq('id', id)
      if (error) throw error
    })
  )
}

export async function deleteStoreCategory(input: {
  storeId: string
  categoryId: string
  categoryName: string
  reassignTo?: string
}): Promise<void> {
  if (input.reassignTo !== undefined) {
    const { error: reassignErr } = await supabase.rpc('reassign_category_items', {
      p_store_id: input.storeId,
      p_old_name: input.categoryName,
      p_new_name: normalizeCategoryName(input.reassignTo)
    })
    if (reassignErr) throw reassignErr
  }

  const { error } = await supabase
    .from('store_categories')
    .delete()
    .eq('id', input.categoryId)

  if (error) throw error
}

export async function fetchStoreItems(
  storeId: string,
  includeArchived = false,
  includeCost = false
): Promise<CatalogItem[]> {
  const queue = readOfflineQueue(storeId)
  const sanitizeCached = (cached: CatalogItem[]) =>
    includeCost ? cached : cached.map((item) => ({ ...item, costPaise: null }))

  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const cached = sanitizeCached(readStoreCache(storeId).items)
      const filtered = includeArchived ? cached : cached.filter((i) => i.isActive)
      return applyPendingQueueToItems(filtered, queue)
    }

    const selectColumns = includeCost
      ? 'id, store_id, name, category, price_paise, cost_paise, quantity, low_stock_threshold, image_path, image_size_bytes, notes, is_active, created_at, updated_at'
      : 'id, store_id, name, category, price_paise, quantity, low_stock_threshold, image_path, image_size_bytes, notes, is_active, created_at, updated_at'

    let query = supabase
      .from('items')
      .select(selectColumns)
      .eq('store_id', storeId)
      .order('name', { ascending: true })

    if (!includeArchived) {
      query = query.eq('is_active', true)
    }

    const { data, error } = await query
    if (error) throw error
    const mapped = (data ?? []).map((row) =>
      mapItem(row as unknown as Record<string, unknown>, includeCost)
    )
    if (!includeArchived) {
      updateStoreCache(storeId, { items: mapped })
      void cacheCatalogImages(mapped.map((i) => i.imageUrl))
    } else {
      updateStoreCache(storeId, { items: mapped.filter((i) => i.isActive) })
      void cacheCatalogImages(mapped.map((i) => i.imageUrl))
    }
    return applyPendingQueueToItems(mapped, queue)
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      const cached = sanitizeCached(readStoreCache(storeId).items)
      const filtered = includeArchived ? cached : cached.filter((i) => i.isActive)
      return applyPendingQueueToItems(filtered, queue)
    }
    throw err
  }
}

export async function uploadItemPhoto(
  storeId: string,
  file: File
): Promise<{ path: string; sizeBytes: number }> {
  const compressed = await compressCatalogImage(file)
  const storagePath = `${storeId}/${compressed.fileName}`

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, compressed.blob, {
      contentType: compressed.mimeType,
      upsert: true,
      cacheControl: '31536000'
    })

  if (error) throw error
  return { path: storagePath, sizeBytes: compressed.sizeBytes }
}

async function safeRemoveStorageObject(imagePath: string | null): Promise<void> {
  if (!imagePath) return
  const { count } = await supabase
    .from('items')
    .select('id', { count: 'exact', head: true })
    .eq('image_path', imagePath)

  if ((count ?? 0) === 0) {
    await supabase.storage.from(STORAGE_BUCKET).remove([imagePath])
  }
}

export async function createCatalogItem(input: {
  storeId: string
  userId: string
  name: string
  category: string
  pricePaise: number
  costPaise?: number | null
  canEditCost?: boolean
  quantity: number
  lowStockThreshold: number
  notes?: string
  imageFile?: File | null
}): Promise<CatalogItem> {
  let uploaded: { path: string; sizeBytes: number } | null = null
  if (input.imageFile) {
    uploaded = await uploadItemPhoto(input.storeId, input.imageFile)
  }

  const normalizedCategory = normalizeCategoryName(input.category)
  const insertPayload: Record<string, unknown> = {
    store_id: input.storeId,
    created_by_user_id: input.userId,
    name: input.name.trim(),
    category: normalizedCategory,
    price_paise: input.pricePaise,
    quantity: input.quantity,
    low_stock_threshold: input.lowStockThreshold,
    image_path: uploaded?.path ?? null,
    image_size_bytes: uploaded?.sizeBytes ?? 0,
    notes: input.notes?.trim() || null,
    is_active: true
  }
  if (input.canEditCost) {
    insertPayload.cost_paise = input.costPaise ?? null
  }

  const { data, error } = await supabase
    .from('items')
    .insert(insertPayload)
    .select('*')
    .single()

  if (error) {
    if (uploaded?.path) {
      await supabase.storage.from(STORAGE_BUCKET).remove([uploaded.path])
    }
    throw error
  }

  await ensureStoreCategory(input.storeId, normalizedCategory).catch(() => null)
  return mapItem(data as Record<string, unknown>, Boolean(input.canEditCost))
}

export async function updateCatalogItem(input: {
  item: CatalogItem
  name: string
  category: string
  pricePaise: number
  costPaise?: number | null
  canEditCost?: boolean
  quantity: number
  lowStockThreshold: number
  notes?: string
  isActive?: boolean
  newImageFile?: File | null
  removeImage?: boolean
}): Promise<CatalogItem> {
  const previousPath = input.item.imagePath
  let nextPath = input.removeImage ? null : previousPath
  let nextSizeBytes = input.removeImage ? 0 : input.item.imageSizeBytes

  if (input.newImageFile) {
    const uploaded = await uploadItemPhoto(input.item.storeId, input.newImageFile)
    nextPath = uploaded.path
    nextSizeBytes = uploaded.sizeBytes
  }

  const normalizedCategory = normalizeCategoryName(input.category)
  const updatePayload: Record<string, unknown> = {
    name: input.name.trim(),
    category: normalizedCategory,
    price_paise: input.pricePaise,
    quantity: input.quantity,
    low_stock_threshold: input.lowStockThreshold,
    image_path: nextPath,
    image_size_bytes: nextSizeBytes,
    notes: input.notes?.trim() || null,
    is_active: input.isActive ?? input.item.isActive,
    updated_at: new Date().toISOString()
  }
  if (input.canEditCost) {
    updatePayload.cost_paise = input.costPaise ?? null
  }

  const { data, error } = await supabase
    .from('items')
    .update(updatePayload)
    .eq('id', input.item.id)
    .select('*')
    .single()

  if (error) throw error

  await ensureStoreCategory(input.item.storeId, normalizedCategory).catch(() => null)

  if (previousPath && previousPath !== nextPath) {
    await safeRemoveStorageObject(previousPath)
  }

  return mapItem(data as Record<string, unknown>, Boolean(input.canEditCost))
}

export async function deleteCatalogItem(item: CatalogItem): Promise<void> {
  const { error } = await supabase.from('items').delete().eq('id', item.id)
  if (error) throw error
  if (item.imagePath) {
    await safeRemoveStorageObject(item.imagePath)
  }
}

export async function adjustItemStock(
  itemId: string,
  delta: number,
  reason: 'Restock' | 'ManualAdjust' = 'Restock',
  offlineMeta?: { storeId: string; itemName: string; actorName?: string }
): Promise<number> {
  const queueOfflineRestock = () => {
    if (!offlineMeta?.storeId) {
      throw new Error('Offline restock requires an active store.')
    }
    const effective = applyPendingQueueToItems(
      readStoreCache(offlineMeta.storeId).items,
      readOfflineQueue(offlineMeta.storeId)
    )
    const target = effective.find((i) => i.id === itemId)
    if (!target) {
      throw new Error('Item not found in offline cache.')
    }
    const nextQty = target.quantity + delta
    if (nextQty < 0) {
      throw new Error(`Stock cannot go below 0 (current stock: ${target.quantity})`)
    }
    enqueueOfflineAction({
      id: crypto.randomUUID(),
      type: 'restock',
      storeId: offlineMeta.storeId,
      itemId,
      itemName: offlineMeta.itemName || target.name,
      delta,
      reason,
      actorName: offlineMeta.actorName || readOfflineAuthSnapshot()?.fullName || 'Staff',
      createdAt: new Date().toISOString(),
      syncError: null
    })
    return nextQty
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return queueOfflineRestock()
  }

  try {
    const { data, error } = await supabase.rpc('adjust_item_stock', {
      p_item_id: itemId,
      p_delta: delta,
      p_reason: reason
    })
    if (error) throw error
    return Number(data)
  } catch (err) {
    if (offlineMeta && isLikelyNetworkError(err)) {
      return queueOfflineRestock()
    }
    throw err
  }
}

export async function copyItemsToStore(input: {
  sourceStoreId: string
  targetStoreId: string
  itemIds: string[]
  startingQuantity: number
}): Promise<number> {
  const { data, error } = await supabase.rpc('copy_items_to_store', {
    p_source_store_id: input.sourceStoreId,
    p_target_store_id: input.targetStoreId,
    p_item_ids: input.itemIds,
    p_starting_quantity: input.startingQuantity
  })
  if (error) throw error
  return Number(data)
}

export async function recordSale(input: {
  storeId: string
  paymentMethod: PaymentMethod
  lines: { itemId: string; quantity: number }[]
  note?: string
  soldByName?: string
  discountPaise?: number
}): Promise<{
  saleId: string
  subtotalPaise?: number
  discountPaise?: number
  totalPaise: number
  totalItems: number
  paymentMethod: PaymentMethod
  queuedOffline?: boolean
}> {
  const payload = input.lines.map((line) => ({
    item_id: line.itemId,
    quantity: line.quantity
  }))
  const requestedDiscount = Math.max(0, Math.round(input.discountPaise ?? 0))

  const queueSaleOffline = () => {
    const effective = applyPendingQueueToItems(
      readStoreCache(input.storeId).items,
      readOfflineQueue(input.storeId)
    )
    const itemMap = new Map(effective.map((i) => [i.id, i]))
    const offlineLines: {
      itemId: string
      itemName: string
      unitPricePaise: number
      unitCostPaise: number | null
      quantity: number
    }[] = []
    let subtotalPaise = 0
    let totalCostPaise = 0
    let hasCostData = false
    let totalItems = 0

    for (const line of input.lines) {
      const item = itemMap.get(line.itemId)
      if (!item) {
        throw new Error('One or more items were not found in the cached catalog.')
      }
      if (line.quantity <= 0) {
        throw new Error('Sold quantity must be greater than zero.')
      }
      if (item.quantity < line.quantity) {
        throw new Error(`Insufficient stock for "${item.name}": only ${item.quantity} left.`)
      }
      offlineLines.push({
        itemId: item.id,
        itemName: item.name,
        unitPricePaise: item.pricePaise,
        unitCostPaise: item.costPaise ?? null,
        quantity: line.quantity
      })
      subtotalPaise += item.pricePaise * line.quantity
      if (item.costPaise !== null && item.costPaise !== undefined) {
        hasCostData = true
        totalCostPaise += item.costPaise * line.quantity
      }
      totalItems += line.quantity
    }

    if (requestedDiscount > subtotalPaise) {
      throw new Error('Discount cannot exceed the sale subtotal.')
    }
    const totalPaise = subtotalPaise - requestedDiscount

    const actionId = crypto.randomUUID()
    const actorName = input.soldByName || readOfflineAuthSnapshot()?.fullName || 'Stall Keeper'

    enqueueOfflineAction({
      id: actionId,
      type: 'sale',
      storeId: input.storeId,
      paymentMethod: input.paymentMethod,
      lines: offlineLines,
      note: input.note?.trim() || null,
      soldByName: actorName,
      subtotalPaise,
      discountPaise: requestedDiscount,
      totalPaise,
      totalCostPaise: hasCostData ? totalCostPaise : null,
      totalItems,
      createdAt: new Date().toISOString(),
      syncError: null
    })

    return {
      saleId: `offline-${actionId}`,
      subtotalPaise,
      discountPaise: requestedDiscount,
      totalPaise,
      totalItems,
      paymentMethod: input.paymentMethod,
      queuedOffline: true
    }
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return queueSaleOffline()
  }

  try {
    const rpcArgs: Record<string, unknown> = {
      p_store_id: input.storeId,
      p_payment_method: input.paymentMethod,
      p_items: payload,
      p_note: input.note?.trim() || null,
      p_discount_paise: requestedDiscount
    }
    const { data, error } = await supabase.rpc('record_sale', rpcArgs)
    if (error) throw error
    return data as {
      saleId: string
      subtotalPaise?: number
      discountPaise?: number
      totalPaise: number
      totalItems: number
      paymentMethod: PaymentMethod
    }
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return queueSaleOffline()
    }
    throw err
  }
}

export async function voidSale(saleId: string): Promise<void> {
  const { error } = await supabase.rpc('void_sale', {
    p_sale_id: saleId
  })
  if (error) throw error
}

export interface EditSaleLineInput {
  itemId: string | null
  itemNameSnapshot: string
  unitPricePaise: number
  unitCostPaise?: number | null
  quantity: number
}

export async function updateSale(input: {
  storeId: string
  saleId: string
  paymentMethod: PaymentMethod
  discountPaise: number
  note?: string | null
  editNote?: string | null
  items?: EditSaleLineInput[] | null
  isPendingSync?: boolean
}): Promise<void> {
  const cleanDiscount = Math.max(0, Math.round(input.discountPaise))
  const cleanNote = input.note?.trim() || null

  if (input.isPendingSync || input.saleId.startsWith('offline-')) {
    const actionId = input.saleId.replace(/^offline-/, '')
    updatePendingOfflineSale(input.storeId, actionId, {
      paymentMethod: input.paymentMethod,
      discountPaise: cleanDiscount,
      note: cleanNote,
      lines: input.items
        ? input.items
            .filter((line) => Boolean(line.itemId))
            .map((line) => ({
              itemId: line.itemId!,
              itemName: line.itemNameSnapshot,
              unitPricePaise: line.unitPricePaise,
              unitCostPaise: line.unitCostPaise ?? null,
              quantity: line.quantity
            }))
        : undefined
    })
    return
  }

  const rpcItems = input.items
    ? input.items.map((line) => ({
        item_id: line.itemId,
        item_name_snapshot: line.itemNameSnapshot,
        unit_price_paise: line.unitPricePaise,
        unit_cost_paise: line.unitCostPaise ?? null,
        quantity: line.quantity
      }))
    : null

  const { error } = await supabase.rpc('update_sale', {
    p_sale_id: input.saleId,
    p_payment_method: input.paymentMethod,
    p_discount_paise: cleanDiscount,
    p_note: cleanNote,
    p_items: rpcItems,
    p_edit_note: input.editNote?.trim() || null
  })
  if (error) {
    if (error.code === 'PGRST202' || String(error.message ?? '').includes('update_sale')) {
      throw new Error(
        'Database update required: run supabase/migrations/004_sales_edit_and_discounts.sql in Supabase SQL Editor.'
      )
    }
    throw error
  }
}

export async function fetchStoreSales(
  storeId: string,
  limit = 150,
  includeCost = false
): Promise<SaleRecord[]> {
  const pendingSales = buildPendingSaleRecords(readOfflineQueue(storeId), includeCost)
  const sanitizeCachedSales = (cached: SaleRecord[]) =>
    includeCost
      ? cached
      : cached.map((sale) => ({
          ...sale,
          totalCostPaise: null,
          items: sale.items.map((line) => ({
            ...line,
            unitCostPaise: null,
            lineCostPaise: null
          }))
        }))

  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return [...pendingSales, ...sanitizeCachedSales(readStoreCache(storeId).sales)]
    }

    const salesSelect = includeCost
      ? 'id, store_id, sold_by_name, payment_method, subtotal_paise, discount_paise, total_paise, total_cost_paise, total_items, note, status, voided_at, edited_at, edit_note, created_at, sale_items (id, sale_id, item_id, item_name_snapshot, unit_price_paise, unit_cost_paise, quantity, line_total_paise, line_cost_paise, is_active)'
      : 'id, store_id, sold_by_name, payment_method, subtotal_paise, discount_paise, total_paise, total_items, note, status, voided_at, edited_at, edit_note, created_at, sale_items (id, sale_id, item_id, item_name_snapshot, unit_price_paise, quantity, line_total_paise, is_active)'

    const legacySalesSelect = includeCost
      ? 'id, store_id, sold_by_name, payment_method, total_paise, total_cost_paise, total_items, note, status, voided_at, created_at, sale_items (id, sale_id, item_id, item_name_snapshot, unit_price_paise, unit_cost_paise, quantity, line_total_paise, line_cost_paise)'
      : 'id, store_id, sold_by_name, payment_method, total_paise, total_items, note, status, voided_at, created_at, sale_items (id, sale_id, item_id, item_name_snapshot, unit_price_paise, quantity, line_total_paise)'

    const runSalesQuery = async (selectCols: string) =>
      supabase
        .from('sales')
        .select(selectCols)
        .eq('store_id', storeId)
        .order('created_at', { ascending: false })
        .limit(limit)

    let { data, error } = await runSalesQuery(salesSelect)

    if (error && (error.code === '42703' || String(error.message ?? '').includes('column'))) {
      const retry = await runSalesQuery(legacySalesSelect)
      data = retry.data
      error = retry.error
    }

    if (error) throw error

    const rows = (data ?? []) as unknown as Record<string, unknown>[]
    const serverSales: SaleRecord[] = rows.map((row) => {
      const rawItems = (
        Array.isArray(row.sale_items) ? (row.sale_items as Record<string, unknown>[]) : []
      ).filter((si) => si.is_active !== false)
      const totalPaise = Number(row.total_paise ?? 0)
      const discountPaise = Number(row.discount_paise ?? 0)
      return {
        id: String(row.id),
        storeId: String(row.store_id),
        soldByName: String(row.sold_by_name ?? 'Stall Keeper'),
        paymentMethod: row.payment_method as PaymentMethod,
        subtotalPaise:
          row.subtotal_paise !== null && row.subtotal_paise !== undefined
            ? Number(row.subtotal_paise)
            : totalPaise + discountPaise,
        discountPaise,
        totalPaise,
        totalCostPaise:
          includeCost && row.total_cost_paise !== null && row.total_cost_paise !== undefined
            ? Number(row.total_cost_paise)
            : null,
        totalItems: Number(row.total_items ?? 0),
        note: (row.note as string | null) ?? null,
        status: row.status as 'Completed' | 'Voided',
        voidedAt: (row.voided_at as string | null) ?? null,
        editedAt: (row.edited_at as string | null) ?? null,
        editNote: (row.edit_note as string | null) ?? null,
        createdAt: String(row.created_at),
        items: rawItems.map((si) => ({
          id: String(si.id),
          saleId: String(si.sale_id),
          itemId: (si.item_id as string | null) ?? null,
          itemNameSnapshot: String(si.item_name_snapshot),
          unitPricePaise: Number(si.unit_price_paise ?? 0),
          unitCostPaise:
            includeCost && si.unit_cost_paise !== null && si.unit_cost_paise !== undefined
              ? Number(si.unit_cost_paise)
              : null,
          quantity: Number(si.quantity ?? 0),
          lineTotalPaise: Number(si.line_total_paise ?? 0),
          lineCostPaise:
            includeCost && si.line_cost_paise !== null && si.line_cost_paise !== undefined
              ? Number(si.line_cost_paise)
              : null
        }))
      }
    })
    updateStoreCache(storeId, { sales: serverSales })
    return [...pendingSales, ...serverSales]
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return [...pendingSales, ...sanitizeCachedSales(readStoreCache(storeId).sales)]
    }
    throw err
  }
}

export async function fetchStockMovements(
  storeId: string,
  limit = 80,
  includeAdminData = false
): Promise<StockMovement[]> {
  const queue = readOfflineQueue(storeId)
  const cachedItems = readStoreCache(storeId).items
  const pendingMovements = buildPendingMovementRecords(cachedItems, queue)
  const sanitizeCachedMovements = (rows: StockMovement[]) =>
    includeAdminData ? rows : rows.map((m) => ({ ...m, costImpactPaise: null }))

  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return [...pendingMovements, ...sanitizeCachedMovements(readStoreCache(storeId).movements)]
    }

    const columns = includeAdminData
      ? 'id, store_id, item_id, item_name_snapshot, actor_name, delta, balance_after, reason, loss_type, cost_impact_paise, expense_id, note, reference_sale_id, created_at'
      : 'id, store_id, item_id, item_name_snapshot, actor_name, delta, balance_after, reason, loss_type, note, reference_sale_id, created_at'

    const { data, error } = await supabase
      .from('stock_movements')
      .select(columns)
      .eq('store_id', storeId)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) throw error

    const serverMovements: StockMovement[] = ((data ?? []) as unknown as Record<string, unknown>[]).map((m) => ({
      id: String(m.id),
      storeId: String(m.store_id),
      itemId: (m.item_id as string | null) ?? null,
      itemNameSnapshot: String(m.item_name_snapshot),
      actorName: String(m.actor_name ?? 'Staff'),
      delta: Number(m.delta),
      balanceAfter: Number(m.balance_after),
      reason: m.reason as StockMovement['reason'],
      lossType: (m.loss_type as StockLossType | null) ?? null,
      costImpactPaise:
        includeAdminData && m.cost_impact_paise !== null && m.cost_impact_paise !== undefined
          ? Number(m.cost_impact_paise)
          : null,
      expenseId: includeAdminData ? ((m.expense_id as string | null) ?? null) : null,
      note: (m.note as string | null) ?? null,
      referenceSaleId: (m.reference_sale_id as string | null) ?? null,
      createdAt: String(m.created_at)
    }))
    updateStoreCache(storeId, { movements: serverMovements })
    return [...pendingMovements, ...serverMovements]
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return [...pendingMovements, ...sanitizeCachedMovements(readStoreCache(storeId).movements)]
    }
    throw err
  }
}

export async function recordStockWriteOff(input: {
  itemId: string
  qtyRemoved: number
  lossType: StockLossType
  recordExpense: boolean
  expensePaise?: number | null
  note?: string | null
}): Promise<{
  nextQty: number
  expenseId: string | null
  expensePaise: number
  expenseCategory: string
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to record damaged, lost, or sample write-offs.')
  }

  const { data, error } = await supabase.rpc('record_stock_write_off', {
    p_item_id: input.itemId,
    p_qty_removed: input.qtyRemoved,
    p_loss_type: input.lossType,
    p_record_expense: input.recordExpense,
    p_expense_paise: input.expensePaise ?? null,
    p_note: input.note?.trim() || null
  })

  if (error) throw error
  const res = (data ?? {}) as Record<string, unknown>
  return {
    nextQty: Number(res.next_qty ?? 0),
    expenseId: (res.expense_id as string | null) ?? null,
    expensePaise: Number(res.expense_paise ?? 0),
    expenseCategory: String(res.expense_category ?? 'Other')
  }
}

export interface SyncQueueSummary {
  syncedCount: number
  failedCount: number
  remainingCount: number
}

const activeSyncPromises = new Map<string, Promise<SyncQueueSummary>>()

export async function syncStoreOfflineQueue(storeId: string): Promise<SyncQueueSummary> {
  if (!storeId) return { syncedCount: 0, failedCount: 0, remainingCount: 0 }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const remaining = readOfflineQueue(storeId).length
    return { syncedCount: 0, failedCount: 0, remainingCount: remaining }
  }

  const existing = activeSyncPromises.get(storeId)
  if (existing) return existing

  const run = (async (): Promise<SyncQueueSummary> => {
    const queue = readOfflineQueue(storeId)
    if (queue.length === 0) {
      return { syncedCount: 0, failedCount: 0, remainingCount: 0 }
    }

    const { data: sessData } = await supabase.auth.getSession()
    if (!sessData.session) {
      return { syncedCount: 0, failedCount: 0, remainingCount: queue.length }
    }

    let syncedCount = 0
    let failedCount = 0

    for (const action of queue) {
      try {
        if (action.type === 'sale') {
          const payload = action.lines.map((line) => ({
            item_id: line.itemId,
            quantity: line.quantity
          }))
          const rpcArgs: Record<string, unknown> = {
            p_store_id: action.storeId,
            p_payment_method: action.paymentMethod,
            p_items: payload,
            p_note: action.note,
            p_discount_paise: action.discountPaise ?? 0
          }
          const { error } = await supabase.rpc('record_sale', rpcArgs)
          if (error) throw error
        } else if (action.type === 'restock') {
          const { error } = await supabase.rpc('adjust_item_stock', {
            p_item_id: action.itemId,
            p_delta: action.delta,
            p_reason: action.reason
          })
          if (error) throw error
        }
        removeOfflineAction(storeId, action.id)
        syncedCount += 1
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          break
        }
        failedCount += 1
        setOfflineActionError(
          storeId,
          action.id,
          err instanceof Error ? err.message : 'Sync conflict'
        )
      }
    }

    return {
      syncedCount,
      failedCount,
      remainingCount: readOfflineQueue(storeId).length
    }
  })().finally(() => {
    activeSyncPromises.delete(storeId)
  })

  activeSyncPromises.set(storeId, run)
  return run
}

function mapExpense(row: Record<string, unknown>): StoreExpense {
  return {
    id: String(row.id),
    storeId: String(row.store_id),
    category: String(row.category ?? 'Other'),
    title: String(row.title ?? 'Expense'),
    amountPaise: Number(row.amount_paise ?? 0),
    paymentMethod: (row.payment_method as LedgerPaymentMethod) ?? 'Cash',
    note: (row.note as string | null) ?? null,
    incurredAt: String(row.incurred_at ?? row.created_at),
    createdByName: String(row.created_by_name ?? 'Owner'),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at ?? row.created_at)
  }
}

function mapSettlement(row: Record<string, unknown>): StoreCostSettlement {
  return {
    id: String(row.id),
    storeId: String(row.store_id),
    amountPaise: Number(row.amount_paise ?? 0),
    paymentMethod: (row.payment_method as LedgerPaymentMethod) ?? 'Cash',
    note: (row.note as string | null) ?? null,
    settledAt: String(row.settled_at ?? row.created_at),
    createdByName: String(row.created_by_name ?? 'Owner'),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at ?? row.created_at)
  }
}

export async function fetchStoreExpenses(
  storeId: string,
  includeAdminData = false
): Promise<StoreExpense[]> {
  if (!storeId || !includeAdminData) return []
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return readStoreCache(storeId).expenses
    }

    const { data, error } = await supabase
      .from('store_expenses')
      .select(
        'id, store_id, category, title, amount_paise, payment_method, note, incurred_at, created_by_name, created_at, updated_at'
      )
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('incurred_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200)

    if (error) throw error
    const mapped = (data ?? []).map((row) => mapExpense(row as Record<string, unknown>))
    updateStoreCache(storeId, { expenses: mapped })
    return mapped
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return readStoreCache(storeId).expenses
    }
    throw err
  }
}

export async function createStoreExpense(input: {
  storeId: string
  userId: string
  createdByName: string
  category: string
  title: string
  amountPaise: number
  paymentMethod: LedgerPaymentMethod
  note?: string | null
  incurredAt: string
}): Promise<StoreExpense> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to record an expense.')
  }
  const cleanCategory = normalizeExpenseTypeName(input.category)
  const { data, error } = await supabase
    .from('store_expenses')
    .insert({
      store_id: input.storeId,
      created_by_user_id: input.userId,
      created_by_name: input.createdByName.trim() || 'Owner',
      category: cleanCategory,
      title: input.title.trim(),
      amount_paise: input.amountPaise,
      payment_method: input.paymentMethod,
      note: input.note?.trim() || null,
      incurred_at: input.incurredAt,
      is_active: true
    })
    .select(
      'id, store_id, category, title, amount_paise, payment_method, note, incurred_at, created_by_name, created_at, updated_at'
    )
    .single()

  if (error) throw error
  void ensureStoreExpenseType(input.storeId, cleanCategory).catch(() => null)
  return mapExpense(data as Record<string, unknown>)
}

export async function updateStoreExpense(input: {
  expenseId: string
  category: string
  title: string
  amountPaise: number
  paymentMethod: LedgerPaymentMethod
  note?: string | null
  incurredAt: string
}): Promise<StoreExpense> {
  const cleanCategory = normalizeExpenseTypeName(input.category)
  const { data, error } = await supabase
    .from('store_expenses')
    .update({
      category: cleanCategory,
      title: input.title.trim(),
      amount_paise: input.amountPaise,
      payment_method: input.paymentMethod,
      note: input.note?.trim() || null,
      incurred_at: input.incurredAt,
      updated_at: new Date().toISOString()
    })
    .eq('id', input.expenseId)
    .select(
      'id, store_id, category, title, amount_paise, payment_method, note, incurred_at, created_by_name, created_at, updated_at'
    )
    .single()

  if (error) throw error
  const mapped = mapExpense(data as Record<string, unknown>)
  if (mapped.storeId) {
    void ensureStoreExpenseType(mapped.storeId, cleanCategory).catch(() => null)
  }
  return mapped
}

export async function archiveStoreExpense(expenseId: string): Promise<void> {
  const { error } = await supabase
    .from('store_expenses')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('id', expenseId)

  if (error) throw error
}

export async function fetchStoreExpenseTypes(
  storeId: string,
  includeAdminData = false
): Promise<StoreExpenseType[]> {
  if (!storeId || !includeAdminData) return []
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return readStoreCache(storeId).expenseTypes
    }

    const { data, error } = await supabase
      .from('store_expense_types')
      .select('id, store_id, name, sort_order, created_at')
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })

    if (error) throw error
    const types = (data ?? []).map((row) => ({
      id: String(row.id),
      storeId: String(row.store_id),
      name: String(row.name),
      sortOrder: Number(row.sort_order ?? 0),
      createdAt: String(row.created_at)
    }))
    updateStoreCache(storeId, { expenseTypes: types })
    return types
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return readStoreCache(storeId).expenseTypes
    }
    throw err
  }
}

export async function ensureStoreExpenseType(storeId: string, name: string): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to add an expense type.')
  }
  const clean = normalizeExpenseTypeName(name)
  const { data, error } = await supabase.rpc('ensure_store_expense_type', {
    p_store_id: storeId,
    p_name: clean
  })
  if (error) throw error
  return String(data)
}

export async function renameStoreExpenseType(
  expenseTypeId: string,
  newName: string
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to rename an expense type.')
  }
  const clean = normalizeExpenseTypeName(newName)
  const { error } = await supabase.rpc('rename_store_expense_type', {
    p_expense_type_id: expenseTypeId,
    p_new_name: clean
  })
  if (error) throw error
}

export async function reorderStoreExpenseTypes(
  storeId: string,
  orderedIds: string[]
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to reorder expense types.')
  }
  const { error } = await supabase.rpc('reorder_store_expense_types', {
    p_store_id: storeId,
    p_ordered_ids: orderedIds
  })
  if (error) throw error
}

export async function deleteStoreExpenseType(input: {
  expenseTypeId: string
  reassignTo?: string
}): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to remove an expense type.')
  }
  const cleanTarget = input.reassignTo ? normalizeExpenseTypeName(input.reassignTo) : null
  const { error } = await supabase.rpc('delete_store_expense_type', {
    p_expense_type_id: input.expenseTypeId,
    p_reassign_to: cleanTarget
  })
  if (error) throw error
}

export async function fetchStoreCostSettlements(
  storeId: string,
  includeAdminData = false
): Promise<StoreCostSettlement[]> {
  if (!storeId || !includeAdminData) return []
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return readStoreCache(storeId).settlements
    }

    const { data, error } = await supabase
      .from('store_cost_settlements')
      .select(
        'id, store_id, amount_paise, payment_method, note, settled_at, created_by_name, created_at, updated_at'
      )
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('settled_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200)

    if (error) throw error
    const mapped = (data ?? []).map((row) => mapSettlement(row as Record<string, unknown>))
    updateStoreCache(storeId, { settlements: mapped })
    return mapped
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return readStoreCache(storeId).settlements
    }
    throw err
  }
}

export async function createStoreCostSettlement(input: {
  storeId: string
  userId: string
  createdByName: string
  amountPaise: number
  paymentMethod: LedgerPaymentMethod
  note?: string | null
  settledAt: string
}): Promise<StoreCostSettlement> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to record a cost settlement.')
  }
  const { data, error } = await supabase
    .from('store_cost_settlements')
    .insert({
      store_id: input.storeId,
      created_by_user_id: input.userId,
      created_by_name: input.createdByName.trim() || 'Owner',
      amount_paise: input.amountPaise,
      payment_method: input.paymentMethod,
      note: input.note?.trim() || null,
      settled_at: input.settledAt,
      is_active: true
    })
    .select(
      'id, store_id, amount_paise, payment_method, note, settled_at, created_by_name, created_at, updated_at'
    )
    .single()

  if (error) throw error
  return mapSettlement(data as Record<string, unknown>)
}

export async function updateStoreCostSettlement(input: {
  settlementId: string
  amountPaise: number
  paymentMethod: LedgerPaymentMethod
  note?: string | null
  settledAt: string
}): Promise<StoreCostSettlement> {
  const { data, error } = await supabase
    .from('store_cost_settlements')
    .update({
      amount_paise: input.amountPaise,
      payment_method: input.paymentMethod,
      note: input.note?.trim() || null,
      settled_at: input.settledAt,
      updated_at: new Date().toISOString()
    })
    .eq('id', input.settlementId)
    .select(
      'id, store_id, amount_paise, payment_method, note, settled_at, created_by_name, created_at, updated_at'
    )
    .single()

  if (error) throw error
  return mapSettlement(data as Record<string, unknown>)
}

export async function archiveStoreCostSettlement(settlementId: string): Promise<void> {
  const { error } = await supabase
    .from('store_cost_settlements')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('id', settlementId)

  if (error) throw error
}

function mapCashClosing(row: Record<string, unknown>): StoreCashClosing {
  return {
    id: String(row.id),
    storeId: String(row.store_id),
    closingDate: String(row.closing_date),
    openingFloatPaise: Number(row.opening_float_paise ?? 0),
    cashSalesPaise: Number(row.cash_sales_paise ?? 0),
    cashExpensesPaise: Number(row.cash_expenses_paise ?? 0),
    cashSettlementsPaise: Number(row.cash_settlements_paise ?? 0),
    ownerCashInPaise: Number(row.owner_cash_in_paise ?? 0),
    ownerCashOutPaise: Number(row.owner_cash_out_paise ?? 0),
    expectedCashPaise: Number(row.expected_cash_paise ?? 0),
    countedCashPaise: Number(row.counted_cash_paise ?? 0),
    variancePaise: Number(row.variance_paise ?? 0),
    note: (row.note as string | null) ?? null,
    closedAt: String(row.closed_at ?? row.created_at),
    createdByName: String(row.created_by_name ?? 'Owner'),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at ?? row.created_at)
  }
}

export async function fetchStoreCashClosings(
  storeId: string,
  includeAdminData = false
): Promise<StoreCashClosing[]> {
  if (!storeId || !includeAdminData) return []
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return readStoreCache(storeId).cashClosings
    }

    const { data, error } = await supabase
      .from('store_cash_closings')
      .select(
        'id, store_id, closing_date, opening_float_paise, cash_sales_paise, cash_expenses_paise, cash_settlements_paise, owner_cash_in_paise, owner_cash_out_paise, expected_cash_paise, counted_cash_paise, variance_paise, note, closed_at, created_by_name, created_at, updated_at'
      )
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('closed_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(120)

    if (error) throw error
    const mapped = (data ?? []).map((row) => mapCashClosing(row as Record<string, unknown>))
    updateStoreCache(storeId, { cashClosings: mapped })
    return mapped
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return readStoreCache(storeId).cashClosings
    }
    throw err
  }
}

export async function createStoreCashClosing(input: {
  storeId: string
  userId: string
  createdByName: string
  closingDate: string
  openingFloatPaise: number
  cashSalesPaise: number
  cashExpensesPaise: number
  cashSettlementsPaise: number
  ownerCashInPaise?: number
  ownerCashOutPaise?: number
  expectedCashPaise: number
  countedCashPaise: number
  variancePaise: number
  note?: string | null
  closedAt?: string
}): Promise<StoreCashClosing> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to save cash drawer reconciliation.')
  }

  const { data, error } = await supabase
    .from('store_cash_closings')
    .insert({
      store_id: input.storeId,
      created_by_user_id: input.userId,
      created_by_name: input.createdByName.trim() || 'Owner',
      closing_date: input.closingDate,
      opening_float_paise: Math.max(0, Math.round(input.openingFloatPaise)),
      cash_sales_paise: Math.max(0, Math.round(input.cashSalesPaise)),
      cash_expenses_paise: Math.max(0, Math.round(input.cashExpensesPaise)),
      cash_settlements_paise: Math.max(0, Math.round(input.cashSettlementsPaise)),
      owner_cash_in_paise: Math.max(0, Math.round(input.ownerCashInPaise ?? 0)),
      owner_cash_out_paise: Math.max(0, Math.round(input.ownerCashOutPaise ?? 0)),
      expected_cash_paise: Math.round(input.expectedCashPaise),
      counted_cash_paise: Math.max(0, Math.round(input.countedCashPaise)),
      variance_paise: Math.round(input.variancePaise),
      note: input.note?.trim() || null,
      closed_at: input.closedAt ?? new Date().toISOString(),
      is_active: true
    })
    .select(
      'id, store_id, closing_date, opening_float_paise, cash_sales_paise, cash_expenses_paise, cash_settlements_paise, owner_cash_in_paise, owner_cash_out_paise, expected_cash_paise, counted_cash_paise, variance_paise, note, closed_at, created_by_name, created_at, updated_at'
    )
    .single()

  if (error) throw error
  return mapCashClosing(data as Record<string, unknown>)
}

export async function archiveStoreCashClosing(closingId: string): Promise<void> {
  const { error } = await supabase
    .from('store_cash_closings')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('id', closingId)

  if (error) throw error
}

function mapCashMovement(row: Record<string, unknown>): StoreCashMovement {
  return {
    id: String(row.id),
    storeId: String(row.store_id),
    movementType: (row.movement_type as CashMovementType) === 'CashIn' ? 'CashIn' : 'CashOut',
    amountPaise: Number(row.amount_paise ?? 0),
    title: String(row.title ?? 'Owner Cash'),
    note: (row.note as string | null) ?? null,
    occurredAt: String(row.occurred_at ?? row.created_at),
    createdByName: String(row.created_by_name ?? 'Owner'),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at ?? row.created_at)
  }
}

export async function fetchStoreCashMovements(
  storeId: string,
  includeAdminData = false
): Promise<StoreCashMovement[]> {
  if (!storeId || !includeAdminData) return []
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return readStoreCache(storeId).cashMovements
    }

    const { data, error } = await supabase
      .from('store_cash_movements')
      .select(
        'id, store_id, movement_type, amount_paise, title, note, occurred_at, created_by_name, created_at, updated_at'
      )
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('occurred_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200)

    if (error) throw error
    const mapped = (data ?? []).map((row) => mapCashMovement(row as Record<string, unknown>))
    updateStoreCache(storeId, { cashMovements: mapped })
    return mapped
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      return readStoreCache(storeId).cashMovements
    }
    throw err
  }
}

export async function createStoreCashMovement(input: {
  storeId: string
  userId: string
  createdByName: string
  movementType: CashMovementType
  amountPaise: number
  title: string
  note?: string | null
  occurredAt: string
}): Promise<StoreCashMovement> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Please connect to the internet to record cash taken or added.')
  }

  const { data, error } = await supabase
    .from('store_cash_movements')
    .insert({
      store_id: input.storeId,
      created_by_user_id: input.userId,
      created_by_name: input.createdByName.trim() || 'Owner',
      movement_type: input.movementType,
      amount_paise: Math.max(1, Math.round(input.amountPaise)),
      title: input.title.trim() || (input.movementType === 'CashOut' ? 'Personal withdrawal' : 'Cash added'),
      note: input.note?.trim() || null,
      occurred_at: input.occurredAt,
      is_active: true
    })
    .select(
      'id, store_id, movement_type, amount_paise, title, note, occurred_at, created_by_name, created_at, updated_at'
    )
    .single()

  if (error) throw error
  return mapCashMovement(data as Record<string, unknown>)
}

export async function updateStoreCashMovement(input: {
  movementId: string
  movementType: CashMovementType
  amountPaise: number
  title: string
  note?: string | null
  occurredAt: string
}): Promise<StoreCashMovement> {
  const { data, error } = await supabase
    .from('store_cash_movements')
    .update({
      movement_type: input.movementType,
      amount_paise: Math.max(1, Math.round(input.amountPaise)),
      title: input.title.trim() || (input.movementType === 'CashOut' ? 'Personal withdrawal' : 'Cash added'),
      note: input.note?.trim() || null,
      occurred_at: input.occurredAt,
      updated_at: new Date().toISOString()
    })
    .eq('id', input.movementId)
    .select(
      'id, store_id, movement_type, amount_paise, title, note, occurred_at, created_by_name, created_at, updated_at'
    )
    .single()

  if (error) throw error
  return mapCashMovement(data as Record<string, unknown>)
}

export async function archiveStoreCashMovement(movementId: string): Promise<void> {
  const { error } = await supabase
    .from('store_cash_movements')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('id', movementId)

  if (error) throw error
}
