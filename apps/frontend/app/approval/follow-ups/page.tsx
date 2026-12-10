'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { StatCard } from '../../../components/ui/stat-card';
import { Card, CardHeader, CardTitle, CardContent } from '../../../components/ui/card';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Drawer } from '../../../components/ui/drawer';
import { ExportButton } from '../../../components/ui/export-button';
import { BulkActionBar } from '../../../components/ui/bulk-action-bar';
import { useBulkSelection } from '../../../hooks/use-bulk-selection';
import { ExcelColumnDef } from '../../../lib/export-excel';
import { resolvePendingSheetCellValue } from '../../../lib/pending-sheet-utils';
import {
  DateFilterPreset,
  DEFAULT_OFFICIAL_SHEET_HEADERS,
  filterRowsByIstDate,
  formatIstDateTime,
  formatIstTime,
  getIstDateKey,
  getTodayIstKey,
  groupRowsByIstDate,
} from '../../../lib/date-group-utils';
import {
  RefreshCw,
  Search,
  Phone,
  PhoneCall,
  Calendar,
  User,
  Boxes,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Table2,
  List,
  X,
  Package,
  ShieldCheck,
  MapPin,
  Receipt,
  Truck,
  ArrowLeft,
  AlertCircle,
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

function getApprovedRowDate(req: any): string | null {
  return req?.decidedAt || req?.updatedAt || req?.createdAt || null;
}

function getApprovedRowAmount(req: any): number {
  return Number(req?.order?.invoice?.grandTotal || req?.order?.totalAmount || 0);
}

function resolveConfirmSheetCellValue(
  req: any,
  header: string,
  colIdx: number,
  headers: string[],
  rowIdx: number,
): string {
  const val = resolvePendingSheetCellValue(req, header, colIdx, headers, rowIdx);
  const norm = header.toLowerCase().replace(/[^a-z0-9]/g, '');

  // Ensure imported Excel rows that were later approved show their live confirmed/shipment status instead of stale "PENDING"
  if (
    (norm.includes('status') || norm.includes('delivered') || norm.includes('intransit')) &&
    (!val || val === '—' || val.toUpperCase().includes('PENDING'))
  ) {
    if (req?.order?.shipment?.status) {
      return String(req.order.shipment.status).replace(/_/g, ' ');
    }
    return req?.order?.status || 'CONFIRMED';
  }

  return val;
}

const DATE_PRESET_OPTIONS: { key: DateFilterPreset; label: string }[] = [
  { key: 'ALL', label: 'All Dates' },
  { key: 'TODAY', label: 'Today' },
  { key: 'YESTERDAY', label: 'Yesterday' },
  { key: 'LAST_7_DAYS', label: 'Last 7 Days' },
];

export default function ConfirmSheetPage() {
  const [approvedRows, setApprovedRows] = useState<any[]>([]);
  const [totalApprovedCount, setTotalApprovedCount] = useState<number>(0);
  const [analytics, setAnalytics] = useState<any>(null);
  const [activeSheetHeaders, setActiveSheetHeaders] = useState<string[]>([]);
  const [activeSheetFileName, setActiveSheetFileName] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'SHEET' | 'STANDARD'>('SHEET');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Search & IST Date Filters
  const [search, setSearch] = useState('');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('ALL');
  const [customDate, setCustomDate] = useState<string>('');

  // Inspection Dossier Drawer
  const [inspectingItem, setInspectingItem] = useState<any | null>(null);

  const sheetHeaders = useMemo(
    () => (activeSheetHeaders.length > 0 ? activeSheetHeaders : DEFAULT_OFFICIAL_SHEET_HEADERS),
    [activeSheetHeaders],
  );

  const fetchConfirmSheet = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [queueRes, analyticsRes] = await Promise.all([
        apiClient.get('/approvals/queue?filter=APPROVED&limit=300'),
        apiClient.get('/analytics/dashboard/approval').catch(() => ({ data: null })),
      ]);

      const rows = Array.isArray(queueRes.data?.data)
        ? queueRes.data.data
        : Array.isArray(queueRes.data)
        ? queueRes.data
        : [];
      const meta = queueRes.data?.meta || {};

      setApprovedRows(rows);
      setTotalApprovedCount(typeof meta.total === 'number' ? meta.total : rows.length);
      setActiveSheetHeaders(Array.isArray(meta.activeSheetHeaders) ? meta.activeSheetHeaders : []);
      setActiveSheetFileName(meta.activeSheetFileName || null);
      if (analyticsRes?.data) {
        setAnalytics(analyticsRes.data);
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchConfirmSheet();
  }, []);

  // KPI metrics calculated cleanly in IST directly from the approved dataset
  const { approvedTodayCount, todayApprovedValue, totalApprovedValue } = useMemo(() => {
    const todayKey = getTodayIstKey();
    let todayCount = 0;
    let todayVal = 0;
    let allVal = 0;

    for (const row of approvedRows) {
      const amount = getApprovedRowAmount(row);
      allVal += amount;
      if (getIstDateKey(getApprovedRowDate(row)) === todayKey) {
        todayCount += 1;
        todayVal += amount;
      }
    }

    return {
      approvedTodayCount: todayCount,
      todayApprovedValue: todayVal,
      totalApprovedValue: allVal,
    };
  }, [approvedRows]);

  const filteredRows = useMemo(() => {
    // 1. IST Date Filter
    const dateFiltered = filterRowsByIstDate(
      approvedRows,
      getApprovedRowDate,
      datePreset,
      customDate,
    );

    // 2. Unified Search across CRM fields + all Excel columns
    if (!search.trim()) return dateFiltered;
    const q = search.trim().toLowerCase();
    return dateFiltered.filter((req: any, idx: number) => {
      const agentName = formatCleanPersonName(
        req.lead?.assignedTo || req.order?.createdBy,
      ).toLowerCase();
      const officerName = formatCleanPersonName(req.officer).toLowerCase();
      if (
        (req.lead?.leadCode || '').toLowerCase().includes(q) ||
        (req.order?.orderNumber || '').toLowerCase().includes(q) ||
        (req.order?.invoice?.invoiceNumber || '').toLowerCase().includes(q) ||
        (req.lead?.customerName || '').toLowerCase().includes(q) ||
        (req.order?.customer?.fullName || '').toLowerCase().includes(q) ||
        (req.lead?.phoneNumber || '').toLowerCase().includes(q) ||
        (req.lead?.city || '').toLowerCase().includes(q) ||
        (req.lead?.state || '').toLowerCase().includes(q) ||
        (req.lead?.productInterest || '').toLowerCase().includes(q) ||
        agentName.includes(q) ||
        officerName.includes(q)
      ) {
        return true;
      }
      if (viewMode === 'SHEET') {
        return sheetHeaders.some((header, colIdx) =>
          resolveConfirmSheetCellValue(req, header, colIdx, sheetHeaders, idx)
            .toLowerCase()
            .includes(q),
        );
      }
      return false;
    });
  }, [approvedRows, datePreset, customDate, search, viewMode, sheetHeaders]);

  // Date-wise grouped sections (newest IST approval date first — Today centered at top!)
  const dateGroups = useMemo(
    () => groupRowsByIstDate(filteredRows, getApprovedRowDate, getApprovedRowAmount),
    [filteredRows],
  );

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

  const exportColumns: ExcelColumnDef[] = useMemo(() => {
    if (viewMode === 'SHEET') {
      return [
        {
          header: 'Approval Status',
          accessor: () => 'APPROVED',
        },
        {
          header: 'Approved At (IST)',
          accessor: (req: any) => formatIstDateTime(getApprovedRowDate(req)),
        },
        ...sheetHeaders.map((header, colIdx) => ({
          header,
          accessor: (req: any) => {
            const rowIdx = flatRowIndexMap.get(req.id) ?? 0;
            const val = resolveConfirmSheetCellValue(req, header, colIdx, sheetHeaders, rowIdx);
            return val === '—' ? '' : val;
          },
        })),
      ];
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
      {
        header: 'Prescribed Formulations',
        accessor: (req: any) =>
          (req.order?.items || [])
            .map((it: any) => `${it.product?.name || 'Item'} ×${it.quantity}`)
            .join(', ') || req.lead?.productInterest || '',
      },
      { header: 'Amount (INR)', accessor: (req: any) => getApprovedRowAmount(req) },
      { header: 'Invoice No.', accessor: (req: any) => req.order?.invoice?.invoiceNumber || '' },
      { header: 'Approved By', accessor: (req: any) => formatCleanPersonName(req.officer) },
      {
        header: 'Approved At (IST)',
        accessor: (req: any) => formatIstDateTime(getApprovedRowDate(req)),
      },
    ];
  }, [viewMode, sheetHeaders, flatRowIndexMap]);

  const useExcelSheetView = viewMode === 'SHEET';
  const totalColSpan = useExcelSheetView ? sheetHeaders.length + 2 : 8;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-emerald-800 uppercase tracking-widest">
              MEL-APR-002
            </span>
            <Badge variant="role">Panel 03: Confirmation Team</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Confirm Sheet
          </h2>
          <p className="text-xs text-slate-500">
            Approved &amp; confirmed leads only — organized date-wise in one unified sheet and released to Billing &amp; Dispatch.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/approval">
            <Button
              variant="outline"
              size="sm"
              className="border-amber-300 bg-amber-50/70 text-amber-950 hover:bg-amber-100 font-bold"
              icon={<ArrowLeft className="h-3.5 w-3.5 text-amber-700" />}
            >
              Pending Sheet
            </Button>
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchConfirmSheet}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI StatCards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Approved Today"
          value={isLoading ? (analytics?.todayActivity?.approvedToday ?? 0) : approvedTodayCount}
          subtitle={`₹${Math.round(todayApprovedValue).toLocaleString('en-IN')} confirmed today`}
          icon={CheckCircle2}
          colorTheme="emerald"
        />
        <StatCard
          title="Total Confirmed Leads"
          value={Math.max(approvedRows.length, totalApprovedCount)}
          subtitle="Verified & approved deals only"
          icon={ShieldCheck}
          colorTheme="forest"
        />
        <StatCard
          title="Confirmed Order Value"
          value={`₹${Math.round(totalApprovedValue).toLocaleString('en-IN')}`}
          subtitle="Total approved formulation volume"
          icon={Package}
          colorTheme="gold"
        />
      </div>

      {/* Unified Search + Date Filter Strip (Matching Pending Sheet) */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-emerald-700 absolute left-3.5 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search approved leads by customer name, mobile, order ID, lead code, invoice no., agent, city, or any Excel column..."
              className="w-full pl-10 pr-9 py-2 text-xs font-medium rounded-xl border border-slate-300 bg-slate-50/60 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:border-emerald-700 transition"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0 text-xs">
            <span className="font-mono font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl whitespace-nowrap">
              Showing {orderedRows.length} of {approvedRows.length}
            </span>
          </div>
        </div>

        {/* Date Filter Pills + Exact Calendar Picker */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 mr-1">
              <Calendar className="h-3.5 w-3.5 text-emerald-700" />
              Approval Date:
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
                aria-label="Filter approved orders by exact date"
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

      {/* Single Unified Confirm Sheet Box (Date-Wise Centered Headers + Approved Leads Directly Below) */}
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Confirm Sheet</CardTitle>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                <CheckCircle2 className="h-3 w-3 text-emerald-700" />
                Approved Only
              </span>
              {activeSheetFileName && activeSheetHeaders.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.5 text-[11px] font-bold text-teal-900">
                  <FileSpreadsheet className="h-3 w-3 text-teal-700" />
                  <span>{activeSheetFileName}</span>
                  <span className="text-teal-600">&bull; {activeSheetHeaders.length} cols</span>
                </span>
              )}
              <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-mono font-bold text-slate-700">
                {orderedRows.length} row{orderedRows.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* View Mode Toggle (Matching Pending Sheet) */}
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

              <ExportButton
                data={selectedItems.length > 0 ? selectedItems : orderedRows}
                columns={exportColumns}
                fileName={
                  selectedItems.length > 0
                    ? 'Melayurveda_Confirm_Sheet_Selected'
                    : 'Melayurveda_Confirm_Sheet'
                }
                sheetName="Confirm Sheet"
                label={selectedItems.length > 0 ? 'Export Selected' : 'Export Excel'}
              />
            </div>
          </div>

          {selectedIds.length > 0 && (
            <BulkActionBar
              selectedCount={selectedIds.length}
              totalSelectableCount={orderedRows.length}
              onSelectAll={selectAll}
              itemLabel="approved lead"
              onClear={clearSelection}
              exportConfig={{
                data: selectedItems,
                columns: exportColumns,
                fileName: 'Melayurveda_Confirm_Sheet_Selected',
                sheetName: 'Confirm Sheet',
              }}
            />
          )}
        </CardHeader>

        <CardContent>
          <div className="overflow-x-auto rounded-xl border border-slate-200/80">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-3 w-10 text-center sticky left-0 z-20 bg-slate-50">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = isIndeterminate;
                      }}
                      onChange={toggleAll}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                      aria-label="Select all approved rows"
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
                      <th className="px-3 py-3 whitespace-nowrap">Customer Details</th>
                      <th className="px-3 py-3 whitespace-nowrap">Booking Agent</th>
                      <th className="px-3 py-3 whitespace-nowrap">Prescribed Formulations</th>
                      <th className="px-3 py-3 whitespace-nowrap">Amount</th>
                      <th className="px-3 py-3 whitespace-nowrap">Approved By &amp; Time</th>
                    </>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 text-slate-700">
                {isLoading ? (
                  <tr>
                    <td colSpan={totalColSpan} className="p-0">
                      <div className="sticky left-0 w-[min(calc(100vw-3rem),100%)] lg:w-[min(calc(100vw-22rem),100%)] py-10 px-4 text-center text-slate-400">
                        Loading confirmed orders...
                      </div>
                    </td>
                  </tr>
                ) : dateGroups.length === 0 ? (
                  <tr>
                    <td colSpan={totalColSpan} className="p-0">
                      <div className="sticky left-0 w-[min(calc(100vw-3rem),100%)] lg:w-[min(calc(100vw-22rem),100%)] py-10 px-4 text-center text-slate-400">
                        {search || datePreset !== 'ALL'
                          ? 'No approved leads match the selected search or date filter.'
                          : 'No approved leads yet. Approve leads from Pending Sheet and they will appear here grouped by date.'}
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
                            ? 'border-teal-200/80 bg-gradient-to-r from-teal-50/70 via-emerald-50/50 to-teal-50/70'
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
                                  ? 'bg-teal-100 text-teal-950 border-teal-300'
                                  : 'bg-white text-slate-800 border-slate-300'
                              }`}
                            >
                              <Calendar
                                className={`h-3.5 w-3.5 ${
                                  group.isToday
                                    ? 'text-emerald-200'
                                    : group.isYesterday
                                    ? 'text-teal-700'
                                    : 'text-emerald-700'
                                }`}
                              />
                              <span>{group.label}</span>
                              <span className={group.isToday ? 'text-emerald-300' : 'text-slate-300'}>
                                &bull;
                              </span>
                              <span className="font-mono">
                                {group.rows.length} Approved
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

                      {/* Approved Leads belonging to this date group directly below the centered date header */}
                      {group.rows.map((req: any) => {
                        const rowIdx = flatRowIndexMap.get(req.id) ?? 0;
                        const isChecked = selectedIds.includes(req.id);
                        const customerDisplay =
                          req.order?.customer?.fullName || req.lead?.customerName || 'Customer';
                        const phone =
                          req.order?.customer?.phoneNumber || req.lead?.phoneNumber || '';
                        const approvedTime = formatIstTime(getApprovedRowDate(req));
                        const shipmentStatus = req.order?.shipment?.status;
                        const invoiceNumber = req.order?.invoice?.invoiceNumber;

                        return (
                          <tr
                            key={req.id}
                            className={`transition ${
                              isChecked ? 'bg-emerald-50/70' : 'hover:bg-emerald-50/30'
                            }`}
                          >
                            {/* Sticky Checkbox */}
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

                            {/* Sticky ACTION Column */}
                            <td
                              className={`px-3 py-2.5 sticky left-10 z-10 border-r border-slate-200 whitespace-nowrap ${
                                isChecked ? 'bg-emerald-50' : 'bg-white'
                              }`}
                            >
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="inline-flex items-center gap-1 rounded-md bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[11px] font-extrabold text-emerald-900"
                                    title={`Approved at ${formatIstDateTime(getApprovedRowDate(req))}`}
                                  >
                                    <CheckCircle2 className="h-3 w-3 text-emerald-700" />
                                    Approved
                                  </span>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setInspectingItem(req)}
                                    icon={<Eye className="h-3 w-3 text-slate-600" />}
                                    className="text-xs px-2 py-1 h-7 border-slate-300 text-slate-700 hover:bg-slate-50 font-medium"
                                    title="View confirmed order & prescription dossier"
                                  >
                                    Dossier
                                  </Button>
                                  {phone && (
                                    <a
                                      href={`tel:${phone}`}
                                      className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition"
                                      title={`Call ${customerDisplay}`}
                                    >
                                      <PhoneCall className="h-3.5 w-3.5" />
                                    </a>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                                  <span className="font-mono">{approvedTime}</span>
                                  {shipmentStatus ? (
                                    <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0.2 text-blue-800 uppercase">
                                      {String(shipmentStatus).replace(/_/g, ' ')}
                                    </span>
                                  ) : invoiceNumber ? (
                                    <span className="rounded bg-teal-50 border border-teal-200 px-1.5 py-0.2 text-teal-800 font-mono">
                                      {invoiceNumber}
                                    </span>
                                  ) : (
                                    <span className="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.2 text-slate-600">
                                      Billing Queue
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Dynamic Excel Columns OR Standard View */}
                            {useExcelSheetView ? (
                              sheetHeaders.map((header, colIdx) => {
                                const cellVal = resolveConfirmSheetCellValue(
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
                                    {req.order?.orderNumber || req.lead?.leadCode || req.id.slice(0, 8)}
                                  </div>
                                  {req.lead?.leadCode && (
                                    <div className="font-mono text-[10px] text-slate-500">
                                      {req.lead.leadCode}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-semibold text-slate-900">{customerDisplay}</div>
                                  {phone && (
                                    <div className="flex items-center gap-1 text-[11px] font-mono text-emerald-700">
                                      <Phone className="h-2.5 w-2.5" />
                                      {phone}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-semibold text-slate-800">
                                    {formatCleanPersonName(req.lead?.assignedTo || req.order?.createdBy)}
                                  </div>
                                  {(req.lead?.assignedTo?.employeeCode ||
                                    req.order?.createdBy?.employeeCode) && (
                                    <div className="font-mono text-[10px] text-slate-500">
                                      {req.lead?.assignedTo?.employeeCode ||
                                        req.order?.createdBy?.employeeCode}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-slate-700 max-w-[260px] truncate">
                                  {req.order?.items?.length > 0
                                    ? req.order.items
                                        .map((it: any) => `${it.product?.name || 'Item'} ×${it.quantity}`)
                                        .join(', ')
                                    : req.lead?.productInterest || 'Ayurvedic Course'}
                                </td>
                                <td className="px-3 py-2.5 font-mono font-bold text-emerald-800 whitespace-nowrap">
                                  ₹{Math.round(getApprovedRowAmount(req)).toLocaleString('en-IN')}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-semibold text-slate-800">
                                    {formatCleanPersonName(req.officer)}
                                  </div>
                                  <div className="font-mono text-[10px] text-slate-500">
                                    {formatIstDateTime(getApprovedRowDate(req))}
                                  </div>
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

      {/* Confirmed Order Dossier Drawer */}
      <Drawer
        isOpen={Boolean(inspectingItem)}
        onClose={() => setInspectingItem(null)}
        title={`Confirmed Order Dossier — ${
          inspectingItem?.order?.orderNumber || inspectingItem?.lead?.leadCode || ''
        }`}
        width="xl"
      >
        {inspectingItem && (
          <div className="space-y-5 text-xs">
            {/* Green Approval Status Card */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-800 text-white px-3 py-1 text-[11px] font-extrabold">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  CLINICALLY APPROVED &amp; CONFIRMED
                </span>
                <span className="font-mono font-bold text-emerald-900">
                  {formatIstDateTime(getApprovedRowDate(inspectingItem))}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <div className="text-[10px] font-bold uppercase text-emerald-700">
                    Approved By Officer
                  </div>
                  <div className="font-bold text-slate-900">
                    {formatCleanPersonName(inspectingItem.officer)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-emerald-700">
                    Booking Sales Consultant
                  </div>
                  <div className="font-bold text-slate-900">
                    {formatCleanPersonName(
                      inspectingItem.lead?.assignedTo || inspectingItem.order?.createdBy,
                    )}
                  </div>
                </div>
              </div>

              {(inspectingItem.order?.invoice?.invoiceNumber ||
                inspectingItem.order?.shipment?.awbNumber) && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-emerald-200/70">
                  {inspectingItem.order?.invoice?.invoiceNumber && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white border border-teal-200 px-2 py-1 font-mono text-[11px] font-bold text-teal-900">
                      <Receipt className="h-3.5 w-3.5 text-teal-700" />
                      Invoice: {inspectingItem.order.invoice.invoiceNumber}
                    </span>
                  )}
                  {inspectingItem.order?.shipment?.awbNumber && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white border border-blue-200 px-2 py-1 font-mono text-[11px] font-bold text-blue-900">
                      <Truck className="h-3.5 w-3.5 text-blue-700" />
                      AWB: {inspectingItem.order.shipment.awbNumber} (
                      {String(inspectingItem.order.shipment.status || '').replace(/_/g, ' ')})
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Patient Contact & Delivery Destination */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-emerald-700" />
                Patient &amp; Delivery Details
              </h4>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">
                    Customer Name
                  </span>
                  <div className="font-bold text-slate-900">
                    {inspectingItem.order?.customer?.fullName ||
                      inspectingItem.lead?.customerName ||
                      '—'}
                  </div>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">
                    Primary Mobile
                  </span>
                  <div className="font-mono font-bold text-emerald-800">
                    {inspectingItem.order?.customer?.phoneNumber ||
                      inspectingItem.lead?.phoneNumber ||
                      '—'}
                  </div>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">
                    Disease / Indication
                  </span>
                  <div className="font-semibold text-slate-800">
                    {inspectingItem.lead?.productInterest || '—'}
                  </div>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">
                    Payment Mode
                  </span>
                  <div className="font-semibold text-slate-800">
                    {inspectingItem.order?.paymentMode === 'ADVANCE_PAYMENT'
                      ? 'Advance Payment'
                      : inspectingItem.order?.paymentMode || 'COD'}
                    {inspectingItem.order?.paymentMode === 'ADVANCE_PAYMENT' &&
                      Number(inspectingItem.order?.advancePayment || 0) > 0 && (
                        <span className="ml-1.5 inline-block text-[10px] font-mono font-bold text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                          Adv (Info): ₹{Number(inspectingItem.order.advancePayment).toLocaleString('en-IN')}
                        </span>
                      )}
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100">
                <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <MapPin className="h-3 w-3 text-slate-400" />
                  Shipping Address
                </span>
                <div className="mt-0.5 font-medium text-slate-800">
                  {[
                    inspectingItem.order?.customer?.address || inspectingItem.lead?.address,
                    inspectingItem.order?.customer?.city || inspectingItem.lead?.city,
                    inspectingItem.order?.customer?.state || inspectingItem.lead?.state,
                    inspectingItem.order?.customer?.pincode,
                  ]
                    .filter(Boolean)
                    .join(', ') || '—'}
                </div>
              </div>
            </div>

            {/* Prescribed Formulations & Pricing */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Boxes className="h-3.5 w-3.5 text-emerald-700" />
                  Prescribed Ayurvedic Formulations
                </h4>
                <span className="font-mono text-sm font-black text-emerald-800">
                  ₹{Math.round(getApprovedRowAmount(inspectingItem)).toLocaleString('en-IN')}
                </span>
              </div>
              {inspectingItem.order?.items?.length > 0 ? (
                <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg overflow-hidden">
                  {inspectingItem.order.items.map((item: any) => (
                    <div
                      key={item.id || item.productId}
                      className="flex items-center justify-between px-3 py-2 bg-slate-50/50"
                    >
                      <div>
                        <div className="font-bold text-slate-900">
                          {item.product?.name || 'Ayurvedic Formulation'}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          Qty: {item.quantity} &times; ₹
                          {Number(item.unitPrice || 0).toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div className="font-mono font-bold text-slate-900">
                        ₹
                        {Number(
                          item.lineTotal || Number(item.unitPrice || 0) * Number(item.quantity || 1),
                        ).toLocaleString('en-IN')}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-slate-500 italic">No itemized line items attached.</div>
              )}
            </div>

            {inspectingItem.officerNotes && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="text-[10px] font-bold uppercase text-slate-500 mb-1">
                  Confirmation Notes
                </div>
                <p className="text-slate-800 whitespace-pre-wrap">{inspectingItem.officerNotes}</p>
              </div>
            )}

            {/* Quick Action Footer */}
            {(inspectingItem.order?.customer?.phoneNumber || inspectingItem.lead?.phoneNumber) && (
              <div className="pt-2 flex justify-end">
                <a
                  href={`tel:${
                    inspectingItem.order?.customer?.phoneNumber || inspectingItem.lead?.phoneNumber
                  }`}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white px-4 py-2 font-bold transition shadow-sm"
                >
                  <PhoneCall className="h-4 w-4" />
                  Call Customer
                </a>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
