import { useMemo, useState } from 'react'
import { CalendarDays, Clock, Flame, TrendingUp } from 'lucide-react'
import {
  HEATMAP_DAYS,
  HEATMAP_TIME_SLOTS,
  computeSalesTimeHeatmap,
  formatMoney
} from '../../lib/validation'
import type { SaleRecord } from '../../types/api'
import { Badge, Card, EmptyState } from '../../components/ui/UiPrimitives'

interface PeakHeatmapPanelProps {
  salesInFilter: SaleRecord[]
  allSales: SaleRecord[]
  dateRangeLabel: string
  currency: string
  isAdmin: boolean
}

function cellToneClass(intensity: number, hasOrders: boolean): string {
  if (!hasOrders || intensity <= 0) {
    return 'border-slate-100 bg-slate-50/80 text-slate-400'
  }
  if (intensity >= 0.85) {
    return 'border-honey-400 bg-plum-900 text-honey-300 shadow-sm'
  }
  if (intensity >= 0.6) {
    return 'border-plum-600 bg-plum-600 text-white'
  }
  if (intensity >= 0.35) {
    return 'border-plum-300 bg-plum-200 text-plum-950'
  }
  return 'border-plum-200 bg-plum-100/80 text-plum-900'
}

export function PeakHeatmapPanel({
  salesInFilter,
  allSales,
  dateRangeLabel,
  currency,
  isAdmin
}: PeakHeatmapPanelProps) {
  const completedInFilter = useMemo(
    () => salesInFilter.filter((s) => s.status !== 'Voided'),
    [salesInFilter]
  )
  const completedAll = useMemo(
    () => allSales.filter((s) => s.status !== 'Voided'),
    [allSales]
  )

  const [scope, setScope] = useState<'filtered' | 'all'>(() =>
    completedInFilter.length >= 2 ? 'filtered' : 'all'
  )
  const [selectedCell, setSelectedCell] = useState<{ dayIdx: number; slotIdx: number } | null>(
    null
  )

  const activeSales = scope === 'filtered' ? completedInFilter : completedAll
  const heatmap = useMemo(
    () => computeSalesTimeHeatmap(activeSales, isAdmin),
    [activeSales, isAdmin]
  )

  const displayHours = useMemo(
    () =>
      heatmap.hours.filter(
        (h) => (h.hour >= 8 && h.hour <= 22) || h.ordersCount > 0
      ),
    [heatmap.hours]
  )

  const inspectedCell = useMemo(() => {
    if (!selectedCell) return null
    const cell = heatmap.matrix[selectedCell.dayIdx]?.[selectedCell.slotIdx]
    if (!cell) return null
    return {
      day: HEATMAP_DAYS[selectedCell.dayIdx],
      slot: HEATMAP_TIME_SLOTS[selectedCell.slotIdx],
      ...cell
    }
  }, [selectedCell, heatmap])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-plum-100 bg-white px-4 py-3 shadow-sm">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-plum-900">
            <Flame className="h-4 w-4 text-orange-600" />
            Peak Hours &amp; Best Day Heatmap
          </div>
          <p className="text-xs text-slate-500">
            Analyzes {heatmap.totalSalesAnalyzed} completed{' '}
            {heatmap.totalSalesAnalyzed === 1 ? 'sale' : 'sales'} to reveal your busiest stall days and hours.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-plum-100 bg-plum-50/60 p-1">
          <button
            type="button"
            onClick={() => {
              setScope('filtered')
              setSelectedCell(null)
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              scope === 'filtered'
                ? 'bg-plum-700 text-white'
                : 'text-slate-600 hover:bg-white'
            }`}
          >
            {dateRangeLabel} ({completedInFilter.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setScope('all')
              setSelectedCell(null)
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              scope === 'all' ? 'bg-plum-700 text-white' : 'text-slate-600 hover:bg-white'
            }`}
          >
            All Recorded ({completedAll.length})
          </button>
        </div>
      </div>

      {heatmap.totalSalesAnalyzed === 0 ? (
        <EmptyState
          icon={<Flame className="h-7 w-7" />}
          title="No completed sales to analyze yet"
          description="Record Cash or UPI stall sales to populate your busiest hours and best day of the week heatmap."
        />
      ) : (
        <>
          {/* Highlight Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Card className="border-amber-200 bg-amber-50/50 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <CalendarDays className="h-4 w-4 text-amber-700" />
                Best Day of Week
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {heatmap.bestDay ? heatmap.bestDay.label : '—'}
              </div>
              {heatmap.bestDay && (
                <div className="mt-1 text-[11px] font-medium text-slate-600">
                  {heatmap.bestDay.ordersCount} sales ·{' '}
                  <strong>{formatMoney(heatmap.bestDay.revenuePaise, currency)}</strong>
                  {isAdmin && heatmap.bestDay.profitPaise !== null && (
                    <span className="text-emerald-700">
                      {' '}
                      · Profit {formatMoney(heatmap.bestDay.profitPaise, currency)}
                    </span>
                  )}
                </div>
              )}
            </Card>

            <Card className="border-orange-200 bg-orange-50/50 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-orange-950">
                <Clock className="h-4 w-4 text-orange-700" />
                Peak Sales Hour
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {heatmap.peakHour ? heatmap.peakHour.label : '—'}
              </div>
              {heatmap.peakHour && (
                <div className="mt-1 text-[11px] font-medium text-slate-600">
                  {heatmap.peakHour.ordersCount} sales ·{' '}
                  <strong>{formatMoney(heatmap.peakHour.revenuePaise, currency)}</strong>
                  {isAdmin && heatmap.peakHour.profitPaise !== null && (
                    <span className="text-emerald-700">
                      {' '}
                      · Profit {formatMoney(heatmap.peakHour.profitPaise, currency)}
                    </span>
                  )}
                </div>
              )}
            </Card>

            <Card className="border-plum-200 bg-plum-50/50 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-plum-900">
                <TrendingUp className="h-4 w-4 text-plum-700" />
                Busiest Rush Window
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {heatmap.peakSlot
                  ? `${heatmap.peakSlot.dayLabel} · ${heatmap.peakSlot.slotLabel}`
                  : '—'}
              </div>
              {heatmap.peakSlot && (
                <div className="mt-1 text-[11px] font-medium text-slate-600">
                  {heatmap.peakSlot.ordersCount} orders ·{' '}
                  <strong>{formatMoney(heatmap.peakSlot.revenuePaise, currency)}</strong>
                </div>
              )}
            </Card>
          </div>

          {/* Day × Time-Slot Matrix Heatmap */}
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Day × Time-Slot Intensity Grid
                </h3>
                <p className="text-xs text-slate-500">
                  Tap any block to inspect orders, revenue{isAdmin ? ', and gross profit' : ''}. Darker plum = higher sales.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                <span>Low</span>
                <span className="h-3 w-3 rounded border border-slate-200 bg-slate-50" />
                <span className="h-3 w-3 rounded border border-plum-200 bg-plum-100" />
                <span className="h-3 w-3 rounded border border-plum-300 bg-plum-200" />
                <span className="h-3 w-3 rounded border border-plum-600 bg-plum-600" />
                <span className="h-3 w-3 rounded border border-honey-400 bg-plum-900" />
                <span>Peak</span>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="min-w-[520px]">
                <div className="grid grid-cols-[54px_repeat(6,minmax(0,1fr))] gap-1.5 pb-1.5 text-center text-[11px] font-bold text-slate-500">
                  <div className="text-left">Day</div>
                  {HEATMAP_TIME_SLOTS.map((slot) => (
                    <div key={slot.id}>
                      <div>{slot.short}</div>
                      <div className="text-[10px] font-normal text-slate-400">{slot.label}</div>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5">
                  {HEATMAP_DAYS.map((day, dIdx) => (
                    <div
                      key={day}
                      className="grid grid-cols-[54px_repeat(6,minmax(0,1fr))] items-center gap-1.5"
                    >
                      <div className="text-xs font-extrabold text-slate-700">{day}</div>
                      {heatmap.matrix[dIdx].map((cell, sIdx) => {
                        const isSelected =
                          selectedCell?.dayIdx === dIdx && selectedCell?.slotIdx === sIdx
                        return (
                          <button
                            key={HEATMAP_TIME_SLOTS[sIdx].id}
                            type="button"
                            onClick={() =>
                              setSelectedCell(isSelected ? null : { dayIdx: dIdx, slotIdx: sIdx })
                            }
                            title={`${day} ${HEATMAP_TIME_SLOTS[sIdx].label}: ${cell.ordersCount} sales, ${formatMoney(cell.revenuePaise, currency)}`}
                            className={`rounded-xl border px-1.5 py-2 text-center transition ${cellToneClass(
                              cell.intensity,
                              cell.ordersCount > 0
                            )} ${isSelected ? 'ring-2 ring-plum-700 ring-offset-1' : ''}`}
                          >
                            <div className="text-xs font-extrabold">
                              {cell.ordersCount > 0 ? formatMoney(cell.revenuePaise, currency) : '—'}
                            </div>
                            <div className="text-[10px] opacity-85">
                              {cell.ordersCount > 0
                                ? `${cell.ordersCount} ${cell.ordersCount === 1 ? 'sale' : 'sales'}`
                                : '0'}
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {inspectedCell && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-plum-200 bg-plum-50/70 px-3.5 py-2.5 text-xs">
                <div className="font-bold text-plum-950">
                  Selected: {inspectedCell.day} ({inspectedCell.slot.short} · {inspectedCell.slot.label})
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">{inspectedCell.ordersCount} orders</Badge>
                  <Badge tone="neutral">{inspectedCell.unitsSold} pcs</Badge>
                  <Badge tone="plum">
                    Sales {formatMoney(inspectedCell.revenuePaise, currency)}
                  </Badge>
                  {isAdmin && inspectedCell.profitPaise !== null && (
                    <Badge tone={inspectedCell.profitPaise >= 0 ? 'green' : 'red'}>
                      Est. Profit {formatMoney(inspectedCell.profitPaise, currency)}
                    </Badge>
                  )}
                </div>
              </div>
            )}
          </Card>

          {/* Daily & Hourly Bars */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                Performance by Day of Week
              </h3>
              <div className="space-y-2.5">
                {heatmap.days.map((day) => {
                  const isBest = heatmap.bestDay?.label === day.label
                  return (
                    <div key={day.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800">
                          {day.label}{' '}
                          {isBest && <Badge tone="amber" className="ml-1">Best</Badge>}
                        </span>
                        <span className="text-slate-600">
                          {day.ordersCount} sales ·{' '}
                          <strong className="text-slate-900">
                            {formatMoney(day.revenuePaise, currency)}
                          </strong>
                          {isAdmin && day.profitPaise !== null && (
                            <span className="ml-1.5 text-emerald-700">
                              (+{formatMoney(day.profitPaise, currency)})
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-plum-100">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isBest ? 'bg-amber-500' : 'bg-plum-700'
                          }`}
                          style={{
                            width: `${day.ordersCount > 0 ? Math.max(6, Math.round(day.intensity * 100)) : 0}%`
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </Card>

            <Card className="p-4">
              <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                Hourly Rush Breakdown
              </h3>
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {displayHours.map((h) => {
                  const isPeak = heatmap.peakHour?.hour === h.hour
                  return (
                    <div key={h.hour} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800">
                          {h.label}{' '}
                          {isPeak && <Badge tone="plum" className="ml-1">Peak</Badge>}
                        </span>
                        <span className="text-slate-600">
                          {h.ordersCount} {h.ordersCount === 1 ? 'sale' : 'sales'} ·{' '}
                          <strong className="text-slate-900">
                            {formatMoney(h.revenuePaise, currency)}
                          </strong>
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-orange-100">
                        <div
                          className={`h-full rounded-full ${
                            isPeak ? 'bg-orange-600' : 'bg-orange-400'
                          }`}
                          style={{
                            width: `${h.ordersCount > 0 ? Math.max(5, Math.round(h.intensity * 100)) : 0}%`
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
