'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';
import { getErrorMessage } from '../lib/api-client';

export interface UseBulkSelectionOptions<T> {
  getId?: (item: T) => string;
  isSelectable?: (item: T) => boolean;
}

export function useBulkSelection<T extends Record<string, any>>(
  items: T[],
  options?: UseBulkSelectionOptions<T>,
) {
  const getId = useCallback(
    (item: T) => (options?.getId ? options.getId(item) : String(item?.id ?? '')),
    [options?.getId],
  );

  const isSelectable = useCallback(
    (item: T) => (options?.isSelectable ? options.isSelectable(item) : true),
    [options?.isSelectable],
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const selectableItems = useMemo(
    () => items.filter((item) => Boolean(getId(item)) && isSelectable(item)),
    [items, getId, isSelectable],
  );

  const selectableIds = useMemo(
    () => selectableItems.map((item) => getId(item)),
    [selectableItems, getId],
  );

  const selectableIdSignature = useMemo(() => selectableIds.join('|'), [selectableIds]);

  // Auto-prune stale selections when data/filters change
  useEffect(() => {
    const validSet = new Set(selectableIds);
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validSet.has(id));
      return next.length === prev.length ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectableIdSignature]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedItems = useMemo(
    () => selectableItems.filter((item) => selectedSet.has(getId(item))),
    [selectableItems, selectedSet, getId],
  );

  const isSelected = useCallback((id: string) => selectedSet.has(id), [selectedSet]);

  const isAllSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedSet.has(id));

  const isIndeterminate = selectedIds.length > 0 && !isAllSelected;

  const toggleOne = useCallback((id: string) => {
    if (!id) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }, []);

  const toggleMany = useCallback((ids: string[]) => {
    const clean = ids.filter(Boolean);
    if (clean.length === 0) return;
    setSelectedIds((prev) => {
      const prevSet = new Set(prev);
      const allPresent = clean.every((id) => prevSet.has(id));
      if (allPresent) {
        const dropSet = new Set(clean);
        return prev.filter((id) => !dropSet.has(id));
      }
      const nextSet = new Set(prev);
      clean.forEach((id) => nextSet.add(id));
      return Array.from(nextSet);
    });
  }, []);

  const toggleAll = useCallback(() => {
    setSelectedIds((prev) =>
      selectableIds.length > 0 && selectableIds.every((id) => prev.includes(id))
        ? []
        : [...selectableIds],
    );
  }, [selectableIds]);

  const selectAll = useCallback(() => {
    setSelectedIds([...selectableIds]);
  }, [selectableIds]);

  const clearSelection = useCallback(() => {
    setSelectedIds([]);
  }, []);

  return {
    selectedIds,
    selectedSet,
    selectedItems,
    selectedCount: selectedItems.length,
    selectableIds,
    totalSelectableCount: selectableIds.length,
    isSelected,
    isAllSelected,
    isIndeterminate,
    toggleOne,
    toggleMany,
    toggleAll,
    selectAll,
    setSelectedIds,
    clearSelection,
  };
}

export interface BulkBatchResult<T = any> {
  succeeded: number;
  failed: number;
  errors: string[];
  succeededItems: T[];
  failedItems: T[];
}

/**
 * Executes an async bulk action across selected items with bounded concurrency
 * and resilient per-item error capture (never aborts remaining items on 1 failure).
 */
export async function runBulkBatch<T>(
  items: T[],
  worker: (item: T) => Promise<any>,
  concurrency = 4,
): Promise<BulkBatchResult<T>> {
  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];
  const succeededItems: T[] = [];
  const failedItems: T[] = [];

  for (let i = 0; i < items.length; i += concurrency) {
    const chunk = items.slice(i, i + concurrency);
    const settled = await Promise.allSettled(chunk.map((item) => worker(item)));
    settled.forEach((res, idx) => {
      const item = chunk[idx];
      if (res.status === 'fulfilled') {
        succeeded += 1;
        succeededItems.push(item);
      } else {
        failed += 1;
        failedItems.push(item);
        const msg = getErrorMessage(res.reason);
        if (msg && !errors.includes(msg)) {
          errors.push(msg);
        }
      }
    });
  }

  return { succeeded, failed, errors, succeededItems, failedItems };
}
