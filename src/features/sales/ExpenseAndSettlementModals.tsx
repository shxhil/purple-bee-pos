import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Fuel, HandCoins, Settings2, Trash2 } from 'lucide-react'
import {
  archiveStoreCostSettlement,
  archiveStoreExpense,
  createStoreCostSettlement,
  createStoreExpense,
  updateStoreCostSettlement,
  updateStoreExpense
} from '../../lib/posService'
import {
  DEFAULT_EXPENSE_TYPES,
  formatMoney,
  mergeDisplayExpenseTypes,
  normalizeExpenseTypeName,
  parsePriceToPaise,
  sanitizeDecimalInput
} from '../../lib/validation'
import type {
  LedgerPaymentMethod,
  StoreCostSettlement,
  StoreExpense,
  StoreExpenseType
} from '../../types/api'
import { Button, Modal } from '../../components/ui/UiPrimitives'

function toLocalDateInput(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function defaultDateInputForRange(dateRange: 'today' | 'yesterday' | '7d' | 'all'): string {
  const now = new Date()
  if (dateRange === 'yesterday') {
    now.setDate(now.getDate() - 1)
  }
  return toLocalDateInput(now)
}

function dateInputToIso(dateInput: string): string {
  const parts = dateInput.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return new Date().toISOString()
  }
  const [year, month, day] = parts
  const now = new Date()
  if (year === now.getFullYear() && month === now.getMonth() + 1 && day === now.getDate()) {
    return now.toISOString()
  }
  return new Date(year, month - 1, day, 12, 0, 0).toISOString()
}

function paiseToInput(paise: number): string {
  const val = paise / 100
  return Number.isInteger(val) ? String(val) : val.toFixed(2)
}

interface ExpenseModalProps {
  open: boolean
  editingExpense: StoreExpense | null
  expenseTypes?: StoreExpenseType[]
  existingExpenses?: StoreExpense[]
  defaultCategory?: string
  storeId: string
  userId: string
  actorName: string
  currency: string
  dateRange: 'today' | 'yesterday' | '7d' | 'all'
  onManageTypes?: () => void
  onClose: () => void
}

export function ExpenseModal({
  open,
  editingExpense,
  expenseTypes = [],
  existingExpenses = [],
  defaultCategory,
  storeId,
  userId,
  actorName,
  currency,
  dateRange,
  onManageTypes,
  onClose
}: ExpenseModalProps) {
  const queryClient = useQueryClient()

  const typeOptions = useMemo(() => {
    const merged = mergeDisplayExpenseTypes(expenseTypes, existingExpenses)
    return merged.length > 0 ? merged : [...DEFAULT_EXPENSE_TYPES]
  }, [expenseTypes, existingExpenses])

  const [category, setCategory] = useState('Fuel Charge')
  const [title, setTitle] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<LedgerPaymentMethod>('Cash')
  const [dateInput, setDateInput] = useState(() => defaultDateInputForRange('today'))
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    if (editingExpense) {
      setCategory(editingExpense.category)
      setTitle(editingExpense.title)
      setAmountInput(paiseToInput(editingExpense.amountPaise))
      setPaymentMethod(editingExpense.paymentMethod)
      setDateInput(toLocalDateInput(new Date(editingExpense.incurredAt)))
      setNote(editingExpense.note ?? '')
    } else {
      setCategory(defaultCategory || typeOptions[0] || 'Other')
      setTitle('')
      setAmountInput('')
      setPaymentMethod('Cash')
      setDateInput(defaultDateInputForRange(dateRange))
      setNote('')
    }
    setError(null)
  }, [open, editingExpense, dateRange, defaultCategory])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!storeId || !userId) throw new Error('Store session missing.')
      const amountPaise = parsePriceToPaise(amountInput)
      if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
        throw new Error('Please enter an expense amount greater than zero.')
      }
      const cleanCategory = normalizeExpenseTypeName(category)
      const cleanTitle = title.trim() || cleanCategory
      const incurredAt = dateInputToIso(dateInput)

      if (editingExpense) {
        return updateStoreExpense({
          expenseId: editingExpense.id,
          category: cleanCategory,
          title: cleanTitle,
          amountPaise,
          paymentMethod,
          note,
          incurredAt
        })
      }

      return createStoreExpense({
        storeId,
        userId,
        createdByName: actorName,
        category: cleanCategory,
        title: cleanTitle,
        amountPaise,
        paymentMethod,
        note,
        incurredAt
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses', storeId] })
      queryClient.invalidateQueries({ queryKey: ['expense-types', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to save expense.')
    }
  })

  const removeMutation = useMutation({
    mutationFn: async () => {
      if (!editingExpense) return
      await archiveStoreExpense(editingExpense.id)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to remove expense.')
    }
  })

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    saveMutation.mutate()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingExpense ? 'Edit Expense' : 'Add Expense (Fuel / Other)'}
      subtitle="Expenses deduct automatically from Net Profit on this dashboard."
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="expense-type-input"
              className="block text-xs font-semibold text-slate-700"
            >
              Expense Type
            </label>
            {onManageTypes && (
              <button
                type="button"
                onClick={onManageTypes}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-plum-700 hover:underline"
              >
                <Settings2 className="h-3 w-3" />
                Add / Edit Types
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {typeOptions.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setCategory(preset)
                  if (
                    !title.trim() ||
                    typeOptions.some((opt) => opt.toLowerCase() === title.trim().toLowerCase())
                  ) {
                    setTitle(preset === 'Other' ? '' : preset)
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                  category.trim().toLowerCase() === preset.toLowerCase()
                    ? 'border-plum-700 bg-plum-900 text-honey-300'
                    : 'border-plum-200 bg-plum-50/70 text-slate-700 hover:bg-plum-100'
                }`}
              >
                {preset.toLowerCase().includes('fuel') && <Fuel className="h-3 w-3" />}
                {preset}
              </button>
            ))}
          </div>
          <input
            id="expense-type-input"
            type="text"
            maxLength={40}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Or type a custom expense type (auto-saved)..."
            className="mt-2 w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2 text-base text-slate-800 outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="expense-title-input"
            className="mb-1 block text-xs font-semibold text-slate-700"
          >
            Expense Description
          </label>
          <input
            id="expense-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={`e.g. ${category === 'Fuel Charge' ? 'Petrol / Auto fare to stall' : 'Carry bags, stall tea, helper charge'}`}
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-base outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="expense-amount-input"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Amount ({currency}) *
            </label>
            <input
              id="expense-amount-input"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(sanitizeDecimalInput(e.target.value))}
              onFocus={(e) => e.currentTarget.select()}
              placeholder="0"
              className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-base font-extrabold text-slate-900 outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="expense-date-input"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Expense Date
            </label>
            <input
              id="expense-date-input"
              type="date"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2.5 text-base font-semibold text-slate-800 outline-none focus:border-plum-500 sm:text-sm"
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">Paid Via</label>
          <div className="grid grid-cols-3 gap-2">
            {(['Cash', 'UPI', 'Other'] as const).map((pm) => (
              <button
                key={pm}
                type="button"
                onClick={() => setPaymentMethod(pm)}
                className={`rounded-xl border-2 py-2 text-xs font-bold transition ${
                  paymentMethod === pm
                    ? 'border-plum-700 bg-plum-50 text-plum-950'
                    : 'border-plum-100 bg-white text-slate-600 hover:border-plum-200'
                }`}
              >
                {pm}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="expense-note-input"
            className="mb-1 block text-xs font-semibold text-slate-700"
          >
            Note (optional)
          </label>
          <input
            id="expense-note-input"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional details"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2 text-base outline-none focus:border-plum-500 sm:text-sm"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {editingExpense ? (
            <button
              type="button"
              disabled={removeMutation.isPending || saveMutation.isPending}
              onClick={() => removeMutation.mutate()}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          ) : (
            <span />
          )}

          <div className="flex gap-2">
            <Button
              variant="outline"
              type="button"
              onClick={onClose}
              disabled={saveMutation.isPending || removeMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={saveMutation.isPending}
              disabled={removeMutation.isPending}
            >
              {editingExpense ? 'Save Expense' : 'Add Expense'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

interface SettlementModalProps {
  open: boolean
  editingSettlement: StoreCostSettlement | null
  storeId: string
  userId: string
  actorName: string
  currency: string
  dateRange: 'today' | 'yesterday' | '7d' | 'all'
  periodCostPaise: number
  periodSettledPaise: number
  overallCostPaise: number
  overallSettledPaise: number
  onClose: () => void
}

export function SettlementModal({
  open,
  editingSettlement,
  storeId,
  userId,
  actorName,
  currency,
  dateRange,
  periodCostPaise,
  periodSettledPaise,
  overallCostPaise,
  overallSettledPaise,
  onClose
}: SettlementModalProps) {
  const queryClient = useQueryClient()

  const [amountInput, setAmountInput] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<LedgerPaymentMethod>('Cash')
  const [dateInput, setDateInput] = useState(() => defaultDateInputForRange('today'))
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const referenceCostPaise = dateRange === 'all' ? overallCostPaise : periodCostPaise
  const currentOtherSettledPaise = useMemo(() => {
    const base = dateRange === 'all' ? overallSettledPaise : periodSettledPaise
    if (!editingSettlement) return base
    return Math.max(0, base - editingSettlement.amountPaise)
  }, [dateRange, overallSettledPaise, periodSettledPaise, editingSettlement])

  const remainingBeforeEntryPaise = Math.max(0, referenceCostPaise - currentOtherSettledPaise)

  useEffect(() => {
    if (!open) return
    if (editingSettlement) {
      setAmountInput(paiseToInput(editingSettlement.amountPaise))
      setPaymentMethod(editingSettlement.paymentMethod)
      setDateInput(toLocalDateInput(new Date(editingSettlement.settledAt)))
      setNote(editingSettlement.note ?? '')
    } else {
      setAmountInput('')
      setPaymentMethod('Cash')
      setDateInput(defaultDateInputForRange(dateRange))
      setNote('')
    }
    setError(null)
  }, [open, editingSettlement, dateRange])

  const previewAmountPaise = useMemo(() => {
    if (!amountInput.trim()) return 0
    const parsed = parsePriceToPaise(amountInput)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  }, [amountInput])

  const projectedSettledPaise = currentOtherSettledPaise + previewAmountPaise
  const projectedPendingPaise = Math.max(0, referenceCostPaise - projectedSettledPaise)
  const projectedAdvancePaise = Math.max(0, projectedSettledPaise - referenceCostPaise)

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!storeId || !userId) throw new Error('Store session missing.')
      const amountPaise = parsePriceToPaise(amountInput)
      if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
        throw new Error('Please enter a settled amount greater than zero.')
      }
      const settledAt = dateInputToIso(dateInput)

      if (editingSettlement) {
        return updateStoreCostSettlement({
          settlementId: editingSettlement.id,
          amountPaise,
          paymentMethod,
          note,
          settledAt
        })
      }

      return createStoreCostSettlement({
        storeId,
        userId,
        createdByName: actorName,
        amountPaise,
        paymentMethod,
        note,
        settledAt
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cost-settlements', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to save settled cost.')
    }
  })

  const removeMutation = useMutation({
    mutationFn: async () => {
      if (!editingSettlement) return
      await archiveStoreCostSettlement(editingSettlement.id)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cost-settlements', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to remove settled entry.')
    }
  })

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    saveMutation.mutate()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingSettlement ? 'Edit Settled Cost' : 'Record Settled Cost'}
      subtitle="Optional: enter cost paid/settled to track pending product cost still to give."
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-2xl border border-plum-200 bg-plum-50/70 p-3.5 text-xs">
          <div className="flex items-center justify-between text-slate-600">
            <span>Product Cost ({dateRange === 'all' ? 'All time' : dateRange})</span>
            <strong className="text-slate-900">{formatMoney(referenceCostPaise, currency)}</strong>
          </div>
          <div className="mt-1 flex items-center justify-between text-slate-600">
            <span>Already Settled</span>
            <strong className="text-emerald-700">{formatMoney(currentOtherSettledPaise, currency)}</strong>
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-plum-200/80 pt-1.5 font-bold">
            <span className="text-plum-950">Pending Cost to Give</span>
            <span className="text-amber-800">{formatMoney(remainingBeforeEntryPaise, currency)}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label
                htmlFor="settlement-amount-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Settled Amount ({currency}) *
              </label>
              {remainingBeforeEntryPaise > 0 && (
                <button
                  type="button"
                  onClick={() => setAmountInput(paiseToInput(remainingBeforeEntryPaise))}
                  className="text-[11px] font-bold text-plum-700 hover:underline"
                >
                  Fill {formatMoney(remainingBeforeEntryPaise, currency)}
                </button>
              )}
            </div>
            <input
              id="settlement-amount-input"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(sanitizeDecimalInput(e.target.value))}
              onFocus={(e) => e.currentTarget.select()}
              placeholder="0"
              className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-base font-extrabold text-slate-900 outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="settlement-date-input"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Settlement Date
            </label>
            <input
              id="settlement-date-input"
              type="date"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2.5 text-base font-semibold text-slate-800 outline-none focus:border-plum-500 sm:text-sm"
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">Settled Via</label>
          <div className="grid grid-cols-3 gap-2">
            {(['Cash', 'UPI', 'Other'] as const).map((pm) => (
              <button
                key={pm}
                type="button"
                onClick={() => setPaymentMethod(pm)}
                className={`rounded-xl border-2 py-2 text-xs font-bold transition ${
                  paymentMethod === pm
                    ? 'border-plum-700 bg-plum-50 text-plum-950'
                    : 'border-plum-100 bg-white text-slate-600 hover:border-plum-200'
                }`}
              >
                {pm}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="settlement-note-input"
            className="mb-1 block text-xs font-semibold text-slate-700"
          >
            Note (optional)
          </label>
          <input
            id="settlement-note-input"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Paid supplier / settled cost share"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2 text-base outline-none focus:border-plum-500 sm:text-sm"
          />
        </div>

        {previewAmountPaise > 0 && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <HandCoins className="h-4 w-4 text-emerald-700" />
              After saving:
            </span>
            <span className="font-bold">
              {projectedAdvancePaise > 0
                ? `Settled in full (+${formatMoney(projectedAdvancePaise, currency)} advance)`
                : `Pending Cost: ${formatMoney(projectedPendingPaise, currency)}`}
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {editingSettlement ? (
            <button
              type="button"
              disabled={removeMutation.isPending || saveMutation.isPending}
              onClick={() => removeMutation.mutate()}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          ) : (
            <span />
          )}

          <div className="flex gap-2">
            <Button
              variant="outline"
              type="button"
              onClick={onClose}
              disabled={saveMutation.isPending || removeMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={saveMutation.isPending}
              disabled={removeMutation.isPending}
            >
              {editingSettlement ? 'Save Changes' : 'Save Settled Amount'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
