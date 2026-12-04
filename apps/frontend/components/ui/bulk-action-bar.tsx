'use client';

import React, { useState } from 'react';
import { CheckSquare, X, FileSpreadsheet } from 'lucide-react';
import { exportToExcel, ExcelColumnDef } from '../../lib/export-excel';

export interface BulkExportConfig<T = any> {
  fileName: string;
  sheetName?: string;
  columns: ExcelColumnDef<T>[];
  data: T[];
  label?: string;
}

interface BulkActionBarProps<T = any> {
  selectedCount: number;
  totalSelectableCount?: number;
  onSelectAll?: () => void;
  onClear: () => void;
  itemLabel?: string;
  exportConfig?: BulkExportConfig<T>;
  children?: React.ReactNode;
  className?: string;
}

export function BulkActionBar<T = any>({
  selectedCount,
  totalSelectableCount,
  onSelectAll,
  onClear,
  itemLabel = 'record',
  exportConfig,
  children,
  className = '',
}: BulkActionBarProps<T>) {
  const [isExporting, setIsExporting] = useState(false);

  if (selectedCount <= 0) return null;

  const plural = selectedCount === 1 ? itemLabel : `${itemLabel}s`;
  const showSelectAllFiltered =
    typeof totalSelectableCount === 'number' &&
    totalSelectableCount > selectedCount &&
    Boolean(onSelectAll);

  const handleBulkExport = async () => {
    if (!exportConfig || exportConfig.data.length === 0) return;
    setIsExporting(true);
    try {
      await exportToExcel({
        data: exportConfig.data,
        columns: exportConfig.columns,
        fileName: `${exportConfig.fileName}_Selected_${exportConfig.data.length}`,
        sheetName: exportConfig.sheetName,
      });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className={`rounded-xl bg-[#071912] text-white border border-emerald-500/40 px-3.5 py-2.5 shadow-lg flex flex-wrap items-center justify-between gap-2.5 animate-in fade-in slide-in-from-top-1 duration-150 ${className}`}
    >
      {/* Left Selection Summary */}
      <div className="flex items-center gap-2.5 flex-wrap">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600/25 border border-emerald-400/40 text-xs font-extrabold text-emerald-100">
          <CheckSquare className="w-3.5 h-3.5 text-amber-300" />
          <span>
            {selectedCount} {plural} selected
          </span>
        </span>

        {showSelectAllFiltered && (
          <button
            type="button"
            onClick={onSelectAll}
            className="text-xs font-bold text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer transition"
          >
            Select all {totalSelectableCount} matching
          </button>
        )}
      </div>

      {/* Right Bulk Action Controls */}
      <div className="flex items-center gap-2 flex-wrap">
        {children}

        {exportConfig && exportConfig.data.length > 0 && (
          <button
            type="button"
            disabled={isExporting}
            onClick={handleBulkExport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/40 text-emerald-100 text-xs font-bold transition disabled:opacity-50 cursor-pointer"
            title={`Export ${exportConfig.data.length} selected ${plural} to Excel`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-amber-300" />
            <span>{isExporting ? 'Exporting...' : exportConfig.label || `Export Selected (${exportConfig.data.length})`}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white text-xs font-semibold transition cursor-pointer"
          title="Clear Selection"
        >
          <X className="w-3.5 h-3.5" />
          <span>Clear</span>
        </button>
      </div>
    </div>
  );
}
