import type { CartEntry, CatalogItem, PaymentMethod, SaleRecord, StoreCategory } from '../types/api'

export const ALLOWED_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp']
export const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
export const MAX_RAW_IMAGE_BYTES = 12 * 1024 * 1024

export function normalizeCategoryName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ')
  return cleaned || 'General'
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

export function computeSalesBreakdown(
  sales: Pick<SaleRecord, 'status' | 'paymentMethod' | 'totalPaise' | 'totalCostPaise' | 'totalItems' | 'items'>[]
): {
  completedCount: number
  voidedCount: number
  totalRevenuePaise: number
  totalCostPaise: number
  totalProfitPaise: number
  profitMarginPercent: number
  uncostedUnitsSold: number
  cashRevenuePaise: number
  upiRevenuePaise: number
  totalUnitsSold: number
} {
  let completedCount = 0
  let voidedCount = 0
  let totalRevenuePaise = 0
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
    totalUnitsSold += sale.totalItems
    const costInfo = getSaleCostPaise(sale)
    totalCostPaise += costInfo.costPaise
    uncostedUnitsSold += costInfo.uncostedUnits
    if (sale.paymentMethod === 'Cash') cashRevenuePaise += sale.totalPaise
    if (sale.paymentMethod === 'UPI') upiRevenuePaise += sale.totalPaise
  }

  const totalProfitPaise = totalRevenuePaise - totalCostPaise
  const profitMarginPercent = totalRevenuePaise > 0 ? (totalProfitPaise / totalRevenuePaise) * 100 : 0

  return {
    completedCount,
    voidedCount,
    totalRevenuePaise,
    totalCostPaise,
    totalProfitPaise,
    profitMarginPercent,
    uncostedUnitsSold,
    cashRevenuePaise,
    upiRevenuePaise,
    totalUnitsSold
  }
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
    `Total (${currencySymbol})`
  ]
  if (includeCostColumns) {
    headerFields.push(`Cost (${currencySymbol})`, `Profit (${currencySymbol})`)
  }
  headerFields.push('Line Items', 'Note')
  const header = headerFields.join(',')

  const rows = sales.map((s) => {
    const lineSummary = s.items
      .map((i) => `${i.itemNameSnapshot} x${i.quantity} (${formatMoney(i.lineTotalPaise, currencySymbol)})`)
      .join(' | ')

    const cells = [
      escapeCsv(s.id),
      escapeCsv(new Date(s.createdAt).toLocaleString('en-IN')),
      escapeCsv(s.status),
      escapeCsv(s.paymentMethod),
      escapeCsv(s.soldByName),
      escapeCsv(s.totalItems),
      escapeCsv((s.totalPaise / 100).toFixed(2))
    ]
    if (includeCostColumns) {
      const costInfo = getSaleCostPaise(s)
      cells.push(
        escapeCsv(costInfo.hasAnyCost ? (costInfo.costPaise / 100).toFixed(2) : ''),
        escapeCsv(costInfo.hasAnyCost ? ((s.totalPaise - costInfo.costPaise) / 100).toFixed(2) : '')
      )
    }
    cells.push(escapeCsv(lineSummary), escapeCsv(s.note ?? ''))

    return cells.join(',')
  })

  return [header, ...rows].join('\n')
}

export function isValidPaymentMethod(value: string): value is PaymentMethod {
  return value === 'Cash' || value === 'UPI'
}

export function normalizeJoinCode(raw: string): string {
  return raw.trim().toUpperCase()
}
