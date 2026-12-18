import { describe, expect, it } from 'vitest'
import {
  buildSalesCsv,
  clampCartQuantity,
  computeCartSummary,
  computeSalesBreakdown,
  formatMoney,
  getStockStatus,
  isValidPaymentMethod,
  mergeDisplayCategories,
  normalizeCategoryName,
  normalizeJoinCode,
  parsePriceToPaise,
  validateImageFileHeader
} from './validation'
import type { CatalogItem, SaleRecord } from '../types/api'

const sampleItem: CatalogItem = {
  id: 'item-1',
  storeId: 'store-1',
  name: 'Butterfly Hair Claw',
  category: 'Hair Clips',
  pricePaise: 14900,
  quantity: 6,
  lowStockThreshold: 3,
  imagePath: null,
  imageUrl: null,
  imageSizeBytes: 0,
  notes: null,
  isActive: true,
  createdAt: '2026-12-18T00:00:00Z',
  updatedAt: '2026-12-18T00:00:00Z'
}

describe('price & money helpers', () => {
  it('parses decimal and whole rupee strings into integer paise cleanly', () => {
    expect(parsePriceToPaise('120')).toBe(12000)
    expect(parsePriceToPaise('₹49.50')).toBe(4950)
    expect(parsePriceToPaise('0')).toBe(0)
    expect(Number.isNaN(parsePriceToPaise(''))).toBe(true)
    expect(Number.isNaN(parsePriceToPaise(-5))).toBe(true)
  })

  it('formats money neatly in INR', () => {
    expect(formatMoney(12000, '₹')).toBe('₹120')
    expect(formatMoney(4950, '₹')).toBe('₹49.50')
  })
})

describe('image magic-byte validation', () => {
  it('accepts valid JPEG, PNG, and WebP headers', () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])

    expect(validateImageFileHeader(jpg, 'image/jpeg', 'clip.jpg')).toBeNull()
    expect(validateImageFileHeader(png, 'image/png', 'clip.png')).toBeNull()
    expect(validateImageFileHeader(webp, 'image/webp', 'clip.webp')).toBeNull()
  })

  it('rejects spoofed extension or invalid header bytes', () => {
    const fake = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]) // %PDF
    expect(validateImageFileHeader(fake, 'image/jpeg', 'clip.jpg')).not.toBeNull()
    expect(validateImageFileHeader(fake, 'image/png', 'script.svg')).not.toBeNull()
  })
})

describe('cart, stock & payment helpers', () => {
  it('computes stock badge levels accurately', () => {
    expect(getStockStatus({ quantity: 0, lowStockThreshold: 3 })).toBe('out')
    expect(getStockStatus({ quantity: 3, lowStockThreshold: 3 })).toBe('low')
    expect(getStockStatus({ quantity: 8, lowStockThreshold: 3 })).toBe('ok')
  })

  it('clamps cart quantity to available stock', () => {
    expect(clampCartQuantity(10, 4)).toBe(4)
    expect(clampCartQuantity(-2, 4)).toBe(0)
    expect(clampCartQuantity(2, 0)).toBe(0)
  })

  it('summarizes cart totals and flags stock overflows', () => {
    const okSummary = computeCartSummary([{ item: sampleItem, quantity: 2 }])
    expect(okSummary).toEqual({ totalPaise: 29800, totalItems: 2, hasInvalidQty: false })

    const overSummary = computeCartSummary([{ item: sampleItem, quantity: 9 }])
    expect(overSummary.hasInvalidQty).toBe(true)
  })

  it('allows only Cash and UPI payment methods', () => {
    expect(isValidPaymentMethod('Cash')).toBe(true)
    expect(isValidPaymentMethod('UPI')).toBe(true)
    expect(isValidPaymentMethod('Card')).toBe(false)
  })

  it('normalizes store join codes', () => {
    expect(normalizeJoinCode('  pb-8k2m9p  ')).toBe('PB-8K2M9P')
  })
})

describe('sales breakdown & CSV export', () => {
  const sales: SaleRecord[] = [
    {
      id: 'sale-1',
      storeId: 'store-1',
      soldByName: 'Mariyam',
      paymentMethod: 'Cash',
      totalPaise: 15000,
      totalItems: 2,
      note: 'Stall front',
      status: 'Completed',
      voidedAt: null,
      createdAt: '2026-12-18T10:00:00Z',
      items: [
        {
          id: 'si-1',
          saleId: 'sale-1',
          itemId: 'item-1',
          itemNameSnapshot: 'Butterfly Clip',
          unitPricePaise: 7500,
          quantity: 2,
          lineTotalPaise: 15000
        }
      ]
    },
    {
      id: 'sale-2',
      storeId: 'store-1',
      soldByName: 'Ayesha',
      paymentMethod: 'UPI',
      totalPaise: 25000,
      totalItems: 1,
      note: null,
      status: 'Completed',
      voidedAt: null,
      createdAt: '2026-12-18T11:00:00Z',
      items: []
    },
    {
      id: 'sale-3',
      storeId: 'store-1',
      soldByName: 'Ayesha',
      paymentMethod: 'Cash',
      totalPaise: 9900,
      totalItems: 1,
      note: 'Mistake',
      status: 'Voided',
      voidedAt: '2026-12-18T11:10:00Z',
      createdAt: '2026-12-18T11:05:00Z',
      items: []
    }
  ]

  it('excludes voided sales from cash and UPI revenue totals', () => {
    expect(computeSalesBreakdown(sales)).toEqual({
      completedCount: 2,
      voidedCount: 1,
      totalRevenuePaise: 40000,
      cashRevenuePaise: 15000,
      upiRevenuePaise: 25000,
      totalUnitsSold: 3
    })
  })

  it('exports valid CSV rows with line item summary', () => {
    const csv = buildSalesCsv(sales, '₹')
    expect(csv).toContain('Payment Method')
    expect(csv).toContain('Butterfly Clip x2 (₹150)')
    expect(csv).toContain('UPI')
  })
})

describe('custom category helpers', () => {
  it('normalizes category names safely', () => {
    expect(normalizeCategoryName('  Cold   Drinks  ')).toBe('Cold Drinks')
    expect(normalizeCategoryName('   ')).toBe('General')
  })

  it('preserves user sort order and appends deduplicated item categories', () => {
    const merged = mergeDisplayCategories(
      [
        { name: 'Snacks', sortOrder: 1 },
        { name: 'Cold Drinks', sortOrder: 0 }
      ],
      [{ category: 'snacks' }, { category: 'Stationery' }, { category: '' }]
    )
    expect(merged).toEqual(['Cold Drinks', 'Snacks', 'Stationery'])
  })
})
