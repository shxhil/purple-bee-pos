import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownUp,
  Banknote,
  Download,
  ReceiptIndianRupee,
  RotateCcw,
  Smartphone,
  TrendingUp,
  Wallet
} from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import { fetchStockMovements, fetchStoreSales, voidSale } from '../../lib/posService'
import { supabase } from '../../lib/supabase'
import { buildSalesCsv, computeSalesBreakdown, formatMoney, getSaleCostPaise } from '../../lib/validation'
import type { PaymentMethod, SaleRecord } from '../../types/api'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  PageLoader
} from '../../components/ui/UiPrimitives'

export function SalesPage() {
  const { activeStore } = useAuth()
  const queryClient = useQueryClient()

  const storeId = activeStore?.id ?? ''
  const currency = activeStore?.currencySymbol ?? '₹'
  const isAdmin = activeStore?.role === 'Owner' || activeStore?.role === 'Manager'
  const canVoid = isAdmin

  const [tab, setTab] = useState<'sales' | 'movements'>('sales')
  const [dateRange, setDateRange] = useState<'today' | '7d' | 'all'>('today')
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All')
  const [voidTarget, setVoidTarget] = useState<SaleRecord | null>(null)

  const { data: sales = [], isLoading } = useQuery({
    queryKey: ['sales', storeId, isAdmin ? 'admin' : 'keeper'],
    queryFn: () => fetchStoreSales(storeId, 200, isAdmin),
    enabled: Boolean(storeId)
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

  const filteredByDate = useMemo(() => {
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000

    return sales.filter((sale) => {
      const ts = new Date(sale.createdAt).getTime()
      if (dateRange === 'today' && ts < startOfToday) return false
      if (dateRange === '7d' && ts < sevenDaysAgo) return false
      return true
    })
  }, [sales, dateRange])

  const breakdown = useMemo(() => computeSalesBreakdown(filteredByDate), [filteredByDate])

  const visibleSales = useMemo(() => {
    if (paymentFilter === 'All') return filteredByDate
    return filteredByDate.filter((s) => s.paymentMethod === paymentFilter)
  }, [filteredByDate, paymentFilter])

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
    const csv = buildSalesCsv(visibleSales, currency, isAdmin)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${activeStore?.slug ?? 'purple-bee'}-sales-${dateRange}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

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
              ? 'Separate tracking of total sales, product cost, net profit, and Cash/UPI split for '
              : 'Cash vs UPI breakdown and item-level sale history for '}
            <strong className="text-slate-700">{activeStore?.name}</strong>.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={visibleSales.length === 0}>
            <Download className="h-4 w-4 text-plum-700" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Period & Payment Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-plum-100 bg-white p-1 shadow-sm">
          {[
            { id: 'today', label: 'Today' },
            { id: '7d', label: 'Last 7 Days' },
            { id: 'all', label: 'Recent All' }
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDateRange(opt.id as typeof dateRange)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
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
            <Card className="bg-gradient-to-br from-plum-800 to-plum-950 p-4 text-white">
              <div className="text-xs font-semibold text-plum-200">Total Sales</div>
              <div className="mt-1 text-2xl font-extrabold">
                {formatMoney(breakdown.totalRevenuePaise, currency)}
              </div>
              <div className="mt-1 text-[11px] text-plum-200">
                {breakdown.completedCount} completed sale{breakdown.completedCount === 1 ? '' : 's'}
                {breakdown.voidedCount > 0 ? ` · ${breakdown.voidedCount} voided` : ''}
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

          <div className="grid grid-cols-3 gap-2.5">
            <Card className="p-3 sm:p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 sm:text-xs">
                <Banknote className="h-3.5 w-3.5 text-emerald-600 sm:h-4 sm:w-4" />
                Cash Total
              </div>
              <div className="mt-1 text-base font-extrabold text-slate-900 sm:text-lg">
                {formatMoney(breakdown.cashRevenuePaise, currency)}
              </div>
            </Card>
            <Card className="p-3 sm:p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 sm:text-xs">
                <Smartphone className="h-3.5 w-3.5 text-plum-600 sm:h-4 sm:w-4" />
                UPI Total
              </div>
              <div className="mt-1 text-base font-extrabold text-slate-900 sm:text-lg">
                {formatMoney(breakdown.upiRevenuePaise, currency)}
              </div>
            </Card>
            <Card className="p-3 sm:p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 sm:text-xs">Items Sold</div>
              <div className="mt-1 text-base font-extrabold text-slate-900 sm:text-lg">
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
          <Card className="bg-gradient-to-br from-plum-800 to-plum-950 p-4 text-white">
            <div className="text-xs font-semibold text-plum-200">Total Revenue</div>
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

      {/* Tabs: Sales Receipts vs Stock Log */}
      <div className="flex gap-2 border-b border-plum-100 pb-2">
        <button
          type="button"
          onClick={() => setTab('sales')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            tab === 'sales' ? 'bg-plum-700 text-white' : 'bg-white text-slate-600 hover:bg-plum-50'
          }`}
        >
          <ReceiptIndianRupee className="h-4 w-4" />
          Sale Receipts ({visibleSales.length})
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

      {tab === 'sales' ? (
        visibleSales.length === 0 ? (
          <EmptyState
            icon={<ReceiptIndianRupee className="h-7 w-7" />}
            title="No sales in this range"
            description="Recorded Cash and UPI stall sales will appear here automatically."
          />
        ) : (
          <div className="space-y-3">
            {visibleSales.map((sale) => {
              const saleCost = isAdmin ? getSaleCostPaise(sale) : null
              const saleProfitPaise =
                saleCost && saleCost.hasAnyCost ? sale.totalPaise - saleCost.costPaise : null
              return (
              <Card
                key={sale.id}
                className={`p-4 ${sale.status === 'Voided' ? 'border-rose-200 bg-rose-50/40 opacity-75' : ''}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-lg font-extrabold text-slate-900">
                        {formatMoney(sale.totalPaise, currency)}
                      </span>
                      <Badge tone={sale.paymentMethod === 'UPI' ? 'plum' : 'green'}>
                        {sale.paymentMethod}
                      </Badge>
                      {isAdmin && sale.status === 'Completed' && saleCost?.hasAnyCost && saleProfitPaise !== null && (
                        <Badge tone={saleProfitPaise >= 0 ? 'green' : 'red'}>
                          Cost {formatMoney(saleCost.costPaise, currency)} · Profit{' '}
                          {formatMoney(saleProfitPaise, currency)}
                        </Badge>
                      )}
                      {sale.isPendingSync && <Badge tone="amber">Pending Sync</Badge>}
                      {sale.status === 'Voided' && <Badge tone="red">Voided · Stock Restored</Badge>}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {new Date(sale.createdAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                      })}{' '}
                      · Sold by <strong className="text-slate-700">{sale.soldByName}</strong>
                    </div>
                  </div>

                  {canVoid && sale.status === 'Completed' && !sale.isPendingSync && (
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
              </Card>
              )
            })}
          </div>
        )
      ) : loadingMovements ? (
        <PageLoader label="Loading stock movements..." />
      ) : movements.length === 0 ? (
        <EmptyState
          icon={<ArrowDownUp className="h-7 w-7" />}
          title="No stock movements yet"
          description="Sales, restocks, and void returns are logged here automatically."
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
                  {mv.reason} · by {mv.actorName} ·{' '}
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

      <ConfirmDialog
        open={Boolean(voidTarget)}
        title="Void Sale & Restore Stock?"
        description={`Void this ${voidTarget?.paymentMethod ?? ''} sale of ${formatMoney(
          voidTarget?.totalPaise ?? 0,
          currency
        )}? All sold item quantities will be added back to inventory automatically.`}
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
