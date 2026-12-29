import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, ClipboardCopy, MessageCircle, PackageCheck } from 'lucide-react'
import { adjustItemStock } from '../../lib/posService'
import {
  buildRestockShoppingText,
  computeRestockShoppingList,
  formatMoney
} from '../../lib/validation'
import type { CatalogItem } from '../../types/api'
import { Badge, Button, Modal } from '../../components/ui/UiPrimitives'

interface RestockShoppingListModalProps {
  open: boolean
  items: CatalogItem[]
  storeId: string
  storeName: string
  currency: string
  isAdmin: boolean
  canEdit: boolean
  actorName: string
  onClose: () => void
}

export function RestockShoppingListModal({
  open,
  items,
  storeId,
  storeName,
  currency,
  isAdmin,
  canEdit,
  actorName,
  onClose
}: RestockShoppingListModalProps) {
  const queryClient = useQueryClient()

  const restockRows = useMemo(() => computeRestockShoppingList(items), [items])

  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({})
  const [customQty, setCustomQty] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const nextSelected: Record<string, boolean> = {}
    const nextQty: Record<string, string> = {}
    for (const row of restockRows) {
      nextSelected[row.item.id] = true
      nextQty[row.item.id] = String(row.suggestedQty)
    }
    setSelectedIds(nextSelected)
    setCustomQty(nextQty)
    setCopied(false)
    setError(null)
  }, [open, restockRows])

  const selectedRows = useMemo(
    () => restockRows.filter((row) => selectedIds[row.item.id]),
    [restockRows, selectedIds]
  )

  const qtyMap = useMemo(() => {
    const out: Record<string, number> = {}
    for (const row of restockRows) {
      const parsed = Math.max(1, Math.trunc(Number(customQty[row.item.id] || row.suggestedQty)))
      out[row.item.id] = Number.isFinite(parsed) ? parsed : row.suggestedQty
    }
    return out
  }, [restockRows, customQty])

  const summary = useMemo(() => {
    let totalUnits = 0
    let totalEstCostPaise = 0
    let hasCosted = false
    for (const row of selectedRows) {
      const q = qtyMap[row.item.id] ?? row.suggestedQty
      totalUnits += q
      if (isAdmin && row.item.costPaise !== null && row.item.costPaise !== undefined) {
        hasCosted = true
        totalEstCostPaise += row.item.costPaise * q
      }
    }
    return { totalUnits, totalEstCostPaise, hasCosted }
  }, [selectedRows, qtyMap, isAdmin])

  const applyRestockMutation = useMutation({
    mutationFn: async () => {
      if (!canEdit) throw new Error('Only catalog editors can update stock quantities.')
      if (selectedRows.length === 0) throw new Error('Select at least one item to restock.')
      for (const row of selectedRows) {
        const delta = qtyMap[row.item.id] ?? row.suggestedQty
        if (delta > 0) {
          await adjustItemStock(row.item.id, delta, 'Restock', {
            storeId,
            itemName: row.item.name,
            actorName
          })
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['items', storeId] })
      queryClient.invalidateQueries({ queryKey: ['stock-movements', storeId] })
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to apply batch restock.')
    }
  })

  const buildShareText = () =>
    buildRestockShoppingText(selectedRows, storeName, currency, isAdmin, qtyMap)

  const handleCopyList = async () => {
    if (selectedRows.length === 0) return
    try {
      await navigator.clipboard.writeText(buildShareText())
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      setError('Clipboard access blocked. Try Share on WhatsApp instead.')
    }
  }

  const handleShareWhatsApp = () => {
    if (selectedRows.length === 0) return
    const url = `https://wa.me/?text=${encodeURIComponent(buildShareText())}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="1-Tap Restock Shopping List"
      subtitle={`Items at or below low-stock threshold for ${storeName}`}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        {restockRows.length === 0 ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-8 text-center">
            <PackageCheck className="mx-auto h-9 w-9 text-emerald-600" />
            <h3 className="mt-2 text-base font-bold text-slate-900">All items are well stocked</h3>
            <p className="mt-1 text-xs text-slate-600">
              No active items are currently at or below their low-stock alert threshold.
            </p>
            <div className="mt-4">
              <Button variant="outline" size="sm" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
              <div>
                <div className="text-xs font-bold uppercase tracking-wide text-amber-950">
                  {selectedRows.length} of {restockRows.length} low / out-of-stock items selected
                </div>
                <div className="mt-0.5 text-sm font-extrabold text-slate-900">
                  Total to buy: {summary.totalUnits} pcs
                  {summary.hasCosted && (
                    <span className="ml-2 text-xs font-bold text-amber-900">
                      (Est. wholesale: {formatMoney(summary.totalEstCostPaise, currency)})
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={selectedRows.length === 0}
                  onClick={handleCopyList}
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      Copy List
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={selectedRows.length === 0}
                  onClick={handleShareWhatsApp}
                  className="border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp
                </Button>
              </div>
            </div>

            <div className="max-h-80 divide-y divide-plum-100 overflow-y-auto rounded-2xl border border-plum-100 bg-white">
              {restockRows.map((row) => {
                const checked = Boolean(selectedIds[row.item.id])
                const buyQty = qtyMap[row.item.id] ?? row.suggestedQty
                const lineCost =
                  isAdmin && row.item.costPaise !== null && row.item.costPaise !== undefined
                    ? row.item.costPaise * buyQty
                    : null

                return (
                  <div
                    key={row.item.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 ${
                      checked ? 'bg-white' : 'bg-slate-50/70 opacity-65'
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({
                            ...prev,
                            [row.item.id]: e.target.checked
                          }))
                        }
                        className="mt-1 h-4 w-4 rounded border-plum-300 text-plum-700"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-bold text-slate-900">
                            {row.item.name}
                          </span>
                          <Badge tone="neutral">{row.item.category}</Badge>
                          {row.status === 'out' ? (
                            <Badge tone="red">Out (0)</Badge>
                          ) : (
                            <Badge tone="amber">
                              <AlertTriangle className="h-3 w-3" />
                              Left: {row.item.quantity}
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Low alert threshold: {row.item.lowStockThreshold} pcs
                          {lineCost !== null && ` · Est. cost: ${formatMoney(lineCost, currency)}`}
                        </div>
                      </div>
                    </label>

                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-slate-500">Buy Qty</span>
                      <input
                        type="number"
                        min={1}
                        inputMode="numeric"
                        aria-label={`Buy quantity for ${row.item.name}`}
                        value={customQty[row.item.id] ?? String(row.suggestedQty)}
                        onChange={(e) =>
                          setCustomQty((prev) => ({ ...prev, [row.item.id]: e.target.value }))
                        }
                        className="w-16 rounded-xl border border-plum-200 bg-white px-2.5 py-1.5 text-center text-sm font-bold text-slate-900 outline-none focus:border-plum-500"
                      />
                    </div>
                  </div>
                )
              })}
            </div>

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const allSelected = selectedRows.length === restockRows.length
                  const next: Record<string, boolean> = {}
                  for (const r of restockRows) next[r.item.id] = !allSelected
                  setSelectedIds(next)
                }}
                className="text-xs font-bold text-plum-700 hover:underline"
              >
                {selectedRows.length === restockRows.length ? 'Deselect All' : 'Select All'}
              </button>

              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Close
                </Button>
                {canEdit && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={selectedRows.length === 0}
                    loading={applyRestockMutation.isPending}
                    onClick={() => {
                      setError(null)
                      applyRestockMutation.mutate()
                    }}
                  >
                    <PackageCheck className="h-4 w-4" />
                    Restock All Selected ({selectedRows.length})
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
