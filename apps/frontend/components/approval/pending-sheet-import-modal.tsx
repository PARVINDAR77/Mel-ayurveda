'use client';

import React, { useState, useRef } from 'react';
import { Modal } from '../ui/modal';
import { Button } from '../ui/button';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import {
  parsePendingExcelSheet,
  ParsedPendingSheet,
} from '../../lib/pending-sheet-utils';
import {
  UploadCloud,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Table2,
  X,
} from 'lucide-react';

interface PendingSheetImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (result: {
    importedCount: number;
    skippedCount: number;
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
  const [isParsing, setIsParsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setParsed(null);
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
      const sheet = parsePendingExcelSheet(buffer);
      setParsed(sheet);
    } catch (err: any) {
      setError(err?.message || 'Failed to read the selected Excel file.');
      setFile(null);
    } finally {
      setIsParsing(false);
    }
  };

  const handleUpload = async () => {
    if (!parsed || !file) return;
    setIsUploading(true);
    setError(null);
    try {
      const res = await apiClient.post('/approvals/import-sheet', {
        fileName: file.name,
        headers: parsed.headers,
        rows: parsed.rows,
      });
      const data = res.data;
      onSuccess({
        importedCount: data?.importedCount ?? parsed.rows.length,
        skippedCount: data?.skippedCount ?? 0,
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

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Import Excel Sheet into Pending Sheet"
      description="Upload any .xlsx, .xls, or .csv sheet. The exact top column headers from your Excel file will become the Pending Sheet table headers, with ACTION pinned first on the left."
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
          className="rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/40 p-6 text-center transition hover:bg-emerald-50/70"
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
                  Supports .xlsx, .xls, and .csv • Top header names and all row data are preserved automatically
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
                    <p className="text-[11px] text-emerald-700 font-semibold">
                      Detected <strong>{parsed.headers.length}</strong> column headers &bull;{' '}
                      <strong>{parsed.totalRows}</strong> data row(s) ready to load
                    </p>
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
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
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

            {/* Live Preview of First 5 Rows */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-slate-600">
                Preview (first {Math.min(5, parsed.rows.length)} of {parsed.rows.length} rows):
              </p>
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white max-h-56">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 uppercase text-[10px] font-bold sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 sticky left-0 bg-emerald-50 text-emerald-900 border-r border-slate-200 whitespace-nowrap z-20">
                        Action
                      </th>
                      {parsed.headers.map((h, idx) => (
                        <th key={`${h}-${idx}`} className="px-3 py-2 whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsed.rows.slice(0, 5).map((r, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 sticky left-0 bg-white border-r border-slate-200 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            Approve
                          </span>{' '}
                          <span className="inline-flex items-center rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            Verify
                          </span>
                        </td>
                        {parsed.headers.map((_, cIdx) => (
                          <td key={cIdx} className="px-3 py-2 whitespace-nowrap text-slate-700 max-w-[200px] truncate">
                            {r.cells[cIdx] || '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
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
            {parsed
              ? `Load ${parsed.totalRows} Row(s) into Pending Sheet`
              : 'Load into Pending Sheet'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
