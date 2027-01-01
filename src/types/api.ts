export type StoreRole = 'Owner' | 'Manager' | 'Keeper'
export type PaymentMethod = 'Cash' | 'UPI'
export type LedgerPaymentMethod = 'Cash' | 'UPI' | 'Other'
export type SaleStatus = 'Completed' | 'Voided'
export type StockReason =
  | 'InitialStock'
  | 'Restock'
  | 'Sale'
  | 'VoidRestore'
  | 'ManualAdjust'
  | 'SaleEdit'

export type StockLossType = 'Damaged' | 'Lost' | 'Sample' | 'StallUse' | 'ManualAdjust'

export interface Store {
  id: string
  name: string
  slug: string
  location: string | null
  currencySymbol: string
  joinCode: string
  allowKeeperCatalogEdit: boolean
  role: StoreRole
  createdAt: string
}

export interface StoreMember {
  id: string
  storeId: string
  userId: string
  fullName: string
  email: string | null
  role: StoreRole
  isActive: boolean
  createdAt: string
}

export interface StoreCategory {
  id: string
  storeId: string
  name: string
  sortOrder: number
  createdAt: string
}

export interface CatalogItem {
  id: string
  storeId: string
  name: string
  category: string
  pricePaise: number
  costPaise: number | null
  quantity: number
  lowStockThreshold: number
  imagePath: string | null
  imageUrl: string | null
  imageSizeBytes: number
  notes: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface SaleItemLine {
  id: string
  saleId: string
  itemId: string | null
  itemNameSnapshot: string
  unitPricePaise: number
  unitCostPaise?: number | null
  quantity: number
  lineTotalPaise: number
  lineCostPaise?: number | null
}

export interface SaleRecord {
  id: string
  storeId: string
  soldByName: string
  paymentMethod: PaymentMethod
  subtotalPaise?: number | null
  discountPaise?: number
  totalPaise: number
  totalCostPaise?: number | null
  totalItems: number
  note: string | null
  status: SaleStatus
  voidedAt: string | null
  editedAt?: string | null
  editNote?: string | null
  createdAt: string
  items: SaleItemLine[]
  isPendingSync?: boolean
  syncError?: string | null
}

export interface TopSellingItem {
  itemKey: string
  itemId: string | null
  itemName: string
  unitsSold: number
  ordersCount: number
  grossRevenuePaise: number
  revenuePaise: number
  costPaise: number | null
  profitPaise: number | null
  unitSharePercent: number
  revenueSharePercent: number
}

export interface StockMovement {
  id: string
  storeId: string
  itemId: string | null
  itemNameSnapshot: string
  actorName: string
  delta: number
  balanceAfter: number
  reason: StockReason
  lossType?: StockLossType | null
  costImpactPaise?: number | null
  expenseId?: string | null
  note?: string | null
  referenceSaleId: string | null
  createdAt: string
  isPendingSync?: boolean
}

export interface PendingOfflineSaleLine {
  itemId: string
  itemName: string
  unitPricePaise: number
  unitCostPaise?: number | null
  quantity: number
}

export type PendingOfflineAction =
  | {
      id: string
      type: 'sale'
      storeId: string
      paymentMethod: PaymentMethod
      lines: PendingOfflineSaleLine[]
      note: string | null
      soldByName: string
      subtotalPaise?: number
      discountPaise?: number
      totalPaise: number
      totalCostPaise?: number | null
      totalItems: number
      createdAt: string
      syncError: string | null
    }
  | {
      id: string
      type: 'restock'
      storeId: string
      itemId: string
      itemName: string
      delta: number
      reason: 'Restock' | 'ManualAdjust'
      actorName: string
      createdAt: string
      syncError: string | null
    }

export interface StoreExpense {
  id: string
  storeId: string
  category: string
  title: string
  amountPaise: number
  paymentMethod: LedgerPaymentMethod
  note: string | null
  incurredAt: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface StoreExpenseType {
  id: string
  storeId: string
  name: string
  sortOrder: number
  createdAt: string
}

export interface StoreCostSettlement {
  id: string
  storeId: string
  amountPaise: number
  paymentMethod: LedgerPaymentMethod
  note: string | null
  settledAt: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export type CashMovementType = 'CashOut' | 'CashIn'

export interface StoreCashMovement {
  id: string
  storeId: string
  movementType: CashMovementType
  amountPaise: number
  title: string
  note: string | null
  occurredAt: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface StoreCashClosing {
  id: string
  storeId: string
  closingDate: string
  openingFloatPaise: number
  cashSalesPaise: number
  cashExpensesPaise: number
  cashSettlementsPaise: number
  ownerCashInPaise: number
  ownerCashOutPaise: number
  expectedCashPaise: number
  countedCashPaise: number
  variancePaise: number
  note: string | null
  closedAt: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface CartEntry {
  item: CatalogItem
  quantity: number
}
