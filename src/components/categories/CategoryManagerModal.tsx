import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Edit3,
  Plus,
  Tags,
  Trash2,
  X
} from 'lucide-react'
import {
  deleteStoreCategory,
  ensureStoreCategory,
  renameStoreCategory,
  reorderStoreCategories
} from '../../lib/posService'
import type { CatalogItem, StoreCategory } from '../../types/api'
import { Button, Modal } from '../ui/UiPrimitives'

interface CategoryManagerModalProps {
  open: boolean
  onClose: () => void
  storeId: string
  storeName?: string
  categories: StoreCategory[]
  items: Pick<CatalogItem, 'id' | 'category'>[]
  onCategoryRenamed?: (oldName: string, newName: string) => void
  onCategoryDeleted?: (oldName: string) => void
}

export function CategoryManagerModal({
  open,
  onClose,
  storeId,
  storeName,
  categories,
  items,
  onCategoryRenamed,
  onCategoryDeleted
}: CategoryManagerModalProps) {
  const queryClient = useQueryClient()
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState('')
  const [deletingCategory, setDeletingCategory] = useState<StoreCategory | null>(null)
  const [reassignTarget, setReassignTarget] = useState('General')
  const [error, setError] = useState<string | null>(null)

  const itemCountByCategory = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of items) {
      const key = (item.category || '').trim().toLowerCase()
      if (!key) continue
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }, [items])

  const untrackedItemCategories = useMemo(() => {
    const tracked = new Set(categories.map((c) => c.name.trim().toLowerCase()))
    const extra = new Map<string, string>()
    for (const item of items) {
      const clean = (item.category || '').trim()
      if (!clean) continue
      const key = clean.toLowerCase()
      if (!tracked.has(key) && !extra.has(key)) {
        extra.set(key, clean)
      }
    }
    return Array.from(extra.values())
  }, [categories, items])

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['categories', storeId] })
    queryClient.invalidateQueries({ queryKey: ['items', storeId] })
  }

  const addMutation = useMutation({
    mutationFn: (name: string) => ensureStoreCategory(storeId, name),
    onSuccess: () => {
      setNewName('')
      setError(null)
      invalidateAll()
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to add category')
  })

  const renameMutation = useMutation({
    mutationFn: async ({ cat, nextName }: { cat: StoreCategory; nextName: string }) => {
      await renameStoreCategory(cat.id, nextName)
      return { oldName: cat.name, newName: nextName.trim() }
    },
    onSuccess: ({ oldName, newName: cleanNew }) => {
      setEditingId(null)
      setEditingValue('')
      setError(null)
      onCategoryRenamed?.(oldName, cleanNew)
      invalidateAll()
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to rename category')
  })

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => reorderStoreCategories(orderedIds),
    onSuccess: () => {
      setError(null)
      invalidateAll()
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to reorder categories')
  })

  const deleteMutation = useMutation({
    mutationFn: async ({
      cat,
      reassignTo
    }: {
      cat: StoreCategory
      reassignTo?: string
    }) => {
      await deleteStoreCategory({
        storeId,
        categoryId: cat.id,
        categoryName: cat.name,
        reassignTo
      })
      return cat.name
    },
    onSuccess: (oldName) => {
      setDeletingCategory(null)
      setError(null)
      onCategoryDeleted?.(oldName)
      invalidateAll()
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to delete category')
  })

  const handleAdd = (e: FormEvent) => {
    e.preventDefault()
    if (!newName.trim()) {
      setError('Enter a category name first.')
      return
    }
    addMutation.mutate(newName)
  }

  const moveCategory = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta
    if (targetIndex < 0 || targetIndex >= categories.length) return
    const next = [...categories]
    const [moved] = next.splice(index, 1)
    next.splice(targetIndex, 0, moved)
    reorderMutation.mutate(next.map((c) => c.id))
  }

  const startDelete = (cat: StoreCategory) => {
    const count = itemCountByCategory.get(cat.name.trim().toLowerCase()) ?? 0
    if (count === 0) {
      deleteMutation.mutate({ cat })
      return
    }
    const fallback =
      categories.find((c) => c.id !== cat.id)?.name ?? 'General'
    setReassignTarget(fallback)
    setDeletingCategory(cat)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Customize Store Categories"
      subtitle={storeName ? `Categories for ${storeName}` : undefined}
    >
      <div className="space-y-4">
        {/* Add New Category */}
        <form onSubmit={handleAdd} className="flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New category (e.g. Cold Drinks, Bangles, Snacks)"
            className="flex-1 rounded-xl border border-plum-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-plum-500 focus:ring-2 focus:ring-plum-200"
          />
          <Button type="submit" loading={addMutation.isPending}>
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </form>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {/* Reassign Banner when deleting a category that still has items */}
        {deletingCategory && (
          <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
            <p className="font-bold">
              "{deletingCategory.name}" has{' '}
              {itemCountByCategory.get(deletingCategory.name.trim().toLowerCase()) ?? 0} item(s).
            </p>
            <div>
              <label className="mb-1 block font-semibold text-amber-900">
                Move those items into category:
              </label>
              <input
                type="text"
                value={reassignTarget}
                onChange={(e) => setReassignTarget(e.target.value)}
                placeholder="General"
                className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none"
              />
              {categories.filter((c) => c.id !== deletingCategory.id).length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {categories
                    .filter((c) => c.id !== deletingCategory.id)
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setReassignTarget(c.name)}
                        className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        {c.name}
                      </button>
                    ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setDeletingCategory(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                loading={deleteMutation.isPending}
                onClick={() =>
                  deleteMutation.mutate({
                    cat: deletingCategory,
                    reassignTo: reassignTarget
                  })
                }
              >
                Delete &amp; Move Items
              </Button>
            </div>
          </div>
        )}

        {/* Custom Categories List */}
        {categories.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-plum-200 bg-plum-50/40 p-6 text-center text-xs text-slate-500">
            <Tags className="mx-auto mb-2 h-6 w-6 text-plum-400" />
            No custom categories yet. Add your first category above to organize your catalog!
          </div>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {categories.map((cat, index) => {
              const count = itemCountByCategory.get(cat.name.trim().toLowerCase()) ?? 0
              const isEditing = editingId === cat.id

              return (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-plum-100 bg-plum-50/40 px-3 py-2"
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        renameMutation.mutate({ cat, nextName: editingValue })
                      }}
                      className="flex flex-1 items-center gap-2"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={editingValue}
                        onChange={(e) => setEditingValue(e.target.value)}
                        className="flex-1 rounded-lg border border-plum-300 bg-white px-2.5 py-1.5 text-sm font-semibold outline-none focus:border-plum-600"
                      />
                      <button
                        type="submit"
                        disabled={renameMutation.isPending}
                        aria-label="Save category name"
                        className="rounded-lg bg-plum-700 p-1.5 text-white hover:bg-plum-800"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null)
                          setEditingValue('')
                        }}
                        aria-label="Cancel rename"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-slate-900">{cat.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {count} item{count === 1 ? '' : 's'}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={index === 0 || reorderMutation.isPending}
                          onClick={() => moveCategory(index, -1)}
                          title="Move up"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-plum-700 disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={index === categories.length - 1 || reorderMutation.isPending}
                          onClick={() => moveCategory(index, 1)}
                          title="Move down"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-plum-700 disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(cat.id)
                            setEditingValue(cat.name)
                            setError(null)
                          }}
                          title="Rename category"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-plum-700"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => startDelete(cat)}
                          title="Delete category"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {untrackedItemCategories.length > 0 && (
          <div className="rounded-xl border border-plum-100 bg-white p-3">
            <div className="mb-1.5 text-[11px] font-semibold text-slate-500">
              Categories used on items (click to save to your custom order):
            </div>
            <div className="flex flex-wrap gap-1.5">
              {untrackedItemCategories.map((catName) => (
                <button
                  key={catName}
                  type="button"
                  onClick={() => addMutation.mutate(catName)}
                  className="inline-flex items-center gap-1 rounded-full border border-plum-200 bg-plum-50 px-2.5 py-1 text-xs font-semibold text-plum-800 hover:bg-plum-100"
                >
                  <Plus className="h-3 w-3" />
                  {catName}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <Button variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  )
}
