'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../../../lib/api-client';
import { useAuth } from '../../../../context/auth-context';
import { ExportButton } from '../../../../components/ui/export-button';
import { BulkActionBar } from '../../../../components/ui/bulk-action-bar';
import { useBulkSelection } from '../../../../hooks/use-bulk-selection';
import { ExcelColumnDef } from '../../../../lib/export-excel';
import {
  History,
  Search,
  RefreshCw,
  Package,
  PhoneCall,
  UserCheck,
  MapPin,
  Clock,
  Stethoscope,
  HeartHandshake,
  IndianRupee,
  Truck,
  FileText,
  Sparkles,
  User,
  Calendar,
  ArrowLeft,
  CheckCircle2,
  X,
} from 'lucide-react';

type DirectoryFilter = 'ALL' | 'HAS_FOLLOWUP' | 'REPEAT' | 'REFILL_WANTED';
type HistoryTab = 'timeline' | 'orders' | 'followups' | 'clinical';

function formatCurrency(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

function formatDateTimeIst(dt?: string | Date | null) {
  if (!dt) return '—';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatDateIst(dt?: string | Date | null) {
  if (!dt) return '—';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatRoleLabel(role?: string | null) {
  if (!role) return '';
  switch (role) {
    case 'SALESPERSON':
      return 'Sales Consultant';
    case 'FOLLOWUP_EXECUTIVE':
      return 'Resell Team';
    case 'APPROVAL_OFFICER':
      return 'Confirmation Team';
    case 'SUPER_ADMIN':
      return 'Admin Control';
    case 'MANAGEMENT':
      return 'Courier Tracking';
    case 'BILLING_EXECUTIVE':
      return 'Billing Desk';
    default:
      return role.replace(/_/g, ' ');
  }
}

function ClientHistoryContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialCustomerId = searchParams.get('customerId');

  // Left directory state
  const [clients, setClients] = useState<any[]>([]);
  const [totalClients, setTotalClients] = useState<number>(0);
  const [searchInput, setSearchInput] = useState<string>('');
  const [appliedSearch, setAppliedSearch] = useState<string>('');
  const [filter, setFilter] = useState<DirectoryFilter>('ALL');
  const [isLoadingList, setIsLoadingList] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);

  // Right 360° history state
  const [selectedClientId, setSelectedClientId] = useState<string | null>(initialCustomerId);
  const [historyData, setHistoryData] = useState<any | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<HistoryTab>('timeline');

  const fetchDirectory = async (searchVal = appliedSearch, filterVal = filter) => {
    try {
      setIsLoadingList(true);
      setListError(null);
      const params: Record<string, string> = {
        filter: filterVal,
        limit: '50',
      };
      if (searchVal.trim()) params.search = searchVal.trim();

      const res = await apiClient.get('/customer-followups/history/clients', { params });
      const rows = res.data?.data || [];
      setClients(rows);
      setTotalClients(res.data?.meta?.total ?? rows.length);

      // Auto-select first client if nothing is currently selected
      if (!selectedClientId && rows.length > 0) {
        setSelectedClientId(rows[0].id);
      }
    } catch (err: any) {
      setListError(getErrorMessage(err));
    } finally {
      setIsLoadingList(false);
    }
  };

  const fetchClientHistory = async (customerId: string) => {
    try {
      setIsLoadingDetail(true);
      setDetailError(null);
      const res = await apiClient.get(`/customer-followups/history/clients/${customerId}`);
      setHistoryData(res.data);
    } catch (err: any) {
      setDetailError(getErrorMessage(err));
    } finally {
      setIsLoadingDetail(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch(searchInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    fetchDirectory(appliedSearch, filter);
  }, [appliedSearch, filter]);

  useEffect(() => {
    if (selectedClientId) {
      fetchClientHistory(selectedClientId);
    } else {
      setHistoryData(null);
    }
  }, [selectedClientId]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedSearch(searchInput);
  };

  const clientSelection = useBulkSelection(clients);

  // Excel Export Specification for Directory
  const exportColumns: ExcelColumnDef<any>[] = [
    { header: 'Customer Code', accessor: 'customerCode' },
    { header: 'Client Name', accessor: 'fullName' },
    { header: 'Phone', accessor: 'phoneNumber' },
    { header: 'City', accessor: (r: any) => r.city || '' },
    { header: 'Total Orders', accessor: 'totalOrders' },
    { header: 'Total Spend (₹)', accessor: (r: any) => Number(r.totalSpend || 0) },
    { header: 'Last Order #', accessor: (r: any) => r.lastOrder?.orderNumber || '—' },
    { header: 'Last Order Date', accessor: (r: any) => formatDateIst(r.lastOrder?.createdAt) },
    { header: 'Last Order Amount (₹)', accessor: (r: any) => Number(r.lastOrder?.totalAmount || 0) },
    {
      header: 'Last Order Created By',
      accessor: (r: any) =>
        r.lastOrder?.createdBy
          ? `${r.lastOrder.createdBy.name} (${r.lastOrder.createdBy.employeeCode})`
          : '—',
    },
    {
      header: 'Last Follow-Up By',
      accessor: (r: any) =>
        r.lastFollowUp?.by
          ? `${r.lastFollowUp.by.name} (${r.lastFollowUp.by.employeeCode})`
          : '—',
    },
    { header: 'Last Follow-Up Date', accessor: (r: any) => formatDateIst(r.lastFollowUp?.timestamp) },
    {
      header: 'Last Follow-Up Disposition',
      accessor: (r: any) => String(r.lastFollowUp?.disposition || '—').replace(/_/g, ' '),
    },
  ];

  const summary = historyData?.summary || null;
  const customer = historyData?.customer || null;
  const timeline = historyData?.timeline || [];
  const orders = historyData?.orders || [];
  const followUps = historyData?.followUps || [];
  const careCallLogs = historyData?.careCallLogs || [];
  const preSaleCallLogs = historyData?.preSaleCallLogs || [];
  const clinicalApprovals = historyData?.clinicalApprovals || [];
  const leadProfile = historyData?.leadProfile || null;

  return (
    <div className="space-y-5 pb-10">
      {/* Top Header */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
              Patient Care • 360° Client History
            </span>
            <span className="text-slate-300">•</span>
            <span className="text-xs font-semibold text-slate-500">
              {totalClients} Clients Indexed
            </span>
          </div>
          <h1 className="text-xl font-black text-slate-900 tracking-tight mt-1 flex items-center gap-2">
            <History className="w-5 h-5 text-emerald-700" />
            Client Past History &amp; Attribution Explorer
          </h1>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Look up any client to inspect their last order, who created each order, who last followed up with them, and their complete care &amp; consultation timeline.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={user?.role === 'SALESPERSON' ? '/sales' : '/sales/customer-care'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {user?.role === 'SALESPERSON' ? 'Back to Sales Desk' : 'Back to Resell Desk'}
          </Link>

          <ExportButton
            data={clients}
            columns={exportColumns}
            fileName="Melayurveda_Client_Past_History"
            sheetName="Client History"
            label="Export Excel"
          />

          <button
            type="button"
            onClick={() => {
              fetchDirectory(appliedSearch, filter);
              if (selectedClientId) fetchClientHistory(selectedClientId);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold transition cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoadingList || isLoadingDetail ? 'animate-spin text-emerald-700' : ''}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Main Split-Pane Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANE: Sticky/Fixed Client Directory & Search (4 cols) */}
        <div className="lg:col-span-4 lg:sticky lg:top-0 lg:self-start rounded-2xl border border-slate-200/90 bg-white shadow-sm overflow-hidden flex flex-col max-h-[calc(100vh-7.5rem)]">
          <div className="p-4 border-b border-slate-100 space-y-3 bg-slate-50/60">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-slate-700">
                Client Directory ({clients.length})
              </span>
              {clients.length > 0 && (
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clientSelection.isAllSelected}
                    onChange={clientSelection.toggleAll}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                  />
                  <span>Select All</span>
                </label>
              )}
            </div>

            {/* Filter Pills */}
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'All Clients' },
                  { id: 'HAS_FOLLOWUP', label: 'Has Follow-Ups' },
                  { id: 'REPEAT', label: 'Repeat (2+ Orders)' },
                  { id: 'REFILL_WANTED', label: 'Refill Wanted' },
                ] as { id: DirectoryFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                    filter === f.id
                      ? 'bg-[#0f3822] text-white shadow-2xs'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <form onSubmit={handleSearchSubmit} className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  if (e.target.value === '') setAppliedSearch('');
                }}
                placeholder="Search name, phone, code, city..."
                className="w-full pl-9 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-emerald-600"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedSearch('');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </form>

            {clientSelection.selectedCount > 0 && (
              <BulkActionBar
                selectedCount={clientSelection.selectedCount}
                totalSelectableCount={clientSelection.totalSelectableCount}
                onSelectAll={clientSelection.selectAll}
                onClear={clientSelection.clearSelection}
                itemLabel="client"
                exportConfig={{
                  data: clientSelection.selectedItems,
                  columns: exportColumns,
                  fileName: 'Melayurveda_Client_History_Selected',
                  sheetName: 'Selected Clients',
                }}
              />
            )}
          </div>

          {/* Scrollable Client Cards */}
          <div className="overflow-y-auto divide-y divide-slate-100 flex-1">
            {isLoadingList ? (
              <div className="py-16 text-center text-xs text-slate-400">
                <div className="w-6 h-6 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                Loading client history directory...
              </div>
            ) : listError ? (
              <div className="p-6 text-center text-xs text-rose-600 font-semibold">{listError}</div>
            ) : clients.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-400">
                No clients matched your search or filter.
              </div>
            ) : (
              clients.map((c) => {
                const isSelected = c.id === selectedClientId;
                const isChecked = clientSelection.isSelected(c.id);
                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedClientId(c.id)}
                    className={`w-full text-left p-3.5 transition cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/80 border-l-4 border-l-emerald-700'
                        : isChecked
                        ? 'bg-emerald-50/40 border-l-4 border-l-emerald-400'
                        : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => clientSelection.toggleOne(c.id)}
                          className="mt-1 h-3.5 w-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer shrink-0"
                          aria-label={`Select client ${c.fullName}`}
                        />
                        <div className="min-w-0">
                        <span className="font-mono text-[10px] font-bold text-emerald-800 bg-emerald-100/70 px-1.5 py-0.5 rounded">
                          {c.customerCode}
                        </span>
                        <div className="font-bold text-slate-900 text-sm truncate mt-1">
                          {c.fullName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono flex items-center gap-2 mt-0.5">
                          <span>{c.phoneNumber}</span>
                          {c.city && <span className="font-sans truncate">• {c.city}</span>}
                        </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 font-mono text-[10px] font-black">
                          {c.totalOrders} {c.totalOrders === 1 ? 'Order' : 'Orders'}
                        </span>
                        {c.refillWanted && (
                          <span className="block mt-1 text-[9px] font-black uppercase text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                            Refill Wanted
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Mini Attribution Strip */}
                    <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1 text-[10px]">
                      <div className="flex items-center justify-between text-slate-600">
                        <span className="truncate">
                          <span className="font-semibold text-slate-400">Last Order By: </span>
                          <span className="font-bold text-slate-800">
                            {c.lastOrder?.createdBy
                              ? `${c.lastOrder.createdBy.name} (${c.lastOrder.createdBy.employeeCode})`
                              : 'No orders yet'}
                          </span>
                        </span>
                        {c.lastOrder && (
                          <span className="font-mono font-bold text-emerald-800 shrink-0 ml-1">
                            {formatCurrency(c.lastOrder.totalAmount)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-slate-600">
                        <span className="truncate">
                          <span className="font-semibold text-slate-400">Last Follow-Up: </span>
                          <span className="font-bold text-slate-800">
                            {c.lastFollowUp?.by
                              ? `${c.lastFollowUp.by.name} (${c.lastFollowUp.by.employeeCode})`
                              : 'Not followed up yet'}
                          </span>
                        </span>
                        {c.lastFollowUp?.timestamp && (
                          <span className="font-mono text-slate-400 shrink-0 ml-1">
                            {formatDateIst(c.lastFollowUp.timestamp)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT PANE: Complete 360° Past History Dossier (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          {!selectedClientId ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-400 text-xs">
              Select a client from the directory on the left to inspect their complete past history.
            </div>
          ) : isLoadingDetail ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-20 text-center text-slate-400 text-xs">
              <div className="w-8 h-8 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              Loading 360° client history, order creators, and follow-up logs...
            </div>
          ) : detailError ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-8 text-center text-rose-700 text-xs font-bold">
              Failed to load client history: {detailError}
            </div>
          ) : customer && summary ? (
            <>
              {/* Client Header Card */}
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-black px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-900 border border-emerald-200">
                        {customer.customerCode}
                      </span>
                      <h2 className="text-lg font-black text-slate-900">{customer.fullName}</h2>
                      <span className="text-[11px] font-semibold text-slate-500">
                        Client since {formatDateIst(customer.createdAt)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-800">
                        <PhoneCall className="w-3.5 h-3.5 text-emerald-700" />
                        {customer.phoneNumber}
                      </span>
                      {customer.alternatePhone && (
                        <span className="font-mono text-slate-500">
                          Alt: {customer.alternatePhone}
                        </span>
                      )}
                      {(customer.city || customer.state) && (
                        <span className="inline-flex items-center gap-1 text-slate-600">
                          <MapPin className="w-3.5 h-3.5 text-amber-600" />
                          {[customer.city, customer.state, customer.pincode]
                            .filter(Boolean)
                            .join(', ')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-black font-mono">
                      {summary.totalOrders} Orders • {formatCurrency(summary.totalSpend)}
                    </span>
                  </div>
                </div>

                {/* 4 Executive Attribution Snapshot Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100">
                  {/* Card 1: Last Order & Who Created It */}
                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3">
                    <div className="text-[10px] font-black uppercase tracking-wider text-emerald-800 flex items-center gap-1">
                      <Package className="w-3.5 h-3.5" />
                      Last Order &amp; Created By
                    </div>
                    {summary.lastOrder ? (
                      <div className="mt-1.5 space-y-0.5">
                        <div className="text-xs font-black text-slate-900 font-mono">
                          {summary.lastOrder.orderNumber} •{' '}
                          <span className="text-emerald-800">
                            {formatCurrency(summary.lastOrder.totalAmount)}
                          </span>
                        </div>
                        <div className="text-[11px] font-bold text-emerald-900">
                          By: {summary.lastOrder.createdBy?.name || 'System'}
                          {summary.lastOrder.createdBy?.employeeCode && (
                            <span className="ml-1 font-mono text-[10px] text-emerald-700">
                              ({summary.lastOrder.createdBy.employeeCode})
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {formatDateTimeIst(summary.lastOrder.createdAt)} • {summary.lastOrder.status}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400 mt-1.5">No orders recorded</div>
                    )}
                  </div>

                  {/* Card 2: Who Last Followed Up */}
                  <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3">
                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-900 flex items-center gap-1">
                      <HeartHandshake className="w-3.5 h-3.5" />
                      Last Follow-Up By
                    </div>
                    {summary.lastFollowUp ? (
                      <div className="mt-1.5 space-y-0.5">
                        <div className="text-xs font-black text-slate-900">
                          {summary.lastFollowUp.by?.name || 'Unassigned'}
                          {summary.lastFollowUp.by?.employeeCode && (
                            <span className="ml-1 font-mono text-[10px] text-amber-800">
                              ({summary.lastFollowUp.by.employeeCode})
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-semibold text-amber-900 truncate">
                          {String(summary.lastFollowUp.disposition || 'Follow-Up Logged').replace(
                            /_/g,
                            ' ',
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {formatDateTimeIst(summary.lastFollowUp.timestamp)}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400 mt-1.5">No follow-up recorded yet</div>
                    )}
                  </div>

                  {/* Card 3: Original Sales Consultant */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-600 flex items-center gap-1">
                      <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                      Original Consultant
                    </div>
                    <div className="mt-1.5 space-y-0.5">
                      <div className="text-xs font-black text-slate-900">
                        {summary.originalConsultant?.name || 'Direct / Walk-in'}
                      </div>
                      {summary.originalConsultant?.employeeCode && (
                        <div className="font-mono text-[10px] font-bold text-slate-500">
                          {summary.originalConsultant.employeeCode}
                        </div>
                      )}
                      <div className="text-[10px] text-slate-500">
                        {summary.totalPreSaleCalls} pre-sale calls logged
                      </div>
                    </div>
                  </div>

                  {/* Card 4: Current Care Owner */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-600 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                      Care &amp; Follow-Up Stats
                    </div>
                    <div className="mt-1.5 space-y-0.5">
                      <div className="text-xs font-black text-slate-900">
                        {summary.currentCareOwner?.name || 'Not Assigned'}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-700">
                        {summary.totalCareCalls} care calls • {summary.totalFollowUps} rounds
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {summary.lastOrder?.shipmentStatus
                          ? `Delivery: ${summary.lastOrder.shipmentStatus}`
                          : 'Awaiting dispatch'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Sub-Tab Bar */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-1.5 shadow-sm flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'timeline', label: `All History Timeline (${timeline.length})`, icon: History },
                    { id: 'orders', label: `Orders & Creators (${orders.length})`, icon: Package },
                    {
                      id: 'followups',
                      label: `Follow-Ups & Calls (${careCallLogs.length + preSaleCallLogs.length})`,
                      icon: PhoneCall,
                    },
                    {
                      id: 'clinical',
                      label: `Clinical & Lead Notes (${clinicalApprovals.length})`,
                      icon: Stethoscope,
                    },
                  ] as { id: HistoryTab; label: string; icon: any }[]
                ).map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex-1 min-w-[150px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                        activeTab === tab.id
                          ? 'bg-[#0f3822] text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* TAB 1: UNIFIED 360° TIMELINE */}
              {activeTab === 'timeline' && (
                <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
                  {timeline.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400">
                      No historical events recorded for this client yet.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {timeline.map((ev: any) => {
                        const typeStyles: Record<string, { dot: string; badge: string; label: string }> = {
                          ORDER_CREATED: {
                            dot: 'bg-emerald-600',
                            badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                            label: 'Order',
                          },
                          CARE_CALL: {
                            dot: 'bg-amber-500',
                            badge: 'bg-amber-50 text-amber-900 border-amber-200',
                            label: 'Care Follow-Up',
                          },
                          FOLLOWUP_ASSIGNED: {
                            dot: 'bg-indigo-500',
                            badge: 'bg-indigo-50 text-indigo-800 border-indigo-200',
                            label: 'Assignment',
                          },
                          CLINICAL_APPROVAL: {
                            dot: 'bg-blue-600',
                            badge: 'bg-blue-50 text-blue-800 border-blue-200',
                            label: 'Clinical Review',
                          },
                          PRESALE_CALL: {
                            dot: 'bg-slate-500',
                            badge: 'bg-slate-100 text-slate-700 border-slate-200',
                            label: 'Pre-Sale Call',
                          },
                        };
                        const st = typeStyles[ev.type] || typeStyles.PRESALE_CALL;

                        return (
                          <div
                            key={ev.id}
                            className="relative pl-6 pb-4 border-l-2 border-slate-200 last:pb-0"
                          >
                            <span
                              className={`w-3 h-3 rounded-full ${st.dot} ring-4 ring-white absolute -left-[7px] top-1`}
                            />
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5 hover:bg-white transition">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                      className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md border ${st.badge}`}
                                    >
                                      {ev.badge}
                                    </span>
                                    <span className="text-xs font-black text-slate-900">
                                      {ev.title}
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-600 mt-1">{ev.subtitle}</p>
                                </div>
                                <span className="text-[11px] font-mono text-slate-500 shrink-0">
                                  {formatDateTimeIst(ev.timestamp)}
                                </span>
                              </div>

                              {ev.notes && (
                                <p className="mt-2 text-xs text-slate-700 bg-white border border-slate-200/70 rounded-lg px-3 py-2">
                                  {ev.notes}
                                </p>
                              )}

                              {ev.actor && (
                                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-600">
                                  <User className="w-3 h-3 text-emerald-700" />
                                  <span className="font-semibold text-slate-400">Handled by:</span>
                                  <span className="font-bold text-slate-900">{ev.actor.name}</span>
                                  <span className="font-mono text-[10px] text-slate-500">
                                    ({ev.actor.employeeCode})
                                  </span>
                                  {ev.actor.role && (
                                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-semibold">
                                      {formatRoleLabel(ev.actor.role)}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: ORDERS & CREATORS */}
              {activeTab === 'orders' && (
                <div className="space-y-3">
                  {orders.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-xs text-slate-400">
                      No orders found for this client.
                    </div>
                  ) : (
                    orders.map((ord: any, idx: number) => (
                      <div
                        key={ord.id}
                        className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                          <div className="flex items-center gap-2 flex-wrap">
                            {idx === 0 && (
                              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                Latest Order
                              </span>
                            )}
                            <span className="font-mono text-sm font-black text-slate-900">
                              {ord.orderNumber}
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                              {ord.status}
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                              {String(ord.paymentMode || '').replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="font-mono text-sm font-black text-emerald-800">
                              {formatCurrency(ord.totalAmount)}
                            </span>
                            <span className="block text-[10px] text-slate-400 font-mono">
                              {formatDateTimeIst(ord.createdAt)}
                            </span>
                          </div>
                        </div>

                        {/* Creator + Delivery + Invoice Attribution Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 rounded-xl px-3 py-2 text-xs">
                          <div className="flex items-center gap-1.5">
                            <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                            <span className="text-slate-500 font-semibold">Created By:</span>
                            <span className="font-black text-slate-900">
                              {ord.createdBy?.name || 'System'}
                            </span>
                            {ord.createdBy?.employeeCode && (
                              <span className="font-mono text-[11px] text-emerald-800 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                {ord.createdBy.employeeCode}
                              </span>
                            )}
                            {ord.createdBy?.role && (
                              <span className="text-[10px] text-slate-500">
                                ({formatRoleLabel(ord.createdBy.role)})
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3 text-[11px] font-mono">
                            {ord.invoice && (
                              <span className="inline-flex items-center gap-1 text-slate-700">
                                <FileText className="w-3 h-3 text-cyan-700" />
                                {ord.invoice.invoiceNumber}
                              </span>
                            )}
                            {ord.shipment && (
                              <span className="inline-flex items-center gap-1 text-emerald-800 font-bold">
                                <Truck className="w-3 h-3" />
                                {ord.shipment.status}
                                {ord.shipment.trackingAwb ? ` (${ord.shipment.trackingAwb})` : ''}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Items */}
                        <div className="divide-y divide-slate-100 text-xs">
                          {ord.items.map((it: any) => (
                            <div key={it.id} className="py-1.5 flex items-center justify-between gap-2">
                              <div>
                                <span className="font-bold text-slate-800">
                                  {it.product?.name || 'Ayurvedic Formulation'}
                                </span>
                                {it.product?.targetDisease && (
                                  <span className="ml-2 text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded">
                                    {it.product.targetDisease}
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-slate-600 shrink-0">
                                {it.quantity} × {formatCurrency(it.unitPrice)} ={' '}
                                <span className="font-bold text-slate-900">
                                  {formatCurrency(it.totalPrice)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>

                        {ord.notes && (
                          <div className="text-[11px] text-slate-600 bg-amber-50/50 border border-amber-200/60 rounded-lg px-3 py-1.5">
                            <span className="font-bold text-amber-900">Order Notes: </span>
                            {ord.notes}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 3: FOLLOW-UPS & CALL LOGS */}
              {activeTab === 'followups' && (
                <div className="space-y-4">
                  {/* Post-Sales Care Follow-Up Calls */}
                  <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-emerald-900 flex items-center gap-1.5">
                      <HeartHandshake className="w-4 h-4 text-emerald-700" />
                      Post-Sales Care Follow-Up Calls ({careCallLogs.length})
                    </h3>
                    {careCallLogs.length === 0 ? (
                      <p className="text-xs text-slate-400">No post-sales care calls logged yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {careCallLogs.map((log: any) => (
                          <div
                            key={log.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-black text-slate-900">
                                  {log.caller?.name || 'Care Executive'}
                                </span>
                                {log.caller?.employeeCode && (
                                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                    {log.caller.employeeCode}
                                  </span>
                                )}
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                                  {String(log.disposition || '').replace(/_/g, ' ')}
                                </span>
                                {log.healthRating && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">
                                    Relief: {String(log.healthRating).replace(/_/g, ' ')}
                                  </span>
                                )}
                                {log.refillRequested && (
                                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-700 text-white">
                                    Refill Wanted
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] font-mono text-slate-500">
                                {formatDateTimeIst(log.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-slate-700">{log.consultationNotes}</p>
                            {log.patientFeedback && (
                              <p className="text-[11px] text-slate-600 italic">
                                Patient Feedback: &ldquo;{log.patientFeedback}&rdquo;
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Follow-Up Allocation History */}
                  <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-indigo-600" />
                      Follow-Up Assignment Rounds ({followUps.length})
                    </h3>
                    {followUps.length === 0 ? (
                      <p className="text-xs text-slate-400">No follow-up assignments recorded.</p>
                    ) : (
                      <div className="space-y-2">
                        {followUps.map((fu: any) => (
                          <div
                            key={fu.id}
                            className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <div className="font-bold text-slate-900">{fu.campaignObjective}</div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Assigned to{' '}
                                <span className="font-bold text-slate-800">
                                  {fu.assignedTo?.name} ({fu.assignedTo?.employeeCode})
                                </span>{' '}
                                by{' '}
                                <span className="font-semibold text-slate-700">
                                  {fu.assignedBy?.name || 'Admin'}
                                </span>
                              </div>
                            </div>
                            <div className="text-right">
                              <span className="text-[10px] font-black px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                                {fu.status}
                              </span>
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                {formatDateTimeIst(fu.scheduledTime)}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Pre-Sales Consultation Calls */}
                  <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <PhoneCall className="w-4 h-4 text-slate-600" />
                      Pre-Sales Consultation Call Logs ({preSaleCallLogs.length})
                    </h3>
                    {preSaleCallLogs.length === 0 ? (
                      <p className="text-xs text-slate-400">No pre-sales lead call logs linked.</p>
                    ) : (
                      <div className="space-y-2">
                        {preSaleCallLogs.map((cl: any) => (
                          <div
                            key={cl.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/40 p-3 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-900">
                                  {cl.caller?.name || 'Sales Consultant'}
                                </span>
                                {cl.caller?.employeeCode && (
                                  <span className="font-mono text-[10px] text-slate-500">
                                    ({cl.caller.employeeCode})
                                  </span>
                                )}
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-800">
                                  {String(cl.callOutcome || '').replace(/_/g, ' ')}
                                </span>
                              </div>
                              <span className="text-[11px] font-mono text-slate-500">
                                {formatDateTimeIst(cl.calledAt)}
                              </span>
                            </div>
                            {cl.notes && <p className="text-slate-700">{cl.notes}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 4: CLINICAL & LEAD NOTES */}
              {activeTab === 'clinical' && (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-2">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-700">
                      Initial Patient Inquiry Profile
                    </h3>
                    {leadProfile ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2">
                        <div>
                          <span className="text-slate-400 font-semibold block">Lead Code</span>
                          <span className="font-mono font-bold text-slate-900">
                            {leadProfile.leadCode}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 font-semibold block">Product / Health Interest</span>
                          <span className="font-bold text-slate-900">
                            {leadProfile.productInterest || '—'}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-slate-400 font-semibold block">Patient Requirements</span>
                          <p className="text-slate-700 mt-0.5">
                            {leadProfile.customerRequirements || '—'}
                          </p>
                        </div>
                        {leadProfile.notes && (
                          <div className="sm:col-span-2">
                            <span className="text-slate-400 font-semibold block">Consultation Notes</span>
                            <p className="text-slate-700 mt-0.5">{leadProfile.notes}</p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        Direct customer record (no linked pre-sales lead profile).
                      </p>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-blue-900 flex items-center gap-1.5">
                      <Stethoscope className="w-4 h-4 text-blue-600" />
                      Medical Doctor Sign-Off &amp; Clinical Notes ({clinicalApprovals.length})
                    </h3>
                    {clinicalApprovals.length === 0 ? (
                      <p className="text-xs text-slate-400">No clinical approval notes on record.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {clinicalApprovals.map((ar: any) => (
                          <div
                            key={ar.id}
                            className="rounded-xl border border-blue-100 bg-blue-50/40 p-3.5 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-black text-blue-900">
                                  {ar.decision || 'PENDING'}
                                </span>
                                {ar.officer && (
                                  <span className="text-slate-700 font-semibold">
                                    Dr. / Officer: {ar.officer.name} ({ar.officer.employeeCode})
                                  </span>
                                )}
                              </div>
                              <span className="font-mono text-[11px] text-slate-500">
                                {formatDateTimeIst(ar.decidedAt)}
                              </span>
                            </div>
                            {ar.decisionReason && (
                              <p className="text-slate-800 font-semibold">{ar.decisionReason}</p>
                            )}
                            {ar.officerNotes && <p className="text-slate-700">{ar.officerNotes}</p>}
                            {ar.cancellationNotes && (
                              <p className="text-rose-700">
                                Cancellation Note: {ar.cancellationNotes}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function ClientHistoryPage() {
  return (
    <Suspense
      fallback={
        <div className="p-16 text-center text-xs text-slate-400">
          Loading Client 360° History Explorer...
        </div>
      }
    >
      <ClientHistoryContent />
    </Suspense>
  );
}
