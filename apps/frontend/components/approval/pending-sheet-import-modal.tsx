'use client';

import React, { useState, useRef, useMemo } from 'react';
import { Modal } from '../ui/modal';
import { Button } from '../ui/button';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import {
  parsePendingExcelSheet,
  classifyPendingSheetRow,
  ParsedPendingSheet,
} from '../../lib/pending-sheet-utils';
import {
  UploadCloud,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Table2,
  X,
  Archive,
  Sparkles,
  LayoutTemplate,
} from 'lucide-react';

export type PendingSheetImportMode = 'SMART_AUTO' | 'TEMPLATE_ONLY' | 'ALL_TO_PENDING';

interface PendingSheetImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (result: {
    importedCount: number;
    importedPendingCount: number;
    archivedHistoricalCount: number;
    skippedCount: number;
    importMode: PendingSheetImportMode;
    fileName: string;
    headers: string[];
  }) => void;
}

export function PendingSheetImportModal({
  isOpen,
  onClose,
  onSuccess,
}: PendingSheetImportModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedPendingSheet | null>(null);
  const [importMode, setImportMode] = useState<PendingSheetImportMode>('SMART_AUTO');
  const [isParsing, setIsParsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setParsed(null);
    setImportMode('SMART_AUTO');
    setError(null);
    setIsParsing(false);
    setIsUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (isUploading) return;
    reset();
    onClose();
  };

  const handleFileChange = async (selectedFile: File | null) => {
    if (!selectedFile) return;
    setError(null);
    setParsed(null);
    setFile(selectedFile);
    setIsParsing(true);
    try {
      const buffer = await selectedFile.arrayBuffer();
      const sheet = await parsePendingExcelSheet(buffer, selectedFile.name);
      setParsed(sheet);
      setImportMode(sheet.totalRows === 0 ? 'TEMPLATE_ONLY' : 'SMART_AUTO');
    } catch (err: any) {
      setError(err?.message || 'Failed to read the selected Excel file.');
      setFile(null);
    } finally {
      setIsParsing(false);
    }
  };

  const rowSummary = useMemo(() => {
    if (!parsed) {
      return {
        classifications: [] as ReturnType<typeof classifyPendingSheetRow>[],
        pendingCount: 0,
        historicalCount: 0,
        incompleteCount: 0,
      };
    }
    const classifications = parsed.rows.map((r) =>
      classifyPendingSheetRow(parsed.headers, r.cells),
    );
    let pendingCount = 0;
    let historicalCount = 0;
    let incompleteCount = 0;
    for (const c of classifications) {
      if (c.kind === 'PENDING') pendingCount++;
      else if (c.kind === 'HISTORICAL') historicalCount++;
      else incompleteCount++;
    }
    return { classifications, pendingCount, historicalCount, incompleteCount };
  }, [parsed]);

  const handleUpload = async () => {
    if (!parsed || !file) return;
    setIsUploading(true);
    setError(null);
    try {
      const res = await apiClient.post('/approvals/import-sheet', {
        fileName: file.name,
        importMode,
        headers: parsed.headers,
        rows: importMode === 'TEMPLATE_ONLY' ? [] : parsed.rows,
      });
      const data = res.data;
      onSuccess({
        importedCount: data?.importedCount ?? 0,
        importedPendingCount: data?.importedPendingCount ?? 0,
        archivedHistoricalCount: data?.archivedHistoricalCount ?? 0,
        skippedCount: data?.skippedCount ?? 0,
        importMode: data?.importMode || importMode,
        fileName: data?.fileName || file.name,
        headers: data?.headers || parsed.headers,
      });
      reset();
      onClose();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsUploading(false);
    }
  };

  const submitButtonLabel = useMemo(() => {
    if (!parsed) return 'Load into Pending Sheet';
    if (importMode === 'TEMPLATE_ONLY') {
      return `Save ${parsed.headers.length}-Column Excel Format Only`;
    }
    if (importMode === 'ALL_TO_PENDING') {
      const validCount = rowSummary.pendingCount + rowSummary.historicalCount;
      return `Save Format & Load ${validCount} Valid Row(s) to Sheet`;
    }
    const parts: string[] = [];
    if (rowSummary.pendingCount > 0) parts.push(`${rowSummary.pendingCount} Pending`);
    if (rowSummary.historicalCount > 0) parts.push(`${rowSummary.historicalCount} Previous Archived`);
    return parts.length > 0
      ? `Save Format & Import (${parts.join(' + ')})`
      : `Save ${parsed.headers.length}-Column Excel Format`;
  }, [parsed, importMode, rowSummary]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Import Excel Sheet into Pending Sheet"
      description="Upload any .xlsx, .xls, or .csv sheet. Your exact top column headers are saved permanently for the Pending Sheet, and previous Delivered/Shipped/RTO rows are archived cleanly without polluting the live Approval Queue."
      maxWidth="2xl"
    >
      <div className="space-y-4 text-xs">
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-red-700 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
            <span>{error}</span>
          </div>
        )}

        {/* Dropzone / Picker */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0] || null;
            handleFileChange(f);
          }}
          className="rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/40 p-5 text-center transition hover:bg-emerald-50/70"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
          />

          {!file ? (
            <div className="space-y-2.5">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800 border border-emerald-200">
                <UploadCloud className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900">
                  Drag &amp; drop your Excel sheet here, or click to browse
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Supports .xlsx, .xls, and .csv • Saves all 27+ columns including Source, Agent, Date, Order ID &amp; 6 Products/Quantities
                </p>
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                isLoading={isParsing}
                icon={<FileSpreadsheet className="h-3.5 w-3.5" />}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
              >
                Choose Excel File
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl border border-emerald-200 p-3 text-left">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 truncate">{file.name}</p>
                  {parsed && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-bold">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 border border-slate-200">
                        {parsed.headers.length} Columns
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {rowSummary.pendingCount} Pending Approval
                      </span>
                      {rowSummary.historicalCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200">
                          {rowSummary.historicalCount} Previous Data (Delivered/Shipped/RTO)
                        </span>
                      )}
                      {rowSummary.incompleteCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                          {rowSummary.incompleteCount} Incomplete (Auto-Skip)
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={reset}
                disabled={isUploading}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Change File
              </button>
            </div>
          )}
        </div>

        {/* Smart Import Mode Selector */}
        {parsed && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setImportMode('SMART_AUTO')}
              className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                importMode === 'SMART_AUTO'
                  ? 'border-emerald-700 bg-emerald-50/80 ring-1 ring-emerald-600/30'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-1.5 font-extrabold text-slate-900 text-[11px]">
                <Sparkles className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                <span>Smart Auto (Recommended)</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                Saves columns permanently. Pending rows enter Approval; previous Delivered/Shipped/RTO rows archive to Orders History.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setImportMode('TEMPLATE_ONLY')}
              className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                importMode === 'TEMPLATE_ONLY'
                  ? 'border-blue-700 bg-blue-50/80 ring-1 ring-blue-600/30'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-1.5 font-extrabold text-slate-900 text-[11px]">
                <LayoutTemplate className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                <span>Save Column Format Only</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                Sets your exact {parsed.headers.length} Excel headers on Pending Sheet without importing old data rows.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setImportMode('ALL_TO_PENDING')}
              disabled={parsed.totalRows === 0}
              className={`p-2.5 rounded-xl border text-left transition cursor-pointer disabled:opacity-50 ${
                importMode === 'ALL_TO_PENDING'
                  ? 'border-amber-600 bg-amber-50/80 ring-1 ring-amber-500/30'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-1.5 font-extrabold text-slate-900 text-[11px]">
                <Archive className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                <span>Show All in Sheet</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                Displays previous rows read-only in the sheet (no Approve/Cancel buttons); only Pending rows get Approve &amp; Cancel.
              </p>
            </button>
          </div>
        )}

        {/* Detected Column Headers + Live Preview */}
        {parsed && (
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Table2 className="h-3.5 w-3.5 text-emerald-700" />
                  Excel Top Headers ({parsed.headers.length} columns — ACTION will be pinned first)
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                <span className="inline-flex items-center rounded-md bg-emerald-800 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                  1. ACTION (Sticky First)
                </span>
                {parsed.headers.map((h, idx) => (
                  <span
                    key={`${h}-${idx}`}
                    className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-800"
                  >
                    {idx + 2}. {h}
                  </span>
                ))}
              </div>
            </div>

            {/* Live Preview of First 5 Rows with Smart Routing Badge */}
            {parsed.rows.length > 0 && importMode !== 'TEMPLATE_ONLY' && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-slate-600">
                  Preview (first {Math.min(5, parsed.rows.length)} of {parsed.rows.length} rows):
                </p>
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white max-h-52">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 uppercase text-[10px] font-bold sticky top-0 z-10">
                      <tr>
                        <th className="px-3 py-2 sticky left-0 bg-emerald-50 text-emerald-900 border-r border-slate-200 whitespace-nowrap z-20">
                          Import Action
                        </th>
                        {parsed.headers.map((h, idx) => (
                          <th key={`${h}-${idx}`} className="px-3 py-2 whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsed.rows.slice(0, 5).map((r, rIdx) => {
                        const cls = rowSummary.classifications[rIdx];
                        const isSkipped = cls?.kind === 'INCOMPLETE';
                        const isHistorical = cls?.kind === 'HISTORICAL';
                        return (
                          <tr
                            key={rIdx}
                            className={
                              isSkipped
                                ? 'bg-slate-50/80 opacity-60'
                                : isHistorical
                                ? 'bg-blue-50/30'
                                : 'hover:bg-slate-50/70'
                            }
                          >
                            <td className="px-3 py-2 sticky left-0 bg-white border-r border-slate-200 whitespace-nowrap">
                              {isSkipped ? (
                                <span className="inline-flex items-center rounded bg-amber-100 text-amber-900 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold">
                                  Skip Empty
                                </span>
                              ) : isHistorical ? (
                                <span className="inline-flex items-center rounded bg-blue-100 text-blue-900 border border-blue-200 px-1.5 py-0.5 text-[10px] font-bold">
                                  {importMode === 'SMART_AUTO'
                                    ? `Archive (${cls?.detectedStatus || 'Previous'})`
                                    : `Previous Read-Only (${cls?.detectedStatus || 'Done'})`}
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded bg-emerald-700 text-white px-1.5 py-0.5 text-[10px] font-bold">
                                  Pending Approval
                                </span>
                              )}
                            </td>
                            {parsed.headers.map((_, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-3 py-2 whitespace-nowrap text-slate-700 max-w-[200px] truncate"
                              >
                                {r.cells[cIdx] || '—'}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer Buttons */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <Button type="button" variant="outline" size="sm" onClick={handleClose} disabled={isUploading}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={handleUpload}
            isLoading={isUploading}
            disabled={!parsed || isUploading}
            icon={<CheckCircle2 className="h-3.5 w-3.5" />}
            className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold shadow-sm"
          >
            {submitButtonLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
