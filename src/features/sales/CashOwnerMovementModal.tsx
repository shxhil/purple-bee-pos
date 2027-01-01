import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDownCircle, ArrowUpCircle, Trash2 } from 'lucide-react'
import {
  archiveStoreCashMovement,
  createStoreCashMovement,
  updateStoreCashMovement
} from '../../lib/posService'
import { parsePriceToPaise, sanitizeDecimalInput } from '../../lib/validation'
import type { CashMovementType, StoreCashMovement } from '../../types/api'
import { Button, Modal } from '../../components/ui/UiPrimitives'

const PRESET_TITLES: Record<CashMovementType, string[]> = {
  CashOut: ['Personal / Pocket', 'Took Cash Home', 'Bank Deposit'],
  CashIn: ['Extra Change Float', 'Personal Cash Added', 'Returned Loan Cash']
}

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

interface CashOwnerMovementModalProps {
  open: boolean
  editingMovement: StoreCashMovement | null
  defaultType?: CashMovementType
  storeId: string
  userId: string
  actorName: string
  currency: string
  dateRange: 'today' | 'yesterday' | '7d' | 'all'
  onClose: () => void
}

export function CashOwnerMovementModal({
  open,
  editingMovement,
  defaultType = 'CashOut',
  storeId,
  userId,
  actorName,
  currency,
  dateRange,
  onClose
}: CashOwnerMovementModalProps) {
  const queryClient = useQueryClient()

  const [movementType, setMovementType] = useState<CashMovementType>('CashOut')
  const [title, setTitle] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [dateInput, setDateInput] = useState(() => defaultDateInputForRange('today'))
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    if (editingMovement) {
      setMovementType(editingMovement.movementType)
      setTitle(editingMovement.title)
      setAmountInput(paiseToInput(editingMovement.amountPaise))
      setDateInput(toLocalDateInput(new Date(editingMovement.occurredAt)))
      setNote(editingMovement.note ?? '')
    } else {
      setMovementType(defaultType)
      setTitle(defaultType === 'CashOut' ? 'Personal / Pocket' : 'Extra Change Float')
      setAmountInput('')
      setDateInput(defaultDateInputForRange(dateRange))
      setNote('')
    }
    setError(null)
  }, [open, editingMovement, defaultType, dateRange])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!storeId || !userId) throw new Error('Store session missing.')
      const amountPaise = parsePriceToPaise(amountInput)
      if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
        throw new Error('Please enter an amount greater than zero.')
      }
      const cleanTitle =
        title.trim() || (movementType === 'CashOut' ? 'Personal / Pocket' : 'Personal Cash Added')
      const occurredAt = dateInputToIso(dateInput)

      if (editingMovement) {
        return updateStoreCashMovement({
          movementId: editingMovement.id,
          movementType,
          amountPaise,
          title: cleanTitle,
          note,
          occurredAt
        })
      }

      return createStoreCashMovement({
        storeId,
        userId,
        createdByName: actorName,
        movementType,
        amountPaise,
        title: cleanTitle,
        note,
        occurredAt
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cash-movements', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to save cash movement.')
    }
  })

  const removeMutation = useMutation({
    mutationFn: async () => {
      if (!editingMovement) return
      await archiveStoreCashMovement(editingMovement.id)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cash-movements', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to remove entry.')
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
      title={editingMovement ? 'Edit Owner Cash Entry' : 'Owner Cash Taken / Added'}
      subtitle="Adjusts Cash Box without changing your business Net Profit."
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setMovementType('CashOut')
              if (!editingMovement || PRESET_TITLES.CashIn.includes(title.trim())) {
                setTitle('Personal / Pocket')
              }
            }}
            className={`flex items-center justify-center gap-1.5 rounded-2xl border-2 px-3 py-2.5 text-xs font-bold transition ${
              movementType === 'CashOut'
                ? 'border-plum-700 bg-plum-50 text-plum-950 shadow-sm'
                : 'border-plum-100 bg-white text-slate-600 hover:bg-plum-50/40'
            }`}
          >
            <ArrowUpCircle className="h-4 w-4 text-rose-600" />
            Cash Taken (− Box)
          </button>

          <button
            type="button"
            onClick={() => {
              setMovementType('CashIn')
              if (!editingMovement || PRESET_TITLES.CashOut.includes(title.trim())) {
                setTitle('Extra Change Float')
              }
            }}
            className={`flex items-center justify-center gap-1.5 rounded-2xl border-2 px-3 py-2.5 text-xs font-bold transition ${
              movementType === 'CashIn'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-950 shadow-sm'
                : 'border-plum-100 bg-white text-slate-600 hover:bg-emerald-50/40'
            }`}
          >
            <ArrowDownCircle className="h-4 w-4 text-emerald-600" />
            Cash Added (+ Box)
          </button>
        </div>

        <div className="rounded-xl border border-plum-100 bg-plum-50/50 px-3 py-2 text-[11px] text-slate-600">
          {movementType === 'CashOut'
            ? 'Money you took from the stall cash box for yourself, home, or bank deposit. Cash Box lowers expected cash cleanly without shrinking Net Profit.'
            : 'Personal money you put into the stall cash box (e.g. extra ₹10/₹50 notes for customer change).'}
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">Quick Label</label>
          <div className="flex flex-wrap gap-1.5">
            {PRESET_TITLES[movementType].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setTitle(preset)}
                className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                  title.trim() === preset
                    ? 'border-plum-700 bg-plum-900 text-honey-300'
                    : 'border-plum-200 bg-white text-slate-700 hover:bg-plum-50'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="owner-cash-title"
            className="mb-1 block text-xs font-semibold text-slate-700"
          >
            Reason / Description
          </label>
          <input
            id="owner-cash-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              movementType === 'CashOut'
                ? 'e.g. Took cash home / personal pocket'
                : 'e.g. Added change from wallet'
            }
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-base outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="owner-cash-amount"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Amount ({currency}) *
            </label>
            <input
              id="owner-cash-amount"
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
              htmlFor="owner-cash-date"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Date
            </label>
            <input
              id="owner-cash-date"
              type="date"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className="w-full rounded-xl border border-plum-200 bg-white px-3 py-2.5 text-base font-semibold text-slate-800 outline-none focus:border-plum-500 sm:text-sm"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="owner-cash-note"
            className="mb-1 block text-xs font-semibold text-slate-700"
          >
            Note (optional)
          </label>
          <input
            id="owner-cash-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Evening cash withdrawal before closing"
            className="w-full rounded-xl border border-plum-200 bg-white px-3.5 py-2 text-base outline-none focus:border-plum-500 sm:text-sm"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {editingMovement ? (
            <Button
              type="button"
              variant="outline"
              loading={removeMutation.isPending}
              onClick={() => removeMutation.mutate()}
              className="border-rose-200 text-rose-700 hover:bg-rose-50"
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saveMutation.isPending}>
              {editingMovement ? 'Save Changes' : 'Save Cash Entry'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
