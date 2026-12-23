import { describe, expect, it } from 'vitest'
import {
  applyPendingQueueToItems,
  buildPendingMovementRecords,
  buildPendingSaleRecords,
  isLikelyNetworkError
} from './offlineVault'
import type { CatalogItem, PendingOfflineAction } from '../types/api'

const baseItems: CatalogItem[] = [
  {
    id: 'item-1',
    storeId: 'store-1',
    name: 'Pearl Butterfly Claw Clip',
    category: 'Hair Clips',
    pricePaise: 12000,
    costPaise: 5500,
    quantity: 8,
    lowStockThreshold: 3,
    imagePath: null,
    imageUrl: null,
    imageSizeBytes: 0,
    notes: null,
    isActive: true,
    createdAt: '2026-12-18T10:00:00Z',
    updatedAt: '2026-12-18T10:00:00Z'
  },
  {
    id: 'item-2',
    storeId: 'store-1',
    name: 'Honey Bee Keychain',
    category: 'Keychains',
    pricePaise: 15000,
    costPaise: 6500,
    quantity: 5,
    lowStockThreshold: 2,
    imagePath: null,
    imageUrl: null,
    imageSizeBytes: 0,
    notes: null,
    isActive: true,
    createdAt: '2026-12-18T10:00:00Z',
    updatedAt: '2026-12-18T10:00:00Z'
  }
]

const queue: PendingOfflineAction[] = [
  {
    id: 'q-1',
    type: 'sale',
    storeId: 'store-1',
    paymentMethod: 'Cash',
    lines: [
      {
        itemId: 'item-1',
        itemName: 'Pearl Butterfly Claw Clip',
        unitPricePaise: 12000,
        unitCostPaise: 5500,
        quantity: 2
      }
    ],
    note: 'Offline morning sale',
    soldByName: 'Mariyam',
    totalPaise: 24000,
    totalCostPaise: 11000,
    totalItems: 2,
    createdAt: '2026-12-18T11:00:00Z',
    syncError: null
  },
  {
    id: 'q-2',
    type: 'restock',
    storeId: 'store-1',
    itemId: 'item-2',
    itemName: 'Honey Bee Keychain',
    delta: 5,
    reason: 'Restock',
    actorName: 'Mariyam',
    createdAt: '2026-12-18T11:05:00Z',
    syncError: null
  }
]

describe('offlineVault helpers', () => {
  it('applies queued offline sales and restocks to cached catalog stock', () => {
    const adjusted = applyPendingQueueToItems(baseItems, queue)
    expect(adjusted.find((i) => i.id === 'item-1')?.quantity).toBe(6)
    expect(adjusted.find((i) => i.id === 'item-2')?.quantity).toBe(10)
  })

  it('builds pending sale records marked isPendingSync with admin cost info and strips cost when hidden', () => {
    const adminPendingSales = buildPendingSaleRecords(queue, true)
    expect(adminPendingSales).toHaveLength(1)
    expect(adminPendingSales[0].isPendingSync).toBe(true)
    expect(adminPendingSales[0].totalPaise).toBe(24000)
    expect(adminPendingSales[0].totalCostPaise).toBe(11000)
    expect(adminPendingSales[0].items[0].lineCostPaise).toBe(11000)
    expect(adminPendingSales[0].paymentMethod).toBe('Cash')

    const keeperPendingSales = buildPendingSaleRecords(queue, false)
    expect(keeperPendingSales[0].totalCostPaise).toBeNull()
    expect(keeperPendingSales[0].items[0].lineCostPaise).toBeNull()
  })

  it('builds pending stock movements with accurate running balance', () => {
    const movements = buildPendingMovementRecords(baseItems, queue)
    expect(movements).toHaveLength(2)
    expect(movements[0]).toMatchObject({ itemId: 'item-2', delta: 5, balanceAfter: 10, isPendingSync: true })
    expect(movements[1]).toMatchObject({ itemId: 'item-1', delta: -2, balanceAfter: 6, isPendingSync: true })
  })

  it('detects network errors cleanly without misclassifying business errors', () => {
    expect(isLikelyNetworkError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isLikelyNetworkError(new Error('Insufficient stock for clip'))).toBe(false)
  })
})
