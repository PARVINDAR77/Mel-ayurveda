'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { DataTable, Column } from '../../../components/ui/data-table';
import { StatCard } from '../../../components/ui/stat-card';
import { Card, CardHeader, CardTitle, CardContent } from '../../../components/ui/card';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Drawer } from '../../../components/ui/drawer';
import { ExportButton } from '../../../components/ui/export-button';
import { BulkActionBar } from '../../../components/ui/bulk-action-bar';
import { useBulkSelection } from '../../../hooks/use-bulk-selection';
import { ExcelColumnDef } from '../../../lib/export-excel';
import { CreateOrderModal } from '../../../components/sales/create-order-modal';
import { ApprovalPendingModal } from '../../../components/approval/approval-pending-modal';
import { resolvePendingSheetCellValue } from '../../../lib/pending-sheet-utils';
import { parseResubmissionBanner } from '../../../lib/resubmission-reasons';
import {
  RotateCcw,
  RefreshCw,
  Search,
  Filter,
  Phone,
  PhoneCall,
  Calendar,
  Clock,
  User,
  Boxes,
  AlertTriangle,
  CheckCircle2,
  CalendarClock,
  Eye,
  FileSpreadsheet,
  Table2,
  List,
  X,
} from 'lucide-react';

const DEFAULT_CONFIRM_SHEET_HEADERS = [
  'Source Of Lead',
  'PAYMENT MODE',
  'DELIVERED / INTRANSIT/RTO/SHIPPED',
  'ORDER ID',
  'DATE',
  'Agent',
  "CUSTOMER'S NAME",
  'MOBILE',
  'AL. MOBILE',
  'ADDRESS',
  'PIN CODE',
  'CITY',
  'STATE',
  'DISEASE',
  'AMOUNT',
  'PRODUCT - 1',
  'QUANITY',
  'PRODUCT - 2',
  'QUANITY',
  'PRODUCT - 3',
  'QUANITY',
  'PRODUCT - 4',
  'QUANITY',
  'PRODUCT - 5',
  'QUANITY',
  'PRODUCT - 6',
  'QUANITY',
];

function formatCleanPersonName(person: any): string {
  if (!person) return 'Unassigned';
  const first = (person.firstName || '').trim();
  const last = (person.lastName || '').trim();
  if (first && last && first.toLowerCase().endsWith(last.toLowerCase())) {
    return first;
  }
  return [first, last].filter(Boolean).join(' ').trim() || person.employeeCode || 'Unassigned';
}

export default function ConfirmSheetPage() {
  const [cancellations, setCancellations] = useState<any[]>([]);
  const [activeSheetHeaders, setActiveSheetHeaders] = useState<string[]>([]);
  const [activeSheetFileName, setActiveSheetFileName] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'SHEET' | 'STANDARD'>('SHEET');

  const [metrics, setMetrics] = useState<any>({
    totalCancelled: 0,
    pendingCallbacks: 0,
    completedCallbacks: 0,
  });

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Search & Filter
  const [search, setSearch] = useState('');
  const [reasonFilter, setReasonFilter] = useState('ALL');

  // Inspection Drawer, Pending Callback & Re-Approve Order Modal
  const [inspectingItem, setInspectingItem] = useState<any | null>(null);
  const [pendingItem, setPendingItem] = useState<any | null>(null);
  const [approvingItem, setApprovingItem] = useState<any | null>(null);

  const sheetHeaders = useMemo(
    () => (activeSheetHeaders.length > 0 ? activeSheetHeaders : DEFAULT_CONFIRM_SHEET_HEADERS),
    [activeSheetHeaders],
  );

  const fetchMetrics = async () => {
    try {
      const res = await apiClient.get('/approvals/cancellations-metrics');
      if (res.data) setMetrics(res.data);
    } catch {
      // Quiet
    }
  };

  const fetchCancellations = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (reasonFilter !== 'ALL') params.append('reason', reasonFilter);
      if (search.trim()) params.append('search', search.trim());
      params.append('limit', '150');

      const res = await apiClient.get(`/approvals/cancellations-queue?${params.toString()}`);
      setCancellations(res.data?.data || res.data || []);
      const meta = res.data?.meta || {};
      setActiveSheetHeaders(Array.isArray(meta.activeSheetHeaders) ? meta.activeSheetHeaders : []);
      setActiveSheetFileName(meta.activeSheetFileName || null);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  const refreshAll = () => {
    fetchMetrics();
    fetchCancellations();
  };

  useEffect(() => {
    refreshAll();
  }, [reasonFilter]);

  const filteredCancellations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cancellations;
    return cancellations.filter((row, idx) => {
      const lead = row.lead || {};
      const order = row.order || {};
      const sp = row.followUp?.assignedTo || lead.assignedTo || order.createdBy;
      const haystack = [
        lead.leadCode,
        lead.customerName,
        lead.phoneNumber,
        lead.city,
        lead.state,
        order.orderNumber,
        row.cancellationReason,
        row.cancellationNotes,
        row.officerNotes,
        sp ? `${sp.firstName || ''} ${sp.lastName || ''}` : '',
        sp?.employeeCode,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (haystack.includes(q)) return true;

      if (viewMode === 'SHEET') {
        return sheetHeaders.some((header, colIdx) =>
          resolvePendingSheetCellValue(row, header, colIdx, sheetHeaders, idx)
            .toLowerCase()
            .includes(q),
        );
      }
      return false;
    });
  }, [cancellations, search, viewMode, sheetHeaders]);

  const {
    selectedIds,
    selectedItems,
    isAllSelected,
    isIndeterminate,
    toggleOne,
    toggleAll,
    selectAll,
    clearSelection,
  } = useBulkSelection(filteredCancellations);

  const isRowAlreadyApproved = (row: any): boolean => {
    const leadSt = row.lead?.status;
    const ordSt = row.order?.status;
    return (
      (leadSt === 'APPROVED' || leadSt === 'CONVERTED') &&
      ordSt !== 'CANCELLED' &&
      ordSt !== 'DRAFT'
    );
  };

  const renderReasonBadge = (reason: string) => {
    switch (reason) {
      case 'PRICE_TOO_HIGH':
        return <Badge variant="warning">Price Too High</Badge>;
      case 'FAMILY_OBJECTED':
        return <Badge variant="danger">Family Objected</Badge>;
      case 'NOT_READY_NOW':
        return <Badge variant="gold">Not Ready Now</Badge>;
      case 'HESITANT_ON_RESULTS':
        return <Badge variant="info">Hesitant on Efficacy</Badge>;
      case 'FINANCIAL_CONSTRAINT':
        return <Badge variant="danger">Financial Issue</Badge>;
      case 'DELIVERY_TIME_CONCERN':
        return <Badge variant="warning">Delivery Concerns</Badge>;
      case 'DENIES_PLACING_ORDER':
        return <Badge variant="danger">Denies Order</Badge>;
      case 'PURCHASED_COMPETITOR':
        return <Badge variant="slate">Bought Alternate</Badge>;
      default:
        return <Badge variant="default">{reason?.replace(/_/g, ' ') || 'Cancelled'}</Badge>;
    }
  };

  const exportColumns: ExcelColumnDef[] = useMemo(() => {
    if (viewMode === 'SHEET') {
      return [
        { header: 'Cancellation Reason', accessor: (r: any) => (r.cancellationReason || '').replace(/_/g, ' ') },
        { header: 'Feedback / Notes', accessor: (r: any) => r.cancellationNotes || r.officerNotes || '' },
        { header: 'Callback Status', accessor: (r: any) => r.followUp?.status || (isRowAlreadyApproved(r) ? 'APPROVED' : 'SCHEDULED') },
        ...sheetHeaders.map((header, colIdx) => ({
          header,
          accessor: (req: any) => {
            const rowIdx = filteredCancellations.indexOf(req);
            const val = resolvePendingSheetCellValue(
              req,
              header,
              colIdx,
              sheetHeaders,
              rowIdx >= 0 ? rowIdx : 0,
            );
            return val === '—' ? '' : val;
          },
        })),
      ];
    }
    return [
      { header: 'Lead Code', accessor: (r: any) => r.lead?.leadCode || '' },
      { header: 'Patient Name', accessor: (r: any) => r.lead?.customerName || '' },
      { header: 'Phone', accessor: (r: any) => r.lead?.phoneNumber || '' },
      { header: 'City', accessor: (r: any) => r.lead?.city || '' },
      {
        header: 'Booking Salesperson',
        accessor: (r: any) => formatCleanPersonName(r.followUp?.assignedTo || r.lead?.assignedTo || r.order?.createdBy),
      },
      { header: 'Reason', accessor: (r: any) => r.cancellationReason || '' },
      { header: 'Notes', accessor: (r: any) => r.cancellationNotes || r.officerNotes || '' },
      { header: 'Decided Date', accessor: (r: any) => (r.decidedAt ? new Date(r.decidedAt).toLocaleDateString('en-IN') : '') },
    ];
  }, [viewMode, sheetHeaders, filteredCancellations]);

  const standardColumns: Column<any>[] = [
    {
      key: 'lead',
      header: 'Lead & Submitted',
      render: (row) => {
        const lead = row.lead;
        const resubInfo = parseResubmissionBanner(row.openApprovalRequest?.officerNotes);
        return (
          <div className="space-y-1">
            <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 text-xs inline-block">
              {lead?.leadCode || row.leadId?.slice(0, 8)}
            </span>
            {resubInfo && (
              <span className="flex items-center gap-1 font-bold text-[9px] uppercase tracking-wider text-indigo-900 bg-indigo-100 border border-indigo-300 px-1.5 py-0.5 rounded-md w-fit">
                <RotateCcw className="w-2.5 h-2.5 text-indigo-700" />
                Re-Submitted
              </span>
            )}
            <span className="text-[11px] text-slate-400 flex items-center gap-1 font-mono">
              <Calendar className="w-3 h-3 text-slate-400" />
              {row.decidedAt ? new Date(row.decidedAt).toLocaleDateString('en-IN') : 'N/A'}
            </span>
          </div>
        );
      },
    },
    {
      key: 'patient',
      header: 'Patient Details',
      render: (row) => {
        const lead = row.lead;
        return (
          <div className="space-y-0.5">
            <span className="font-semibold text-slate-900 block text-xs">
              {lead?.customerName || 'Patient'}
            </span>
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-mono">
              <a
                href={`tel:${lead?.phoneNumber}`}
                className="text-emerald-700 hover:underline font-bold flex items-center gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                <Phone className="w-3 h-3 text-emerald-600" />
                {lead?.phoneNumber || 'N/A'}
              </a>
              {lead?.city && <span className="text-slate-400 text-[11px]">• {lead.city}</span>}
            </div>
          </div>
        );
      },
    },
    {
      key: 'bookingSalesperson',
      header: 'Booking Salesperson',
      render: (row) => {
        const sp = row.followUp?.assignedTo || row.lead?.assignedTo || row.order?.createdBy;
        return (
          <div className="space-y-0.5 text-xs">
            <div className="flex items-center gap-1 font-bold text-slate-800">
              <User className="w-3.5 h-3.5 text-amber-600" />
              <span>{formatCleanPersonName(sp)}</span>
            </div>
            <span className="font-mono text-[11px] text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200 inline-block">
              {sp?.employeeCode || 'MEL-SAL'}
            </span>
          </div>
        );
      },
    },
    {
      key: 'cancellationReason',
      header: 'Cancellation Reason & Feedback',
      render: (row) => {
        const resubInfo = parseResubmissionBanner(row.openApprovalRequest?.officerNotes);
        return (
          <div className="space-y-1 max-w-[280px]">
            <div>{renderReasonBadge(row.cancellationReason)}</div>
            {row.cancellationNotes && (
              <p className="text-[11px] text-slate-700 bg-amber-50/70 border border-amber-200/60 rounded p-1.5 italic line-clamp-2">
                &quot;{row.cancellationNotes}&quot;
              </p>
            )}
            {resubInfo && (
              <p className="text-[10px] font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded p-1">
                🔄 Sales: {resubInfo.reasonLabel}{resubInfo.remarks ? ` — "${resubInfo.remarks}"` : ''}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'formulations',
      header: 'Prescribed Regimen',
      render: (row) => {
        const order = row.order;
        const total = order?.grandTotal || order?.totalAmount || 0;
        return (
          <div className="space-y-1 text-xs">
            {order?.items && order.items.length > 0 ? (
              <div className="flex flex-wrap gap-1 max-w-[200px]">
                {order.items.slice(0, 2).map((it: any, idx: number) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[10px] text-slate-700 truncate"
                  >
                    <Boxes className="w-2.5 h-2.5 text-blue-500" />
                    {it.product?.name || 'Medicine'}
                  </span>
                ))}
                {order.items.length > 2 && (
                  <span className="text-[10px] text-slate-400">+{order.items.length - 2} more</span>
                )}
              </div>
            ) : (
              <span className="text-slate-400 text-[11px] italic">Inquiry stage</span>
            )}
            {total > 0 && (
              <span className="font-mono font-bold text-slate-900 block text-[11px]">
                ₹{Number(total).toLocaleString('en-IN')}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'callback',
      header: 'Callback Agenda',
      render: (row) => {
        const fu = row.followUp;
        if (!fu) return <span className="text-slate-400 text-[11px]">No follow-up linked</span>;

        const isCompleted = fu.status === 'COMPLETED';
        const dateObj = new Date(fu.scheduledTime);
        const isPast = !isCompleted && dateObj < new Date();

        return (
          <div className="space-y-1 text-xs">
            <Badge variant={isCompleted ? 'success' : isPast ? 'danger' : 'warning'}>
              {isCompleted ? 'COMPLETED' : isPast ? 'OVERDUE' : 'SCHEDULED'}
            </Badge>
            <div className={`text-[11px] font-mono ${isPast ? 'text-red-700 font-bold' : 'text-slate-600'}`}>
              <div className="flex items-center gap-1">
                <Calendar className="w-3 h-3 text-slate-400" />
                <span>{dateObj.toLocaleDateString('en-IN')}</span>
              </div>
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Clock className="w-3 h-3 text-slate-400" />
                <span>{dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
            </div>
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => {
        const alreadyApproved = isRowAlreadyApproved(row);
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            {alreadyApproved ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                Approved
              </span>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={() => setApprovingItem(row)}
                icon={<CheckCircle2 className="h-3 w-3" />}
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs px-2.5 py-1 h-7 cursor-pointer"
                title="Verify/edit client details and approve order directly to Billing"
              >
                Approve
              </Button>
            )}

            <Button
              size="sm"
              variant="outline"
              onClick={() => setInspectingItem(row)}
              icon={<Eye className="w-3.5 h-3.5" />}
              className="text-xs h-7 px-2.5 cursor-pointer"
            >
              Dossier
            </Button>

            {row.lead?.phoneNumber && (
              <a
                href={`tel:${row.lead.phoneNumber}`}
                className="p-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded border border-emerald-200 transition-colors cursor-pointer"
                title="Call Patient"
              >
                <PhoneCall className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Banner / Actions Header — Matches Pending Sheet identically */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-indigo-800 uppercase tracking-widest">
              MEL-APR-001
            </span>
            <Badge variant="role">Panel 03: Confirmation Team</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Confirm Sheet
          </h2>
          <p className="text-xs text-slate-500">
            Verification follow-up &amp; cancelled deals recovery sheet. Inspect dossiers, verify callbacks, edit client details, and approve recovered orders directly to Billing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/approval"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition border border-slate-200"
          >
            <span>← Pending Sheet</span>
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={refreshAll}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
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

      {/* KPI StatCards — Matches Pending Sheet identically */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Total Confirm Follow-Ups"
          value={metrics.totalCancelled || cancellations.length || 0}
          subtitle="Verification cancellations & rejections"
          icon={RotateCcw}
          colorTheme="amber"
        />
        <StatCard
          title="Pending Sales Callbacks"
          value={metrics.pendingCallbacks || 0}
          subtitle="Currently in sales recovery agenda"
          icon={CalendarClock}
          colorTheme="gold"
        />
        <StatCard
          title="Completed / Recovered"
          value={metrics.completedCallbacks || 0}
          subtitle="Follow-ups resolved or approved"
          icon={CheckCircle2}
          colorTheme="emerald"
        />
      </div>

      {/* Main Screen Search & Reason Filter Bar — Matches Pending Sheet */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-sm flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-emerald-700 absolute left-3.5 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') fetchCancellations();
            }}
            placeholder="Search by customer name, mobile number, order ID, lead code, product, city, reason, or any Excel column..."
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

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 font-semibold text-slate-700 bg-white"
            >
              <option value="ALL">All Reasons</option>
              <option value="PRICE_TOO_HIGH">Price Too High</option>
              <option value="FAMILY_OBJECTED">Family Member Objected</option>
              <option value="NOT_READY_NOW">Not Ready Now</option>
              <option value="HESITANT_ON_RESULTS">Hesitant on Efficacy</option>
              <option value="FINANCIAL_CONSTRAINT">Financial Issue</option>
              <option value="DELIVERY_TIME_CONCERN">Delivery Concerns</option>
              <option value="DENIES_PLACING_ORDER">Denies Order</option>
              <option value="OTHER">Other Custom Reasons</option>
            </select>
          </div>
          <span className="font-mono font-bold text-xs text-slate-700 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl whitespace-nowrap">
            Showing {filteredCancellations.length} of {cancellations.length}
          </span>
        </div>
      </div>

      {/* Confirm Sheet Table Card — Same Excel Columns / Standard layout as Pending Sheet */}
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Confirm Sheet</CardTitle>
              <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.5 text-[11px] font-bold text-teal-900">
                <FileSpreadsheet className="h-3 w-3 text-teal-700" />
                <span>{activeSheetFileName || 'Official Melayurveda Sheet'}</span>
                <span className="text-teal-600">&bull; {sheetHeaders.length} cols</span>
              </span>
              <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-mono font-bold text-slate-700">
                {filteredCancellations.length} row{filteredCancellations.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                data={selectedItems.length > 0 ? selectedItems : filteredCancellations}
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

          {viewMode === 'SHEET' && selectedIds.length > 0 && (
            <BulkActionBar
              selectedCount={selectedIds.length}
              totalSelectableCount={filteredCancellations.length}
              onSelectAll={selectAll}
              itemLabel="row"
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
          {viewMode === 'SHEET' ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200/80">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
                  <tr>
                    {/* Checkbox + ACTION pinned FIRST on the far left — identical to Pending Sheet */}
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
                    <th className="px-3 py-3 whitespace-nowrap bg-amber-50/70 text-amber-950 border-r border-slate-200">
                      Follow-Up Reason &amp; Status
                    </th>
                    {sheetHeaders.map((header, idx) => (
                      <th key={`${header}-${idx}`} className="px-3 py-3 whitespace-nowrap">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {isLoading ? (
                    <tr>
                      <td colSpan={sheetHeaders.length + 3} className="py-10 text-center text-slate-400">
                        Loading confirm sheet...
                      </td>
                    </tr>
                  ) : filteredCancellations.length === 0 ? (
                    <tr>
                      <td colSpan={sheetHeaders.length + 3} className="py-10 text-center text-slate-400">
                        {search
                          ? 'No matching rows found in Confirm Sheet.'
                          : 'No verification-cancelled deals found. All verification calls cleared or active in Pending Sheet.'}
                      </td>
                    </tr>
                  ) : (
                    filteredCancellations.map((row: any, rowIdx: number) => {
                      const isChecked = selectedIds.includes(row.id);
                      const alreadyApproved = isRowAlreadyApproved(row);
                      const resubInfo = parseResubmissionBanner(row.openApprovalRequest?.officerNotes);
                      const fu = row.followUp;
                      const fuStatus = alreadyApproved
                        ? 'APPROVED'
                        : fu?.status || 'SCHEDULED';

                      return (
                        <tr
                          key={row.id}
                          className={`transition ${
                            isChecked ? 'bg-emerald-50/60' : 'hover:bg-slate-50/70'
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
                              onChange={() => toggleOne(row.id)}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                            />
                          </td>

                          {/* ACTION Column FIRST (Sticky Next to Checkbox) — Approve + Dossier + Call */}
                          <td
                            className={`px-3 py-2.5 sticky left-10 z-10 border-r border-slate-200 whitespace-nowrap ${
                              isChecked ? 'bg-emerald-50' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              {alreadyApproved ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                  Approved
                                </span>
                              ) : (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => setApprovingItem(row)}
                                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs px-2.5 py-1 h-7 cursor-pointer"
                                  icon={<CheckCircle2 className="h-3 w-3" />}
                                  title="Open Order Box to review/edit details and approve for Billing"
                                >
                                  Approve
                                </Button>
                              )}

                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setInspectingItem(row)}
                                icon={<Eye className="h-3 w-3" />}
                                className="text-xs px-2 py-1 h-7 cursor-pointer"
                                title="Inspect Verification Dossier"
                              >
                                Dossier
                              </Button>

                              {row.lead?.phoneNumber && (
                                <a
                                  href={`tel:${row.lead.phoneNumber}`}
                                  className="p-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded border border-emerald-200 transition-colors cursor-pointer"
                                  title="Call Patient"
                                >
                                  <PhoneCall className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          </td>

                          {/* Follow-Up Reason & Status Summary */}
                          <td className="px-3 py-2.5 whitespace-nowrap border-r border-slate-200 bg-amber-50/20">
                            <div className="flex items-center gap-1.5">
                              {renderReasonBadge(row.cancellationReason)}
                              <Badge
                                variant={
                                  fuStatus === 'APPROVED' || fuStatus === 'COMPLETED'
                                    ? 'success'
                                    : fuStatus === 'OVERDUE'
                                      ? 'danger'
                                      : 'warning'
                                }
                              >
                                {fuStatus}
                              </Badge>
                              {resubInfo && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded-full bg-indigo-100 border border-indigo-300 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900"
                                  title={`${resubInfo.reasonLabel}${resubInfo.remarks ? `: ${resubInfo.remarks}` : ''}`}
                                >
                                  <RotateCcw className="w-2.5 h-2.5" />
                                  Re-Submitted
                                </span>
                              )}
                            </div>
                            {row.cancellationNotes && (
                              <span
                                className="block text-[11px] text-slate-600 italic truncate max-w-[220px] mt-0.5"
                                title={row.cancellationNotes}
                              >
                                &quot;{row.cancellationNotes}&quot;
                              </span>
                            )}
                          </td>

                          {/* Dynamic Excel Columns — Identical to Pending Sheet */}
                          {sheetHeaders.map((header, colIdx) => {
                            const cellVal = resolvePendingSheetCellValue(
                              row,
                              header,
                              colIdx,
                              sheetHeaders,
                              rowIdx,
                            );
                            return (
                              <td
                                key={`${row.id}-${colIdx}`}
                                className="px-3 py-2.5 whitespace-nowrap max-w-[260px] truncate text-slate-800"
                                title={cellVal}
                              >
                                {cellVal}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <DataTable
              columns={standardColumns}
              data={filteredCancellations}
              isLoading={isLoading}
              selectable
              bulkItemLabel="row"
              exportConfig={{
                fileName: 'Melayurveda_Confirm_Sheet',
                sheetName: 'Confirm Sheet',
                columns: exportColumns,
              }}
              emptyMessage="No verification-cancelled deals found. All verification calls cleared or active in Pending Sheet."
            />
          )}
        </CardContent>
      </Card>

      {/* Dossier Drawer */}
      <Drawer
        isOpen={Boolean(inspectingItem)}
        onClose={() => setInspectingItem(null)}
        title="Confirm Sheet Verification Dossier"
        subtitle={`Lead ${inspectingItem?.lead?.leadCode || 'N/A'} • ${inspectingItem?.lead?.customerName || 'Patient'}`}
        width="lg"
      >
        {inspectingItem && (
          <div className="space-y-4 text-xs">
            {/* Quick Approve Action inside Dossier */}
            {!isRowAlreadyApproved(inspectingItem) && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3">
                <div>
                  <span className="font-bold text-emerald-950 block">Customer Confirmed Order?</span>
                  <span className="text-[11px] text-emerald-800">
                    Open the order box to review/edit details and send straight to Billing Queue.
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const target = inspectingItem;
                    setInspectingItem(null);
                    setApprovingItem(target);
                  }}
                  icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold shrink-0 cursor-pointer"
                >
                  Approve Order
                </Button>
              </div>
            )}

            {/* Sales Re-Submission Banner if already re-submitted */}
            {parseResubmissionBanner(inspectingItem.openApprovalRequest?.officerNotes) && (() => {
              const info = parseResubmissionBanner(inspectingItem.openApprovalRequest?.officerNotes)!;
              return (
                <div className="bg-indigo-50 border border-indigo-200 p-3.5 rounded-xl space-y-1">
                  <div className="font-bold text-indigo-950 text-xs flex items-center gap-1.5 uppercase">
                    <RotateCcw className="w-3.5 h-3.5 text-indigo-600" />
                    Re-Submitted by Sales — {info.reasonLabel}
                  </div>
                  {info.remarks && (
                    <p className="text-indigo-900 italic">&quot;{info.remarks}&quot;</p>
                  )}
                </div>
              );
            })()}

            {/* Cancellation Summary Banner */}
            <div className="bg-red-50 border border-red-200 p-3.5 rounded-xl space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-red-900 text-sm flex items-center gap-1.5">
                  <RotateCcw className="w-4 h-4 text-red-600" />
                  Client Refused Deal During Verification
                </span>
                {renderReasonBadge(inspectingItem.cancellationReason)}
              </div>
              {inspectingItem.cancellationNotes && (
                <div className="text-red-800 bg-white/80 p-2 rounded border border-red-200/60 mt-1 italic">
                  &quot;{inspectingItem.cancellationNotes}&quot;
                </div>
              )}
              {inspectingItem.officerNotes && (
                <div className="text-slate-600 text-[11px] pt-1">
                  <strong>Officer Advice:</strong> {inspectingItem.officerNotes}
                </div>
              )}
            </div>

            {/* Sales Consultant Details */}
            <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
              <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-amber-600" />
                Booking &amp; Recovery Salesperson
              </h4>
              <div className="flex items-center justify-between bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <div>
                  <span className="font-bold text-slate-900 block">
                    {formatCleanPersonName(
                      inspectingItem.followUp?.assignedTo ||
                        inspectingItem.lead?.assignedTo ||
                        inspectingItem.order?.createdBy,
                    )}
                  </span>
                  <span className="font-mono text-slate-500 text-[11px]">
                    Code:{' '}
                    {inspectingItem.followUp?.assignedTo?.employeeCode ||
                      inspectingItem.lead?.assignedTo?.employeeCode ||
                      inspectingItem.order?.createdBy?.employeeCode ||
                      'N/A'}
                  </span>
                </div>
                <Badge variant={inspectingItem.followUp?.status === 'COMPLETED' ? 'success' : 'warning'}>
                  {inspectingItem.followUp?.status || 'SCHEDULED'}
                </Badge>
              </div>
            </div>

            {/* Patient Dossier */}
            <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
              <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-emerald-600" />
                Patient Contact Information
              </h4>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-400 block text-[10px]">Full Name</span>
                  <span className="font-bold text-slate-900">{inspectingItem.lead?.customerName || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px]">Phone Number</span>
                  <a
                    href={`tel:${inspectingItem.lead?.phoneNumber}`}
                    className="font-mono font-bold text-emerald-700 hover:underline"
                  >
                    {inspectingItem.lead?.phoneNumber || 'N/A'}
                  </a>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 block text-[10px]">Location</span>
                  <span className="font-medium text-slate-800">
                    {[
                      inspectingItem.order?.customer?.address || inspectingItem.lead?.address,
                      inspectingItem.order?.customer?.city || inspectingItem.lead?.city,
                      inspectingItem.order?.customer?.state || inspectingItem.lead?.state,
                      inspectingItem.order?.customer?.pincode,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'N/A'}
                  </span>
                </div>
              </div>
            </div>

            {/* Prescribed Formulations */}
            {inspectingItem.order && (
              <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <Boxes className="w-3.5 h-3.5 text-blue-600" />
                    Prescribed Course ({inspectingItem.order.orderNumber})
                  </h4>
                  <span className="font-bold font-mono text-slate-900">
                    ₹{Number(inspectingItem.order.totalAmount || inspectingItem.order.grandTotal || 0).toLocaleString('en-IN')}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 text-xs">
                  {inspectingItem.order.items?.map((it: any, idx: number) => (
                    <div key={idx} className="py-1.5 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-slate-800 block">{it.product?.name}</span>
                        <span className="text-slate-400 font-mono text-[10px]">{it.product?.sku}</span>
                      </div>
                      <span className="font-mono font-bold text-slate-700">
                        Qty: {it.quantity} (@ ₹{Number(it.unitPrice || 0).toLocaleString('en-IN')})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Approval Pending & Live Callback Scheduler Modal */}
      <ApprovalPendingModal
        isOpen={Boolean(pendingItem)}
        onClose={() => setPendingItem(null)}
        approvalItem={pendingItem}
        onSuccess={() => {
          setSuccessMsg(
            'Lead returned to Pending Sheet with a live callback reminder! The booking salesperson has been notified.',
          );
          refreshAll();
        }}
      />

      {/* Pre-Filled Order Box for Confirm Sheet Re-Approval directly to Billing */}
      <CreateOrderModal
        isOpen={Boolean(approvingItem)}
        onClose={() => setApprovingItem(null)}
        approvalRequest={approvingItem}
        approvalMode="CONFIRM_SHEET"
        lead={approvingItem?.lead}
        existingOrder={approvingItem?.order}
        onMarkPending={(reqItem) => {
          setApprovingItem(null);
          setPendingItem(reqItem);
        }}
        onOrderCreated={(order) => {
          setSuccessMsg(
            `Order ${order?.orderNumber || approvingItem?.lead?.leadCode || ''} verified, approved from Confirm Sheet & released to Billing Queue!`,
          );
          refreshAll();
        }}
      />
    </div>
  );
}
