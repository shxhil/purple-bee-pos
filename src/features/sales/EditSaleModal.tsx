import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Banknote, Minus, Plus, RotateCcw, Smartphone, Tag, Trash2, X } from 'lucide-react'
import { updateSale, type EditSaleLineInput } from '../../lib/posService'
import {
  computeSaleSubtotalPaise,
  formatMoney,
  parsePriceToPaise,
  sanitizeDecimalInput
} from '../../lib/validation'
import type { CatalogItem, PaymentMethod, SaleRecord } from '../../types/api'
import { Button, Modal } from '../../components/ui/UiPrimitives'

interface EditableLine {
  key: string
  itemId: string | null
  itemNameSnapshot: string
  unitPricePaise: number
  unitPriceInput: string
  unitCostPaise: number | null
  originalQty: number
  quantity: number
}

interface EditSaleModalProps {
  sale: SaleRecord | null
  storeId: string
  currency: string
  isAdmin: boolean
  catalogItems: CatalogItem[]
  onClose: () => void
  onRequestVoid?: (sale: SaleRecord) => void
}

function paiseToInput(paise: number): string {
  const val = paise / 100
  return Number.isInteger(val) ? String(val) : val.toFixed(2)
}

export function EditSaleModal({
  sale,
  storeId,
  currency,
  isAdmin,
  catalogItems,
  onClose,
  onRequestVoid
}: EditSaleModalProps) {
  const queryClient = useQueryClient()

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash')
  const [lines, setLines] = useState<EditableLine[]>([])
  const [discountInput, setDiscountInput] = useState('')
  const [finalTotalInput, setFinalTotalInput] = useState('')
  const [note, setNote] = useState('')
  const [editNote, setEditNote] = useState('')
  const [addItemId, setAddItemId] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [itemsDirty, setItemsDirty] = useState(false)

  const isCompleted = sale?.status === 'Completed'
  const canEditItems = Boolean(sale && isCompleted && !sale.isPendingSync)

  useEffect(() => {
    if (!sale) return
    setPaymentMethod(sale.paymentMethod)
    const initialLines: EditableLine[] = sale.items.map((line, idx) => ({
      key: line.id || `${line.itemId ?? 'removed'}-${idx}`,
      itemId: line.itemId,
      itemNameSnapshot: line.itemNameSnapshot,
      unitPricePaise: line.unitPricePaise,
      unitPriceInput: paiseToInput(line.unitPricePaise),
      unitCostPaise: line.unitCostPaise ?? null,
      originalQty: line.quantity,
      quantity: line.quantity
    }))
    setLines(initialLines)
    const initialSubtotal = computeSaleSubtotalPaise(sale)
    const initialDiscount = Math.max(0, sale.discountPaise ?? Math.max(0, initialSubtotal - sale.totalPaise))
    setDiscountInput(initialDiscount > 0 ? paiseToInput(initialDiscount) : '')
    setFinalTotalInput(paiseToInput(sale.totalPaise))
    setNote(sale.note ?? '')
    setEditNote('')
    setAddItemId('')
    setFormError(null)
    setItemsDirty(false)
  }, [sale])

  const subtotalPaise = useMemo(() => {
    if (lines.length === 0 && sale) {
      return computeSaleSubtotalPaise(sale)
    }
    return lines.reduce((acc, line) => acc + line.unitPricePaise * line.quantity, 0)
  }, [lines, sale])

  const discountPaise = useMemo(() => {
    const parsed = parsePriceToPaise(discountInput || '0')
    if (!Number.isFinite(parsed) || parsed < 0) return 0
    return parsed
  }, [discountInput])

  const computedTotalPaise = Math.max(0, subtotalPaise - discountPaise)

  const costSummary = useMemo(() => {
    if (!isAdmin) return null
    let costPaise = 0
    let hasAnyCost = false
    for (const line of lines) {
      if (line.unitCostPaise !== null && line.unitCostPaise !== undefined) {
        hasAnyCost = true
        costPaise += line.unitCostPaise * line.quantity
      }
    }
    if (!hasAnyCost && sale?.totalCostPaise !== null && sale?.totalCostPaise !== undefined) {
      return { costPaise: sale.totalCostPaise, hasAnyCost: true }
    }
    return { costPaise, hasAnyCost }
  }, [isAdmin, lines, sale])

  const availableToAdd = useMemo(() => {
    const usedIds = new Set(lines.map((l) => l.itemId).filter(Boolean))
    return catalogItems.filter((item) => item.isActive && !usedIds.has(item.id) && item.quantity > 0)
  }, [catalogItems, lines])

  const getMaxQtyForLine = (line: EditableLine): number | null => {
    if (!line.itemId) return null
    const catalog = catalogItems.find((i) => i.id === line.itemId)
    if (!catalog) return null
    return catalog.quantity + line.originalQty
  }

  const syncFinalFromDiscount = (rawDiscount: string, nextSubtotal = subtotalPaise) => {
    const clean = sanitizeDecimalInput(rawDiscount)
    setDiscountInput(clean)
    const parsed = clean === '' ? 0 : parsePriceToPaise(clean)
    if (Number.isFinite(parsed) && parsed >= 0) {
      setFinalTotalInput(paiseToInput(Math.max(0, nextSubtotal - parsed)))
    }
  }

  const syncDiscountFromFinal = (rawFinal: string, nextSubtotal = subtotalPaise) => {
    const clean = sanitizeDecimalInput(rawFinal)
    setFinalTotalInput(clean)
    if (clean === '') return
    const parsed = parsePriceToPaise(clean)
    if (Number.isFinite(parsed) && parsed >= 0) {
      const nextDiscount = Math.max(0, nextSubtotal - parsed)
      setDiscountInput(nextDiscount > 0 ? paiseToInput(nextDiscount) : '')
    }
  }

  const applyLinesUpdate = (nextLines: EditableLine[]) => {
    setLines(nextLines)
    setItemsDirty(true)
    const nextSubtotal = nextLines.reduce((acc, l) => acc + l.unitPricePaise * l.quantity, 0)
    const currentDiscount = discountInput.trim() === '' ? 0 : parsePriceToPaise(discountInput)
    const safeDiscount =
      Number.isFinite(currentDiscount) && currentDiscount >= 0
        ? Math.min(currentDiscount, nextSubtotal)
        : 0
    setDiscountInput(safeDiscount > 0 ? paiseToInput(safeDiscount) : '')
    setFinalTotalInput(paiseToInput(Math.max(0, nextSubtotal - safeDiscount)))
  }

  const handleQtyChange = (key: string, nextQty: number) => {
    const target = lines.find((l) => l.key === key)
    if (!target) return
    const maxQty = getMaxQtyForLine(target)
    let safeQty = Math.max(1, Math.floor(Number.isFinite(nextQty) ? nextQty : 1))
    if (maxQty !== null && safeQty > maxQty) safeQty = maxQty
    applyLinesUpdate(lines.map((l) => (l.key === key ? { ...l, quantity: safeQty } : l)))
  }

  const handleUnitPriceChange = (key: string, rawPrice: string) => {
    const clean = sanitizeDecimalInput(rawPrice)
    const parsed = clean === '' ? 0 : parsePriceToPaise(clean)
    if (!Number.isFinite(parsed) || parsed < 0) return
    applyLinesUpdate(
      lines.map((l) =>
        l.key === key ? { ...l, unitPriceInput: clean, unitPricePaise: parsed } : l
      )
    )
  }

  const handleRemoveLine = (key: string) => {
    if (lines.length <= 1) {
      setFormError('A sale must have at least one item. Use "Void & Return" to cancel the entire sale.')
      return
    }
    setFormError(null)
    applyLinesUpdate(lines.filter((l) => l.key !== key))
  }

  const handleAddCatalogItem = () => {
    if (!addItemId) return
    const catalog = catalogItems.find((i) => i.id === addItemId)
    if (!catalog) return
    const nextLine: EditableLine = {
      key: `new-${catalog.id}-${Date.now()}`,
      itemId: catalog.id,
      itemNameSnapshot: catalog.name,
      unitPricePaise: catalog.pricePaise,
      unitPriceInput: paiseToInput(catalog.pricePaise),
      unitCostPaise: catalog.costPaise ?? null,
      originalQty: 0,
      quantity: 1
    }
    applyLinesUpdate([...lines, nextLine])
    setAddItemId('')
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!sale) throw new Error('No sale selected')
      if (isCompleted && finalTotalInput.trim() === '') {
        throw new Error('Please enter the final collected amount.')
      }
      const parsedDiscount = parsePriceToPaise(discountInput.trim() === '' ? '0' : discountInput)
      if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0) {
        throw new Error('Discount amount must be zero or positive.')
      }
      if (isCompleted && parsedDiscount > subtotalPaise) {
        throw new Error(`Discount cannot exceed the sale subtotal (${formatMoney(subtotalPaise, currency)}).`)
      }

      const itemsPayload: EditSaleLineInput[] | null =
        canEditItems && itemsDirty
          ? lines.map((line) => ({
              itemId: line.itemId,
              itemNameSnapshot: line.itemNameSnapshot,
              unitPricePaise: line.unitPricePaise,
              unitCostPaise: line.unitCostPaise,
              quantity: line.quantity
            }))
          : null

      await updateSale({
        storeId,
        saleId: sale.id,
        paymentMethod,
        discountPaise: isCompleted ? parsedDiscount : sale.discountPaise ?? 0,
        note,
        editNote: editNote || (paymentMethod !== sale.paymentMethod ? `Changed payment ${sale.paymentMethod} → ${paymentMethod}` : null),
        items: itemsPayload,
        isPendingSync: sale.isPendingSync
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales', storeId] })
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
      queryClient.invalidateQueries({ queryKey: ['stock-movements', storeId] })
      onClose()
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to save sale changes.')
    }
  })

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    saveMutation.mutate()
  }

  if (!sale) return null

  return (
    <Modal
      open={Boolean(sale)}
      onClose={onClose}
      title={isCompleted ? 'Edit Sale Details' : 'Edit Voided Sale Note'}
      subtitle={
        isCompleted
          ? 'Fix wrong payment method (Cash/UPI), apply bargain discount, or correct mistakenly logged items.'
          : 'Stock was already restored when voided. You can still update payment method or note.'
      }
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Payment Method Switch */}
        <div>
          <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">
            Payment Method
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPaymentMethod('Cash')}
              className={`flex items-center justify-center gap-2 rounded-xl border-2 py-2.5 text-sm font-bold transition ${
                paymentMethod === 'Cash'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-900 shadow-sm'
                  : 'border-plum-100 bg-white text-slate-600 hover:border-plum-200'
              }`}
            >
              <Banknote className="h-4 w-4 text-emerald-600" />
              Cash
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('UPI')}
              className={`flex items-center justify-center gap-2 rounded-xl border-2 py-2.5 text-sm font-bold transition ${
                paymentMethod === 'UPI'
                  ? 'border-plum-700 bg-plum-50 text-plum-900 shadow-sm'
                  : 'border-plum-100 bg-white text-slate-600 hover:border-plum-200'
              }`}
            >
              <Smartphone className="h-4 w-4 text-plum-600" />
              UPI
            </button>
          </div>
          {paymentMethod !== sale.paymentMethod && (
            <p className="mt-1 text-[11px] font-semibold text-plum-700">
              Will move this amount from {sale.paymentMethod} to {paymentMethod} in your report.
            </p>
          )}
        </div>

        {/* Editable Items (Completed synced sales) */}
        {canEditItems && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Sold Items ({lines.reduce((acc, l) => acc + l.quantity, 0)})
              </label>
              <span className="text-[11px] text-slate-400">
                Stock adjusts automatically when saved
              </span>
            </div>

            <div className="space-y-2">
              {lines.map((line) => {
                const maxQty = getMaxQtyForLine(line)
                return (
                  <div
                    key={line.key}
                    className="flex flex-col gap-2 rounded-xl border border-plum-100 bg-plum-50/40 p-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-bold text-slate-900">
                        {line.itemNameSnapshot}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span>Unit price ({currency}):</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={line.unitPriceInput}
                          onChange={(e) => handleUnitPriceChange(line.key, e.target.value)}
                          onFocus={(e) => e.currentTarget.select()}
                          placeholder="0"
                          className="w-24 rounded-lg border border-plum-200 bg-white px-2 py-1 text-base font-semibold text-slate-800 outline-none focus:border-plum-500 sm:w-20 sm:py-0.5 sm:text-xs"
                        />
                        {maxQty !== null && (
                          <span className="text-[10px] text-slate-400">max {maxQty}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 sm:justify-end">
                      <div className="flex items-center rounded-lg border border-plum-200 bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => handleQtyChange(line.key, line.quantity - 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-plum-50"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={maxQty ?? undefined}
                          value={line.quantity}
                          onChange={(e) => handleQtyChange(line.key, Number(e.target.value))}
                          className="w-10 text-center text-sm font-bold outline-none"
                        />
                        <button
                          type="button"
                          disabled={maxQty !== null && line.quantity >= maxQty}
                          onClick={() => handleQtyChange(line.key, line.quantity + 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-plum-50 disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="min-w-[4rem] text-right text-sm font-bold text-slate-900">
                        {formatMoney(line.unitPricePaise * line.quantity, currency)}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveLine(line.key)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label={`Remove ${line.itemNameSnapshot}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>

            {availableToAdd.length > 0 && (
              <div className="flex gap-2 pt-1">
                <select
                  value={addItemId}
                  onChange={(e) => setAddItemId(e.target.value)}
                  className="flex-1 rounded-xl border border-plum-200 bg-white px-3 py-2 text-xs font-medium outline-none focus:border-plum-500"
                >
                  <option value="">+ Add another item to this sale...</option>
                  {availableToAdd.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({formatMoney(item.pricePaise, currency)} · {item.quantity} left)
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!addItemId}
                  onClick={handleAddCatalogItem}
                >
                  Add
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Bargain Discount & Final Sale Amount */}
        {isCompleted && (
          <div className="rounded-2xl border border-honey-200 bg-honey-50/50 p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-plum-950">
              <Tag className="h-3.5 w-3.5 text-amber-700" />
              Bargain Discount / Update Sale Amount
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="edit-sale-discount-input"
                  className="mb-1 block text-[11px] font-semibold text-slate-600"
                >
                  Discount Given ({currency})
                </label>
                <div className="relative">
                  <input
                    id="edit-sale-discount-input"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={discountInput}
                    onChange={(e) => syncFinalFromDiscount(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    placeholder="0"
                    className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2 pr-8 text-base font-bold outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
                  />
                  {discountInput && (
                    <button
                      type="button"
                      onClick={() => syncFinalFromDiscount('')}
                      aria-label="Clear discount"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-plum-50 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label
                  htmlFor="edit-sale-final-total-input"
                  className="mb-1 block text-[11px] font-semibold text-slate-600"
                >
                  Final Collected Amount ({currency})
                </label>
                <input
                  id="edit-sale-final-total-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={finalTotalInput}
                  onChange={(e) => syncDiscountFromFinal(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  placeholder={paiseToInput(subtotalPaise)}
                  className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2 text-base font-extrabold text-plum-900 outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
                />
              </div>
            </div>
            {subtotalPaise >= 1000 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[10, 20, 50]
                  .filter((amt) => amt * 100 <= subtotalPaise)
                  .map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => syncFinalFromDiscount(String(amt))}
                      className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold transition ${
                        discountInput === String(amt)
                          ? 'border-plum-700 bg-plum-100 text-plum-900'
                          : 'border-amber-200 bg-white text-slate-700 hover:bg-amber-50'
                      }`}
                    >
                      −{currency}{amt}
                    </button>
                  ))}
              </div>
            )}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/60 pt-2 text-xs">
              <span className="text-slate-600">
                Subtotal: <strong>{formatMoney(subtotalPaise, currency)}</strong>
                {discountPaise > 0 && (
                  <>
                    {' '}− Discount:{' '}
                    <strong className="text-amber-800">{formatMoney(discountPaise, currency)}</strong>
                  </>
                )}
              </span>
              <span className="font-extrabold text-plum-950">
                New Total: {formatMoney(computedTotalPaise, currency)}
              </span>
            </div>
            {isAdmin && costSummary?.hasAnyCost && (
              <div className="mt-1 text-[11px] text-slate-600">
                Cost: <strong>{formatMoney(costSummary.costPaise, currency)}</strong> · Updated Profit:{' '}
                <strong
                  className={
                    computedTotalPaise - costSummary.costPaise >= 0
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }
                >
                  {formatMoney(computedTotalPaise - costSummary.costPaise, currency)}
                </strong>
              </div>
            )}
          </div>
        )}

        {/* Sale Note & Edit Reason */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Sale Note</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Paid via GPay / bargain deal"
              className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2 text-base outline-none focus:border-plum-500 sm:text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Reason for Edit (optional)
            </label>
            <input
              type="text"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="e.g. UPI was entered by mistake"
              className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2 text-base outline-none focus:border-plum-500 sm:text-sm"
            />
          </div>
        </div>

        {formError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {formError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-plum-100 pt-3">
          {canEditItems && onRequestVoid ? (
            <button
              type="button"
              onClick={() => {
                const target = sale
                onClose()
                onRequestVoid(target)
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Void Entire Sale
            </button>
          ) : (
            <span />
          )}

          <div className="flex gap-2">
            <Button variant="outline" type="button" onClick={onClose} disabled={saveMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={saveMutation.isPending}>
              Save Changes
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
