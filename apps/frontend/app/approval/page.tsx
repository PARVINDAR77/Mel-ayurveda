'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { StatCard } from '../../components/ui/stat-card';
import { Card, CardHeader, CardTitle, CardContent } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { ExportButton } from '../../components/ui/export-button';
import { BulkActionBar } from '../../components/ui/bulk-action-bar';
import { useBulkSelection, runBulkBatch } from '../../hooks/use-bulk-selection';
import { ExcelColumnDef } from '../../lib/export-excel';
import { PendingSheetImportModal } from '../../components/approval/pending-sheet-import-modal';
import { ApprovalCancellationModal } from '../../components/approval/approval-cancellation-modal';
import { ApprovalPendingModal } from '../../components/approval/approval-pending-modal';
import { CreateOrderModal } from '../../components/sales/create-order-modal';
import {
  resolvePendingSheetCellValue,
  evaluatePendingSheetRowAction,
} from '../../lib/pending-sheet-utils';
import { parseApprovalPendingMeta } from '../../lib/approval-pending';
import {
  CheckCircle2,
  RefreshCw,
  AlertCircle,
  Package,
  FileCheck,
  UploadCloud,
  FileSpreadsheet,
  Search,
  Table2,
  List,
  X,
  RotateCcw,
  Trash2,
  Clock,
} from 'lucide-react';

function ApprovalDashboardContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [queue, setQueue] = useState<any[]>([]);
  const [activeSheetHeaders, setActiveSheetHeaders] = useState<string[]>([]);
  const [activeSheetFileName, setActiveSheetFileName] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'SHEET' | 'STANDARD'>('SHEET');
  const [rowFilter, setRowFilter] = useState<'ALL' | 'PENDING_APPROVAL' | 'PREVIOUS_DATA'>('ALL');
  const [sheetSearch, setSheetSearch] = useState('');
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [cancellingItem, setCancellingItem] = useState<any | null>(null);
  const [pendingItem, setPendingItem] = useState<any | null>(null);
  const [approvingItem, setApprovingItem] = useState<any | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isBulkApproving, setIsBulkApproving] = useState(false);
  const [isBulkDismissing, setIsBulkDismissing] = useState(false);

  const fetchDashboard = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [analyticsRes, queueRes] = await Promise.all([
        apiClient.get('/analytics/dashboard/approval'),
        apiClient.get('/approvals/queue?limit=150'),
      ]);

      setData(analyticsRes.data);
      const rows = queueRes.data?.data || queueRes.data || [];
      const meta = queueRes.data?.meta || {};
      setQueue(rows);
      setActiveSheetHeaders(Array.isArray(meta.activeSheetHeaders) ? meta.activeSheetHeaders : []);
      setActiveSheetFileName(meta.activeSheetFileName || null);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  // Auto-open the Approval Order Box when navigating from the live Approval Callback popup (?approveLeadId=...)
  useEffect(() => {
    const targetLeadId = searchParams?.get('approveLeadId');
    if (!targetLeadId || queue.length === 0) return;
    const match = queue.find((r: any) => r.leadId === targetLeadId || r.lead?.id === targetLeadId);
    if (match) {
      setApprovingItem(match);
      router.replace('/approval');
    }
  }, [searchParams, queue, router]);

  // Also handle live popup click when officer is ALREADY on /approval
  useEffect(() => {
    const onOpenLead = (e: Event) => {
      const targetLeadId = (e as CustomEvent)?.detail?.leadId;
      if (!targetLeadId) return;
      const match = queue.find((r: any) => r.leadId === targetLeadId || r.lead?.id === targetLeadId);
      if (match) {
        setApprovingItem(match);
      } else {
        fetchDashboard();
      }
    };
    window.addEventListener('melayurveda:open-approval-lead', onOpenLead);
    return () => window.removeEventListener('melayurveda:open-approval-lead', onOpenLead);
  }, [queue]);

  const useExcelSheetView = activeSheetHeaders.length > 0 && viewMode === 'SHEET';

  const rowActionStates = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluatePendingSheetRowAction>>();
    for (const req of queue) {
      map.set(req.id, evaluatePendingSheetRowAction(req));
    }
    return map;
  }, [queue]);

  const pendingApprovalRowsCount = useMemo(
    () =>
      queue.filter((req) => rowActionStates.get(req.id)?.canApproveOrCancel === true).length,
    [queue, rowActionStates],
  );

  const previousDataRowsCount = queue.length - pendingApprovalRowsCount;

  const filteredQueue = useMemo(() => {
    const statusFiltered = queue.filter((req: any) => {
      if (rowFilter === 'ALL') return true;
      const canApprove = rowActionStates.get(req.id)?.canApproveOrCancel === true;
      return rowFilter === 'PENDING_APPROVAL' ? canApprove : !canApprove;
    });

    if (!sheetSearch.trim()) return statusFiltered;
    const q = sheetSearch.trim().toLowerCase();
    return statusFiltered.filter((req: any, idx: number) => {
      if (
        (req.lead?.leadCode || '').toLowerCase().includes(q) ||
        (req.order?.orderNumber || '').toLowerCase().includes(q) ||
        (req.lead?.customerName || '').toLowerCase().includes(q) ||
        (req.lead?.phoneNumber || '').toLowerCase().includes(q) ||
        (req.lead?.city || '').toLowerCase().includes(q) ||
        (req.lead?.state || '').toLowerCase().includes(q) ||
        (req.lead?.productInterest || '').toLowerCase().includes(q)
      ) {
        return true;
      }
      if (useExcelSheetView) {
        return activeSheetHeaders.some((header, colIdx) =>
          resolvePendingSheetCellValue(req, header, colIdx, activeSheetHeaders, idx)
            .toLowerCase()
            .includes(q),
        );
      }
      return false;
    });
  }, [queue, rowFilter, rowActionStates, sheetSearch, useExcelSheetView, activeSheetHeaders]);

  const {
    selectedIds,
    selectedItems,
    isAllSelected,
    isIndeterminate,
    toggleOne,
    toggleAll,
    selectAll,
    clearSelection,
  } = useBulkSelection(filteredQueue);

  const pendingSelectedItems = useMemo(
    () =>
      selectedItems.filter((req: any) => rowActionStates.get(req.id)?.canApproveOrCancel === true),
    [selectedItems, rowActionStates],
  );

  const handleBulkApprove = async () => {
    if (pendingSelectedItems.length === 0) {
      setError(
        'Only Pending Approval rows can be approved. Previous/historical data rows cannot be approved.',
      );
      return;
    }
    if (
      !window.confirm(
        `Approve ${pendingSelectedItems.length} selected Pending Approval row(s) and unlock for Billing?`,
      )
    ) {
      return;
    }
    setIsBulkApproving(true);
    setError(null);
    try {
      const res = await runBulkBatch(pendingSelectedItems, async (req: any) => {
        if (!req.officerId) {
          await apiClient.patch(`/approvals/${req.id}/claim`, {}).catch(() => {});
        }
        return apiClient.post(`/approvals/${req.id}/decide`, {
          decision: 'APPROVE',
          decisionReason: 'CLINICAL_VERIFIED_PRICING_CLEARED',
          officerNotes: 'Bulk verified and approved from Pending Sheet.',
        });
      });
      if (res.succeeded === 0) {
        setSuccessMsg(null);
        setError(`Bulk approve failed: ${res.errors[0] || 'No rows could be approved.'}`);
      } else {
        setSuccessMsg(
          `Bulk approved ${res.succeeded} row(s) into Billing Queue${res.failed ? ` (${res.failed} failed)` : ''}.`,
        );
        if (res.failed > 0 && res.errors[0]) setError(`Partial failure: ${res.errors[0]}`);
      }
      clearSelection();
      fetchDashboard();
    } finally {
      setIsBulkApproving(false);
    }
  };

  const handleBulkDismiss = async () => {
    if (selectedItems.length === 0) return;
    if (
      !window.confirm(
        `Remove ${selectedItems.length} selected row(s) from Pending Sheet? (Your uploaded Excel column headers stay saved.)`,
      )
    ) {
      return;
    }
    setIsBulkDismissing(true);
    setError(null);
    try {
      const res = await runBulkBatch(selectedItems, (req: any) =>
        apiClient.post(`/approvals/${req.id}/dismiss`, {}),
      );
      if (res.succeeded === 0) {
        setSuccessMsg(null);
        setError(`Failed to remove rows from Pending Sheet: ${res.errors[0] || 'Unknown error'}`);
      } else {
        setSuccessMsg(
          `Removed ${res.succeeded} row(s) from Pending Sheet${res.failed ? ` (${res.failed} failed)` : ''}.`,
        );
        if (res.failed > 0 && res.errors[0]) setError(`Partial failure: ${res.errors[0]}`);
      }
      clearSelection();
      fetchDashboard();
    } finally {
      setIsBulkDismissing(false);
    }
  };

  const exportColumns: ExcelColumnDef[] = useMemo(() => {
    if (useExcelSheetView) {
      return activeSheetHeaders.map((header, colIdx) => ({
        header,
        accessor: (req: any) => {
          const rowIdx = filteredQueue.indexOf(req);
          const val = resolvePendingSheetCellValue(
            req,
            header,
            colIdx,
            activeSheetHeaders,
            rowIdx >= 0 ? rowIdx : 0,
          );
          return val === '—' ? '' : val;
        },
      }));
    }
    return [
      { header: 'Lead Code', accessor: (req: any) => req.lead?.leadCode || '' },
      { header: 'Customer Name', accessor: (req: any) => req.lead?.customerName || '' },
      { header: 'Mobile', accessor: (req: any) => req.lead?.phoneNumber || '' },
      { header: 'Medicine / Product Inquiry', accessor: (req: any) => req.lead?.productInterest || '' },
      { header: 'Priority', accessor: (req: any) => req.lead?.priority || 'NORMAL' },
      {
        header: 'Forwarded',
        accessor: (req: any) =>
          req.createdAt ? new Date(req.createdAt).toLocaleString('en-IN') : '',
      },
    ];
  }, [useExcelSheetView, activeSheetHeaders, filteredQueue]);

  return (
    <div className="space-y-6">
      {/* Top Banner / Actions Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-indigo-800 uppercase tracking-widest">
              MEL-APR-001
            </span>
            <Badge variant="role">Panel 03: Confirmation Team</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Pending Sheet
          </h2>
          <p className="text-xs text-slate-500">
            Final medical authorization, formulation prescription verification, and customer conversion unlocking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchDashboard}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsImportOpen(true)}
            icon={<UploadCloud className="h-3.5 w-3.5" />}
            className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold shadow-sm"
          >
            + Import Excel Sheet
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="font-semibold">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="font-bold text-emerald-700 hover:text-emerald-900">
            ✕
          </button>
        </div>
      )}

      {/* KPI StatCards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Pending Approvals"
          value={isLoading ? (data?.queue?.totalPendingApproval ?? 0) : pendingApprovalRowsCount}
          subtitle="Awaiting final medical sign-off"
          icon={FileCheck}
          colorTheme="amber"
        />

        <StatCard
          title="Approved Today"
          value={data?.todayActivity?.approvedToday ?? 0}
          subtitle={`${data?.todayActivity?.approvalRate ?? 0}% sign-off rate`}
          icon={CheckCircle2}
          colorTheme="emerald"
        />

        <StatCard
          title="Approved Order Value"
          value={`₹${(data?.commercialImpact?.totalApprovedOrderValue ?? 0).toLocaleString('en-IN')}`}
          subtitle="Commercial formulation volume"
          icon={Package}
          colorTheme="gold"
        />
      </div>

      {/* Main Screen Search Bar */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-sm flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-emerald-700 absolute left-3.5 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={sheetSearch}
            onChange={(e) => setSheetSearch(e.target.value)}
            placeholder="Search by customer name, mobile number, order ID, lead code, product, city, or any Excel sheet column..."
            className="w-full pl-10 pr-9 py-2 text-xs font-medium rounded-xl border border-slate-300 bg-slate-50/60 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:border-emerald-700 transition"
          />
          {sheetSearch && (
            <button
              type="button"
              onClick={() => setSheetSearch('')}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              title="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 text-xs">
          <span className="font-mono font-bold text-slate-700 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl whitespace-nowrap">
            Showing {filteredQueue.length} of {queue.length}
          </span>
        </div>
      </div>

      {/* Pending Sheet Table (ACTION Pinned First + Dynamic Excel Sheet Headers) */}
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Pending Sheet</CardTitle>
              {activeSheetFileName && activeSheetHeaders.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.5 text-[11px] font-bold text-teal-900">
                  <FileSpreadsheet className="h-3 w-3 text-teal-700" />
                  <span>{activeSheetFileName}</span>
                  <span className="text-teal-600">&bull; {activeSheetHeaders.length} cols</span>
                </span>
              )}
              <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-mono font-bold text-slate-700">
                {filteredQueue.length} row{filteredQueue.length === 1 ? '' : 's'}
              </span>
              {previousDataRowsCount > 0 && (
                <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setRowFilter('ALL')}
                    className={`rounded-md px-2 py-0.5 font-bold transition cursor-pointer ${
                      rowFilter === 'ALL'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All ({queue.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRowFilter('PENDING_APPROVAL')}
                    className={`rounded-md px-2 py-0.5 font-bold transition cursor-pointer ${
                      rowFilter === 'PENDING_APPROVAL'
                        ? 'bg-emerald-700 text-white shadow-2xs'
                        : 'text-emerald-800 hover:text-emerald-950'
                    }`}
                  >
                    Pending Approval ({pendingApprovalRowsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRowFilter('PREVIOUS_DATA')}
                    className={`rounded-md px-2 py-0.5 font-bold transition cursor-pointer ${
                      rowFilter === 'PREVIOUS_DATA'
                        ? 'bg-slate-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Previous Data ({previousDataRowsCount})
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* View Mode Toggle when Excel headers exist */}
              {activeSheetHeaders.length > 0 && (
                <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setViewMode('SHEET')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-bold transition cursor-pointer ${
                      viewMode === 'SHEET'
                        ? 'bg-emerald-800 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Table2 className="h-3 w-3" />
                    Excel Columns
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('STANDARD')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-bold transition cursor-pointer ${
                      viewMode === 'STANDARD'
                        ? 'bg-emerald-800 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <List className="h-3 w-3" />
                    Standard
                  </button>
                </div>
              )}

              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsImportOpen(true)}
                icon={<UploadCloud className="h-3.5 w-3.5 text-teal-700" />}
                className="border-teal-300 bg-teal-50/70 text-teal-900 hover:bg-teal-100 font-bold"
              >
                Import Excel
              </Button>

              <ExportButton
                data={selectedItems.length > 0 ? selectedItems : filteredQueue}
                columns={exportColumns}
                fileName={
                  selectedItems.length > 0
                    ? 'Melayurveda_Pending_Sheet_Selected'
                    : 'Melayurveda_Pending_Sheet'
                }
                sheetName="Pending Sheet"
                label={selectedItems.length > 0 ? `Export Selected` : 'Export Excel'}
              />
            </div>
          </div>

          {selectedIds.length > 0 && (
            <BulkActionBar
              selectedCount={selectedIds.length}
              totalSelectableCount={filteredQueue.length}
              onSelectAll={selectAll}
              itemLabel="row"
              onClear={clearSelection}
              exportConfig={{
                data: selectedItems,
                columns: exportColumns,
                fileName: 'Melayurveda_Pending_Sheet_Selected',
                sheetName: 'Pending Sheet',
              }}
            >
              {pendingSelectedItems.length > 0 && (
                <button
                  type="button"
                  disabled={isBulkApproving || isBulkDismissing}
                  onClick={handleBulkApprove}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 py-1.5 text-[11px] font-bold transition disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {isBulkApproving
                    ? 'Approving...'
                    : `Approve Selected (${pendingSelectedItems.length})`}
                </button>
              )}
              <button
                type="button"
                disabled={isBulkApproving || isBulkDismissing}
                onClick={handleBulkDismiss}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 hover:bg-red-500 text-white px-2.5 py-1.5 text-[11px] font-bold transition disabled:opacity-50 cursor-pointer"
                title="Remove ghost, duplicate, or historical rows from Pending Sheet"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isBulkDismissing ? 'Removing...' : `Remove Selected (${selectedIds.length})`}
              </button>
            </BulkActionBar>
          )}
        </CardHeader>

        <CardContent>
          <div className="overflow-x-auto rounded-xl border border-slate-200/80">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
                <tr>
                  {/* Checkbox + ACTION pinned FIRST on the far left */}
                  <th className="px-3 py-3 w-10 text-center sticky left-0 z-20 bg-slate-50">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = isIndeterminate;
                      }}
                      onChange={toggleAll}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                      aria-label="Select all rows"
                    />
                  </th>
                  <th className="px-3 py-3 sticky left-10 z-20 bg-emerald-50/90 text-emerald-950 border-r border-slate-200 whitespace-nowrap">
                    Action
                  </th>

                  {useExcelSheetView ? (
                    activeSheetHeaders.map((header, idx) => (
                      <th key={`${header}-${idx}`} className="px-3 py-3 whitespace-nowrap">
                        {header}
                      </th>
                    ))
                  ) : (
                    <>
                      <th className="px-3 py-3 whitespace-nowrap">Lead Code</th>
                      <th className="px-3 py-3 whitespace-nowrap">Customer Name</th>
                      <th className="px-3 py-3 whitespace-nowrap">Medicine / Product Inquiry</th>
                      <th className="px-3 py-3 whitespace-nowrap">Priority</th>
                      <th className="px-3 py-3 whitespace-nowrap">Forwarded</th>
                    </>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 text-slate-700">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={useExcelSheetView ? activeSheetHeaders.length + 2 : 7}
                      className="py-10 text-center text-slate-400"
                    >
                      Loading pending sheet...
                    </td>
                  </tr>
                ) : filteredQueue.length === 0 ? (
                  <tr>
                    <td
                      colSpan={useExcelSheetView ? activeSheetHeaders.length + 2 : 7}
                      className="py-10 text-center text-slate-400"
                    >
                      {sheetSearch
                        ? 'No matching rows found in Pending Sheet.'
                        : 'Zero pending rows! Click "Import Excel" to upload an Excel sheet or wait for new Sales deals.'}
                    </td>
                  </tr>
                ) : (
                  filteredQueue.map((req: any, rowIdx: number) => {
                    const isChecked = selectedIds.includes(req.id);
                    const actionState =
                      rowActionStates.get(req.id) || evaluatePendingSheetRowAction(req);
                    return (
                      <tr
                        key={req.id}
                        className={`transition ${
                          isChecked
                            ? 'bg-emerald-50/60'
                            : !actionState.canApproveOrCancel
                            ? 'bg-slate-50/40 hover:bg-slate-50/80'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {/* Checkbox (Sticky Far Left) */}
                        <td
                          className={`px-3 py-2.5 text-center sticky left-0 z-10 ${
                            isChecked ? 'bg-emerald-50' : 'bg-white'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleOne(req.id)}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                          />
                        </td>

                        {/* ACTION Column FIRST (Sticky Next to Checkbox) — Approve & Cancel Deal ONLY for Pending Approval rows */}
                        <td
                          className={`px-3 py-2.5 sticky left-10 z-10 border-r border-slate-200 whitespace-nowrap ${
                            isChecked ? 'bg-emerald-50' : 'bg-white'
                          }`}
                        >
                          {actionState.canApproveOrCancel ? (() => {
                            const pendingMeta = parseApprovalPendingMeta(
                              req.officerNotes || req.order?.notes,
                            );
                            return (
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => setApprovingItem(req)}
                                    className="bg-emerald-700 hover:bg-emerald-800 text-white font-medium text-xs px-2 py-1 h-7"
                                    icon={<CheckCircle2 className="h-3 w-3" />}
                                    title="Open Order Box to review/edit details and approve for Billing"
                                  >
                                    Approve
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setCancellingItem(req)}
                                    icon={<RotateCcw className="h-3 w-3 text-amber-600" />}
                                    className="text-xs px-2 py-1 h-7 border-amber-300 text-amber-800 hover:bg-amber-50 font-medium"
                                    title="Client cancelled during verification - route follow-up to sales"
                                  >
                                    Cancel Deal
                                  </Button>
                                </div>
                                {pendingMeta && (
                                  <div
                                    className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-950"
                                    title={`${pendingMeta.reasonLabel}${pendingMeta.remarks ? ` — "${pendingMeta.remarks}"` : ''}`}
                                  >
                                    <Clock className="h-2.5 w-2.5 text-amber-600 shrink-0" />
                                    <span>
                                      Pending{pendingMeta.callbackDisplay ? ` • ${pendingMeta.callbackDisplay}` : ''}
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })() : (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                                actionState.category === 'INCOMPLETE'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : 'border-slate-200 bg-slate-100 text-slate-700'
                              }`}
                              title="Previous / historical data — Approve & Cancel actions are disabled and only shown for Pending Approval rows"
                            >
                              {actionState.category === 'INCOMPLETE'
                                ? actionState.statusLabel
                                : `Previous Data • ${actionState.statusLabel}`}
                            </span>
                          )}
                        </td>

                        {/* Dynamic Excel Columns OR Default CRM Columns */}
                        {useExcelSheetView ? (
                          activeSheetHeaders.map((header, colIdx) => {
                            const cellVal = resolvePendingSheetCellValue(
                              req,
                              header,
                              colIdx,
                              activeSheetHeaders,
                              rowIdx,
                            );
                            return (
                              <td
                                key={`${req.id}-${colIdx}`}
                                className="px-3 py-2.5 whitespace-nowrap max-w-[260px] truncate text-slate-800"
                                title={cellVal}
                              >
                                {cellVal}
                              </td>
                            );
                          })
                        ) : (
                          <>
                            <td className="px-3 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                              {req.lead?.leadCode || req.leadId?.slice(0, 8)}
                            </td>
                            <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                              {req.lead?.customerName || 'Customer'}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">
                              {req.lead?.productInterest || 'Ayurvedic Product'}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <Badge variant="priority">{req.lead?.priority || 'NORMAL'}</Badge>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                              {new Date(req.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Dynamic Excel Sheet Import Modal */}
      <PendingSheetImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onSuccess={(result) => {
          if (result.importMode === 'TEMPLATE_ONLY') {
            setSuccessMsg(
              `Saved "${result.fileName}" (${result.headers.length} columns) as the permanent Pending Sheet format!`,
            );
          } else {
            const parts: string[] = [];
            if (result.importedPendingCount > 0) {
              parts.push(`${result.importedPendingCount} pending row(s) loaded for Approval`);
            }
            if (result.archivedHistoricalCount > 0) {
              parts.push(
                `${result.archivedHistoricalCount} previous/historical row(s) saved to Orders History`,
              );
            }
            if (result.skippedCount > 0) {
              parts.push(`${result.skippedCount} incomplete row(s) skipped`);
            }
            setSuccessMsg(
              `Saved "${result.fileName}" (${result.headers.length} cols): ${parts.join(' • ') || 'Template updated'}.`,
            );
          }
          setViewMode('SHEET');
          fetchDashboard();
        }}
      />

      {/* Client Cancellation & Sales Follow-Up Routing Modal */}
      <ApprovalCancellationModal
        isOpen={Boolean(cancellingItem)}
        onClose={() => setCancellingItem(null)}
        approvalItem={cancellingItem}
        onSuccess={() => {
          setSuccessMsg('Deal cancelled in verification. Follow-up routed to salesperson successfully!');
          fetchDashboard();
        }}
      />

      {/* Approval Pending & Live Callback Scheduler Modal */}
      <ApprovalPendingModal
        isOpen={Boolean(pendingItem)}
        onClose={() => setPendingItem(null)}
        approvalItem={pendingItem}
        onSuccess={() => {
          setSuccessMsg(
            'Order marked PENDING in Pending Sheet! Your live callback reminder is armed and the booking salesperson has been notified.',
          );
          fetchDashboard();
        }}
      />

      {/* Same Disease-First Order Box pre-filled for Confirmation Team Verification & Approval */}
      <CreateOrderModal
        isOpen={Boolean(approvingItem)}
        onClose={() => setApprovingItem(null)}
        approvalRequest={approvingItem}
        lead={approvingItem?.lead}
        existingOrder={approvingItem?.order}
        onMarkPending={(reqItem) => {
          setApprovingItem(null);
          setPendingItem(reqItem);
        }}
        onCancelOrder={(reqItem) => {
          setApprovingItem(null);
          setCancellingItem(reqItem);
        }}
        onOrderCreated={(order) => {
          setSuccessMsg(
            `Order ${order?.orderNumber || approvingItem?.lead?.leadCode || ''} verified, approved & released to Billing Queue!`,
          );
          fetchDashboard();
        }}
      />
    </div>
  );
}

export default function ApprovalDashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-64 w-full items-center justify-center p-8 text-center text-slate-400 text-xs font-mono">
          Loading Pending Sheet...
        </div>
      }
    >
      <ApprovalDashboardContent />
    </Suspense>
  );
}
