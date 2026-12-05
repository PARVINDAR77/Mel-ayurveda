'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Search, ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import { clsx } from 'clsx';
import { Input } from './input';
import { Button } from './button';
import { ExcelColumnDef } from '../../lib/export-excel';
import { ExportButton } from './export-button';
import { ImportButton } from './import-button';
import { BulkActionBar } from './bulk-action-bar';

export interface Column<T> {
  key: string;
  header: string;
  render?: (item: T) => React.ReactNode;
  sortable?: boolean;
  className?: string;
}

export interface DataTableExportConfig<T = any> {
  fileName: string;
  sheetName?: string;
  columns?: ExcelColumnDef<T>[];
  label?: string;
}

export interface DataTableImportConfig {
  mode?: 'orders' | 'leads';
  label?: string;
  onImportSuccess?: () => void;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  searchKey?: keyof T | string;
  searchKeys?: string[];
  searchPlaceholder?: string;
  isLoading?: boolean;
  emptyMessage?: string;
  onRowClick?: (item: T) => void;
  pageSize?: number;
  totalRecords?: number;
  exportConfig?: DataTableExportConfig<T>;
  importConfig?: DataTableImportConfig;
  actions?: React.ReactNode;
  hideToolbar?: boolean;
  minWidth?: string;
  tableClassName?: string;

  // Unified Bulk Selection Props
  selectable?: boolean;
  selectedIds?: string[];
  onSelectionChange?: (ids: string[], selectedItems: T[]) => void;
  getRowId?: (item: T) => string;
  isRowSelectable?: (item: T) => boolean;
  bulkActions?: (selectedItems: T[], clearSelection: () => void) => React.ReactNode;
  bulkItemLabel?: string;
}

export function DataTable<T extends Record<string, any>>({
  columns,
  data,
  searchKey,
  searchKeys,
  searchPlaceholder = 'Search records...',
  isLoading = false,
  emptyMessage = 'No records found',
  onRowClick,
  pageSize = 10,
  exportConfig,
  importConfig,
  actions,
  hideToolbar = false,
  minWidth,
  tableClassName,
  selectable = false,
  selectedIds: controlledSelectedIds,
  onSelectionChange,
  getRowId,
  isRowSelectable,
  bulkActions,
  bulkItemLabel = 'record',
}: DataTableProps<T>) {
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [internalSelectedIds, setInternalSelectedIds] = useState<string[]>([]);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  const isControlled = Array.isArray(controlledSelectedIds);
  const activeSelectedIds = isControlled ? controlledSelectedIds! : internalSelectedIds;

  const resolveRowId = useCallback(
    (item: T, fallbackIdx?: number) => {
      if (getRowId) return getRowId(item);
      if (item?.id !== undefined && item?.id !== null) return String(item.id);
      return fallbackIdx !== undefined ? String(fallbackIdx) : '';
    },
    [getRowId],
  );

  const canSelectRow = useCallback(
    (item: T) => (isRowSelectable ? isRowSelectable(item) : true),
    [isRowSelectable],
  );

  const hasSearch = Boolean(searchKey || (searchKeys && searchKeys.length > 0));

  // Filter data based on search term & date matching across all records
  const filteredData = useMemo(() => {
    if (!searchTerm) return data;
    const term = searchTerm.toLowerCase().trim();
    const keysToSearch: string[] = [];
    if (searchKey) keysToSearch.push(String(searchKey));
    if (searchKeys && searchKeys.length > 0) {
      for (const k of searchKeys) {
        if (k && !keysToSearch.includes(k)) keysToSearch.push(k);
      }
    }

    const resolvePath = (obj: any, path: string): any => {
      if (!obj || !path) return undefined;
      if (!path.includes('.')) return obj[path];
      return path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
    };

    return data.filter((item) => {
      // 1. Check primary searchKey and any additional searchKeys (supports dot-paths)
      for (const key of keysToSearch) {
        const val = resolvePath(item, key);
        if (val !== undefined && val !== null && String(val).toLowerCase().includes(term)) {
          return true;
        }
      }
      // Also allow full-name searches across firstName + lastName when both exist in searchKeys
      if (
        keysToSearch.includes('firstName') &&
        keysToSearch.includes('lastName') &&
        `${item.firstName || ''} ${item.lastName || ''}`.trim().toLowerCase().includes(term)
      ) {
        return true;
      }
      // 2. Check any standard timestamp / date fields on the item (in IST)
      const dateFields = [
        'createdAt',
        'updatedAt',
        'issuedAt',
        'calledAt',
        'scheduledTime',
        'orderDate',
        'date',
        'created_at',
      ];
      for (const df of dateFields) {
        const dVal = item[df];
        if (dVal) {
          const d = new Date(dVal);
          if (!isNaN(d.getTime())) {
            const iso = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // 2026-11-27
            const enIn = d
              .toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                timeZone: 'Asia/Kolkata',
              })
              .toLowerCase(); // 27 nov 2026
            const numSlash = d
              .toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })
              .toLowerCase(); // 27/11/2026
            const monthName = d
              .toLocaleDateString('en-US', { month: 'long', timeZone: 'Asia/Kolkata' })
              .toLowerCase(); // november
            const shortMonth = d
              .toLocaleDateString('en-US', { month: 'short', timeZone: 'Asia/Kolkata' })
              .toLowerCase(); // nov
            if (
              iso.includes(term) ||
              enIn.includes(term) ||
              numSlash.includes(term) ||
              monthName.includes(term) ||
              shortMonth.includes(term)
            ) {
              return true;
            }
          }
        }
      }
      return false;
    });
  }, [data, searchTerm, searchKey, searchKeys]);

  // Reset page if filteredData shrinks below current page
  const totalPages = Math.max(1, Math.ceil(filteredData.length / pageSize));
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  // Client-side pagination
  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredData.slice(start, start + pageSize);
  }, [filteredData, currentPage, pageSize]);

  const selectableFilteredItems = useMemo(
    () => (selectable ? filteredData.filter((item) => canSelectRow(item)) : []),
    [selectable, filteredData, canSelectRow],
  );

  const selectableFilteredIds = useMemo(
    () => selectableFilteredItems.map((item, idx) => resolveRowId(item, idx)),
    [selectableFilteredItems, resolveRowId],
  );

  const selectablePageIds = useMemo(
    () =>
      selectable
        ? paginatedData
            .filter((item) => canSelectRow(item))
            .map((item, idx) => resolveRowId(item, idx))
        : [],
    [selectable, paginatedData, canSelectRow, resolveRowId],
  );

  // Auto-prune stale selected IDs when data changes (uncontrolled mode)
  const validDataIdSignature = useMemo(
    () => (selectable ? selectableFilteredIds.join('|') : ''),
    [selectable, selectableFilteredIds],
  );

  useEffect(() => {
    if (!selectable || isControlled) return;
    const validSet = new Set(selectableFilteredIds);
    setInternalSelectedIds((prev) => {
      const next = prev.filter((id) => validSet.has(id));
      return next.length === prev.length ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectable, isControlled, validDataIdSignature]);

  const selectedSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds]);

  const selectedItems = useMemo(
    () =>
      selectable
        ? selectableFilteredItems.filter((item, idx) => selectedSet.has(resolveRowId(item, idx)))
        : [],
    [selectable, selectableFilteredItems, selectedSet, resolveRowId],
  );

  const updateSelection = useCallback(
    (nextIds: string[]) => {
      const deduped = Array.from(new Set(nextIds));
      if (!isControlled) {
        setInternalSelectedIds(deduped);
      }
      if (onSelectionChange) {
        const nextSet = new Set(deduped);
        const nextItems = selectableFilteredItems.filter((item, idx) =>
          nextSet.has(resolveRowId(item, idx)),
        );
        onSelectionChange(deduped, nextItems);
      }
    },
    [isControlled, onSelectionChange, selectableFilteredItems, resolveRowId],
  );

  const clearSelection = useCallback(() => {
    updateSelection([]);
  }, [updateSelection]);

  const isAllPageSelected =
    selectablePageIds.length > 0 && selectablePageIds.every((id) => selectedSet.has(id));
  const isSomePageSelected =
    selectablePageIds.some((id) => selectedSet.has(id)) && !isAllPageSelected;

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = isSomePageSelected;
    }
  }, [isSomePageSelected]);

  const togglePageSelection = () => {
    if (isAllPageSelected) {
      const drop = new Set(selectablePageIds);
      updateSelection(activeSelectedIds.filter((id) => !drop.has(id)));
    } else {
      updateSelection([...activeSelectedIds, ...selectablePageIds]);
    }
  };

  const toggleRowSelection = (rowId: string) => {
    if (selectedSet.has(rowId)) {
      updateSelection(activeSelectedIds.filter((id) => id !== rowId));
    } else {
      updateSelection([...activeSelectedIds, rowId]);
    }
  };

  const resolvedExportColumns = useMemo(() => {
    if (!exportConfig) return undefined;
    return (
      exportConfig.columns ||
      columns
        .filter((c) => c.key !== 'actions')
        .map((c) => ({
          header: c.header,
          accessor: c.key,
        }))
    );
  }, [exportConfig, columns]);

  const totalColSpan = columns.length + (selectable ? 1 : 0);

  return (
    <div className="w-full space-y-3">
      {!hideToolbar && (hasSearch || exportConfig || actions) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex-1 max-w-sm">
            {hasSearch && (
              <Input
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder={searchPlaceholder}
                leftIcon={<Search className="h-4 w-4" />}
              />
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {actions}
            {importConfig && (
              <ImportButton
                mode={importConfig.mode}
                label={importConfig.label}
                onImportSuccess={importConfig.onImportSuccess}
              />
            )}
            {exportConfig && resolvedExportColumns && (
              <ExportButton
                data={selectable && selectedItems.length > 0 ? selectedItems : filteredData}
                fileName={
                  selectable && selectedItems.length > 0
                    ? `${exportConfig.fileName}_Selected`
                    : exportConfig.fileName
                }
                sheetName={exportConfig.sheetName}
                label={
                  selectable && selectedItems.length > 0
                    ? 'Export Selected'
                    : exportConfig.label || 'Export to Excel'
                }
                columns={resolvedExportColumns}
              />
            )}
            <div className="text-xs text-slate-500 font-medium">
              Showing {filteredData.length} entries
            </div>
          </div>
        </div>
      )}

      {/* Unified Bulk Action Bar (auto-appears when 1+ rows selected) */}
      {selectable && selectedItems.length > 0 && (
        <BulkActionBar
          selectedCount={selectedItems.length}
          totalSelectableCount={selectableFilteredIds.length}
          onSelectAll={() => updateSelection(selectableFilteredIds)}
          onClear={clearSelection}
          itemLabel={bulkItemLabel}
          exportConfig={
            exportConfig && resolvedExportColumns
              ? {
                  data: selectedItems,
                  columns: resolvedExportColumns,
                  fileName: exportConfig.fileName,
                  sheetName: exportConfig.sheetName,
                }
              : undefined
          }
        >
          {bulkActions ? bulkActions(selectedItems, clearSelection) : null}
        </BulkActionBar>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto custom-scrollbar">
          <table className={clsx('w-full text-left text-sm', minWidth || 'min-w-full', tableClassName)}>
            <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-600 border-b border-slate-200">
              <tr>
                {selectable && (
                  <th className="w-10 px-3 py-3.5 text-center">
                    <input
                      ref={headerCheckboxRef}
                      type="checkbox"
                      checked={isAllPageSelected}
                      disabled={selectablePageIds.length === 0}
                      onChange={togglePageSelection}
                      aria-label="Select all rows on this page"
                      title="Select / Deselect all on this page"
                      className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer disabled:opacity-40"
                    />
                  </th>
                )}
                {columns.map((col) => (
                  <th key={col.key} className={`px-4 py-3.5 ${col.className || ''}`}>
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {isLoading ? (
                <tr>
                  <td colSpan={totalColSpan} className="py-12 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="h-6 w-6 animate-spin rounded-full border-2 border-forest-800 border-t-transparent" />
                      <span className="text-xs">Loading records...</span>
                    </div>
                  </td>
                </tr>
              ) : paginatedData.length === 0 ? (
                <tr>
                  <td colSpan={totalColSpan} className="py-12 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Inbox className="h-8 w-8 stroke-[1.25] text-slate-300" />
                      <span className="text-sm font-medium text-slate-500">{emptyMessage}</span>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedData.map((item, rowIdx) => {
                  const rowId = resolveRowId(item, rowIdx);
                  const rowEligible = selectable && canSelectRow(item);
                  const isRowChecked = selectable && selectedSet.has(rowId);

                  return (
                    <tr
                      key={rowId || rowIdx}
                      onClick={() => onRowClick && onRowClick(item)}
                      className={clsx(
                        'transition',
                        isRowChecked ? 'bg-emerald-50/70 hover:bg-emerald-50' : 'hover:bg-slate-50/80',
                        onRowClick && 'cursor-pointer',
                      )}
                    >
                      {selectable && (
                        <td
                          className="w-10 px-3 py-3 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isRowChecked}
                            disabled={!rowEligible}
                            onChange={() => rowEligible && toggleRowSelection(rowId)}
                            aria-label="Select row"
                            className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          />
                        </td>
                      )}
                      {columns.map((col) => (
                        <td key={col.key} className={`px-4 py-3 ${col.className || ''}`}>
                          {col.render ? col.render(item) : item[col.key]}
                        </td>
                      ))}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3">
            <span className="text-xs text-slate-500">
              Page <span className="font-semibold text-slate-700">{currentPage}</span> of{' '}
              <span className="font-semibold text-slate-700">{totalPages}</span>
              {selectable && selectedItems.length > 0 && (
                <span className="ml-2 font-bold text-emerald-700">
                  • {selectedItems.length} selected
                </span>
              )}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                icon={<ChevronLeft className="h-3.5 w-3.5" />}
              >
                Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                icon={<ChevronRight className="h-3.5 w-3.5" />}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
