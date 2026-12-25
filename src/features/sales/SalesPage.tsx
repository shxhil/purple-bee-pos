import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownUp,
  Ban,
  Banknote,
  Download,
  Pencil,
  ReceiptIndianRupee,
  RotateCcw,
  Smartphone,
  Tag,
  TrendingUp,
  Trophy,
  Wallet
} from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import {
  fetchStockMovements,
  fetchStoreItems,
  fetchStoreSales,
  voidSale
} from '../../lib/posService'
import { supabase } from '../../lib/supabase'
import {
  buildSalesCsv,
  buildTopSellingCsv,
  computeSaleSubtotalPaise,
  computeSalesBreakdown,
  computeTopSellingItems,
  formatMoney,
  getSaleCostPaise
} from '../../lib/validation'
import type { PaymentMethod, SaleRecord } from '../../types/api'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  PageLoader
} from '../../components/ui/UiPrimitives'
import { EditSaleModal } from './EditSaleModal'

type SalesTab = 'sales' | 'top' | 'voided' | 'movements'

const MOVEMENT_REASON_LABELS: Record<string, string> = {
  InitialStock: 'Initial Stock',
  Restock: 'Restock',
  Sale: 'Sale',
  VoidRestore: 'Void Restore',
  ManualAdjust: 'Manual Adjust',
  SaleEdit: 'Sale Edit'
}

export function SalesPage() {
  const { activeStore } = useAuth()
  const queryClient = useQueryClient()

  const storeId = activeStore?.id ?? ''
  const currency = activeStore?.currencySymbol ?? '₹'
  const isAdmin = activeStore?.role === 'Owner' || activeStore?.role === 'Manager'
  const canEdit = isAdmin
  const canVoid = isAdmin

  const [tab, setTab] = useState<SalesTab>('sales')
  const [dateRange, setDateRange] = useState<'today' | 'yesterday' | '7d' | 'all'>('today')
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All')
  const [topSortBy, setTopSortBy] = useState<'units' | 'revenue'>('units')
  const [voidTarget, setVoidTarget] = useState<SaleRecord | null>(null)
  const [editTarget, setEditTarget] = useState<SaleRecord | null>(null)

  const { data: sales = [], isLoading } = useQuery({
    queryKey: ['sales', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreSales(storeId, 200, isAdmin),
    enabled: Boolean(storeId)
  })

  const { data: catalogItems = [] } = useQuery({
    queryKey: ['items', storeId, false, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreItems(storeId, false, isAdmin),
    enabled: Boolean(storeId && isAdmin)
  })

  const { data: movements = [], isLoading: loadingMovements } = useQuery({
    queryKey: ['stock-movements', storeId],
    queryFn: () => fetchStockMovements(storeId, 100),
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

  const { filteredByDate, yesterdayCompletedCount, weekCompletedCount } = useMemo(() => {
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000
    const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000

    let yCount = 0
    let wCount = 0
    const matched = sales.filter((sale) => {
      const ts = new Date(sale.createdAt).getTime()
      if (sale.status === 'Completed') {
        if (ts >= startOfYesterday && ts < startOfToday) yCount += 1
        if (ts >= sevenDaysAgo) wCount += 1
      }
      if (dateRange === 'today' && ts < startOfToday) return false
      if (dateRange === 'yesterday' && (ts < startOfYesterday || ts >= startOfToday)) return false
      if (dateRange === '7d' && ts < sevenDaysAgo) return false
      return true
    })

    return {
      filteredByDate: matched,
      yesterdayCompletedCount: yCount,
      weekCompletedCount: wCount
    }
  }, [sales, dateRange])

  const breakdown = useMemo(() => computeSalesBreakdown(filteredByDate), [filteredByDate])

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

  const handleExportCsv = () => {
    const isTopTab = tab === 'top'
    const isVoidTab = tab === 'voided'
    const csv = isTopTab
      ? buildTopSellingCsv(topSellingItems, currency, isAdmin)
      : buildSalesCsv(isVoidTab ? voidedSales : completedSales, currency, isAdmin)
    const suffix = isTopTab ? 'top-selling' : isVoidTab ? 'voided-sales' : 'sales'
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
      : tab === 'voided'
        ? voidedSales.length === 0
        : completedSales.length === 0

  if (isLoading) return <PageLoader label="Loading sales report..." />

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
            {isAdmin ? 'Sales, Cost & Profit' : 'Sales & Closing Summary'}
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            {isAdmin
              ? 'Editable receipts, bargain discounts, top-selling items, and separate voided sales for '
              : 'Cash vs UPI breakdown, top-selling items, and sale history for '}
            <strong className="text-slate-700">{activeStore?.name}</strong>.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={exportDisabled}>
            <Download className="h-4 w-4 text-plum-700" />
            {tab === 'top'
              ? 'Export Ranking CSV'
              : tab === 'voided'
                ? 'Export Voided CSV'
                : 'Export Sales CSV'}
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

      {/* Revenue, Cost & Profit KPIs */}
      {isAdmin ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <Wallet className="h-4 w-4 text-amber-700" />
                Total Cost
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {formatMoney(breakdown.totalCostPaise, currency)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {breakdown.uncostedUnitsSold > 0
                  ? `${breakdown.uncostedUnitsSold} sold unit(s) missing cost`
                  : 'Total cost of goods sold'}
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
                  ? `${breakdown.profitMarginPercent.toFixed(1)}% margin on sales`
                  : 'No completed sales in range'}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <Card className="p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                <Banknote className="h-4 w-4 text-emerald-600" />
                Cash Total
              </div>
              <div className="mt-1 text-lg font-extrabold text-slate-900">
                {formatMoney(breakdown.cashRevenuePaise, currency)}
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
                <div className="flex items-center gap-2">
                  <span className="truncate font-bold text-slate-900">{mv.itemNameSnapshot}</span>
                  {mv.isPendingSync && <Badge tone="amber">Pending Sync</Badge>}
                </div>
                <div className="text-xs text-slate-500">
                  {MOVEMENT_REASON_LABELS[mv.reason] ?? mv.reason} · by {mv.actorName} ·{' '}
                  {new Date(mv.createdAt).toLocaleString('en-IN', {
                    dateStyle: 'short',
                    timeStyle: 'short'
                  })}
                </div>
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
