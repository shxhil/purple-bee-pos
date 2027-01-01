import type {
  CartEntry,
  CatalogItem,
  PaymentMethod,
  SaleRecord,
  StoreCashMovement,
  StoreCategory,
  StoreCostSettlement,
  StoreExpense,
  StoreExpenseType,
  TopSellingItem
} from '../types/api'

export const ALLOWED_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp']
export const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
export const MAX_RAW_IMAGE_BYTES = 12 * 1024 * 1024

export const DEFAULT_EXPENSE_TYPES = [
  'Fuel Charge',
  'Transport',
  'Packaging',
  'Stall Rent',
  'Food & Tea',
  'Other'
] as const

export function normalizeCategoryName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ')
  return cleaned || 'General'
}

export function normalizeExpenseTypeName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ')
  return cleaned || 'Other'
}

export function mergeDisplayCategories(
  customCategories: Pick<StoreCategory, 'name' | 'sortOrder'>[],
  items: Pick<CatalogItem, 'category'>[]
): string[] {
  const orderedCustom = [...customCategories].sort((a, b) => a.sortOrder - b.sortOrder)
  const seen = new Set<string>()
  const result: string[] = []

  for (const cat of orderedCustom) {
    const clean = cat.name.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(clean)
    }
  }

  for (const item of items) {
    const clean = item.category?.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(clean)
    }
  }

  return result
}

export function mergeDisplayExpenseTypes(
  customTypes: Pick<StoreExpenseType, 'name' | 'sortOrder'>[],
  expenses: Pick<StoreExpense, 'category'>[]
): string[] {
  const orderedCustom = [...customTypes].sort((a, b) => a.sortOrder - b.sortOrder)
  const seen = new Set<string>()
  const result: string[] = []

  for (const t of orderedCustom) {
    const clean = t.name.trim().replace(/\s+/g, ' ')
    if (!clean) continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(clean)
    }
  }

  for (const exp of expenses) {
    const clean = exp.category?.trim().replace(/\s+/g, ' ')
    if (!clean) continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(clean)
    }
  }

  return result
}

export function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '')
  if (!cleaned) return ''

  const dotIdx = cleaned.indexOf('.')
  let intPart = dotIdx === -1 ? cleaned : cleaned.slice(0, dotIdx)
  const decPart = dotIdx === -1 ? '' : cleaned.slice(dotIdx + 1).replace(/\./g, '').slice(0, 2)

  if (dotIdx !== -1 && intPart === '') {
    intPart = '0'
  } else if (intPart.length > 1) {
    intPart = intPart.replace(/^0+/, '') || '0'
  }

  return dotIdx === -1 ? intPart : `${intPart}.${decPart}`
}

export function parsePriceToPaise(raw: string | number): number {
  const normalized = typeof raw === 'number' ? raw.toString() : raw.replace(/[^0-9.]/g, '').trim()
  if (!normalized) return Number.NaN
  const value = Number(normalized)
  if (!Number.isFinite(value) || value < 0) return Number.NaN
  return Math.round(value * 100)
}

export function parseOptionalCostToPaise(raw: string | number): number | null {
  if (typeof raw === 'string' && raw.trim() === '') {
    return null
  }
  return parsePriceToPaise(raw)
}

export function computeUnitMargin(
  pricePaise: number,
  costPaise: number | null | undefined
): { profitPaise: number; marginPercent: number } | null {
  if (costPaise === null || costPaise === undefined || !Number.isFinite(costPaise)) {
    return null
  }
  const profitPaise = pricePaise - costPaise
  const marginPercent = pricePaise > 0 ? (profitPaise / pricePaise) * 100 : 0
  return { profitPaise, marginPercent }
}

export function formatMoney(paise: number, currencySymbol = '₹'): string {
  const rupees = paise / 100
  const hasDecimals = paise % 100 !== 0
  return `${currencySymbol}${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2
  })}`
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function validateImageFileHeader(bytes: Uint8Array, mimeType: string, fileName: string): string | null {
  const lower = fileName.toLowerCase()
  const extOk = ALLOWED_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))
  if (!extOk) {
    return 'Unsupported image format. Please choose a JPG, PNG, or WebP photo.'
  }
  if (mimeType && !ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    return 'Unsupported MIME type. Please choose a JPG, PNG, or WebP photo.'
  }
  if (bytes.length < 12) {
    return 'The selected image file appears corrupted or empty.'
  }

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  const isWebp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50

  if (!isJpeg && !isPng && !isWebp) {
    return 'Invalid image header bytes. Please upload a real JPG, PNG, or WebP photo.'
  }
  return null
}

export function getStockStatus(item: Pick<CatalogItem, 'quantity' | 'lowStockThreshold'>): 'out' | 'low' | 'ok' {
  if (item.quantity <= 0) return 'out'
  if (item.quantity <= item.lowStockThreshold) return 'low'
  return 'ok'
}

export function clampCartQuantity(requested: number, availableStock: number): number {
  if (!Number.isFinite(requested) || availableStock <= 0) return 0
  return Math.max(0, Math.min(Math.floor(requested), availableStock))
}

export function computeCartSummary(entries: CartEntry[]): {
  totalPaise: number
  totalItems: number
  hasInvalidQty: boolean
} {
  let totalPaise = 0
  let totalItems = 0
  let hasInvalidQty = false

  for (const entry of entries) {
    if (entry.quantity <= 0 || entry.quantity > entry.item.quantity) {
      hasInvalidQty = true
    }
    totalPaise += entry.item.pricePaise * entry.quantity
    totalItems += entry.quantity
  }

  return { totalPaise, totalItems, hasInvalidQty }
}

export function getSaleCostPaise(
  sale: Pick<SaleRecord, 'totalCostPaise' | 'totalItems' | 'items'>
): { costPaise: number; hasAnyCost: boolean; uncostedUnits: number } {
  if (sale.items && sale.items.length > 0) {
    let costPaise = 0
    let hasAnyCost = false
    let uncostedUnits = 0
    for (const line of sale.items) {
      if (line.lineCostPaise !== null && line.lineCostPaise !== undefined) {
        costPaise += line.lineCostPaise
        hasAnyCost = true
      } else {
        uncostedUnits += line.quantity
      }
    }
    return { costPaise, hasAnyCost, uncostedUnits }
  }

  if (sale.totalCostPaise !== null && sale.totalCostPaise !== undefined) {
    return { costPaise: sale.totalCostPaise, hasAnyCost: true, uncostedUnits: 0 }
  }

  return { costPaise: 0, hasAnyCost: false, uncostedUnits: sale.totalItems }
}

export function computeSaleSubtotalPaise(
  sale: Pick<SaleRecord, 'subtotalPaise' | 'discountPaise' | 'totalPaise' | 'items'>
): number {
  if (sale.items && sale.items.length > 0) {
    return sale.items.reduce((acc, line) => acc + line.lineTotalPaise, 0)
  }
  if (typeof sale.subtotalPaise === 'number' && Number.isFinite(sale.subtotalPaise)) {
    return sale.subtotalPaise
  }
  return sale.totalPaise + Math.max(0, sale.discountPaise ?? 0)
}

export function computeSalesBreakdown(
  sales: Pick<
    SaleRecord,
    'status' | 'paymentMethod' | 'totalPaise' | 'discountPaise' | 'totalCostPaise' | 'totalItems' | 'items'
  >[],
  expenses: Pick<StoreExpense, 'amountPaise'>[] = [],
  settlements: Pick<StoreCostSettlement, 'amountPaise'>[] = []
): {
  completedCount: number
  voidedCount: number
  totalRevenuePaise: number
  totalDiscountPaise: number
  totalCostPaise: number
  grossProfitPaise: number
  totalExpensePaise: number
  expenseCount: number
  totalProfitPaise: number
  profitMarginPercent: number
  uncostedUnitsSold: number
  totalSettledCostPaise: number
  settlementCount: number
  pendingCostToSettlePaise: number
  overSettledCostPaise: number
  cashRevenuePaise: number
  upiRevenuePaise: number
  totalUnitsSold: number
} {
  let completedCount = 0
  let voidedCount = 0
  let totalRevenuePaise = 0
  let totalDiscountPaise = 0
  let totalCostPaise = 0
  let uncostedUnitsSold = 0
  let cashRevenuePaise = 0
  let upiRevenuePaise = 0
  let totalUnitsSold = 0

  for (const sale of sales) {
    if (sale.status === 'Voided') {
      voidedCount += 1
      continue
    }
    completedCount += 1
    totalRevenuePaise += sale.totalPaise
    totalDiscountPaise += Math.max(0, sale.discountPaise ?? 0)
    totalUnitsSold += sale.totalItems
    const costInfo = getSaleCostPaise(sale)
    totalCostPaise += costInfo.costPaise
    uncostedUnitsSold += costInfo.uncostedUnits
    if (sale.paymentMethod === 'Cash') cashRevenuePaise += sale.totalPaise
    if (sale.paymentMethod === 'UPI') upiRevenuePaise += sale.totalPaise
  }

  let totalExpensePaise = 0
  for (const expense of expenses) {
    totalExpensePaise += Math.max(0, expense.amountPaise)
  }

  let totalSettledCostPaise = 0
  for (const settlement of settlements) {
    totalSettledCostPaise += Math.max(0, settlement.amountPaise)
  }

  const grossProfitPaise = totalRevenuePaise - totalCostPaise
  const totalProfitPaise = grossProfitPaise - totalExpensePaise
  const profitMarginPercent = totalRevenuePaise > 0 ? (totalProfitPaise / totalRevenuePaise) * 100 : 0
  const pendingCostToSettlePaise = Math.max(0, totalCostPaise - totalSettledCostPaise)
  const overSettledCostPaise = Math.max(0, totalSettledCostPaise - totalCostPaise)

  return {
    completedCount,
    voidedCount,
    totalRevenuePaise,
    totalDiscountPaise,
    totalCostPaise,
    grossProfitPaise,
    totalExpensePaise,
    expenseCount: expenses.length,
    totalProfitPaise,
    profitMarginPercent,
    uncostedUnitsSold,
    totalSettledCostPaise,
    settlementCount: settlements.length,
    pendingCostToSettlePaise,
    overSettledCostPaise,
    cashRevenuePaise,
    upiRevenuePaise,
    totalUnitsSold
  }
}

export function computeTopSellingItems(
  sales: Pick<SaleRecord, 'status' | 'totalPaise' | 'subtotalPaise' | 'discountPaise' | 'items'>[],
  sortBy: 'units' | 'revenue' = 'units',
  includeCost = false
): TopSellingItem[] {
  const buckets = new Map<
    string,
    {
      itemKey: string
      itemId: string | null
      itemName: string
      unitsSold: number
      ordersCount: number
      grossRevenuePaise: number
      revenuePaise: number
      costPaise: number
      hasAnyCost: boolean
    }
  >()

  for (const sale of sales) {
    if (sale.status === 'Voided' || !sale.items || sale.items.length === 0) {
      continue
    }

    const grossSum = sale.items.reduce((acc, line) => acc + line.lineTotalPaise, 0)
    const ratio =
      grossSum > 0 && sale.totalPaise >= 0 ? Math.min(1, sale.totalPaise / grossSum) : 1
    const seenInSale = new Set<string>()

    for (const line of sale.items) {
      const normalizedName = line.itemNameSnapshot.trim() || 'Item'
      const itemKey = line.itemId ? `id:${line.itemId}` : `name:${normalizedName.toLowerCase()}`

      let bucket = buckets.get(itemKey)
      if (!bucket) {
        bucket = {
          itemKey,
          itemId: line.itemId ?? null,
          itemName: normalizedName,
          unitsSold: 0,
          ordersCount: 0,
          grossRevenuePaise: 0,
          revenuePaise: 0,
          costPaise: 0,
          hasAnyCost: false
        }
        buckets.set(itemKey, bucket)
      }

      bucket.unitsSold += line.quantity
      bucket.grossRevenuePaise += line.lineTotalPaise
      bucket.revenuePaise += Math.round(line.lineTotalPaise * ratio)

      if (includeCost && line.lineCostPaise !== null && line.lineCostPaise !== undefined) {
        bucket.hasAnyCost = true
        bucket.costPaise += line.lineCostPaise
      }

      if (!seenInSale.has(itemKey)) {
        seenInSale.add(itemKey)
        bucket.ordersCount += 1
      }
    }
  }

  const list = Array.from(buckets.values())
  const totalUnits = list.reduce((acc, item) => acc + item.unitsSold, 0)
  const totalRevenue = list.reduce((acc, item) => acc + item.revenuePaise, 0)

  list.sort((a, b) => {
    if (sortBy === 'revenue') {
      if (b.revenuePaise !== a.revenuePaise) return b.revenuePaise - a.revenuePaise
      if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold
      return a.itemName.localeCompare(b.itemName)
    }
    if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold
    if (b.revenuePaise !== a.revenuePaise) return b.revenuePaise - a.revenuePaise
    return a.itemName.localeCompare(b.itemName)
  })

  return list.map((item) => ({
    itemKey: item.itemKey,
    itemId: item.itemId,
    itemName: item.itemName,
    unitsSold: item.unitsSold,
    ordersCount: item.ordersCount,
    grossRevenuePaise: item.grossRevenuePaise,
    revenuePaise: item.revenuePaise,
    costPaise: includeCost && item.hasAnyCost ? item.costPaise : null,
    profitPaise: includeCost && item.hasAnyCost ? item.revenuePaise - item.costPaise : null,
    unitSharePercent: totalUnits > 0 ? (item.unitsSold / totalUnits) * 100 : 0,
    revenueSharePercent: totalRevenue > 0 ? (item.revenuePaise / totalRevenue) * 100 : 0
  }))
}

export function buildSalesCsv(
  sales: SaleRecord[],
  currencySymbol = '₹',
  includeCostColumns = false
): string {
  const escapeCsv = (val: string | number | null | undefined) => {
    const str = String(val ?? '')
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`
    }
    return str
  }

  const headerFields = [
    'Sale ID',
    'Date Time',
    'Status',
    'Payment Method',
    'Sold By',
    'Items Count',
    `Subtotal (${currencySymbol})`,
    `Discount (${currencySymbol})`,
    `Total (${currencySymbol})`
  ]
  if (includeCostColumns) {
    headerFields.push(`Cost (${currencySymbol})`, `Profit (${currencySymbol})`)
  }
  headerFields.push('Line Items', 'Note', 'Edited At', 'Edit Note')
  const header = headerFields.join(',')

  const rows = sales.map((s) => {
    const lineSummary = s.items
      .map((i) => `${i.itemNameSnapshot} x${i.quantity} (${formatMoney(i.lineTotalPaise, currencySymbol)})`)
      .join(' | ')
    const subtotalPaise = computeSaleSubtotalPaise(s)
    const discountPaise = Math.max(0, s.discountPaise ?? 0)

    const cells = [
      escapeCsv(s.id),
      escapeCsv(new Date(s.createdAt).toLocaleString('en-IN')),
      escapeCsv(s.status),
      escapeCsv(s.paymentMethod),
      escapeCsv(s.soldByName),
      escapeCsv(s.totalItems),
      escapeCsv((subtotalPaise / 100).toFixed(2)),
      escapeCsv((discountPaise / 100).toFixed(2)),
      escapeCsv((s.totalPaise / 100).toFixed(2))
    ]
    if (includeCostColumns) {
      const costInfo = getSaleCostPaise(s)
      cells.push(
        escapeCsv(costInfo.hasAnyCost ? (costInfo.costPaise / 100).toFixed(2) : ''),
        escapeCsv(costInfo.hasAnyCost ? ((s.totalPaise - costInfo.costPaise) / 100).toFixed(2) : '')
      )
    }
    cells.push(
      escapeCsv(lineSummary),
      escapeCsv(s.note ?? ''),
      escapeCsv(s.editedAt ? new Date(s.editedAt).toLocaleString('en-IN') : ''),
      escapeCsv(s.editNote ?? '')
    )

    return cells.join(',')
  })

  return [header, ...rows].join('\n')
}

export function buildTopSellingCsv(
  items: TopSellingItem[],
  currencySymbol = '₹',
  includeCostColumns = false
): string {
  const escapeCsv = (val: string | number | null | undefined) => {
    const str = String(val ?? '')
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`
    }
    return str
  }

  const headerFields = [
    'Rank',
    'Item Name',
    'Units Sold',
    'Unit Share (%)',
    'Orders Count',
    `Revenue (${currencySymbol})`
  ]
  if (includeCostColumns) {
    headerFields.push(`Cost (${currencySymbol})`, `Profit (${currencySymbol})`)
  }
  const header = headerFields.join(',')

  const rows = items.map((item, idx) => {
    const cells = [
      escapeCsv(idx + 1),
      escapeCsv(item.itemName),
      escapeCsv(item.unitsSold),
      escapeCsv(item.unitSharePercent.toFixed(1)),
      escapeCsv(item.ordersCount),
      escapeCsv((item.revenuePaise / 100).toFixed(2))
    ]
    if (includeCostColumns) {
      cells.push(
        escapeCsv(item.costPaise !== null ? (item.costPaise / 100).toFixed(2) : ''),
        escapeCsv(item.profitPaise !== null ? (item.profitPaise / 100).toFixed(2) : '')
      )
    }
    return cells.join(',')
  })

  return [header, ...rows].join('\n')
}

export function buildExpensesCsv(expenses: StoreExpense[], currencySymbol = '₹'): string {
  const escapeCsv = (val: string | number | null | undefined) => {
    const str = String(val ?? '')
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`
    }
    return str
  }

  const header = [
    'Date Time',
    'Category',
    'Description',
    'Payment Method',
    `Amount (${currencySymbol})`,
    'Recorded By',
    'Note'
  ].join(',')

  const rows = expenses.map((e) =>
    [
      escapeCsv(new Date(e.incurredAt).toLocaleString('en-IN')),
      escapeCsv(e.category),
      escapeCsv(e.title),
      escapeCsv(e.paymentMethod),
      escapeCsv((e.amountPaise / 100).toFixed(2)),
      escapeCsv(e.createdByName),
      escapeCsv(e.note ?? '')
    ].join(',')
  )

  return [header, ...rows].join('\n')
}

export function buildSettlementsCsv(
  settlements: StoreCostSettlement[],
  currencySymbol = '₹'
): string {
  const escapeCsv = (val: string | number | null | undefined) => {
    const str = String(val ?? '')
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`
    }
    return str
  }

  const header = [
    'Date Time',
    'Payment Method',
    `Settled Amount (${currencySymbol})`,
    'Recorded By',
    'Note'
  ].join(',')

  const rows = settlements.map((s) =>
    [
      escapeCsv(new Date(s.settledAt).toLocaleString('en-IN')),
      escapeCsv(s.paymentMethod),
      escapeCsv((s.amountPaise / 100).toFixed(2)),
      escapeCsv(s.createdByName),
      escapeCsv(s.note ?? '')
    ].join(',')
  )

  return [header, ...rows].join('\n')
}

export interface ExpenseCategoryBreakdown {
  category: string
  totalPaise: number
  entryCount: number
  sharePercent: number
  cashPaise: number
  upiPaise: number
  otherPaise: number
}

export function computeExpenseCategoryBreakdown(
  expenses: StoreExpense[]
): ExpenseCategoryBreakdown[] {
  const grouped = new Map<string, ExpenseCategoryBreakdown>()
  let totalAllPaise = 0

  for (const exp of expenses) {
    const clean = normalizeExpenseTypeName(exp.category)
    const key = clean.toLowerCase()
    const amount = Math.max(0, exp.amountPaise)
    totalAllPaise += amount

    const existing = grouped.get(key)
    const cash = exp.paymentMethod === 'Cash' ? amount : 0
    const upi = exp.paymentMethod === 'UPI' ? amount : 0
    const other = exp.paymentMethod !== 'Cash' && exp.paymentMethod !== 'UPI' ? amount : 0

    if (existing) {
      existing.totalPaise += amount
      existing.entryCount += 1
      existing.cashPaise += cash
      existing.upiPaise += upi
      existing.otherPaise += other
    } else {
      grouped.set(key, {
        category: clean,
        totalPaise: amount,
        entryCount: 1,
        sharePercent: 0,
        cashPaise: cash,
        upiPaise: upi,
        otherPaise: other
      })
    }
  }

  return Array.from(grouped.values())
    .map((entry) => ({
      ...entry,
      sharePercent:
        totalAllPaise > 0 ? Math.round((entry.totalPaise / totalAllPaise) * 1000) / 10 : 0
    }))
    .sort((a, b) => b.totalPaise - a.totalPaise || a.category.localeCompare(b.category))
}

export function computeCashChangeSuggestions(finalPaise: number): number[] {
  if (!Number.isFinite(finalPaise) || finalPaise <= 0) return []
  const rupees = finalPaise / 100
  const candidates = new Set<number>()

  const steps = [10, 50, 100]
  for (const step of steps) {
    const rounded = Math.ceil(rupees / step) * step * 100
    if (rounded >= finalPaise) candidates.add(rounded)
  }

  for (const note of [2000, 5000, 10000, 20000, 50000, 100000, 200000]) {
    if (note >= finalPaise) candidates.add(note)
  }

  return Array.from(candidates)
    .sort((a, b) => a - b)
    .slice(0, 4)
}

export function computeCashChange(
  finalPaise: number,
  receivedPaise: number
): {
  changePaise: number
  shortPaise: number
  isExact: boolean
} {
  const due = Math.max(0, Math.round(finalPaise))
  const paid = Math.max(0, Math.round(receivedPaise))
  return {
    changePaise: Math.max(0, paid - due),
    shortPaise: Math.max(0, due - paid),
    isExact: paid === due
  }
}

export function computeCashDrawerSummary(input: {
  openingFloatPaise: number
  sales: Pick<SaleRecord, 'status' | 'paymentMethod' | 'totalPaise'>[]
  expenses?: Pick<StoreExpense, 'paymentMethod' | 'amountPaise'>[]
  settlements?: Pick<StoreCostSettlement, 'paymentMethod' | 'amountPaise'>[]
  cashMovements?: Pick<StoreCashMovement, 'movementType' | 'amountPaise'>[]
  includeAdminDeductions?: boolean
}): {
  openingFloatPaise: number
  cashSalesPaise: number
  upiSalesPaise: number
  cashExpensesPaise: number
  cashSettlementsPaise: number
  ownerCashInPaise: number
  ownerCashOutPaise: number
  expectedCashPaise: number
} {
  const openingFloatPaise = Math.max(0, Math.round(input.openingFloatPaise || 0))
  let cashSalesPaise = 0
  let upiSalesPaise = 0

  for (const s of input.sales) {
    if (s.status === 'Voided') continue
    if (s.paymentMethod === 'Cash') cashSalesPaise += Math.max(0, s.totalPaise)
    else if (s.paymentMethod === 'UPI') upiSalesPaise += Math.max(0, s.totalPaise)
  }

  let cashExpensesPaise = 0
  let cashSettlementsPaise = 0
  let ownerCashInPaise = 0
  let ownerCashOutPaise = 0
  if (input.includeAdminDeductions) {
    for (const e of input.expenses ?? []) {
      if (e.paymentMethod === 'Cash') cashExpensesPaise += Math.max(0, e.amountPaise)
    }
    for (const st of input.settlements ?? []) {
      if (st.paymentMethod === 'Cash') cashSettlementsPaise += Math.max(0, st.amountPaise)
    }
    for (const mv of input.cashMovements ?? []) {
      const amt = Math.max(0, mv.amountPaise)
      if (mv.movementType === 'CashIn') ownerCashInPaise += amt
      else if (mv.movementType === 'CashOut') ownerCashOutPaise += amt
    }
  }

  const expectedCashPaise =
    openingFloatPaise +
    cashSalesPaise +
    ownerCashInPaise -
    cashExpensesPaise -
    cashSettlementsPaise -
    ownerCashOutPaise

  return {
    openingFloatPaise,
    cashSalesPaise,
    upiSalesPaise,
    cashExpensesPaise,
    cashSettlementsPaise,
    ownerCashInPaise,
    ownerCashOutPaise,
    expectedCashPaise
  }
}

export interface RestockShoppingItem {
  item: CatalogItem
  status: 'out' | 'low'
  suggestedQty: number
  estCostPaise: number | null
}

export function computeRestockShoppingList(items: CatalogItem[]): RestockShoppingItem[] {
  return items
    .filter((item) => item.isActive && item.quantity <= item.lowStockThreshold)
    .map((item) => {
      const targetStock = Math.max(item.lowStockThreshold * 2, item.lowStockThreshold + 5, 1)
      const suggestedQty = Math.max(1, targetStock - item.quantity)
      const hasCost = item.costPaise !== null && item.costPaise !== undefined
      return {
        item,
        status: (item.quantity <= 0 ? 'out' : 'low') as 'out' | 'low',
        suggestedQty,
        estCostPaise: hasCost ? (item.costPaise as number) * suggestedQty : null
      }
    })
    .sort(
      (a, b) =>
        a.item.quantity - b.item.quantity ||
        a.item.category.localeCompare(b.item.category) ||
        a.item.name.localeCompare(b.item.name)
    )
}

export function buildRestockShoppingText(
  rows: RestockShoppingItem[],
  storeName: string,
  currencySymbol = '₹',
  includeCost = false,
  customQtyByItemId?: Record<string, number>
): string {
  const cleanStore = storeName.trim() || 'Stall'
  const lines = [`*POPSPOT Restock List — ${cleanStore}*`, `Date: ${new Date().toLocaleDateString('en-IN')}`, '']
  let totalUnits = 0
  let totalEstCost = 0

  for (const row of rows) {
    const buyQty = Math.max(1, Math.trunc(customQtyByItemId?.[row.item.id] ?? row.suggestedQty))
    totalUnits += buyQty
    const unitCost = row.item.costPaise
    const costNote =
      includeCost && unitCost !== null && unitCost !== undefined
        ? ` · ~${formatMoney(unitCost * buyQty, currencySymbol)}`
        : ''
    if (includeCost && unitCost !== null && unitCost !== undefined) {
      totalEstCost += unitCost * buyQty
    }
    lines.push(
      `- ${row.item.name} (${row.item.category}): Buy ${buyQty} pcs (Left: ${row.item.quantity}, Min: ${row.item.lowStockThreshold})${costNote}`
    )
  }

  lines.push('')
  lines.push(`Total to buy: ${rows.length} items · ${totalUnits} pcs`)
  if (includeCost && totalEstCost > 0) {
    lines.push(`Est. wholesale budget: ${formatMoney(totalEstCost, currencySymbol)}`)
  }
  return lines.join('\n')
}

export const HEATMAP_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const HEATMAP_TIME_SLOTS = [
  { id: 'early', label: '12a-9a', short: 'Early', startHour: 0, endHour: 9 },
  { id: 'morning', label: '9a-12p', short: 'Morning', startHour: 9, endHour: 12 },
  { id: 'afternoon', label: '12p-3p', short: 'Midday', startHour: 12, endHour: 15 },
  { id: 'evening', label: '3p-6p', short: 'Afternoon', startHour: 15, endHour: 18 },
  { id: 'rush', label: '6p-9p', short: 'Eve Rush', startHour: 18, endHour: 21 },
  { id: 'late', label: '9p-12a', short: 'Night', startHour: 21, endHour: 24 }
] as const

export interface TimeBucketStat {
  label: string
  ordersCount: number
  unitsSold: number
  revenuePaise: number
  profitPaise: number | null
  intensity: number
}

export interface SalesTimeHeatmap {
  totalSalesAnalyzed: number
  bestDay: (TimeBucketStat & { dayIndex: number }) | null
  peakHour: (TimeBucketStat & { hour: number }) | null
  peakSlot: { dayLabel: string; slotLabel: string; ordersCount: number; revenuePaise: number } | null
  days: TimeBucketStat[]
  hours: (TimeBucketStat & { hour: number })[]
  matrix: TimeBucketStat[][]
}

export function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24
  const suffix = h >= 12 ? 'PM' : 'AM'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12} ${suffix}`
}

export function computeSalesTimeHeatmap(
  sales: SaleRecord[],
  includeCost = false
): SalesTimeHeatmap {
  const dayBuckets = HEATMAP_DAYS.map((label) => ({
    label,
    ordersCount: 0,
    unitsSold: 0,
    revenuePaise: 0,
    costPaise: 0,
    hasCost: false
  }))

  const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: formatHourLabel(hour),
    ordersCount: 0,
    unitsSold: 0,
    revenuePaise: 0,
    costPaise: 0,
    hasCost: false
  }))

  const matrixBuckets = HEATMAP_DAYS.map(() =>
    HEATMAP_TIME_SLOTS.map((slot) => ({
      label: slot.label,
      ordersCount: 0,
      unitsSold: 0,
      revenuePaise: 0,
      costPaise: 0,
      hasCost: false
    }))
  )

  let totalSalesAnalyzed = 0

  for (const sale of sales) {
    if (sale.status === 'Voided') continue
    const dt = new Date(sale.createdAt)
    if (Number.isNaN(dt.getTime())) continue

    totalSalesAnalyzed += 1
    const dayIndex = (dt.getDay() + 6) % 7 // Mon=0 .. Sun=6
    const hour = dt.getHours()
    const slotIndex = HEATMAP_TIME_SLOTS.findIndex(
      (s) => hour >= s.startHour && hour < s.endHour
    )
    const resolvedSlot = slotIndex === -1 ? HEATMAP_TIME_SLOTS.length - 1 : slotIndex

    const costInfo = includeCost ? getSaleCostPaise(sale) : { costPaise: 0, hasAnyCost: false }

    const applyTo = (bucket: {
      ordersCount: number
      unitsSold: number
      revenuePaise: number
      costPaise: number
      hasCost: boolean
    }) => {
      bucket.ordersCount += 1
      bucket.unitsSold += sale.totalItems
      bucket.revenuePaise += sale.totalPaise
      if (includeCost && costInfo.hasAnyCost) {
        bucket.hasCost = true
        bucket.costPaise += costInfo.costPaise
      }
    }

    applyTo(dayBuckets[dayIndex])
    applyTo(hourBuckets[hour])
    applyTo(matrixBuckets[dayIndex][resolvedSlot])
  }

  const maxDayRev = Math.max(0, ...dayBuckets.map((d) => d.revenuePaise))
  const maxDayOrders = Math.max(0, ...dayBuckets.map((d) => d.ordersCount))
  const days: TimeBucketStat[] = dayBuckets.map((d) => ({
    label: d.label,
    ordersCount: d.ordersCount,
    unitsSold: d.unitsSold,
    revenuePaise: d.revenuePaise,
    profitPaise: includeCost && d.hasCost ? d.revenuePaise - d.costPaise : null,
    intensity:
      maxDayRev > 0
        ? d.revenuePaise / maxDayRev
        : maxDayOrders > 0
          ? d.ordersCount / maxDayOrders
          : 0
  }))

  const maxHourRev = Math.max(0, ...hourBuckets.map((h) => h.revenuePaise))
  const maxHourOrders = Math.max(0, ...hourBuckets.map((h) => h.ordersCount))
  const hours = hourBuckets.map((h) => ({
    hour: h.hour,
    label: h.label,
    ordersCount: h.ordersCount,
    unitsSold: h.unitsSold,
    revenuePaise: h.revenuePaise,
    profitPaise: includeCost && h.hasCost ? h.revenuePaise - h.costPaise : null,
    intensity:
      maxHourRev > 0
        ? h.revenuePaise / maxHourRev
        : maxHourOrders > 0
          ? h.ordersCount / maxHourOrders
          : 0
  }))

  const flatCells = matrixBuckets.flat()
  const maxCellRev = Math.max(0, ...flatCells.map((c) => c.revenuePaise))
  const maxCellOrders = Math.max(0, ...flatCells.map((c) => c.ordersCount))
  const matrix: TimeBucketStat[][] = matrixBuckets.map((row) =>
    row.map((cell) => ({
      label: cell.label,
      ordersCount: cell.ordersCount,
      unitsSold: cell.unitsSold,
      revenuePaise: cell.revenuePaise,
      profitPaise: includeCost && cell.hasCost ? cell.revenuePaise - cell.costPaise : null,
      intensity:
        maxCellRev > 0
          ? cell.revenuePaise / maxCellRev
          : maxCellOrders > 0
            ? cell.ordersCount / maxCellOrders
            : 0
    }))
  )

  let bestDay: SalesTimeHeatmap['bestDay'] = null
  days.forEach((d, idx) => {
    if (d.ordersCount === 0) return
    if (
      !bestDay ||
      d.revenuePaise > bestDay.revenuePaise ||
      (d.revenuePaise === bestDay.revenuePaise && d.ordersCount > bestDay.ordersCount)
    ) {
      bestDay = { ...d, dayIndex: idx }
    }
  })

  let peakHour: SalesTimeHeatmap['peakHour'] = null
  for (const h of hours) {
    if (h.ordersCount === 0) continue
    if (
      !peakHour ||
      h.revenuePaise > peakHour.revenuePaise ||
      (h.revenuePaise === peakHour.revenuePaise && h.ordersCount > peakHour.ordersCount)
    ) {
      peakHour = h
    }
  }

  let peakSlot: SalesTimeHeatmap['peakSlot'] = null
  matrix.forEach((row, dIdx) => {
    row.forEach((cell, sIdx) => {
      if (cell.ordersCount === 0) return
      if (
        !peakSlot ||
        cell.revenuePaise > peakSlot.revenuePaise ||
        (cell.revenuePaise === peakSlot.revenuePaise && cell.ordersCount > peakSlot.ordersCount)
      ) {
        peakSlot = {
          dayLabel: HEATMAP_DAYS[dIdx],
          slotLabel: HEATMAP_TIME_SLOTS[sIdx].label,
          ordersCount: cell.ordersCount,
          revenuePaise: cell.revenuePaise
        }
      }
    })
  })

  return {
    totalSalesAnalyzed,
    bestDay,
    peakHour,
    peakSlot,
    days,
    hours,
    matrix
  }
}

export function isValidPaymentMethod(value: string): value is PaymentMethod {
  return value === 'Cash' || value === 'UPI'
}

export function normalizeJoinCode(raw: string): string {
  return raw.trim().toUpperCase()
}
