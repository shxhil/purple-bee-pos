import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Tag, Trash2, X } from 'lucide-react'
import {
  deleteStoreExpenseType,
  ensureStoreExpenseType,
  renameStoreExpenseType,
  reorderStoreExpenseTypes
} from '../../lib/posService'
import { formatMoney, normalizeExpenseTypeName } from '../../lib/validation'
import type { StoreExpense, StoreExpenseType } from '../../types/api'
import { Badge, Button, Modal } from '../../components/ui/UiPrimitives'

interface ExpenseTypeManagerModalProps {
  open: boolean
  storeId: string
  expenseTypes: StoreExpenseType[]
  expenses: StoreExpense[]
  currency: string
  onClose: () => void
}

export function ExpenseTypeManagerModal({
  open,
  storeId,
  expenseTypes,
  expenses,
  currency,
  onClose
}: ExpenseTypeManagerModalProps) {
  const queryClient = useQueryClient()

  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<StoreExpenseType | null>(null)
  const [reassignTo, setReassignTo] = useState('Other')
  const [error, setError] = useState<string | null>(null)

  const orderedTypes = useMemo(
    () =>
      [...expenseTypes].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
      ),
    [expenseTypes]
  )

  const statsByTypeKey = useMemo(() => {
    const map = new Map<string, { count: number; totalPaise: number }>()
    for (const exp of expenses) {
      const key = normalizeExpenseTypeName(exp.category).toLowerCase()
      const current = map.get(key)
      if (current) {
        current.count += 1
        current.totalPaise += Math.max(0, exp.amountPaise)
      } else {
        map.set(key, { count: 1, totalPaise: Math.max(0, exp.amountPaise) })
      }
    }
    return map
  }, [expenses])

  const untrackedTypes = useMemo(() => {
    const known = new Set(orderedTypes.map((t) => t.name.trim().toLowerCase()))
    const missing = new Map<string, string>()
    for (const exp of expenses) {
      const clean = normalizeExpenseTypeName(exp.category)
      const key = clean.toLowerCase()
      if (!known.has(key) && !missing.has(key)) {
        missing.set(key, clean)
      }
    }
    return Array.from(missing.values()).sort((a, b) => a.localeCompare(b))
  }, [orderedTypes, expenses])

  useEffect(() => {
    if (!open) {
      setNewName('')
      setEditingId(null)
      setEditingName('')
      setDeleteTarget(null)
      setReassignTo('Other')
      setError(null)
    }
  }, [open])

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['expense-types', storeId] })
    queryClient.invalidateQueries({ queryKey: ['expenses', storeId] })
  }

  const addMutation = useMutation({
    mutationFn: async (name: string) => {
      await ensureStoreExpenseType(storeId, name)
    },
    onSuccess: () => {
      setNewName('')
      setError(null)
      invalidateAll()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to add expense type.')
    }
  })

  const renameMutation = useMutation({
    mutationFn: async ({ typeId, nextName }: { typeId: string; nextName: string }) => {
      await renameStoreExpenseType(typeId, nextName)
    },
    onSuccess: () => {
      setEditingId(null)
      setEditingName('')
      setError(null)
      invalidateAll()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to update expense type.')
    }
  })

  const reorderMutation = useMutation({
    mutationFn: async (orderedIds: string[]) => {
      await reorderStoreExpenseTypes(storeId, orderedIds)
    },
    onSuccess: () => {
      setError(null)
      invalidateAll()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to reorder expense types.')
    }
  })

  const deleteMutation = useMutation({
    mutationFn: async ({
      typeId,
      targetName
    }: {
      typeId: string
      targetName?: string
    }) => {
      await deleteStoreExpenseType({
        expenseTypeId: typeId,
        reassignTo: targetName
      })
    },
    onSuccess: () => {
      setDeleteTarget(null)
      setError(null)
      invalidateAll()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to remove expense type.')
    }
  })

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault()
    const clean = newName.trim().replace(/\s+/g, ' ')
    if (!clean) {
      setError('Please enter an expense type name.')
      return
    }
    if (orderedTypes.some((t) => t.name.toLowerCase() === clean.toLowerCase())) {
      setError(`"${clean}" already exists.`)
      return
    }
    addMutation.mutate(clean)
  }

  const handleMove = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= orderedTypes.length) return
    const copy = [...orderedTypes]
    const [item] = copy.splice(index, 1)
    copy.splice(nextIndex, 0, item)
    reorderMutation.mutate(copy.map((t) => t.id))
  }

  const handleStartDelete = (type: StoreExpenseType) => {
    setError(null)
    setEditingId(null)
    const stats = statsByTypeKey.get(type.name.toLowerCase())
    if (!stats || stats.count === 0) {
      deleteMutation.mutate({ typeId: type.id })
      return
    }

    const fallbackChoices = orderedTypes.filter(
      (t) => t.name.toLowerCase() !== type.name.toLowerCase()
    )
    const otherChoice =
      fallbackChoices.find((t) => t.name.toLowerCase() === 'other')?.name ||
      fallbackChoices[0]?.name ||
      'Other'
    setReassignTo(otherChoice)
    setDeleteTarget(type)
  }

  const busy =
    addMutation.isPending ||
    renameMutation.isPending ||
    reorderMutation.isPending ||
    deleteMutation.isPending

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Customize Expense Types"
      subtitle="Add, rename, reorder, or remove expense categories for this store."
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        <form onSubmit={handleAddSubmit} className="flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={40}
            placeholder="e.g. Fuel Charge, Ice, Parking, Helper Pay"
            aria-label="New expense type name"
            className="min-w-0 flex-1 rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-base outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200 sm:text-sm"
          />
          <Button type="submit" loading={addMutation.isPending} disabled={busy}>
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </form>

        {untrackedTypes.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <div className="text-xs font-semibold text-amber-900">
              Expense types used in logs that are not saved yet:
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {untrackedTypes.map((name) => (
                <button
                  key={name}
                  type="button"
                  disabled={busy}
                  onClick={() => addMutation.mutate(name)}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <Plus className="h-3 w-3" />
                  Save "{name}"
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {orderedTypes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-plum-200 bg-plum-50/40 px-4 py-8 text-center">
            <Tag className="mx-auto h-7 w-7 text-plum-400" />
            <p className="mt-2 text-sm font-semibold text-slate-800">No expense types yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Add your first expense type above (for example Fuel Charge, Stall Rent, or Packaging).
            </p>
          </div>
        ) : (
          <div className="divide-y divide-plum-100 rounded-2xl border border-plum-100 bg-white">
            {orderedTypes.map((type, idx) => {
              const stats = statsByTypeKey.get(type.name.toLowerCase()) ?? {
                count: 0,
                totalPaise: 0
              }
              const isEditing = editingId === type.id
              const isDeletePrompt = deleteTarget?.id === type.id
              const reassignmentOptions = orderedTypes
                .map((t) => t.name)
                .filter((name) => name.toLowerCase() !== type.name.toLowerCase())
              if (
                reassignmentOptions.length === 0 ||
                !reassignmentOptions.some((n) => n.toLowerCase() === 'other')
              ) {
                if (type.name.toLowerCase() !== 'other') {
                  reassignmentOptions.push('Other')
                } else if (reassignmentOptions.length === 0) {
                  reassignmentOptions.push('General Expense')
                }
              }

              return (
                <div key={type.id} className="px-3.5 py-3">
                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        autoFocus
                        value={editingName}
                        maxLength={40}
                        aria-label={`Rename ${type.name}`}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            renameMutation.mutate({ typeId: type.id, nextName: editingName })
                          } else if (e.key === 'Escape') {
                            setEditingId(null)
                          }
                        }}
                        className="min-w-0 flex-1 rounded-xl border border-plum-300 bg-white px-3 py-1.5 text-base font-medium outline-none focus:border-plum-600 focus:ring-2 focus:ring-plum-200 sm:text-sm"
                      />
                      <Button
                        type="button"
                        size="sm"
                        loading={renameMutation.isPending}
                        onClick={() =>
                          renameMutation.mutate({ typeId: type.id, nextName: editingName })
                        }
                        aria-label="Save expense type name"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Save
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={renameMutation.isPending}
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-bold text-slate-900">{type.name}</span>
                          <Badge tone={stats.count > 0 ? 'amber' : 'neutral'}>
                            {stats.count} {stats.count === 1 ? 'entry' : 'entries'}
                            {stats.totalPaise > 0
                              ? ` · ${formatMoney(stats.totalPaise, currency)}`
                              : ''}
                          </Badge>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busy || idx === 0}
                          onClick={() => handleMove(idx, -1)}
                          aria-label={`Move ${type.name} up`}
                          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-plum-50 hover:text-plum-800 disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || idx === orderedTypes.length - 1}
                          onClick={() => handleMove(idx, 1)}
                          aria-label={`Move ${type.name} down`}
                          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-plum-50 hover:text-plum-800 disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setError(null)
                            setDeleteTarget(null)
                            setEditingId(type.id)
                            setEditingName(type.name)
                          }}
                          aria-label={`Edit expense type ${type.name}`}
                          className="rounded-lg p-1.5 text-plum-700 transition hover:bg-plum-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStartDelete(type)}
                          aria-label={`Delete expense type ${type.name}`}
                          className="rounded-lg p-1.5 text-rose-600 transition hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {isDeletePrompt && (
                    <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
                      <p className="font-semibold text-amber-950">
                        {stats.count} recorded {stats.count === 1 ? 'expense uses' : 'expenses use'}{' '}
                        &ldquo;{type.name}&rdquo;. Move them to another type before removing:
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <select
                          value={reassignTo}
                          onChange={(e) => setReassignTo(e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
                        >
                          {reassignmentOptions.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          loading={deleteMutation.isPending}
                          onClick={() =>
                            deleteMutation.mutate({
                              typeId: type.id,
                              targetName: reassignTo
                            })
                          }
                        >
                          Move &amp; Remove
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={deleteMutation.isPending}
                          onClick={() => setDeleteTarget(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-slate-500">
            Renaming an expense type automatically updates existing expense records.
          </p>
          <Button type="button" variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  )
}
