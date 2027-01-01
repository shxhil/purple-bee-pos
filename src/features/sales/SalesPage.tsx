import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownUp,
  Ban,
  Banknote,
  ChevronRight,
  Download,
  Flame,
  Fuel,
  HandCoins,
  Pencil,
  Plus,
  ReceiptIndianRupee,
  RotateCcw,
  Settings2,
  Smartphone,
  Tag,
  Trash2,
  TrendingUp,
  Trophy,
  Wallet
} from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import {
  archiveStoreCashClosing,
  archiveStoreExpense,
  fetchStockMovements,
  fetchStoreCashClosings,
  fetchStoreCashMovements,
  fetchStoreCostSettlements,
  fetchStoreExpenseTypes,
  fetchStoreExpenses,
  fetchStoreItems,
  fetchStoreSales,
  voidSale
} from '../../lib/posService'
import { supabase } from '../../lib/supabase'
import {
  buildExpensesCsv,
  buildSalesCsv,
  buildSettlementsCsv,
  buildTopSellingCsv,
  computeCashDrawerSummary,
  computeExpenseCategoryBreakdown,
  computeSaleSubtotalPaise,
  computeSalesBreakdown,
  computeTopSellingItems,
  formatMoney,
  getSaleCostPaise
} from '../../lib/validation'
import type {
  CashMovementType,
  PaymentMethod,
  SaleRecord,
  StockLossType,
  StoreCashClosing,
  StoreCashMovement,
  StoreCostSettlement,
  StoreExpense
} from '../../types/api'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  PageLoader
} from '../../components/ui/UiPrimitives'
import { CashDrawerModal } from './CashDrawerModal'
import { CashOwnerMovementModal } from './CashOwnerMovementModal'
import { EditSaleModal } from './EditSaleModal'
import { ExpenseModal, SettlementModal } from './ExpenseAndSettlementModals'
import { ExpenseDetailsModal } from './ExpenseDetailsModal'
import { ExpenseTypeManagerModal } from './ExpenseTypeManagerModal'
import { PeakHeatmapPanel } from './PeakHeatmapPanel'

type SalesTab =
  | 'sales'
  | 'top'
  | 'heatmap'
  | 'cashbox'
  | 'expenses'
  | 'settlements'
  | 'voided'
  | 'movements'

const LOSS_TYPE_LABELS: Record<StockLossType, string> = {
  Damaged: 'Damaged Stock',
  Lost: 'Lost / Shrinkage',
  Sample: 'Free Sample',
  StallUse: 'Stall Use',
  ManualAdjust: 'Manual Adjust'
}

const MOVEMENT_REASON_LABELS: Record<string, string> = {
  InitialStock: 'Initial Stock',
  Restock: 'Restock',
  Sale: 'Sale',
  VoidRestore: 'Void Restore',
  ManualAdjust: 'Manual Adjust',
  SaleEdit: 'Sale Edit'
}

export function SalesPage() {
  const { user, activeStore } = useAuth()
  const queryClient = useQueryClient()

  const storeId = activeStore?.id ?? ''
  const currency = activeStore?.currencySymbol ?? '₹'
  const isAdmin = activeStore?.role === 'Owner' || activeStore?.role === 'Manager'
  const canEdit = isAdmin
  const canVoid = isAdmin
  const actorName =
    (typeof user?.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()) ||
    user?.email?.split('@')[0] ||
    'Owner'

  const [tab, setTab] = useState<SalesTab>('sales')
  const [dateRange, setDateRange] = useState<'today' | 'yesterday' | '7d' | 'all'>('today')
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All')
  const [topSortBy, setTopSortBy] = useState<'units' | 'revenue'>('units')
  const [voidTarget, setVoidTarget] = useState<SaleRecord | null>(null)
  const [editTarget, setEditTarget] = useState<SaleRecord | null>(null)
  const [expenseModalOpen, setExpenseModalOpen] = useState(false)
  const [editingExpense, setEditingExpense] = useState<StoreExpense | null>(null)
  const [expenseDefaultCategory, setExpenseDefaultCategory] = useState<string | undefined>(
    undefined
  )
  const [expenseDetailsOpen, setExpenseDetailsOpen] = useState(false)
  const [focusedExpense, setFocusedExpense] = useState<StoreExpense | null>(null)
  const [expenseTypeManagerOpen, setExpenseTypeManagerOpen] = useState(false)
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<StoreExpense | null>(null)
  const [settlementModalOpen, setSettlementModalOpen] = useState(false)
  const [editingSettlement, setEditingSettlement] = useState<StoreCostSettlement | null>(null)
  const [cashDrawerOpen, setCashDrawerOpen] = useState(false)
  const [deleteClosingTarget, setDeleteClosingTarget] = useState<StoreCashClosing | null>(null)
  const [ownerCashModalOpen, setOwnerCashModalOpen] = useState(false)
  const [editingOwnerCash, setEditingOwnerCash] = useState<StoreCashMovement | null>(null)
  const [ownerCashDefaultType, setOwnerCashDefaultType] = useState<CashMovementType>('CashOut')

  const { data: sales = [], isLoading } = useQuery({
    queryKey: ['sales', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreSales(storeId, 200, isAdmin),
    enabled: Boolean(storeId)
  })

  const { data: expenses = [] } = useQuery({
    queryKey: ['expenses', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreExpenses(storeId, isAdmin),
    enabled: Boolean(storeId && isAdmin)
  })

  const { data: expenseTypes = [] } = useQuery({
    queryKey: ['expense-types', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreExpenseTypes(storeId, isAdmin),
    enabled: Boolean(storeId && isAdmin)
  })

  const { data: settlements = [] } = useQuery({
    queryKey: ['cost-settlements', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreCostSettlements(storeId, isAdmin),
    enabled: Boolean(storeId && isAdmin)
  })

  const { data: cashClosings = [] } = useQuery({
    queryKey: ['cash-closings', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreCashClosings(storeId, isAdmin),
    enabled: Boolean(storeId && isAdmin)
  })

  const { data: cashMovements = [] } = useQuery({
    queryKey: ['cash-movements', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreCashMovements(storeId, isAdmin),
    enabled: Boolean(storeId && isAdmin)
  })

  const { data: catalogItems = [] } = useQuery({
    queryKey: ['items', storeId, false, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreItems(storeId, false, isAdmin),
    enabled: Boolean(storeId && isAdmin)
  })

  const { data: movements = [], isLoading: loadingMovements } = useQuery({
    queryKey: ['stock-movements', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStockMovements(storeId, 100, isAdmin),
    enabled: Boolean(storeId && tab === 'movements')
  })

  useEffect(() => {
    if (!storeId) return
    const channel = supabase
      .channel(`store-sales:${storeId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sales', filter: `store_id=eq.${storeId}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['sales', storeId] })
        }
      )
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [storeId, queryClient])

  const {
    filteredByDate,
    filteredExpenses,
    filteredSettlements,
    filteredCashClosings,
    filteredCashMovements,
    yesterdayCompletedCount,
    weekCompletedCount
  } = useMemo(() => {
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000
    const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000

    const inRange = (isoDate: string) => {
      const ts = new Date(isoDate).getTime()
      if (dateRange === 'today') return ts >= startOfToday
      if (dateRange === 'yesterday') return ts >= startOfYesterday && ts < startOfToday
      if (dateRange === '7d') return ts >= sevenDaysAgo
      return true
    }

    let yCount = 0
    let wCount = 0
    const matched = sales.filter((sale) => {
      const ts = new Date(sale.createdAt).getTime()
      if (sale.status === 'Completed') {
        if (ts >= startOfYesterday && ts < startOfToday) yCount += 1
        if (ts >= sevenDaysAgo) wCount += 1
      }
      return inRange(sale.createdAt)
    })

    return {
      filteredByDate: matched,
      filteredExpenses: expenses.filter((exp) => inRange(exp.incurredAt)),
      filteredSettlements: settlements.filter((settle) => inRange(settle.settledAt)),
      filteredCashClosings: cashClosings.filter((closing) => inRange(closing.closedAt)),
      filteredCashMovements: cashMovements.filter((mv) => inRange(mv.occurredAt)),
      yesterdayCompletedCount: yCount,
      weekCompletedCount: wCount
    }
  }, [sales, expenses, settlements, cashClosings, cashMovements, dateRange])

  const breakdown = useMemo(
    () => computeSalesBreakdown(filteredByDate, filteredExpenses, filteredSettlements),
    [filteredByDate, filteredExpenses, filteredSettlements]
  )

  const cashDrawerSummary = useMemo(
    () =>
      computeCashDrawerSummary({
        openingFloatPaise: 0,
        sales: filteredByDate,
        expenses: filteredExpenses,
        settlements: filteredSettlements,
        cashMovements: filteredCashMovements,
        includeAdminDeductions: isAdmin
      }),
    [filteredByDate, filteredExpenses, filteredSettlements, filteredCashMovements, isAdmin]
  )

  const overallBreakdown = useMemo(
    () => computeSalesBreakdown(sales, expenses, settlements),
    [sales, expenses, settlements]
  )

  const expenseCategoryBreakdown = useMemo(
    () => computeExpenseCategoryBreakdown(filteredExpenses),
    [filteredExpenses]
  )

  const dateRangeLabel =
    dateRange === 'today'
      ? 'Today'
      : dateRange === 'yesterday'
        ? 'Yesterday'
        : dateRange === '7d'
          ? 'Last 7 Days'
          : 'All Time'

  const resolvedFocusedExpense = useMemo(() => {
    if (!focusedExpense) return null
    return expenses.find((item) => item.id === focusedExpense.id) ?? focusedExpense
  }, [focusedExpense, expenses])

  const filteredByPayment = useMemo(() => {
    if (paymentFilter === 'All') return filteredByDate
    return filteredByDate.filter((s) => s.paymentMethod === paymentFilter)
  }, [filteredByDate, paymentFilter])

  const completedSales = useMemo(
    () => filteredByPayment.filter((s) => s.status === 'Completed'),
    [filteredByPayment]
  )

  const voidedSales = useMemo(
    () => filteredByPayment.filter((s) => s.status === 'Voided'),
    [filteredByPayment]
  )

  const topSellingItems = useMemo(
    () => computeTopSellingItems(completedSales, topSortBy, isAdmin),
    [completedSales, topSortBy, isAdmin]
  )

  const topMetricMax = useMemo(() => {
    if (topSellingItems.length === 0) return 1
    return topSortBy === 'revenue'
      ? Math.max(1, topSellingItems[0].revenuePaise)
      : Math.max(1, topSellingItems[0].unitsSold)
  }, [topSellingItems, topSortBy])

  const voidMutation = useMutation({
    mutationFn: (saleId: string) => voidSale(saleId),
    onSuccess: () => {
      setVoidTarget(null)
      queryClient.invalidateQueries({ queryKey: ['sales', storeId] })
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
      queryClient.invalidateQueries({ queryKey: ['stock-movements', storeId] })
    }
  })

  const archiveExpenseMutation = useMutation({
    mutationFn: (expenseId: string) => archiveStoreExpense(expenseId),
    onSuccess: () => {
      setDeleteExpenseTarget(null)
      setFocusedExpense(null)
      queryClient.invalidateQueries({ queryKey: ['expenses', storeId] })
    }
  })

  const archiveClosingMutation = useMutation({
    mutationFn: (closingId: string) => archiveStoreCashClosing(closingId),
    onSuccess: () => {
      setDeleteClosingTarget(null)
      queryClient.invalidateQueries({ queryKey: ['cash-closings', storeId] })
    }
  })

  const handleExportCsv = () => {
    const isTopTab = tab === 'top'
    const isVoidTab = tab === 'voided'
    const isExpenseTab = tab === 'expenses'
    const isSettlementTab = tab === 'settlements'
    const isCashBoxTab = tab === 'cashbox'

    const cashBoxCsv = isCashBoxTab
      ? [
          `Closed At,Date,Opening Float (${currency}),Cash Sales (${currency}),Owner Cash In (${currency}),Cash Expenses (${currency}),Cash Cost Paid (${currency}),Owner Cash Taken (${currency}),Expected Cash (${currency}),Counted Cash (${currency}),Variance (${currency}),Recorded By,Note`,
          ...filteredCashClosings.map((c) =>
            [
              `"${new Date(c.closedAt).toLocaleString('en-IN')}"`,
              c.closingDate,
              (c.openingFloatPaise / 100).toFixed(2),
              (c.cashSalesPaise / 100).toFixed(2),
              (c.ownerCashInPaise / 100).toFixed(2),
              (c.cashExpensesPaise / 100).toFixed(2),
              (c.cashSettlementsPaise / 100).toFixed(2),
              (c.ownerCashOutPaise / 100).toFixed(2),
              (c.expectedCashPaise / 100).toFixed(2),
              (c.countedCashPaise / 100).toFixed(2),
              (c.variancePaise / 100).toFixed(2),
              `"${(c.createdByName || 'Owner').replace(/"/g, '""')}"`,
              `"${(c.note || '').replace(/"/g, '""')}"`
            ].join(',')
          ),
          ...(filteredCashMovements.length > 0
            ? [
                '',
                `Owner Cash Date,Type,Reason,Amount (${currency}),Recorded By,Note`,
                ...filteredCashMovements.map((m) =>
                  [
                    `"${new Date(m.occurredAt).toLocaleString('en-IN')}"`,
                    m.movementType === 'CashOut' ? 'Cash Taken (- Box)' : 'Cash Added (+ Box)',
                    `"${m.title.replace(/"/g, '""')}"`,
                    (m.amountPaise / 100).toFixed(2),
                    `"${(m.createdByName || 'Owner').replace(/"/g, '""')}"`,
                    `"${(m.note || '').replace(/"/g, '""')}"`
                  ].join(',')
                )
              ]
            : [])
        ].join('\n')
      : ''

    const csv = isTopTab
      ? buildTopSellingCsv(topSellingItems, currency, isAdmin)
      : isExpenseTab
        ? buildExpensesCsv(filteredExpenses, currency)
        : isSettlementTab
          ? buildSettlementsCsv(filteredSettlements, currency)
          : isCashBoxTab
            ? cashBoxCsv
            : buildSalesCsv(isVoidTab ? voidedSales : completedSales, currency, isAdmin)
    const suffix = isTopTab
      ? 'top-selling'
      : isExpenseTab
        ? 'expenses'
        : isSettlementTab
          ? 'cost-settlements'
          : isCashBoxTab
            ? 'cash-drawer'
            : isVoidTab
              ? 'voided-sales'
              : 'sales'
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${activeStore?.slug ?? 'popspot'}-${suffix}-${dateRange}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const exportDisabled =
    tab === 'top'
      ? topSellingItems.length === 0
      : tab === 'expenses'
        ? filteredExpenses.length === 0
        : tab === 'settlements'
          ? filteredSettlements.length === 0
          : tab === 'cashbox'
            ? filteredCashClosings.length === 0 && filteredCashMovements.length === 0
            : tab === 'voided'
              ? voidedSales.length === 0
              : completedSales.length === 0

  if (isLoading) return <PageLoader label="Loading sales report..." />

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
            {isAdmin ? 'Sales, Cost, Expenses & Profit' : 'Sales & Closing Summary'}
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            {isAdmin
              ? 'Track sales, product cost settlements, manual fuel/other charges, and net profit for '
              : 'Cash vs UPI breakdown, top-selling items, and sale history for '}
            <strong className="text-slate-700">{activeStore?.name}</strong>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCashDrawerOpen(true)}
              >
                <Banknote className="h-4 w-4 text-emerald-700" />
                Cash Box
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingExpense(null)
                  setExpenseModalOpen(true)
                }}
              >
                <Fuel className="h-4 w-4 text-amber-700" />
                + Expense
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingSettlement(null)
                  setSettlementModalOpen(true)
                }}
              >
                <HandCoins className="h-4 w-4 text-emerald-700" />
                Settle Cost
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={exportDisabled}>
            <Download className="h-4 w-4 text-plum-700" />
            {tab === 'top'
              ? 'Export Ranking'
              : tab === 'expenses'
                ? 'Export Expenses'
                : tab === 'settlements'
                  ? 'Export Settled'
                  : tab === 'cashbox'
                    ? 'Export Cash Log'
                    : tab === 'voided'
                      ? 'Export Voided'
                      : 'Export Sales'}
          </Button>
        </div>
      </div>

      {/* Period & Payment Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="no-scrollbar inline-flex max-w-full overflow-x-auto rounded-xl border border-plum-100 bg-white p-1 shadow-sm">
          {[
            { id: 'today', label: 'Today' },
            { id: 'yesterday', label: 'Yesterday' },
            { id: '7d', label: '7 Days' },
            { id: 'all', label: 'All' }
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDateRange(opt.id as typeof dateRange)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                dateRange === opt.id
                  ? 'bg-plum-700 text-white'
                  : 'text-slate-600 hover:bg-plum-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl border border-plum-100 bg-white p-1 shadow-sm">
          {(['All', 'Cash', 'UPI'] as const).map((pm) => (
            <button
              key={pm}
              type="button"
              onClick={() => setPaymentFilter(pm)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                paymentFilter === pm
                  ? 'bg-honey-400 text-plum-950'
                  : 'text-slate-600 hover:bg-plum-50'
              }`}
            >
              {pm}
            </button>
          ))}
        </div>
      </div>

      {/* Revenue, Product Cost & Pending Settlement, Manual Expenses, and Net Profit KPIs */}
      {isAdmin ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="border-2 border-honey-400 bg-gradient-to-br from-plum-900 to-plum-950 p-4 text-white">
              <div className="text-xs font-semibold text-honey-300">Total Sales</div>
              <div className="mt-1 text-2xl font-extrabold">
                {formatMoney(breakdown.totalRevenuePaise, currency)}
              </div>
              <div className="mt-1 text-[11px] text-plum-200">
                {breakdown.completedCount} completed sale{breakdown.completedCount === 1 ? '' : 's'}
                {breakdown.totalDiscountPaise > 0
                  ? ` · ${formatMoney(breakdown.totalDiscountPaise, currency)} discount`
                  : ''}
              </div>
            </Card>

            <Card className="border-amber-200/80 bg-amber-50/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <Wallet className="h-4 w-4 text-amber-700" />
                  Product Cost
                </div>
                {breakdown.totalCostPaise > 0 || breakdown.totalSettledCostPaise > 0 ? (
                  breakdown.overSettledCostPaise > 0 ? (
                    <Badge tone="green">
                      Advance +{formatMoney(breakdown.overSettledCostPaise, currency)}
                    </Badge>
                  ) : breakdown.pendingCostToSettlePaise === 0 ? (
                    <Badge tone="green">Settled</Badge>
                  ) : (
                    <Badge tone="amber">
                      Pending {formatMoney(breakdown.pendingCostToSettlePaise, currency)}
                    </Badge>
                  )
                ) : null}
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {formatMoney(breakdown.totalCostPaise, currency)}
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                Settled:{' '}
                <strong className="text-emerald-700">
                  {formatMoney(breakdown.totalSettledCostPaise, currency)}
                </strong>{' '}
                · Pending to give:{' '}
                <strong className="text-amber-800">
                  {formatMoney(breakdown.pendingCostToSettlePaise, currency)}
                </strong>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingSettlement(null)
                    setSettlementModalOpen(true)
                  }}
                  className="text-[11px] font-bold text-plum-700 hover:underline"
                >
                  {breakdown.totalSettledCostPaise > 0
                    ? '+ Add / Edit Settled Cost'
                    : '+ Enter Settled Amount'}
                </button>
                {dateRange !== 'all' &&
                  overallBreakdown.pendingCostToSettlePaise !==
                    breakdown.pendingCostToSettlePaise && (
                    <span className="text-[10px] font-medium text-slate-500">
                      All-time pending: {formatMoney(overallBreakdown.pendingCostToSettlePaise, currency)}
                    </span>
                  )}
              </div>
            </Card>

            <Card className="border-orange-200/80 bg-orange-50/40 p-4 transition hover:border-orange-400 hover:shadow-md">
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setFocusedExpense(null)
                  setExpenseDetailsOpen(true)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setFocusedExpense(null)
                    setExpenseDetailsOpen(true)
                  }
                }}
                className="cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-plum-500"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-orange-950">
                    <Fuel className="h-4 w-4 text-orange-700" />
                    Manual Expenses
                  </div>
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-100/90 px-2 py-0.5 text-[11px] font-bold text-orange-900">
                    {breakdown.expenseCount > 0
                      ? `${breakdown.expenseCount} ${breakdown.expenseCount === 1 ? 'entry' : 'entries'}`
                      : 'View details'}
                    <ChevronRight className="h-3 w-3" />
                  </span>
                </div>
                <div className="mt-1 text-2xl font-extrabold text-slate-900">
                  {formatMoney(breakdown.totalExpensePaise, currency)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  Tap card for detailed breakdown &amp; entries
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditingExpense(null)
                    setExpenseDefaultCategory(undefined)
                    setExpenseModalOpen(true)
                  }}
                  className="text-[11px] font-bold text-plum-700 hover:underline"
                >
                  + Add Fuel / Other Expense
                </button>
                <button
                  type="button"
                  onClick={() => setExpenseTypeManagerOpen(true)}
                  className="text-[11px] font-bold text-slate-600 hover:text-plum-700 hover:underline"
                >
                  Customize Types
                </button>
              </div>
            </Card>

            <Card
              className={`p-4 ${
                breakdown.totalProfitPaise >= 0
                  ? 'border-emerald-200 bg-emerald-50/60'
                  : 'border-rose-200 bg-rose-50/60'
              }`}
            >
              <div
                className={`flex items-center gap-1.5 text-xs font-semibold ${
                  breakdown.totalProfitPaise >= 0 ? 'text-emerald-900' : 'text-rose-900'
                }`}
              >
                <TrendingUp className="h-4 w-4" />
                Net Profit
              </div>
              <div
                className={`mt-1 text-2xl font-extrabold ${
                  breakdown.totalProfitPaise >= 0 ? 'text-emerald-800' : 'text-rose-700'
                }`}
              >
                {formatMoney(breakdown.totalProfitPaise, currency)}
              </div>
              <div className="mt-1 text-[11px] font-medium text-slate-600">
                {breakdown.totalRevenuePaise > 0
                  ? `${breakdown.profitMarginPercent.toFixed(1)}% net margin`
                  : breakdown.totalExpensePaise > 0
                    ? 'After recorded expenses'
                    : 'No completed sales in range'}
                {breakdown.totalExpensePaise > 0 && breakdown.totalRevenuePaise > 0
                  ? ` · Gross ${formatMoney(breakdown.grossProfitPaise, currency)} − ${formatMoney(
                      breakdown.totalExpensePaise,
                      currency
                    )} exp`
                  : ''}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <Card className="p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                  <Banknote className="h-4 w-4 text-emerald-600" />
                  Cash Total
                </div>
                {filteredCashClosings[0] && (
                  <Badge
                    tone={
                      filteredCashClosings[0].variancePaise === 0
                        ? 'green'
                        : filteredCashClosings[0].variancePaise > 0
                          ? 'plum'
                          : 'red'
                    }
                  >
                    {filteredCashClosings[0].variancePaise === 0
                      ? 'Balanced'
                      : filteredCashClosings[0].variancePaise > 0
                        ? `+${formatMoney(filteredCashClosings[0].variancePaise, currency)}`
                        : `−${formatMoney(Math.abs(filteredCashClosings[0].variancePaise), currency)}`}
                  </Badge>
                )}
              </div>
              <div className="mt-1 text-lg font-extrabold text-slate-900">
                {formatMoney(breakdown.cashRevenuePaise, currency)}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <button
                  type="button"
                  onClick={() => setCashDrawerOpen(true)}
                  className="text-[11px] font-bold text-plum-700 hover:underline"
                >
                  + Reconcile Cash Drawer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingOwnerCash(null)
                    setOwnerCashDefaultType('CashOut')
                    setOwnerCashModalOpen(true)
                  }}
                  className="text-[11px] font-bold text-slate-600 hover:text-plum-700 hover:underline"
                >
                  ± Cash Taken / Added
                </button>
              </div>
            </Card>
            <Card className="p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                <Smartphone className="h-4 w-4 text-plum-600" />
                UPI Total
              </div>
              <div className="mt-1 text-lg font-extrabold text-slate-900">
                {formatMoney(breakdown.upiRevenuePaise, currency)}
              </div>
            </Card>
            <Card className="col-span-2 p-3.5 sm:col-span-1">
              <div className="text-xs font-semibold text-slate-500">Items Sold</div>
              <div className="mt-1 text-lg font-extrabold text-slate-900">
                {breakdown.totalUnitsSold}
              </div>
            </Card>
          </div>

          {breakdown.uncostedUnitsSold > 0 && breakdown.completedCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
              <strong>Heads up:</strong> {breakdown.uncostedUnitsSold} sold item(s) in this period have no product cost recorded (counted as {formatMoney(0, currency)} cost). Add Product Cost in <strong>Items &amp; Stock</strong> to track profit on future sales.
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card className="border-2 border-honey-400 bg-gradient-to-br from-plum-900 to-plum-950 p-4 text-white">
            <div className="text-xs font-semibold text-honey-300">Total Revenue</div>
            <div className="mt-1 text-2xl font-extrabold">
              {formatMoney(breakdown.totalRevenuePaise, currency)}
            </div>
            <div className="mt-1 text-[11px] text-plum-200">
              {breakdown.completedCount} sale{breakdown.completedCount === 1 ? '' : 's'}
            </div>
          </Card>
          <Card className="p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Banknote className="h-4 w-4 text-emerald-600" />
              Cash Total
            </div>
            <div className="mt-1 text-xl font-extrabold text-slate-900">
              {formatMoney(breakdown.cashRevenuePaise, currency)}
            </div>
          </Card>
          <Card className="p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Smartphone className="h-4 w-4 text-plum-600" />
              UPI Total
            </div>
            <div className="mt-1 text-xl font-extrabold text-slate-900">
              {formatMoney(breakdown.upiRevenuePaise, currency)}
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-xs font-semibold text-slate-500">Items Sold</div>
            <div className="mt-1 text-xl font-extrabold text-slate-900">{breakdown.totalUnitsSold}</div>
            {breakdown.voidedCount > 0 && (
              <div className="mt-1 text-[11px] text-rose-600">{breakdown.voidedCount} voided</div>
            )}
          </Card>
        </div>
      )}

      {/* Tabs: Sale Receipts | Top Selling | Voided Sales | Stock Activity Log */}
      <div className="flex flex-wrap gap-2 border-b border-plum-100 pb-2">
        <button
          type="button"
          onClick={() => setTab('sales')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            tab === 'sales' ? 'bg-plum-700 text-white' : 'bg-white text-slate-600 hover:bg-plum-50'
          }`}
        >
          <ReceiptIndianRupee className="h-4 w-4" />
          Sale Receipts ({completedSales.length})
        </button>

        <button
          type="button"
          onClick={() => setTab('top')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            tab === 'top' ? 'bg-plum-700 text-white' : 'bg-white text-slate-600 hover:bg-plum-50'
          }`}
        >
          <Trophy className="h-4 w-4" />
          Top Selling ({topSellingItems.length})
        </button>

        <button
          type="button"
          onClick={() => setTab('heatmap')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            tab === 'heatmap' ? 'bg-plum-700 text-white' : 'bg-white text-slate-600 hover:bg-plum-50'
          }`}
        >
          <Flame className="h-4 w-4" />
          Peak Times
        </button>

        {isAdmin && (
          <>
            <button
              type="button"
              onClick={() => setTab('cashbox')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === 'cashbox'
                  ? 'bg-plum-700 text-white'
                  : 'bg-white text-slate-600 hover:bg-plum-50'
              }`}
            >
              <Banknote className="h-4 w-4" />
              Cash Box ({filteredCashClosings.length})
            </button>

            <button
              type="button"
              onClick={() => setTab('expenses')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === 'expenses'
                  ? 'bg-plum-700 text-white'
                  : 'bg-white text-slate-600 hover:bg-plum-50'
              }`}
            >
              <Fuel className="h-4 w-4" />
              Expenses ({filteredExpenses.length})
            </button>

            <button
              type="button"
              onClick={() => setTab('settlements')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === 'settlements'
                  ? 'bg-plum-700 text-white'
                  : 'bg-white text-slate-600 hover:bg-plum-50'
              }`}
            >
              <HandCoins className="h-4 w-4" />
              Cost Settled ({filteredSettlements.length})
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => setTab('voided')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            tab === 'voided'
              ? 'bg-rose-600 text-white'
              : voidedSales.length > 0
                ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                : 'bg-white text-slate-600 hover:bg-plum-50'
          }`}
        >
          <Ban className="h-4 w-4" />
          Voided ({voidedSales.length})
        </button>

        <button
          type="button"
          onClick={() => setTab('movements')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            tab === 'movements'
              ? 'bg-plum-700 text-white'
              : 'bg-white text-slate-600 hover:bg-plum-50'
          }`}
        >
          <ArrowDownUp className="h-4 w-4" />
          Stock Activity Log
        </button>
      </div>

      {/* Tab Content */}
      {tab === 'sales' ? (
        completedSales.length === 0 ? (
          <EmptyState
            icon={<ReceiptIndianRupee className="h-7 w-7" />}
            title={
              dateRange === 'today'
                ? 'No sales recorded today yet'
                : 'No completed sales in this range'
            }
            description={
              dateRange === 'today' && yesterdayCompletedCount > 0
                ? `It's a new day! You have ${yesterdayCompletedCount} completed sale${yesterdayCompletedCount === 1 ? '' : 's'} from yesterday.`
                : 'Recorded Cash and UPI stall sales will appear here automatically. Voided sales are listed separately in the Voided tab.'
            }
            action={
              dateRange === 'today' && yesterdayCompletedCount > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setDateRange('yesterday')}>
                  View Yesterday&apos;s Sales ({yesterdayCompletedCount})
                </Button>
              ) : dateRange === 'today' && weekCompletedCount > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setDateRange('7d')}>
                  View Last 7 Days ({weekCompletedCount})
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {completedSales.map((sale) => {
              const saleCost = isAdmin ? getSaleCostPaise(sale) : null
              const saleProfitPaise =
                saleCost && saleCost.hasAnyCost ? sale.totalPaise - saleCost.costPaise : null
              const subtotalPaise = computeSaleSubtotalPaise(sale)
              const discountPaise = Math.max(0, sale.discountPaise ?? 0)
              return (
                <Card key={sale.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-lg font-extrabold text-slate-900">
                          {formatMoney(sale.totalPaise, currency)}
                        </span>
                        {discountPaise > 0 && (
                          <>
                            <span className="text-xs font-medium text-slate-400 line-through">
                              {formatMoney(subtotalPaise, currency)}
                            </span>
                            <Badge tone="amber">
                              <Tag className="h-3 w-3" />
                              -{formatMoney(discountPaise, currency)} off
                            </Badge>
                          </>
                        )}
                        <Badge tone={sale.paymentMethod === 'UPI' ? 'plum' : 'green'}>
                          {sale.paymentMethod}
                        </Badge>
                        {isAdmin && saleCost?.hasAnyCost && saleProfitPaise !== null && (
                          <Badge tone={saleProfitPaise >= 0 ? 'green' : 'red'}>
                            Cost {formatMoney(saleCost.costPaise, currency)} · Profit{' '}
                            {formatMoney(saleProfitPaise, currency)}
                          </Badge>
                        )}
                        {sale.editedAt && <Badge tone="neutral">Edited</Badge>}
                        {sale.isPendingSync && <Badge tone="amber">Pending Sync</Badge>}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {new Date(sale.createdAt).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short'
                        })}{' '}
                        · Sold by <strong className="text-slate-700">{sale.soldByName}</strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditTarget(sale)}
                        >
                          <Pencil className="h-3.5 w-3.5 text-plum-700" />
                          Edit Sale
                        </Button>
                      )}
                      {canVoid && !sale.isPendingSync && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setVoidTarget(sale)}
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-rose-600" />
                          Void &amp; Return
                        </Button>
                      )}
                    </div>
                  </div>

                  {sale.items.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {sale.items.map((line) => (
                        <span
                          key={line.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-plum-100 bg-plum-50/70 px-2.5 py-1 text-xs font-medium text-slate-800"
                        >
                          <span className="font-bold text-plum-900">{line.quantity}×</span>
                          <span>{line.itemNameSnapshot}</span>
                          <span className="text-slate-500">
                            ({formatMoney(line.lineTotalPaise, currency)})
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  {sale.note && (
                    <p className="mt-2 text-xs italic text-slate-500">Note: {sale.note}</p>
                  )}
                  {sale.editNote && (
                    <p className="mt-1 text-[11px] font-medium text-plum-700">
                      Edit note: {sale.editNote}
                    </p>
                  )}
                </Card>
              )
            })}
          </div>
        )
      ) : tab === 'top' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Most Selling Items (Highest → Lowest)
              </h2>
              <p className="text-xs text-slate-500">
                Calculated from completed sales only (voided sales excluded).
              </p>
            </div>
            <div className="inline-flex rounded-xl border border-plum-100 bg-white p-1 shadow-sm">
              <button
                type="button"
                onClick={() => setTopSortBy('units')}
                className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                  topSortBy === 'units'
                    ? 'bg-plum-700 text-white'
                    : 'text-slate-600 hover:bg-plum-50'
                }`}
              >
                By Quantity Sold
              </button>
              <button
                type="button"
                onClick={() => setTopSortBy('revenue')}
                className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                  topSortBy === 'revenue'
                    ? 'bg-plum-700 text-white'
                    : 'text-slate-600 hover:bg-plum-50'
                }`}
              >
                By Sales Amount
              </button>
            </div>
          </div>

          {topSellingItems.length === 0 ? (
            <EmptyState
              icon={<Trophy className="h-7 w-7" />}
              title="No item data yet"
              description="Once sales are recorded in this date range, your best-selling items will appear here ranked from highest to lowest."
            />
          ) : (
            <Card className="divide-y divide-plum-100 overflow-hidden">
              {topSellingItems.map((item, idx) => {
                const metricValue = topSortBy === 'revenue' ? item.revenuePaise : item.unitsSold
                const barPercent = Math.max(4, Math.round((metricValue / topMetricMax) * 100))
                const rankBadgeClass =
                  idx === 0
                    ? 'bg-honey-400 text-plum-950'
                    : idx === 1
                      ? 'bg-slate-200 text-slate-800'
                      : idx === 2
                        ? 'bg-amber-200 text-amber-950'
                        : 'bg-plum-50 text-plum-700'

                return (
                  <div key={item.itemKey} className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${rankBadgeClass}`}
                        >
                          #{idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-extrabold text-slate-900">
                            {item.itemName}
                          </div>
                          <div className="text-xs text-slate-500">
                            {item.ordersCount} bill{item.ordersCount === 1 ? '' : 's'} ·{' '}
                            {item.unitSharePercent.toFixed(1)}% of units sold
                          </div>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-sm font-extrabold text-plum-900">
                          {item.unitsSold} sold · {formatMoney(item.revenuePaise, currency)}
                        </div>
                        {isAdmin && item.profitPaise !== null && item.costPaise !== null && (
                          <div className="text-[11px] font-semibold text-emerald-700">
                            Cost {formatMoney(item.costPaise, currency)} · Profit{' '}
                            {formatMoney(item.profitPaise, currency)}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="h-2 overflow-hidden rounded-full bg-plum-100">
                      <div
                        className={`h-full rounded-full transition-all ${
                          idx === 0 ? 'bg-honey-400' : 'bg-plum-700'
                        }`}
                        style={{ width: `${barPercent}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </Card>
          )}
        </div>
      ) : tab === 'heatmap' ? (
        <PeakHeatmapPanel
          salesInFilter={filteredByPayment}
          allSales={sales}
          dateRangeLabel={dateRangeLabel}
          currency={currency}
          isAdmin={isAdmin}
        />
      ) : tab === 'cashbox' && isAdmin ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="space-y-1">
              <div className="text-xs font-extrabold uppercase tracking-wide text-emerald-950">
                End-of-Day Cash Drawer Summary ({dateRangeLabel})
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
                <span>
                  Cash Sales: <strong className="text-emerald-700">+{formatMoney(cashDrawerSummary.cashSalesPaise, currency)}</strong>
                </span>
                {cashDrawerSummary.ownerCashInPaise > 0 && (
                  <span>
                    Owner Added: <strong className="text-emerald-700">+{formatMoney(cashDrawerSummary.ownerCashInPaise, currency)}</strong>
                  </span>
                )}
                <span>
                  Cash Expenses: <strong className="text-rose-700">−{formatMoney(cashDrawerSummary.cashExpensesPaise, currency)}</strong>
                </span>
                <span>
                  Cash Settlements: <strong className="text-rose-700">−{formatMoney(cashDrawerSummary.cashSettlementsPaise, currency)}</strong>
                </span>
                {cashDrawerSummary.ownerCashOutPaise > 0 && (
                  <span>
                    Cash Taken (Personal): <strong className="text-rose-700">−{formatMoney(cashDrawerSummary.ownerCashOutPaise, currency)}</strong>
                  </span>
                )}
                <span>
                  Expected Net Cash (before float):{' '}
                  <strong className="text-slate-950">
                    {formatMoney(cashDrawerSummary.expectedCashPaise, currency)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingOwnerCash(null)
                  setOwnerCashDefaultType('CashOut')
                  setOwnerCashModalOpen(true)
                }}
              >
                <Plus className="h-4 w-4" />
                Cash Taken / Added
              </Button>
              <Button size="sm" onClick={() => setCashDrawerOpen(true)}>
                <Banknote className="h-4 w-4" />
                Reconcile Cash Drawer
              </Button>
            </div>
          </div>

          {/* Owner Personal Cash Taken / Change Added */}
          <Card className="overflow-hidden border-plum-100">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-plum-100 bg-plum-50/50 px-4 py-2.5">
              <div>
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-plum-950">
                  Owner Cash Taken / Added ({filteredCashMovements.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Track personal cash withdrawals or extra change added without affecting business Net Profit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingOwnerCash(null)
                  setOwnerCashDefaultType('CashOut')
                  setOwnerCashModalOpen(true)
                }}
                className="text-xs font-bold text-plum-700 hover:underline"
              >
                + Record Cash Taken / Added
              </button>
            </div>

            {filteredCashMovements.length === 0 ? (
              <div className="px-4 py-4 text-xs text-slate-500">
                No personal withdrawals or extra change top-ups recorded in {dateRangeLabel.toLowerCase()}.
              </div>
            ) : (
              <div className="divide-y divide-plum-100">
                {filteredCashMovements.map((mv) => (
                  <div
                    key={mv.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900">{mv.title}</span>
                        <Badge tone={mv.movementType === 'CashIn' ? 'green' : 'amber'}>
                          {mv.movementType === 'CashIn'
                            ? 'Cash Added (+ Box)'
                            : 'Cash Taken (− Box)'}
                        </Badge>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {new Date(mv.occurredAt).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short'
                        })}{' '}
                        · By {mv.createdByName}
                      </div>
                      {mv.note && (
                        <p className="mt-0.5 text-xs italic text-slate-500">Note: {mv.note}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <span
                        className={`text-base font-extrabold ${
                          mv.movementType === 'CashIn' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {mv.movementType === 'CashIn' ? '+' : '−'}
                        {formatMoney(mv.amountPaise, currency)}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingOwnerCash(mv)
                          setOwnerCashDefaultType(mv.movementType)
                          setOwnerCashModalOpen(true)
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5 text-plum-700" />
                        Edit
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {filteredCashClosings.length === 0 ? (
            <EmptyState
              icon={<Banknote className="h-7 w-7" />}
              title="No cash drawer closings in this range"
              description="Count the notes & coins in your stall cash box at closing time to log variance against expected cash sales, payouts, and owner cash taken."
              action={
                <Button size="sm" onClick={() => setCashDrawerOpen(true)}>
                  <Plus className="h-4 w-4" />
                  Record First Closing
                </Button>
              }
            />
          ) : (
            <Card className="divide-y divide-plum-100 overflow-hidden">
              {filteredCashClosings.map((closing) => (
                <div
                  key={closing.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">
                        Counted {formatMoney(closing.countedCashPaise, currency)}
                      </span>
                      <Badge
                        tone={
                          closing.variancePaise === 0
                            ? 'green'
                            : closing.variancePaise > 0
                              ? 'plum'
                              : 'red'
                        }
                      >
                        {closing.variancePaise === 0
                          ? 'Balanced (₹0)'
                          : closing.variancePaise > 0
                            ? `Excess +${formatMoney(closing.variancePaise, currency)}`
                            : `Short −${formatMoney(Math.abs(closing.variancePaise), currency)}`}
                      </Badge>
                    </div>
                    <div className="text-xs text-slate-500">
                      {new Date(closing.closedAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                      })}{' '}
                      · By {closing.createdByName} · Expected:{' '}
                      <strong>{formatMoney(closing.expectedCashPaise, currency)}</strong> (Float{' '}
                      {formatMoney(closing.openingFloatPaise, currency)} + Sales{' '}
                      {formatMoney(closing.cashSalesPaise, currency)}
                      {closing.ownerCashInPaise > 0
                        ? ` + Owner In ${formatMoney(closing.ownerCashInPaise, currency)}`
                        : ''}
                      {' − Cash Payouts '}
                      {formatMoney(
                        closing.cashExpensesPaise + closing.cashSettlementsPaise,
                        currency
                      )}
                      {closing.ownerCashOutPaise > 0
                        ? ` − Owner Taken ${formatMoney(closing.ownerCashOutPaise, currency)}`
                        : ''}
                      )
                    </div>
                    {closing.note && (
                      <p className="text-xs italic text-slate-500">Note: {closing.note}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setDeleteClosingTarget(closing)}
                    aria-label="Delete cash closing entry"
                    className="rounded-lg border border-rose-200 p-2 text-rose-600 transition hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </Card>
          )}
        </div>
      ) : tab === 'expenses' && isAdmin ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-orange-200 bg-orange-50/60 px-4 py-3">
            <div>
              <div className="text-xs font-bold text-orange-950">
                Manual Stall Expenses ({dateRangeLabel})
              </div>
              <p className="text-xs text-slate-600">
                Total deducted from Net Profit:{' '}
                <strong className="text-slate-900">
                  {formatMoney(breakdown.totalExpensePaise, currency)}
                </strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {filteredExpenses.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setFocusedExpense(null)
                    setExpenseDetailsOpen(true)
                  }}
                >
                  Full Breakdown
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setExpenseTypeManagerOpen(true)}
              >
                <Settings2 className="h-3.5 w-3.5" />
                Customize Types
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setEditingExpense(null)
                  setExpenseDefaultCategory(undefined)
                  setExpenseModalOpen(true)
                }}
              >
                <Plus className="h-4 w-4" />
                Add Expense
              </Button>
            </div>
          </div>

          {expenseCategoryBreakdown.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {expenseCategoryBreakdown.map((group) => (
                <button
                  key={group.category}
                  type="button"
                  onClick={() => {
                    setFocusedExpense(null)
                    setExpenseDetailsOpen(true)
                  }}
                  className="rounded-2xl border border-orange-200/80 bg-white p-3 text-left transition hover:border-orange-400 hover:shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-extrabold text-slate-900">
                      {group.category}
                    </span>
                    <span className="text-xs font-extrabold text-rose-700">
                      {formatMoney(group.totalPaise, currency)}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-orange-100">
                    <div
                      className="h-full rounded-full bg-orange-500"
                      style={{ width: `${Math.min(100, Math.max(4, group.sharePercent))}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {group.entryCount} {group.entryCount === 1 ? 'entry' : 'entries'} ·{' '}
                      {group.sharePercent}%
                    </span>
                    <span className="font-semibold text-orange-800">Details →</span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {filteredExpenses.length === 0 ? (
            <EmptyState
              icon={<Fuel className="h-7 w-7" />}
              title="No expenses in this range"
              description="Log fuel charges, packaging, stall rent, transport, or customize your own expense types to calculate true net profit."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setExpenseTypeManagerOpen(true)}
                  >
                    <Settings2 className="h-4 w-4" />
                    Customize Types
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingExpense(null)
                      setExpenseDefaultCategory(undefined)
                      setExpenseModalOpen(true)
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    Add First Expense
                  </Button>
                </div>
              }
            />
          ) : (
            <Card className="divide-y divide-plum-100 overflow-hidden">
              {filteredExpenses.map((exp) => (
                <div
                  key={exp.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setFocusedExpense(exp)
                    setExpenseDetailsOpen(true)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setFocusedExpense(exp)
                      setExpenseDetailsOpen(true)
                    }
                  }}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-plum-50/40"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{exp.title}</span>
                      <Badge tone="amber">{exp.category}</Badge>
                      <Badge tone="neutral">{exp.paymentMethod}</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {new Date(exp.incurredAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                      })}{' '}
                      · By {exp.createdByName} ·{' '}
                      <span className="font-semibold text-plum-700">Tap for details</span>
                    </div>
                    {exp.note && (
                      <p className="mt-1 text-xs italic text-slate-500">Note: {exp.note}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-base font-extrabold text-rose-700">
                      -{formatMoney(exp.amountPaise, currency)}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation()
                        setEditingExpense(exp)
                        setExpenseModalOpen(true)
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5 text-plum-700" />
                      Edit
                    </Button>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      ) : tab === 'settlements' && isAdmin ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-plum-200 bg-plum-50/70 p-4">
            <div className="space-y-1">
              <div className="text-xs font-extrabold uppercase tracking-wide text-plum-900">
                Cost Settlement Tracker ({dateRange === 'all' ? 'All Time' : dateRange})
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
                <span>
                  Product Cost:{' '}
                  <strong className="text-slate-900">
                    {formatMoney(breakdown.totalCostPaise, currency)}
                  </strong>
                </span>
                <span>
                  Settled:{' '}
                  <strong className="text-emerald-700">
                    {formatMoney(breakdown.totalSettledCostPaise, currency)}
                  </strong>
                </span>
                <span>
                  Pending to Give:{' '}
                  <strong className="text-amber-800">
                    {formatMoney(breakdown.pendingCostToSettlePaise, currency)}
                  </strong>
                </span>
                {breakdown.overSettledCostPaise > 0 && (
                  <span>
                    Advance Settled:{' '}
                    <strong className="text-emerald-700">
                      +{formatMoney(breakdown.overSettledCostPaise, currency)}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            <Button
              size="sm"
              onClick={() => {
                setEditingSettlement(null)
                setSettlementModalOpen(true)
              }}
            >
              <HandCoins className="h-4 w-4" />
              Record Settled Cost
            </Button>
          </div>

          {filteredSettlements.length === 0 ? (
            <EmptyState
              icon={<HandCoins className="h-7 w-7" />}
              title="No settled cost entries in this range"
              description="Optional: record how much product cost you have paid/settled so you can see the pending cost still left to give."
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingSettlement(null)
                    setSettlementModalOpen(true)
                  }}
                >
                  <Plus className="h-4 w-4" />
                  Enter Settled Amount
                </Button>
              }
            />
          ) : (
            <Card className="divide-y divide-plum-100 overflow-hidden">
              {filteredSettlements.map((st) => (
                <div
                  key={st.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">Cost Settlement</span>
                      <Badge tone="green">{st.paymentMethod}</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {new Date(st.settledAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                      })}{' '}
                      · By {st.createdByName}
                    </div>
                    {st.note && (
                      <p className="mt-1 text-xs italic text-slate-500">Note: {st.note}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-base font-extrabold text-emerald-700">
                      {formatMoney(st.amountPaise, currency)}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingSettlement(st)
                        setSettlementModalOpen(true)
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5 text-plum-700" />
                      Edit
                    </Button>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      ) : tab === 'voided' ? (
        voidedSales.length === 0 ? (
          <EmptyState
            icon={<Ban className="h-7 w-7" />}
            title="No voided sales"
            description="Cancelled or mistakenly logged sales that you void will appear here separately from your active sale receipts."
          />
        ) : (
          <div className="space-y-3">
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
              <strong>Separate Voided Category:</strong> These {voidedSales.length} sale
              {voidedSales.length === 1 ? '' : 's'} are excluded from Revenue, Profit, Cash/UPI totals, and Top Selling items. Stock quantities were restored automatically.
            </div>

            {voidedSales.map((sale) => (
              <Card key={sale.id} className="border-rose-200 bg-rose-50/40 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-lg font-extrabold text-rose-900 line-through">
                        {formatMoney(sale.totalPaise, currency)}
                      </span>
                      <Badge tone="red">Voided · Stock Restored</Badge>
                      <Badge tone={sale.paymentMethod === 'UPI' ? 'plum' : 'green'}>
                        {sale.paymentMethod}
                      </Badge>
                    </div>
                    <div className="mt-1 text-xs text-slate-600">
                      Sold:{' '}
                      {new Date(sale.createdAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                      })}{' '}
                      · By <strong>{sale.soldByName}</strong>
                      {sale.voidedAt && (
                        <>
                          {' '}· Voided:{' '}
                          {new Date(sale.voidedAt).toLocaleString('en-IN', {
                            dateStyle: 'short',
                            timeStyle: 'short'
                          })}
                        </>
                      )}
                    </div>
                  </div>

                  {canEdit && (
                    <Button size="sm" variant="outline" onClick={() => setEditTarget(sale)}>
                      <Pencil className="h-3.5 w-3.5 text-plum-700" />
                      Edit Note
                    </Button>
                  )}
                </div>

                {sale.items.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {sale.items.map((line) => (
                      <span
                        key={line.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white/80 px-2.5 py-1 text-xs font-medium text-slate-700"
                      >
                        <span className="font-bold text-rose-800">{line.quantity}×</span>
                        <span>{line.itemNameSnapshot}</span>
                        <span className="text-slate-400">
                          ({formatMoney(line.lineTotalPaise, currency)})
                        </span>
                      </span>
                    ))}
                  </div>
                )}

                {sale.note && (
                  <p className="mt-2 text-xs italic text-slate-600">Note: {sale.note}</p>
                )}
                {sale.editNote && (
                  <p className="mt-1 text-[11px] font-medium text-rose-700">
                    Edit note: {sale.editNote}
                  </p>
                )}
              </Card>
            ))}
          </div>
        )
      ) : loadingMovements ? (
        <PageLoader label="Loading stock movements..." />
      ) : movements.length === 0 ? (
        <EmptyState
          icon={<ArrowDownUp className="h-7 w-7" />}
          title="No stock movements yet"
          description="Sales, edits, restocks, and void returns are logged here automatically."
        />
      ) : (
        <Card className="divide-y divide-plum-100 overflow-hidden">
          {movements.map((mv) => (
            <div key={mv.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-bold text-slate-900">{mv.itemNameSnapshot}</span>
                  {mv.lossType && (
                    <Badge tone={mv.lossType === 'Damaged' || mv.lossType === 'Lost' ? 'red' : 'amber'}>
                      {LOSS_TYPE_LABELS[mv.lossType] ?? mv.lossType}
                    </Badge>
                  )}
                  {isAdmin && mv.costImpactPaise && mv.costImpactPaise > 0 && (
                    <Badge tone="neutral">
                      Expense: −{formatMoney(mv.costImpactPaise, currency)}
                    </Badge>
                  )}
                  {mv.isPendingSync && <Badge tone="amber">Pending Sync</Badge>}
                </div>
                <div className="text-xs text-slate-500">
                  {mv.lossType
                    ? LOSS_TYPE_LABELS[mv.lossType]
                    : MOVEMENT_REASON_LABELS[mv.reason] ?? mv.reason}{' '}
                  · by {mv.actorName} ·{' '}
                  {new Date(mv.createdAt).toLocaleString('en-IN', {
                    dateStyle: 'short',
                    timeStyle: 'short'
                  })}
                </div>
                {mv.note && (
                  <p className="mt-0.5 text-xs italic text-slate-500">Note: {mv.note}</p>
                )}
              </div>
              <div className="shrink-0 text-right">
                <div
                  className={`font-extrabold ${
                    mv.delta > 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {mv.delta > 0 ? `+${mv.delta}` : mv.delta}
                </div>
                <div className="text-[11px] text-slate-400">Left: {mv.balanceAfter}</div>
              </div>
            </div>
          ))}
        </Card>
      )}

      <EditSaleModal
        sale={editTarget}
        storeId={storeId}
        currency={currency}
        isAdmin={isAdmin}
        catalogItems={catalogItems}
        onClose={() => setEditTarget(null)}
        onRequestVoid={(sale) => setVoidTarget(sale)}
      />

      {isAdmin && user && (
        <>
          <ExpenseDetailsModal
            open={expenseDetailsOpen}
            expenses={filteredExpenses}
            focusedExpense={resolvedFocusedExpense}
            dateRangeLabel={dateRangeLabel}
            currency={currency}
            onClose={() => {
              setExpenseDetailsOpen(false)
              setFocusedExpense(null)
            }}
            onFocusExpense={setFocusedExpense}
            onAddExpense={(defaultCat) => {
              setExpenseDetailsOpen(false)
              setFocusedExpense(null)
              setEditingExpense(null)
              setExpenseDefaultCategory(defaultCat)
              setExpenseModalOpen(true)
            }}
            onEditExpense={(exp) => {
              setExpenseDetailsOpen(false)
              setFocusedExpense(null)
              setEditingExpense(exp)
              setExpenseDefaultCategory(undefined)
              setExpenseModalOpen(true)
            }}
            onDeleteExpense={(exp) => {
              setExpenseDetailsOpen(false)
              setDeleteExpenseTarget(exp)
            }}
            onManageTypes={() => {
              setExpenseDetailsOpen(false)
              setExpenseTypeManagerOpen(true)
            }}
          />

          <ExpenseModal
            open={expenseModalOpen}
            editingExpense={editingExpense}
            expenseTypes={expenseTypes}
            existingExpenses={expenses}
            defaultCategory={expenseDefaultCategory}
            storeId={storeId}
            userId={user.id}
            actorName={actorName}
            currency={currency}
            dateRange={dateRange}
            onManageTypes={() => {
              setExpenseModalOpen(false)
              setExpenseTypeManagerOpen(true)
            }}
            onClose={() => {
              setExpenseModalOpen(false)
              setEditingExpense(null)
              setExpenseDefaultCategory(undefined)
            }}
          />

          <ExpenseTypeManagerModal
            open={expenseTypeManagerOpen}
            storeId={storeId}
            expenseTypes={expenseTypes}
            expenses={expenses}
            currency={currency}
            onClose={() => setExpenseTypeManagerOpen(false)}
          />

          <SettlementModal
            open={settlementModalOpen}
            editingSettlement={editingSettlement}
            storeId={storeId}
            userId={user.id}
            actorName={actorName}
            currency={currency}
            dateRange={dateRange}
            periodCostPaise={breakdown.totalCostPaise}
            periodSettledPaise={breakdown.totalSettledCostPaise}
            overallCostPaise={overallBreakdown.totalCostPaise}
            overallSettledPaise={overallBreakdown.totalSettledCostPaise}
            onClose={() => {
              setSettlementModalOpen(false)
              setEditingSettlement(null)
            }}
          />

          <CashDrawerModal
            open={cashDrawerOpen}
            storeId={storeId}
            userId={user.id}
            actorName={actorName}
            currency={currency}
            dateRangeLabel={dateRangeLabel}
            previousCountedPaise={cashClosings[0]?.countedCashPaise ?? null}
            cashSalesPaise={cashDrawerSummary.cashSalesPaise}
            cashExpensesPaise={cashDrawerSummary.cashExpensesPaise}
            cashSettlementsPaise={cashDrawerSummary.cashSettlementsPaise}
            ownerCashInPaise={cashDrawerSummary.ownerCashInPaise}
            ownerCashOutPaise={cashDrawerSummary.ownerCashOutPaise}
            onOpenOwnerCash={() => {
              setEditingOwnerCash(null)
              setOwnerCashDefaultType('CashOut')
              setOwnerCashModalOpen(true)
            }}
            onClose={() => setCashDrawerOpen(false)}
          />

          <CashOwnerMovementModal
            open={ownerCashModalOpen}
            editingMovement={editingOwnerCash}
            defaultType={ownerCashDefaultType}
            storeId={storeId}
            userId={user.id}
            actorName={actorName}
            currency={currency}
            dateRange={dateRange}
            onClose={() => {
              setOwnerCashModalOpen(false)
              setEditingOwnerCash(null)
            }}
          />

          <ConfirmDialog
            open={Boolean(deleteExpenseTarget)}
            title="Delete Expense Entry?"
            description={`Delete "${deleteExpenseTarget?.title ?? 'Expense'}" (${formatMoney(
              deleteExpenseTarget?.amountPaise ?? 0,
              currency
            )})? Net profit will update immediately.`}
            confirmLabel="Delete Expense"
            loading={archiveExpenseMutation.isPending}
            onConfirm={() => {
              if (deleteExpenseTarget) {
                archiveExpenseMutation.mutate(deleteExpenseTarget.id)
              }
            }}
            onCancel={() => setDeleteExpenseTarget(null)}
          />

          <ConfirmDialog
            open={Boolean(deleteClosingTarget)}
            title="Delete Cash Closing Entry?"
            description={`Remove this cash reconciliation log of ${formatMoney(
              deleteClosingTarget?.countedCashPaise ?? 0,
              currency
            )}? Sales & expense records remain unchanged.`}
            confirmLabel="Delete Closing"
            loading={archiveClosingMutation.isPending}
            onConfirm={() => {
              if (deleteClosingTarget) {
                archiveClosingMutation.mutate(deleteClosingTarget.id)
              }
            }}
            onCancel={() => setDeleteClosingTarget(null)}
          />
        </>
      )}

      <ConfirmDialog
        open={Boolean(voidTarget)}
        title="Void Sale & Restore Stock?"
        description={`Void this ${voidTarget?.paymentMethod ?? ''} sale of ${formatMoney(
          voidTarget?.totalPaise ?? 0,
          currency
        )}? All sold item quantities will be added back to inventory automatically, and the sale will move to the Voided tab.`}
        confirmLabel="Void Sale"
        loading={voidMutation.isPending}
        onConfirm={() => {
          if (voidTarget) voidMutation.mutate(voidTarget.id)
        }}
        onCancel={() => setVoidTarget(null)}
      />
    </div>
  )
}
