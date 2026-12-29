import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  CalendarClock,
  Fuel,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  UserCheck,
  Wallet
} from 'lucide-react'
import {
  computeExpenseCategoryBreakdown,
  formatMoney,
  normalizeExpenseTypeName
} from '../../lib/validation'
import type { StoreExpense } from '../../types/api'
import { Badge, Button, Modal } from '../../components/ui/UiPrimitives'

interface ExpenseDetailsModalProps {
  open: boolean
  expenses: StoreExpense[]
  focusedExpense: StoreExpense | null
  dateRangeLabel: string
  currency: string
  onClose: () => void
  onFocusExpense: (expense: StoreExpense | null) => void
  onAddExpense: (defaultCategory?: string) => void
  onEditExpense: (expense: StoreExpense) => void
  onDeleteExpense: (expense: StoreExpense) => void
  onManageTypes: () => void
}

export function ExpenseDetailsModal({
  open,
  expenses,
  focusedExpense,
  dateRangeLabel,
  currency,
  onClose,
  onFocusExpense,
  onAddExpense,
  onEditExpense,
  onDeleteExpense,
  onManageTypes
}: ExpenseDetailsModalProps) {
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setSelectedCategory(null)
    }
  }, [open])

  const categoryBreakdown = useMemo(
    () => computeExpenseCategoryBreakdown(expenses),
    [expenses]
  )

  const summary = useMemo(() => {
    let totalPaise = 0
    let cashPaise = 0
    let upiPaise = 0
    let otherPaise = 0
    for (const exp of expenses) {
      totalPaise += Math.max(0, exp.amountPaise)
      if (exp.paymentMethod === 'Cash') cashPaise += Math.max(0, exp.amountPaise)
      else if (exp.paymentMethod === 'UPI') upiPaise += Math.max(0, exp.amountPaise)
      else otherPaise += Math.max(0, exp.amountPaise)
    }
    return { totalPaise, cashPaise, upiPaise, otherPaise }
  }, [expenses])

  const filteredEntries = useMemo(() => {
    if (!selectedCategory) return expenses
    const key = selectedCategory.toLowerCase()
    return expenses.filter(
      (exp) => normalizeExpenseTypeName(exp.category).toLowerCase() === key
    )
  }, [expenses, selectedCategory])

  // Single-entry detail inspection view
  if (open && focusedExpense) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title="Expense Entry Details"
        subtitle={`${dateRangeLabel} · Full manual expense record`}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          {expenses.length > 0 && (
            <button
              type="button"
              onClick={() => onFocusExpense(null)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-plum-700 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to all {expenses.length} expenses
            </button>
          )}

          <div className="rounded-2xl border border-orange-200 bg-orange-50/70 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="amber">{focusedExpense.category}</Badge>
                  <Badge tone="neutral">{focusedExpense.paymentMethod}</Badge>
                </div>
                <h3 className="mt-2 text-lg font-extrabold text-slate-900">
                  {focusedExpense.title}
                </h3>
              </div>
              <div className="text-right">
                <div className="text-xs font-semibold uppercase tracking-wide text-orange-900">
                  Amount Deducted
                </div>
                <div className="text-2xl font-extrabold text-rose-700">
                  -{formatMoney(focusedExpense.amountPaise, currency)}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-plum-100 bg-slate-50/70 p-4 text-sm sm:grid-cols-2">
            <div className="flex items-start gap-2.5">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-plum-700" />
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Expense Date &amp; Time
                </div>
                <div className="font-semibold text-slate-900">
                  {new Date(focusedExpense.incurredAt).toLocaleString('en-IN', {
                    dateStyle: 'full',
                    timeStyle: 'short'
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-plum-700" />
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Recorded By
                </div>
                <div className="font-semibold text-slate-900">
                  {focusedExpense.createdByName || 'Owner'}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-plum-700" />
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Paid Via
                </div>
                <div className="font-semibold text-slate-900">
                  {focusedExpense.paymentMethod}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <Fuel className="mt-0.5 h-4 w-4 shrink-0 text-orange-700" />
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Expense Type
                </div>
                <div className="font-semibold text-slate-900">
                  {focusedExpense.category}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-plum-100 bg-white p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Notes &amp; Remarks
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
              {focusedExpense.note?.trim()
                ? focusedExpense.note
                : 'No notes added for this expense.'}
            </p>
            <div className="mt-3 text-[11px] text-slate-400">
              Last updated:{' '}
              {new Date(focusedExpense.updatedAt).toLocaleString('en-IN', {
                dateStyle: 'medium',
                timeStyle: 'short'
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => onDeleteExpense(focusedExpense)}
              className="border-rose-200 text-rose-700 hover:bg-rose-50"
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={onManageTypes}>
                <Settings2 className="h-4 w-4" />
                Expense Types
              </Button>
              <Button
                type="button"
                onClick={() => {
                  onClose()
                  onEditExpense(focusedExpense)
                }}
              >
                <Pencil className="h-4 w-4" />
                Edit Expense
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Manual Expenses — Detailed Breakdown"
      subtitle={`${dateRangeLabel} · Tap a type to filter or click any row for full details`}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-200 bg-orange-50/70 p-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-orange-950">
              Total Manual Expenses ({expenses.length}{' '}
              {expenses.length === 1 ? 'entry' : 'entries'})
            </div>
            <div className="mt-0.5 text-2xl font-extrabold text-slate-900">
              {formatMoney(summary.totalPaise, currency)}
            </div>
            <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-600">
              <span>Cash: {formatMoney(summary.cashPaise, currency)}</span>
              <span>UPI: {formatMoney(summary.upiPaise, currency)}</span>
              {summary.otherPaise > 0 && (
                <span>Other: {formatMoney(summary.otherPaise, currency)}</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={onManageTypes}>
              <Settings2 className="h-3.5 w-3.5" />
              Expense Types
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => onAddExpense(selectedCategory ?? undefined)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Expense
            </Button>
          </div>
        </div>

        {expenses.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-plum-200 bg-plum-50/40 px-4 py-8 text-center">
            <Fuel className="mx-auto h-8 w-8 text-orange-600" />
            <p className="mt-2 text-sm font-bold text-slate-900">
              No manual expenses recorded in this period
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Add fuel charges, transport, packaging, or stall rent, or customize your expense types.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={onManageTypes}>
                <Settings2 className="h-3.5 w-3.5" />
                Customize Types
              </Button>
              <Button type="button" size="sm" onClick={() => onAddExpense()}>
                <Plus className="h-3.5 w-3.5" />
                Add First Expense
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                  Breakdown by Expense Type
                </h3>
                {selectedCategory && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory(null)}
                    className="text-xs font-bold text-plum-700 hover:underline"
                  >
                    Show all types
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {categoryBreakdown.map((group) => {
                  const isSelected =
                    selectedCategory?.toLowerCase() === group.category.toLowerCase()
                  return (
                    <button
                      key={group.category}
                      type="button"
                      onClick={() =>
                        setSelectedCategory(isSelected ? null : group.category)
                      }
                      className={`rounded-xl border p-3 text-left transition ${
                        isSelected
                          ? 'border-plum-700 bg-plum-50 ring-2 ring-plum-200'
                          : 'border-plum-100 bg-white hover:border-orange-300 hover:bg-orange-50/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-bold text-slate-900">
                          {group.category}
                        </span>
                        <span className="shrink-0 text-sm font-extrabold text-rose-700">
                          {formatMoney(group.totalPaise, currency)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-orange-100">
                        <div
                          className="h-full rounded-full bg-orange-500"
                          style={{ width: `${Math.min(100, Math.max(4, group.sharePercent))}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                        <span>
                          {group.entryCount} {group.entryCount === 1 ? 'entry' : 'entries'} ·{' '}
                          {group.sharePercent}%
                        </span>
                        <span>
                          {group.cashPaise > 0
                            ? `Cash ${formatMoney(group.cashPaise, currency)}`
                            : ''}
                          {group.cashPaise > 0 && group.upiPaise > 0 ? ' · ' : ''}
                          {group.upiPaise > 0
                            ? `UPI ${formatMoney(group.upiPaise, currency)}`
                            : ''}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                {selectedCategory
                  ? `${selectedCategory} Entries (${filteredEntries.length})`
                  : `All Expense Entries (${filteredEntries.length})`}
              </h3>
              <div className="max-h-72 divide-y divide-plum-100 overflow-y-auto rounded-2xl border border-plum-100 bg-white">
                {filteredEntries.map((exp) => (
                  <div
                    key={exp.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onFocusExpense(exp)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onFocusExpense(exp)
                      }
                    }}
                    className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-plum-50/50"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900">{exp.title}</span>
                        <Badge tone="amber">{exp.category}</Badge>
                        <Badge tone="neutral">{exp.paymentMethod}</Badge>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {new Date(exp.incurredAt).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short'
                        })}{' '}
                        · By {exp.createdByName}
                      </div>
                      {exp.note && (
                        <p className="mt-0.5 line-clamp-1 text-xs italic text-slate-500">
                          Note: {exp.note}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-sm font-extrabold text-rose-700">
                        -{formatMoney(exp.amountPaise, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onClose()
                          onEditExpense(exp)
                        }}
                        aria-label={`Edit ${exp.title}`}
                        className="rounded-lg border border-plum-200 p-1.5 text-plum-700 hover:bg-plum-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
