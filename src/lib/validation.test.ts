import { describe, expect, it } from 'vitest'
import {
  buildExpensesCsv,
  buildRestockShoppingText,
  buildSalesCsv,
  buildSettlementsCsv,
  buildTopSellingCsv,
  clampCartQuantity,
  computeCartSummary,
  computeCashChange,
  computeCashChangeSuggestions,
  computeCashDrawerSummary,
  computeExpenseCategoryBreakdown,
  computeRestockShoppingList,
  computeSalesBreakdown,
  computeSalesTimeHeatmap,
  computeSaleSubtotalPaise,
  computeTopSellingItems,
  computeUnitMargin,
  formatMoney,
  getStockStatus,
  isValidPaymentMethod,
  mergeDisplayCategories,
  mergeDisplayExpenseTypes,
  normalizeCategoryName,
  normalizeExpenseTypeName,
  normalizeJoinCode,
  parseOptionalCostToPaise,
  parsePriceToPaise,
  sanitizeDecimalInput,
  validateImageFileHeader
} from './validation'
import type { CatalogItem, SaleRecord, StoreCostSettlement, StoreExpense } from '../types/api'

const sampleItem: CatalogItem = {
  id: 'item-1',
  storeId: 'store-1',
  name: 'Butterfly Hair Claw',
  category: 'Hair Clips',
  pricePaise: 14900,
  costPaise: 7000,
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

  it('parses optional product cost and computes unit margin', () => {
    expect(parseOptionalCostToPaise('')).toBeNull()
    expect(parseOptionalCostToPaise('   ')).toBeNull()
    expect(parseOptionalCostToPaise('60')).toBe(6000)
    expect(parseOptionalCostToPaise('0')).toBe(0)
    expect(Number.isNaN(parseOptionalCostToPaise(-10) ?? NaN)).toBe(true)
    expect(computeUnitMargin(12000, null)).toBeNull()
    expect(computeUnitMargin(12000, 6000)).toEqual({ profitPaise: 6000, marginPercent: 50 })
  })

  it('formats money neatly in INR', () => {
    expect(formatMoney(12000, '₹')).toBe('₹120')
    expect(formatMoney(4950, '₹')).toBe('₹49.50')
  })

  it('sanitizes decimal discount and price typing without blocking partial decimals or leading zeros', () => {
    expect(sanitizeDecimalInput('')).toBe('')
    expect(sanitizeDecimalInput('015')).toBe('15')
    expect(sanitizeDecimalInput('0')).toBe('0')
    expect(sanitizeDecimalInput('0.')).toBe('0.')
    expect(sanitizeDecimalInput('.5')).toBe('0.5')
    expect(sanitizeDecimalInput('₹12.509')).toBe('12.50')
    expect(sanitizeDecimalInput('12..5')).toBe('12.5')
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
      totalCostPaise: 8000,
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
          unitCostPaise: 4000,
          quantity: 2,
          lineTotalPaise: 15000,
          lineCostPaise: 8000
        }
      ]
    },
    {
      id: 'sale-2',
      storeId: 'store-1',
      soldByName: 'Ayesha',
      paymentMethod: 'UPI',
      totalPaise: 25000,
      totalCostPaise: 12000,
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
      totalCostPaise: 5000,
      totalItems: 1,
      note: 'Mistake',
      status: 'Voided',
      voidedAt: '2026-12-18T11:10:00Z',
      createdAt: '2026-12-18T11:05:00Z',
      items: []
    }
  ]

  it('excludes voided sales and computes revenue, discount, cost, expenses, profit, and pending cost totals', () => {
    expect(computeSalesBreakdown(sales)).toEqual({
      completedCount: 2,
      voidedCount: 1,
      totalRevenuePaise: 40000,
      totalDiscountPaise: 0,
      totalCostPaise: 20000,
      grossProfitPaise: 20000,
      totalExpensePaise: 0,
      expenseCount: 0,
      totalProfitPaise: 20000,
      profitMarginPercent: 50,
      uncostedUnitsSold: 0,
      totalSettledCostPaise: 0,
      settlementCount: 0,
      pendingCostToSettlePaise: 20000,
      overSettledCostPaise: 0,
      cashRevenuePaise: 15000,
      upiRevenuePaise: 25000,
      totalUnitsSold: 3
    })
  })

  it('deducts manual expenses from net profit and tracks pending cost to settle', () => {
    const expenses: StoreExpense[] = [
      {
        id: 'exp-1',
        storeId: 'store-1',
        category: 'Fuel Charge',
        title: 'Bike fuel to stall',
        amountPaise: 5000,
        paymentMethod: 'Cash',
        note: null,
        incurredAt: '2026-12-18T09:00:00Z',
        createdByName: 'Mariyam',
        createdAt: '2026-12-18T09:00:00Z',
        updatedAt: '2026-12-18T09:00:00Z'
      }
    ]
    const settlements: StoreCostSettlement[] = [
      {
        id: 'set-1',
        storeId: 'store-1',
        amountPaise: 12000,
        paymentMethod: 'UPI',
        note: 'Paid wholesale vendor',
        settledAt: '2026-12-18T12:00:00Z',
        createdByName: 'Mariyam',
        createdAt: '2026-12-18T12:00:00Z',
        updatedAt: '2026-12-18T12:00:00Z'
      }
    ]

    const result = computeSalesBreakdown(sales, expenses, settlements)
    expect(result.grossProfitPaise).toBe(20000)
    expect(result.totalExpensePaise).toBe(5000)
    expect(result.totalProfitPaise).toBe(15000)
    expect(result.profitMarginPercent).toBe(37.5)
    expect(result.totalSettledCostPaise).toBe(12000)
    expect(result.pendingCostToSettlePaise).toBe(8000)
    expect(result.overSettledCostPaise).toBe(0)

    expect(buildExpensesCsv(expenses, '₹')).toContain('Bike fuel to stall')
    expect(buildSettlementsCsv(settlements, '₹')).toContain('120.00')
  })

  it('tracks bargain discount amounts and computes sale subtotal accurately', () => {
    const discountedSale: SaleRecord = {
      ...sales[0],
      subtotalPaise: 15000,
      discountPaise: 2000,
      totalPaise: 13000
    }
    expect(computeSaleSubtotalPaise(discountedSale)).toBe(15000)
    expect(computeSalesBreakdown([discountedSale])).toMatchObject({
      totalRevenuePaise: 13000,
      totalDiscountPaise: 2000,
      totalProfitPaise: 5000
    })
  })

  it('ranks most-selling items in strictly decreasing order excluding voided sales', () => {
    const analyticsSales: SaleRecord[] = [
      {
        ...sales[0],
        items: [
          {
            id: 'a1',
            saleId: 's1',
            itemId: 'clip',
            itemNameSnapshot: 'Butterfly Clip',
            unitPricePaise: 10000,
            unitCostPaise: 4000,
            quantity: 2,
            lineTotalPaise: 20000,
            lineCostPaise: 8000
          },
          {
            id: 'a2',
            saleId: 's1',
            itemId: 'ring',
            itemNameSnapshot: 'Pearl Ring',
            unitPricePaise: 5000,
            unitCostPaise: 2000,
            quantity: 5,
            lineTotalPaise: 25000,
            lineCostPaise: 10000
          }
        ],
        totalPaise: 45000,
        discountPaise: 0
      },
      {
        ...sales[1],
        items: [
          {
            id: 'a3',
            saleId: 's2',
            itemId: 'clip',
            itemNameSnapshot: 'Butterfly Clip',
            unitPricePaise: 10000,
            unitCostPaise: 4000,
            quantity: 1,
            lineTotalPaise: 10000,
            lineCostPaise: 4000
          }
        ],
        totalPaise: 10000,
        discountPaise: 0
      },
      {
        ...sales[2],
        status: 'Voided',
        items: [
          {
            id: 'a4',
            saleId: 's3',
            itemId: 'clip',
            itemNameSnapshot: 'Butterfly Clip',
            unitPricePaise: 10000,
            unitCostPaise: 4000,
            quantity: 99,
            lineTotalPaise: 990000,
            lineCostPaise: 396000
          }
        ]
      }
    ]

    const byUnits = computeTopSellingItems(analyticsSales, 'units', true)
    expect(byUnits.map((i) => i.itemName)).toEqual(['Pearl Ring', 'Butterfly Clip'])
    expect(byUnits[0]).toMatchObject({ unitsSold: 5, ordersCount: 1, revenuePaise: 25000, profitPaise: 15000 })
    expect(byUnits[1]).toMatchObject({ unitsSold: 3, ordersCount: 2, revenuePaise: 30000, profitPaise: 18000 })

    const byRevenue = computeTopSellingItems(analyticsSales, 'revenue', false)
    expect(byRevenue.map((i) => i.itemName)).toEqual(['Butterfly Clip', 'Pearl Ring'])
    expect(byRevenue[0].profitPaise).toBeNull()

    const csv = buildTopSellingCsv(byUnits, '₹', true)
    expect(csv).toContain('Rank,Item Name,Units Sold')
    expect(csv).toContain('Pearl Ring')
    expect(csv).toContain('Profit (₹)')
  })

  it('exports valid CSV rows with line item summary and optional cost/profit columns', () => {
    const keeperCsv = buildSalesCsv(sales, '₹', false)
    expect(keeperCsv).toContain('Payment Method')
    expect(keeperCsv).toContain('Discount (₹)')
    expect(keeperCsv).not.toContain('Profit (₹)')
    expect(keeperCsv).toContain('Butterfly Clip x2 (₹150)')
    expect(keeperCsv).toContain('UPI')

    const adminCsv = buildSalesCsv(sales, '₹', true)
    expect(adminCsv).toContain('Cost (₹)')
    expect(adminCsv).toContain('Profit (₹)')
    expect(adminCsv).toContain('80.00')
    expect(adminCsv).toContain('70.00')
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

  it('normalizes and merges custom expense types with tracked expense categories', () => {
    expect(normalizeExpenseTypeName('   ')).toBe('Other')
    expect(normalizeExpenseTypeName('  Fuel   Charge ')).toBe('Fuel Charge')

    const merged = mergeDisplayExpenseTypes(
      [
        { name: 'Stall Rent', sortOrder: 1 },
        { name: 'Fuel Charge', sortOrder: 0 }
      ],
      [{ category: 'fuel charge' }, { category: 'Parking' }, { category: '' }]
    )
    expect(merged).toEqual(['Fuel Charge', 'Stall Rent', 'Parking'])
  })

  it('groups expenses by normalized type with totals, shares, and payment splits', () => {
    const expenses: StoreExpense[] = [
      {
        id: 'e1',
        storeId: 'store-1',
        category: 'Fuel Charge',
        title: 'Petrol',
        amountPaise: 30000,
        paymentMethod: 'UPI',
        note: null,
        incurredAt: '2026-12-28T09:00:00Z',
        createdByName: 'Owner',
        createdAt: '2026-12-28T09:00:00Z',
        updatedAt: '2026-12-28T09:00:00Z'
      },
      {
        id: 'e2',
        storeId: 'store-1',
        category: 'fuel  charge',
        title: 'Extra petrol',
        amountPaise: 10000,
        paymentMethod: 'Cash',
        note: null,
        incurredAt: '2026-12-28T10:00:00Z',
        createdByName: 'Owner',
        createdAt: '2026-12-28T10:00:00Z',
        updatedAt: '2026-12-28T10:00:00Z'
      },
      {
        id: 'e3',
        storeId: 'store-1',
        category: 'Packaging',
        title: 'Bags',
        amountPaise: 10000,
        paymentMethod: 'Other',
        note: null,
        incurredAt: '2026-12-28T11:00:00Z',
        createdByName: 'Owner',
        createdAt: '2026-12-28T11:00:00Z',
        updatedAt: '2026-12-28T11:00:00Z'
      }
    ]

    const breakdown = computeExpenseCategoryBreakdown(expenses)
    expect(breakdown).toEqual([
      {
        category: 'Fuel Charge',
        totalPaise: 40000,
        entryCount: 2,
        sharePercent: 80,
        cashPaise: 10000,
        upiPaise: 30000,
        otherPaise: 0
      },
      {
        category: 'Packaging',
        totalPaise: 10000,
        entryCount: 1,
        sharePercent: 20,
        cashPaise: 0,
        upiPaise: 0,
        otherPaise: 10000
      }
    ])
  })

  it('computes smart cash change note suggestions and change due', () => {
    expect(computeCashChangeSuggestions(8500)).toEqual([9000, 10000, 20000, 50000])
    expect(computeCashChangeSuggestions(12000)).toEqual([12000, 15000, 20000, 50000])
    expect(computeCashChangeSuggestions(0)).toEqual([])

    expect(computeCashChange(8500, 10000)).toEqual({
      changePaise: 1500,
      shortPaise: 0,
      isExact: false
    })
    expect(computeCashChange(8500, 5000)).toEqual({
      changePaise: 0,
      shortPaise: 3500,
      isExact: false
    })
    expect(computeCashChange(8500, 8500)).toEqual({
      changePaise: 0,
      shortPaise: 0,
      isExact: true
    })
  })

  it('calculates end-of-day expected cash drawer balance excluding UPI and respecting roles', () => {
    const drawer = computeCashDrawerSummary({
      openingFloatPaise: 50000,
      sales: [
        { status: 'Completed', paymentMethod: 'Cash', totalPaise: 30000 },
        { status: 'Completed', paymentMethod: 'UPI', totalPaise: 40000 },
        { status: 'Voided', paymentMethod: 'Cash', totalPaise: 10000 }
      ],
      expenses: [
        { paymentMethod: 'Cash', amountPaise: 12000 },
        { paymentMethod: 'UPI', amountPaise: 8000 }
      ],
      settlements: [{ paymentMethod: 'Cash', amountPaise: 15000 }],
      cashMovements: [
        { movementType: 'CashIn', amountPaise: 20000 },
        { movementType: 'CashOut', amountPaise: 10000 }
      ],
      includeAdminDeductions: true
    })

    expect(drawer.cashSalesPaise).toBe(30000)
    expect(drawer.upiSalesPaise).toBe(40000)
    expect(drawer.cashExpensesPaise).toBe(12000)
    expect(drawer.cashSettlementsPaise).toBe(15000)
    expect(drawer.ownerCashInPaise).toBe(20000)
    expect(drawer.ownerCashOutPaise).toBe(10000)
    expect(drawer.expectedCashPaise).toBe(63000)
  })

  it('builds a prioritized low-stock shopping list and WhatsApp share text', () => {
    const items: CatalogItem[] = [
      { ...sampleItem, id: 'ok-1', name: 'Ok Item', quantity: 10, lowStockThreshold: 5 },
      { ...sampleItem, id: 'low-1', name: 'Low Hair Clip', quantity: 2, lowStockThreshold: 5, costPaise: 4000 },
      { ...sampleItem, id: 'out-1', name: 'Out Keychain', quantity: 0, lowStockThreshold: 3, costPaise: 5000 }
    ]

    const list = computeRestockShoppingList(items)
    expect(list.map((r) => [r.item.id, r.status, r.suggestedQty, r.estCostPaise])).toEqual([
      ['out-1', 'out', 8, 40000],
      ['low-1', 'low', 8, 32000]
    ])

    const text = buildRestockShoppingText(list, 'Main Stall', '₹', true)
    expect(text).toContain('*POPSPOT Restock List — Main Stall*')
    expect(text).toContain('Out Keychain')
    expect(text).toContain('Total to buy: 2 items · 16 pcs')
  })

  it('groups completed sales into day-of-week and peak hour heatmap', () => {
    const tuesdayEvening = new Date(2026, 11, 29, 18, 15).toISOString() // Tue 6 PM
    const tuesdayEvening2 = new Date(2026, 11, 29, 18, 45).toISOString() // Tue 6 PM
    const sundayMorning = new Date(2026, 11, 27, 10, 0).toISOString() // Sun 10 AM

    const makeSale = (id: string, createdAt: string, totalPaise: number, status: 'Completed' | 'Voided' = 'Completed'): SaleRecord => ({
      id,
      storeId: 'store-1',
      soldByName: 'Mariyam',
      paymentMethod: 'Cash',
      totalPaise,
      totalCostPaise: Math.round(totalPaise / 2),
      totalItems: 1,
      note: null,
      status,
      voidedAt: null,
      createdAt,
      items: []
    })

    const heatmap = computeSalesTimeHeatmap(
      [
        makeSale('s1', tuesdayEvening, 15000),
        makeSale('s2', tuesdayEvening2, 20000),
        makeSale('s3', sundayMorning, 10000),
        makeSale('s4', sundayMorning, 99900, 'Voided')
      ],
      true
    )

    expect(heatmap.totalSalesAnalyzed).toBe(3)
    expect(heatmap.bestDay?.label).toBe('Tue')
    expect(heatmap.bestDay?.revenuePaise).toBe(35000)
    expect(heatmap.bestDay?.profitPaise).toBe(17500)
    expect(heatmap.peakHour?.hour).toBe(18)
    expect(heatmap.peakHour?.ordersCount).toBe(2)
    expect(heatmap.peakSlot).toEqual({
      dayLabel: 'Tue',
      slotLabel: '6p-9p',
      ordersCount: 2,
      revenuePaise: 35000
    })
  })
})
