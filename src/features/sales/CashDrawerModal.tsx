import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Banknote, Calculator, ChevronDown, ChevronUp } from 'lucide-react'
import { createStoreCashClosing } from '../../lib/posService'
import {
  formatMoney,
  parsePriceToPaise,
  sanitizeDecimalInput
} from '../../lib/validation'
import { Badge, Button, Modal } from '../../components/ui/UiPrimitives'

interface CashDrawerModalProps {
  open: boolean
  storeId: string
  userId: string
  actorName: string
  currency: string
  dateRangeLabel: string
  previousCountedPaise?: number | null
  cashSalesPaise: number
  cashExpensesPaise: number
  cashSettlementsPaise: number
  ownerCashInPaise?: number
  ownerCashOutPaise?: number
  onOpenOwnerCash?: () => void
  onClose: () => void
}

const DENOMINATIONS = [
  { label: '₹500', rupees: 500 },
  { label: '₹200', rupees: 200 },
  { label: '₹100', rupees: 100 },
  { label: '₹50', rupees: 50 },
  { label: '₹20', rupees: 20 },
  { label: '₹10', rupees: 10 }
] as const

function toLocalDateInput(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function paiseToInput(paise: number): string {
  if (!paise) return ''
  const val = paise / 100
  return Number.isInteger(val) ? String(val) : val.toFixed(2)
}

export function CashDrawerModal({
  open,
  storeId,
  userId,
  actorName,
  currency,
  dateRangeLabel,
  previousCountedPaise,
  cashSalesPaise,
  cashExpensesPaise,
  cashSettlementsPaise,
  ownerCashInPaise = 0,
  ownerCashOutPaise = 0,
  onOpenOwnerCash,
  onClose
}: CashDrawerModalProps) {
  const queryClient = useQueryClient()

  const [openingInput, setOpeningInput] = useState('')
  const [countedInput, setCountedInput] = useState('')
  const [note, setNote] = useState('')
  const [showDenomHelper, setShowDenomHelper] = useState(false)
  const [noteCounts, setNoteCounts] = useState<Record<number, string>>({})
  const [coinsInput, setCoinsInput] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setOpeningInput(
      previousCountedPaise && previousCountedPaise > 0
        ? paiseToInput(previousCountedPaise)
        : ''
    )
    setCountedInput('')
    setNote('')
    setShowDenomHelper(false)
    setNoteCounts({})
    setCoinsInput('')
    setError(null)
  }, [open, previousCountedPaise])

  const openingFloatPaise = useMemo(() => {
    if (!openingInput.trim()) return 0
    const parsed = parsePriceToPaise(openingInput)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
  }, [openingInput])

  const expectedCashPaise = useMemo(
    () =>
      openingFloatPaise +
      cashSalesPaise +
      ownerCashInPaise -
      cashExpensesPaise -
      cashSettlementsPaise -
      ownerCashOutPaise,
    [
      openingFloatPaise,
      cashSalesPaise,
      ownerCashInPaise,
      cashExpensesPaise,
      cashSettlementsPaise,
      ownerCashOutPaise
    ]
  )

  const countedCashPaise = useMemo(() => {
    if (!countedInput.trim()) return null
    const parsed = parsePriceToPaise(countedInput)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
  }, [countedInput])

  const variancePaise = useMemo(() => {
    if (countedCashPaise === null) return null
    return countedCashPaise - expectedCashPaise
  }, [countedCashPaise, expectedCashPaise])

  const denomTotalPaise = useMemo(() => {
    let total = 0
    for (const d of DENOMINATIONS) {
      const count = Math.max(0, Math.trunc(Number(noteCounts[d.rupees] || 0)))
      if (Number.isFinite(count)) {
        total += count * d.rupees * 100
      }
    }
    if (coinsInput.trim()) {
      const coinsPaise = parsePriceToPaise(coinsInput)
      if (Number.isFinite(coinsPaise) && coinsPaise >= 0) {
        total += coinsPaise
      }
    }
    return total
  }, [noteCounts, coinsInput])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!storeId || !userId) throw new Error('Store session missing.')
      if (countedCashPaise === null) {
        throw new Error('Please enter the actual cash amount counted in your drawer.')
      }
      const variance = countedCashPaise - expectedCashPaise
      return createStoreCashClosing({
        storeId,
        userId,
        createdByName: actorName,
        closingDate: toLocalDateInput(new Date()),
        openingFloatPaise,
        cashSalesPaise,
        cashExpensesPaise,
        cashSettlementsPaise,
        ownerCashInPaise,
        ownerCashOutPaise,
        expectedCashPaise,
        countedCashPaise,
        variancePaise: variance,
        note
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cash-closings', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to save cash drawer closing.')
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
      title="End-of-Day Cash Drawer Reconciliation"
      subtitle={`Reconcile ${dateRangeLabel} physical cash box against recorded sales & cash payouts`}
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <label
              htmlFor="cash-opening-float"
              className="font-semibold text-slate-700"
            >
              Opening Cash Float ({currency})
            </label>
            <div className="flex items-center gap-2">
              {previousCountedPaise !== null &&
                previousCountedPaise !== undefined &&
                previousCountedPaise > 0 && (
                  <button
                    type="button"
                    onClick={() => setOpeningInput(paiseToInput(previousCountedPaise))}
                    className="text-[11px] font-bold text-plum-700 hover:underline"
                  >
                    Use prev closing ({formatMoney(previousCountedPaise, currency)})
                  </button>
                )}
              <input
                id="cash-opening-float"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={openingInput}
                onChange={(e) => setOpeningInput(sanitizeDecimalInput(e.target.value))}
                onFocus={(e) => e.currentTarget.select()}
                placeholder="0"
                className="w-24 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-right text-sm font-bold text-slate-900 outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-slate-700">
            <span>+ Cash Sales ({dateRangeLabel})</span>
            <span className="font-bold text-emerald-700">
              +{formatMoney(cashSalesPaise, currency)}
            </span>
          </div>

          {ownerCashInPaise > 0 && (
            <div className="flex items-center justify-between text-slate-700">
              <span>+ Owner Cash Added (Change / Top-up)</span>
              <span className="font-bold text-emerald-700">
                +{formatMoney(ownerCashInPaise, currency)}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between text-slate-700">
            <span>− Cash Manual Expenses</span>
            <span className="font-bold text-rose-700">
              −{formatMoney(cashExpensesPaise, currency)}
            </span>
          </div>

          <div className="flex items-center justify-between text-slate-700">
            <span>− Cash Cost Settlements Paid</span>
            <span className="font-bold text-rose-700">
              −{formatMoney(cashSettlementsPaise, currency)}
            </span>
          </div>

          {ownerCashOutPaise > 0 && (
            <div className="flex items-center justify-between text-slate-700">
              <span>− Cash Taken by Owner (Personal / Home)</span>
              <span className="font-bold text-rose-700">
                −{formatMoney(ownerCashOutPaise, currency)}
              </span>
            </div>
          )}

          {onOpenOwnerCash && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenOwnerCash()
                }}
                className="text-[11px] font-bold text-plum-700 hover:underline"
              >
                ± Took personal cash or added change? Record first →
              </button>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-emerald-200 pt-2 text-sm font-extrabold text-slate-900">
            <span>Expected Cash in Box</span>
            <span>{formatMoney(expectedCashPaise, currency)}</span>
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="cash-counted-input"
              className="block text-xs font-semibold text-slate-700"
            >
              Actual Counted Cash in Drawer ({currency}) *
            </label>
            <button
              type="button"
              onClick={() => setCountedInput(paiseToInput(Math.max(0, expectedCashPaise)))}
              className="text-[11px] font-bold text-plum-700 hover:underline"
            >
              Match expected ({formatMoney(Math.max(0, expectedCashPaise), currency)})
            </button>
          </div>
          <input
            id="cash-counted-input"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            required
            value={countedInput}
            onChange={(e) => setCountedInput(sanitizeDecimalInput(e.target.value))}
            onFocus={(e) => e.currentTarget.select()}
            placeholder="Enter counted cash amount"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-base font-extrabold text-slate-900 outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
          />
        </div>

        {/* Optional Note & Coin Denomination Counter */}
        <div className="rounded-2xl border border-plum-100 bg-plum-50/40 p-3">
          <button
            type="button"
            onClick={() => setShowDenomHelper((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-bold text-plum-900"
          >
            <span className="inline-flex items-center gap-1.5">
              <Calculator className="h-3.5 w-3.5 text-plum-700" />
              Count Notes &amp; Coins Helper
            </span>
            {showDenomHelper ? (
              <ChevronUp className="h-4 w-4 text-plum-600" />
            ) : (
              <ChevronDown className="h-4 w-4 text-plum-600" />
            )}
          </button>

          {showDenomHelper && (
            <div className="mt-3 space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                {DENOMINATIONS.map((d) => (
                  <div
                    key={d.rupees}
                    className="flex items-center justify-between gap-1.5 rounded-xl border border-plum-100 bg-white px-2.5 py-1.5"
                  >
                    <span className="text-xs font-bold text-slate-700">{d.label} ×</span>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      aria-label={`Count of ${d.label} notes`}
                      value={noteCounts[d.rupees] ?? ''}
                      onChange={(e) =>
                        setNoteCounts((prev) => ({ ...prev, [d.rupees]: e.target.value }))
                      }
                      placeholder="0"
                      className="w-12 text-right text-sm font-bold text-slate-900 outline-none"
                    />
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600">
                    Coins ({currency}):
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={coinsInput}
                    onChange={(e) => setCoinsInput(sanitizeDecimalInput(e.target.value))}
                    placeholder="0"
                    className="w-20 rounded-lg border border-plum-200 bg-white px-2 py-1 text-right text-sm font-bold outline-none"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setCountedInput(paiseToInput(denomTotalPaise))}
                >
                  Apply {formatMoney(denomTotalPaise, currency)}
                </Button>
              </div>
            </div>
          )}
        </div>

        {variancePaise !== null && (
          <div
            className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-bold ${
              variancePaise === 0
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : variancePaise > 0
                  ? 'border-sky-200 bg-sky-50 text-sky-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            <div className="flex items-center gap-2">
              <Banknote className="h-4 w-4" />
              <span>
                {variancePaise === 0
                  ? 'Cash Drawer Balanced'
                  : variancePaise > 0
                    ? 'Cash Excess (Over Expected)'
                    : 'Cash Shortage (Below Expected)'}
              </span>
            </div>
            <Badge tone={variancePaise === 0 ? 'green' : variancePaise > 0 ? 'plum' : 'red'}>
              {variancePaise > 0
                ? `+${formatMoney(variancePaise, currency)}`
                : variancePaise < 0
                  ? `−${formatMoney(Math.abs(variancePaise), currency)}`
                  : `${formatMoney(0, currency)} diff`}
            </Badge>
          </div>
        )}

        <div>
          <label
            htmlFor="cash-closing-note"
            className="mb-1 block text-xs font-semibold text-slate-700"
          >
            Closing Note (optional)
          </label>
          <input
            id="cash-closing-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Kept ₹500 float in box for tomorrow morning"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2 text-base outline-none focus:border-plum-500 sm:text-sm"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saveMutation.isPending}>
            Save Closing Record
          </Button>
        </div>
      </form>
    </Modal>
  )
}
