'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import Link from 'next/link';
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
import { parseResubmissionBanner } from '../../lib/resubmission-reasons';
import {
  DateFilterPreset,
  DEFAULT_OFFICIAL_SHEET_HEADERS,
  filterRowsByIstDate,
  formatIstTime,
  groupRowsByIstDate,
} from '../../lib/date-group-utils';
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
  Calendar,
  ArrowRight,
  Phone,
  MessageSquare,
} from 'lucide-react';

function formatCleanPersonName(person: any): string {
  if (!person) return 'Unassigned';
  const first = String(person.firstName || '').trim();
  const last = String(person.lastName || '').trim();
  if (first && last && first.toLowerCase().endsWith(last.toLowerCase())) {
    return first;
  }
  return [first, last].filter(Boolean).join(' ').trim() || person.employeeCode || 'Unassigned';
}

const DATE_PRESET_OPTIONS: { key: DateFilterPreset; label: string }[] = [
  { key: 'ALL', label: 'All Dates' },
  { key: 'TODAY', label: 'Today' },
  { key: 'YESTERDAY', label: 'Yesterday' },
  { key: 'LAST_7_DAYS', label: 'Last 7 Days' },
];

function ApprovalDashboardContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [queue, setQueue] = useState<any[]>([]);
  const [activeSheetHeaders, setActiveSheetHeaders] = useState<string[]>([]);
  const [activeSheetFileName, setActiveSheetFileName] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'SHEET' | 'STANDARD'>('SHEET');
  const [rowFilter, setRowFilter] = useState<
    'ALL_PENDING' | 'NEW_ARRIVALS' | 'MARKED_PENDING' | 'PREVIOUS_DATA'
  >('ALL_PENDING');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('ALL');
  const [customDate, setCustomDate] = useState<string>('');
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
        apiClient.get('/approvals/queue?limit=300'),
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

  const sheetHeaders = useMemo(
    () => (activeSheetHeaders.length > 0 ? activeSheetHeaders : DEFAULT_OFFICIAL_SHEET_HEADERS),
    [activeSheetHeaders],
  );

  const useExcelSheetView = viewMode === 'SHEET';

  const rowActionStates = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluatePendingSheetRowAction>>();
    for (const req of queue) {
      map.set(req.id, evaluatePendingSheetRowAction(req));
    }
    return map;
  }, [queue]);

  const rowPendingMetaMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseApprovalPendingMeta>>();
    for (const req of queue) {
      map.set(req.id, parseApprovalPendingMeta(req.officerNotes || req.order?.notes));
    }
    return map;
  }, [queue]);

  const {
    pendingApprovalRowsCount,
    newArrivalsCount,
    markedPendingCount,
    previousDataRowsCount,
  } = useMemo(() => {
    let activeCount = 0;
    let markedCount = 0;
    let prevCount = 0;
    for (const req of queue) {
      const canApprove = rowActionStates.get(req.id)?.canApproveOrCancel === true;
      if (!canApprove) {
        prevCount += 1;
      } else {
        activeCount += 1;
        if (rowPendingMetaMap.get(req.id)) {
          markedCount += 1;
        }
      }
    }
    return {
      pendingApprovalRowsCount: activeCount,
      newArrivalsCount: activeCount - markedCount,
      markedPendingCount: markedCount,
      previousDataRowsCount: prevCount,
    };
  }, [queue, rowActionStates, rowPendingMetaMap]);

  const filteredQueue = useMemo(() => {
    // 1. Sub-filter (All Pending = New Arrivals + Marked Pending; or narrower tabs)
    const statusFiltered = queue.filter((req: any) => {
      const canApprove = rowActionStates.get(req.id)?.canApproveOrCancel === true;
      const isMarked = Boolean(rowPendingMetaMap.get(req.id));
      if (rowFilter === 'ALL_PENDING') return canApprove;
      if (rowFilter === 'NEW_ARRIVALS') return canApprove && !isMarked;
      if (rowFilter === 'MARKED_PENDING') return canApprove && isMarked;
      if (rowFilter === 'PREVIOUS_DATA') return !canApprove;
      return true;
    });

    // 2. IST Date filter
    const dateFiltered = filterRowsByIstDate(
      statusFiltered,
      (req: any) => req.createdAt || req.order?.createdAt,
      datePreset,
      customDate,
    );

    // 3. Text Search across CRM fields + all Excel columns
    if (!sheetSearch.trim()) return dateFiltered;
    const q = sheetSearch.trim().toLowerCase();
    return dateFiltered.filter((req: any, idx: number) => {
      const agentName = formatCleanPersonName(
        req.lead?.assignedTo || req.order?.createdBy,
      ).toLowerCase();
      if (
        (req.lead?.leadCode || '').toLowerCase().includes(q) ||
        (req.order?.orderNumber || '').toLowerCase().includes(q) ||
        (req.lead?.customerName || '').toLowerCase().includes(q) ||
        (req.order?.customer?.fullName || '').toLowerCase().includes(q) ||
        (req.lead?.phoneNumber || '').toLowerCase().includes(q) ||
        (req.lead?.city || '').toLowerCase().includes(q) ||
        (req.lead?.state || '').toLowerCase().includes(q) ||
        (req.lead?.productInterest || '').toLowerCase().includes(q) ||
        agentName.includes(q)
      ) {
        return true;
      }
      if (useExcelSheetView) {
        return sheetHeaders.some((header, colIdx) =>
          resolvePendingSheetCellValue(req, header, colIdx, sheetHeaders, idx)
            .toLowerCase()
            .includes(q),
        );
      }
      return false;
    });
  }, [
    queue,
    rowFilter,
    rowActionStates,
    rowPendingMetaMap,
    datePreset,
    customDate,
    sheetSearch,
    useExcelSheetView,
    sheetHeaders,
  ]);

  // Date-wise grouped sections (newest IST date first — Today at top, Yesterday next, etc.)
  const dateGroups = useMemo(
    () =>
      groupRowsByIstDate(
        filteredQueue,
        (req: any) => req.createdAt || req.order?.createdAt,
        (req: any) => Number(req.order?.totalAmount || 0),
      ),
    [filteredQueue],
  );

  // Ordered flat list matching the rendered date-wise order so bulk selection & Excel Sr.No stay aligned
  const orderedRows = useMemo(() => dateGroups.flatMap((g) => g.rows), [dateGroups]);

  const flatRowIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    orderedRows.forEach((row, index) => {
      map.set(row.id, index);
    });
    return map;
  }, [orderedRows]);

  const {
    selectedIds,
    selectedItems,
    isAllSelected,
    isIndeterminate,
    toggleOne,
    toggleAll,
    selectAll,
    clearSelection,
  } = useBulkSelection(orderedRows);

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
          `Bulk approved ${res.succeeded} row(s) into Billing Queue & Confirm Sheet${res.failed ? ` (${res.failed} failed)` : ''}.`,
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
      return sheetHeaders.map((header, colIdx) => ({
        header,
        accessor: (req: any) => {
          const rowIdx = flatRowIndexMap.get(req.id) ?? 0;
          const val = resolvePendingSheetCellValue(req, header, colIdx, sheetHeaders, rowIdx);
          return val === '—' ? '' : val;
        },
      }));
    }
    return [
      { header: 'Order ID', accessor: (req: any) => req.order?.orderNumber || '' },
      { header: 'Lead Code', accessor: (req: any) => req.lead?.leadCode || '' },
      {
        header: 'Customer Name',
        accessor: (req: any) => req.order?.customer?.fullName || req.lead?.customerName || '',
      },
      { header: 'Mobile', accessor: (req: any) => req.lead?.phoneNumber || '' },
      {
        header: 'Booking Agent',
        accessor: (req: any) => formatCleanPersonName(req.lead?.assignedTo || req.order?.createdBy),
      },
      { header: 'Medicine / Product Inquiry', accessor: (req: any) => req.lead?.productInterest || '' },
      { header: 'Amount (INR)', accessor: (req: any) => Number(req.order?.totalAmount || 0) },
      {
        header: 'Queue State',
        accessor: (req: any) => (rowPendingMetaMap.get(req.id) ? 'Marked Pending' : 'New Arrival'),
      },
      {
        header: 'Arrived At (IST)',
        accessor: (req: any) =>
          req.createdAt ? new Date(req.createdAt).toLocaleString('en-IN') : '',
      },
    ];
  }, [useExcelSheetView, sheetHeaders, flatRowIndexMap, rowPendingMetaMap]);

  const totalColSpan = useExcelSheetView ? sheetHeaders.length + 2 : 8;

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
            All new arrivals and marked-pending verification leads grouped date-wise in one unified sheet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/approval/follow-ups">
            <Button
              variant="outline"
              size="sm"
              className="border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100 font-bold"
              icon={<CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />}
            >
              Confirm Sheet
              <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </Link>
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
          <button
            onClick={() => setSuccessMsg(null)}
            className="font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* KPI StatCards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Pending Approvals"
          value={isLoading ? (data?.queue?.totalPendingApproval ?? 0) : pendingApprovalRowsCount}
          subtitle={`${newArrivalsCount} new arrival${newArrivalsCount === 1 ? '' : 's'} • ${markedPendingCount} marked pending`}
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

      {/* Unified Search + Date Filter Strip */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-emerald-700 absolute left-3.5 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={sheetSearch}
              onChange={(e) => setSheetSearch(e.target.value)}
              placeholder="Search by customer name, mobile number, order ID, lead code, agent, product, city, or any Excel column..."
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
              Showing {orderedRows.length} of {pendingApprovalRowsCount}
            </span>
          </div>
        </div>

        {/* Date Filter Pills + Exact Calendar Picker */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 mr-1">
              <Calendar className="h-3.5 w-3.5 text-emerald-700" />
              Date View:
            </span>
            {DATE_PRESET_OPTIONS.map((opt) => {
              const active = datePreset === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setDatePreset(opt.key);
                    if (opt.key !== 'CUSTOM') setCustomDate('');
                  }}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer border ${
                    active
                      ? 'bg-emerald-800 text-white border-emerald-900 shadow-2xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            <div className="inline-flex items-center gap-1 ml-1">
              <input
                type="date"
                value={customDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomDate(val);
                  setDatePreset(val ? 'CUSTOM' : 'ALL');
                }}
                aria-label="Filter by exact date"
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition focus:outline-none focus:ring-2 focus:ring-emerald-700 ${
                  datePreset === 'CUSTOM' && customDate
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              />
              {datePreset === 'CUSTOM' && customDate && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomDate('');
                    setDatePreset('ALL');
                  }}
                  className="rounded-md p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  title="Clear custom date"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <span className="text-[11px] font-semibold text-slate-500">
            {dateGroups.length} date group{dateGroups.length === 1 ? '' : 's'} (IST)
          </span>
        </div>
      </div>

      {/* Single Unified Pending Sheet Box (Date-Wise Centered Headers + Leads Directly Below) */}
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

              {/* Pending Sub-Filter Pills: All Pending | New Arrivals | Marked Pending */}
              <div className="flex flex-wrap items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setRowFilter('ALL_PENDING')}
                  className={`rounded-md px-2.5 py-1 font-bold transition cursor-pointer ${
                    rowFilter === 'ALL_PENDING'
                      ? 'bg-emerald-800 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Pending ({pendingApprovalRowsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setRowFilter('NEW_ARRIVALS')}
                  className={`rounded-md px-2.5 py-1 font-bold transition cursor-pointer ${
                    rowFilter === 'NEW_ARRIVALS'
                      ? 'bg-teal-700 text-white shadow-2xs'
                      : 'text-teal-900 hover:text-teal-950'
                  }`}
                >
                  New Arrivals ({newArrivalsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setRowFilter('MARKED_PENDING')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-bold transition cursor-pointer ${
                    rowFilter === 'MARKED_PENDING'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-amber-900 hover:text-amber-950'
                  }`}
                >
                  <Clock className="h-3 w-3" />
                  Marked Pending ({markedPendingCount})
                </button>
                {previousDataRowsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setRowFilter('PREVIOUS_DATA')}
                    className={`rounded-md px-2.5 py-1 font-bold transition cursor-pointer ${
                      rowFilter === 'PREVIOUS_DATA'
                        ? 'bg-slate-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Previous Data ({previousDataRowsCount})
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* View Mode Toggle (Excel Columns / Standard) */}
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
                data={selectedItems.length > 0 ? selectedItems : orderedRows}
                columns={exportColumns}
                fileName={
                  selectedItems.length > 0
                    ? 'Melayurveda_Pending_Sheet_Selected'
                    : 'Melayurveda_Pending_Sheet'
                }
                sheetName="Pending Sheet"
                label={selectedItems.length > 0 ? 'Export Selected' : 'Export Excel'}
              />
            </div>
          </div>

          {selectedIds.length > 0 && (
            <BulkActionBar
              selectedCount={selectedIds.length}
              totalSelectableCount={orderedRows.length}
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
                    sheetHeaders.map((header, idx) => (
                      <th key={`${header}-${idx}`} className="px-3 py-3 whitespace-nowrap">
                        {header}
                      </th>
                    ))
                  ) : (
                    <>
                      <th className="px-3 py-3 whitespace-nowrap">Order &amp; Lead</th>
                      <th className="px-3 py-3 whitespace-nowrap">Customer Name</th>
                      <th className="px-3 py-3 whitespace-nowrap">Booking Agent</th>
                      <th className="px-3 py-3 whitespace-nowrap">Formulations &amp; Concern</th>
                      <th className="px-3 py-3 whitespace-nowrap">Amount</th>
                      <th className="px-3 py-3 whitespace-nowrap">Arrived (IST)</th>
                    </>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 text-slate-700">
                {isLoading ? (
                  <tr>
                    <td colSpan={totalColSpan} className="p-0">
                      <div className="sticky left-0 w-[min(calc(100vw-3rem),100%)] lg:w-[min(calc(100vw-22rem),100%)] py-10 px-4 text-center text-slate-400">
                        Loading pending sheet...
                      </div>
                    </td>
                  </tr>
                ) : dateGroups.length === 0 ? (
                  <tr>
                    <td colSpan={totalColSpan} className="p-0">
                      <div className="sticky left-0 w-[min(calc(100vw-3rem),100%)] lg:w-[min(calc(100vw-22rem),100%)] py-10 px-4 text-center text-slate-400">
                        {sheetSearch || datePreset !== 'ALL' || rowFilter !== 'ALL_PENDING'
                          ? 'No matching pending rows found for the selected filter/date.'
                          : 'Zero pending rows! New Sales deals and marked-pending callbacks will appear here grouped by date.'}
                      </div>
                    </td>
                  </tr>
                ) : (
                  dateGroups.map((group) => (
                    <React.Fragment key={group.dateKey}>
                      {/* Centered Date Divider Row inside the single unified box */}
                      <tr
                        className={`border-y ${
                          group.isToday
                            ? 'border-emerald-200 bg-gradient-to-r from-emerald-50/90 via-teal-50/90 to-emerald-50/90'
                            : group.isYesterday
                            ? 'border-amber-200/80 bg-gradient-to-r from-amber-50/70 via-orange-50/60 to-amber-50/70'
                            : 'border-slate-200 bg-slate-50/90'
                        }`}
                      >
                        <td colSpan={totalColSpan} className="p-0">
                          <div className="sticky left-0 z-10 w-[min(calc(100vw-3rem),100%)] lg:w-[min(calc(100vw-22rem),100%)] flex items-center justify-center py-2.5 px-4">
                            <div
                              className={`inline-flex items-center gap-2 rounded-full px-4 py-1 text-xs font-extrabold shadow-2xs border ${
                                group.isToday
                                  ? 'bg-emerald-800 text-white border-emerald-900'
                                  : group.isYesterday
                                  ? 'bg-amber-100 text-amber-950 border-amber-300'
                                  : 'bg-white text-slate-800 border-slate-300'
                              }`}
                            >
                              <Calendar
                                className={`h-3.5 w-3.5 ${
                                  group.isToday
                                    ? 'text-emerald-200'
                                    : group.isYesterday
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }`}
                              />
                              <span>{group.label}</span>
                              <span className={group.isToday ? 'text-emerald-300' : 'text-slate-300'}>
                                &bull;
                              </span>
                              <span className="font-mono">
                                {group.rows.length} Pending Lead{group.rows.length === 1 ? '' : 's'}
                              </span>
                              {group.totalAmount > 0 && (
                                <>
                                  <span
                                    className={
                                      group.isToday ? 'text-emerald-300' : 'text-slate-300'
                                    }
                                  >
                                    &bull;
                                  </span>
                                  <span className="font-mono">
                                    ₹{Math.round(group.totalAmount).toLocaleString('en-IN')}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>

                      {/* Rows belonging to this date group directly below the centered date header */}
                      {group.rows.map((req: any) => {
                        const rowIdx = flatRowIndexMap.get(req.id) ?? 0;
                        const isChecked = selectedIds.includes(req.id);
                        const actionState =
                          rowActionStates.get(req.id) || evaluatePendingSheetRowAction(req);
                        const pendingMeta = rowPendingMetaMap.get(req.id);
                        const resubmission = parseResubmissionBanner(
                          req.officerNotes || req.order?.notes,
                        );
                        const customerDisplay =
                          req.order?.customer?.fullName || req.lead?.customerName || 'Customer';

                        return (
                          <tr
                            key={req.id}
                            className={`transition ${
                              isChecked
                                ? 'bg-emerald-50/60'
                                : pendingMeta
                                ? 'bg-amber-50/25 hover:bg-amber-50/50'
                                : !actionState.canApproveOrCancel
                                ? 'bg-slate-50/40 hover:bg-slate-50/80'
                                : 'hover:bg-slate-50/70'
                            }`}
                          >
                            {/* Checkbox (Sticky Far Left) */}
                            <td
                              className={`px-3 py-2.5 text-center sticky left-0 z-10 ${
                                isChecked
                                  ? 'bg-emerald-50'
                                  : pendingMeta
                                  ? 'bg-amber-50/40'
                                  : 'bg-white'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleOne(req.id)}
                                className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                              />
                            </td>

                            {/* ACTION Column FIRST (Sticky Next to Checkbox) */}
                            <td
                              className={`px-3 py-2.5 sticky left-10 z-10 border-r border-slate-200 whitespace-nowrap ${
                                isChecked
                                  ? 'bg-emerald-50'
                                  : pendingMeta
                                  ? 'bg-amber-50/40'
                                  : 'bg-white'
                              }`}
                            >
                              {actionState.canApproveOrCancel ? (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5">
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      onClick={() => setApprovingItem(req)}
                                      className="bg-emerald-700 hover:bg-emerald-800 text-white font-medium text-xs px-2 py-1 h-7"
                                      icon={<CheckCircle2 className="h-3 w-3" />}
                                      title="Open Order Box to review/edit details, mark Pending, or approve for Billing"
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
                                    {(req.order?.createdById || req.lead?.assignedToId) && (
                                      <Link
                                        href={`/approval/messages?with=${req.order?.createdById || req.lead?.assignedToId}${
                                          req.order?.id ? `&orderId=${req.order.id}` : ''
                                        }`}
                                        className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2 py-1 h-7 text-xs font-semibold text-teal-900 hover:bg-teal-100 transition whitespace-nowrap"
                                        title="Message booking salesperson directly about this order"
                                      >
                                        <MessageSquare className="h-3 w-3 text-teal-700" />
                                        <span>Chat</span>
                                      </Link>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1">
                                    {pendingMeta && (
                                      <span
                                        className="inline-flex items-center gap-1 rounded-md bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-950"
                                        title={`${pendingMeta.reasonLabel}${pendingMeta.remarks ? ` — "${pendingMeta.remarks}"` : ''}`}
                                      >
                                        <Clock className="h-2.5 w-2.5 text-amber-700 shrink-0" />
                                        <span>
                                          Pending
                                          {pendingMeta.callbackDisplay
                                            ? ` • ${pendingMeta.callbackDisplay}`
                                            : ''}
                                        </span>
                                      </span>
                                    )}
                                    {resubmission && (
                                      <span
                                        className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900"
                                        title={`Re-Submitted: ${resubmission.reasonLabel}${resubmission.remarks ? ` — "${resubmission.remarks}"` : ''}`}
                                      >
                                        <RotateCcw className="h-2.5 w-2.5 text-indigo-600 shrink-0" />
                                        <span>Re-Submitted</span>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ) : (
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

                            {/* Dynamic Excel Columns OR Standard CRM Columns */}
                            {useExcelSheetView ? (
                              sheetHeaders.map((header, colIdx) => {
                                const cellVal = resolvePendingSheetCellValue(
                                  req,
                                  header,
                                  colIdx,
                                  sheetHeaders,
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
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-mono font-bold text-slate-900">
                                    {req.order?.orderNumber || req.lead?.leadCode || req.leadId?.slice(0, 8)}
                                  </div>
                                  {req.lead?.leadCode && (
                                    <div className="font-mono text-[10px] text-slate-500">
                                      {req.lead.leadCode}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-semibold text-slate-900">{customerDisplay}</div>
                                  {req.lead?.phoneNumber && (
                                    <div className="flex items-center gap-1 text-[11px] font-mono text-emerald-700">
                                      <Phone className="h-2.5 w-2.5" />
                                      {req.lead.phoneNumber}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-800">
                                  {formatCleanPersonName(req.lead?.assignedTo || req.order?.createdBy)}
                                </td>
                                <td className="px-3 py-2.5 text-slate-700 max-w-[260px] truncate">
                                  {req.order?.items?.length > 0
                                    ? req.order.items
                                        .map((it: any) => `${it.product?.name || 'Item'} ×${it.quantity}`)
                                        .join(', ')
                                    : req.lead?.productInterest || 'Ayurvedic Product'}
                                </td>
                                <td className="px-3 py-2.5 font-mono font-bold text-emerald-800 whitespace-nowrap">
                                  <div>
                                    {req.order?.totalAmount
                                      ? `₹${Number(req.order.totalAmount).toLocaleString('en-IN')}`
                                      : '—'}
                                  </div>
                                  {req.order?.paymentMode === 'ADVANCE_PAYMENT' &&
                                    Number(req.order?.advancePayment || 0) > 0 && (
                                      <span className="inline-block mt-0.5 text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.2 rounded">
                                        Adv: ₹{Number(req.order.advancePayment).toLocaleString('en-IN')}
                                      </span>
                                    )}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                  {formatIstTime(req.createdAt || req.order?.createdAt)}
                                </td>
                              </>
                            )}
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))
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
            `Order ${order?.orderNumber || approvingItem?.lead?.leadCode || ''} verified, approved & moved to Confirm Sheet + Billing Queue!`,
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
