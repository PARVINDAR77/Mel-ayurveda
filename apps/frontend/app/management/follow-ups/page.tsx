'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Modal } from '../../../components/ui/modal';
import { BulkActionBar } from '../../../components/ui/bulk-action-bar';
import { useBulkSelection, runBulkBatch } from '../../../hooks/use-bulk-selection';
import { CourierRemarkModal } from '../../../components/operations/courier-remark-modal';
import { openCourierClientHistorySearch } from '../../../components/operations/courier-client-history-modal';
import {
  BellRing,
  MessageSquarePlus,
  PhoneCall,
  CheckCircle2,
  Clock,
  Calendar,
  Search,
  RefreshCw,
  Truck,
  ExternalLink,
  AlertTriangle,
  Copy,
  Check,
  Plus,
} from 'lucide-react';

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toLocalDateStr(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toLocalTimeStr(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export default function CourierRemarkFollowUpsPage() {
  const [activeFilter, setActiveFilter] = useState<'DUE' | 'TODAY' | 'UPCOMING' | 'ALL' | 'COMPLETED'>('ALL');
  const [remarks, setRemarks] = useState<any[]>([]);
  const [stats, setStats] = useState<any>({
    totalRemarks: 0,
    dueNowCount: 0,
    scheduledTodayCount: 0,
    upcomingCount: 0,
    openFollowUpsCount: 0,
    completedCount: 0,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedAwb, setCopiedAwb] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Add remark on existing shipment modal
  const [remarkShipment, setRemarkShipment] = useState<any | null>(null);

  // Pick a shipment to add a new remark modal
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [shipmentsList, setShipmentsList] = useState<any[]>([]);
  const [loadingShipments, setLoadingShipments] = useState(false);

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] = useState<any | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [isBulkRunning, setIsBulkRunning] = useState(false);

  const selection = useBulkSelection(remarks);

  const handleBulkCompleteRemarks = async () => {
    const eligible = selection.selectedItems.filter((r) => r.status !== 'COMPLETED');
    if (eligible.length === 0) {
      setError('All selected remarks are already completed.');
      return;
    }
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(eligible, (r) =>
        apiClient.patch(`/dispatch/remarks/${r.id}/complete`, {}),
      );
      setSuccessMsg(`Marked ${res.succeeded} follow-up reminder(s) completed${res.failed ? ` (${res.failed} failed)` : ''}.`);
      selection.clearSelection();
      fetchData();
    } finally {
      setIsBulkRunning(false);
    }
  };

  const handleBulkSnoozeRemarks = async (minutes: number) => {
    const eligible = selection.selectedItems.filter((r) => r.status !== 'COMPLETED');
    if (eligible.length === 0) return;
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(eligible, (r) =>
        apiClient.patch(`/dispatch/remarks/${r.id}/snooze`, { snoozeMinutes: minutes }),
      );
      setSuccessMsg(`Snoozed ${res.succeeded} reminder(s) by +${minutes} min${res.failed ? ` (${res.failed} failed)` : ''}.`);
      selection.clearSelection();
      fetchData();
    } finally {
      setIsBulkRunning(false);
    }
  };

  const fetchData = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams();
      params.set('filter', activeFilter);
      params.set('limit', '150');
      if (searchQuery.trim()) params.set('search', searchQuery.trim());

      const [listRes, statsRes] = await Promise.all([
        apiClient.get(`/dispatch/remarks?${params.toString()}`),
        apiClient.get('/dispatch/remarks/stats'),
      ]);

      setRemarks(listRes.data?.data || []);
      if (statsRes.data) setStats(statsRes.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [activeFilter, searchQuery]);

  useEffect(() => {
    const t = setTimeout(() => {
      fetchData();
    }, 200);
    return () => clearTimeout(t);
  }, [fetchData]);

  const openShipmentPicker = async () => {
    setIsPickerOpen(true);
    setPickerSearch('');
    try {
      setLoadingShipments(true);
      const res = await apiClient.get('/dispatch/ofd/queue?limit=100');
      setShipmentsList(res.data?.data || res.data || []);
    } catch {
      setShipmentsList([]);
    } finally {
      setLoadingShipments(false);
    }
  };

  const copyAwb = (awb: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(awb);
      setCopiedAwb(awb);
      setTimeout(() => setCopiedAwb(null), 1800);
    }
  };

  const handleMarkComplete = async (remarkId: string) => {
    try {
      setActionBusyId(remarkId);
      setError(null);
      await apiClient.patch(`/dispatch/remarks/${remarkId}/complete`, {});
      setSuccessMsg('Follow-up marked as completed!');
      fetchData();
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const openRescheduleModal = (item: any) => {
    const dt = item.followUpAt
      ? new Date(Math.max(Date.now() + 15 * 60 * 1000, new Date(item.followUpAt).getTime()))
      : new Date(Date.now() + 30 * 60 * 1000);
    setRescheduleDate(toLocalDateStr(dt));
    setRescheduleTime(toLocalTimeStr(dt));
    setRescheduleTarget(item);
  };

  const handleSaveReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || !rescheduleDate || !rescheduleTime) return;

    const parsed = new Date(`${rescheduleDate}T${rescheduleTime}:00`);
    if (Number.isNaN(parsed.getTime())) {
      setError('Invalid reschedule date or time');
      return;
    }

    try {
      setIsRescheduling(true);
      await apiClient.patch(`/dispatch/remarks/${rescheduleTarget.id}/snooze`, {
        followUpAt: parsed.toISOString(),
      });
      setRescheduleTarget(null);
      setSuccessMsg('Follow-up reminder rescheduled! Live popup will trigger at the new date & time.');
      fetchData();
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsRescheduling(false);
    }
  };

  const filteredPickerShipments = shipmentsList.filter((s) => {
    if (!pickerSearch.trim()) return true;
    const q = pickerSearch.toLowerCase();
    return (
      (s.trackingAwb || '').toLowerCase().includes(q) ||
      (s.order?.orderNumber || '').toLowerCase().includes(q) ||
      (s.order?.customer?.fullName || '').toLowerCase().includes(q) ||
      (s.order?.customer?.phoneNumber || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-emerald-700 text-white rounded-xl shadow-sm">
            <BellRing className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              Remark &amp; Follow-up Desk
            </h1>
            <p className="text-xs sm:text-sm text-slate-500">
              All client calling remarks and scheduled follow-ups. Exact date &amp; time reminders automatically show a live popup with sound alert.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="gold"
            size="sm"
            onClick={() => openCourierClientHistorySearch('', 'ALL')}
            icon={<Search className="w-4 h-4" />}
          >
            Search Client History
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchData}
            isLoading={isLoading}
            icon={<RefreshCw className="w-4 h-4" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={openShipmentPicker}
            icon={<Plus className="w-4 h-4" />}
          >
            Add Remark / Follow-up
          </Button>
        </div>
      </div>

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2 text-emerald-800 text-xs font-bold">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-700 text-xs font-bold">
          <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div
          onClick={() => setActiveFilter('DUE')}
          className={`rounded-xl border p-4 shadow-sm cursor-pointer transition ${
            stats.dueNowCount > 0
              ? 'border-red-300 bg-red-50/70 hover:border-red-400'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-red-700 block">
            Due / Overdue Now
          </span>
          <span className="text-2xl font-black text-red-800 mt-1 block">
            {stats.dueNowCount || 0}
          </span>
          <span className="text-[11px] text-red-600">Triggers live popup</span>
        </div>

        <div
          onClick={() => setActiveFilter('TODAY')}
          className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 shadow-sm cursor-pointer hover:border-amber-300 transition"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800 block">
            Scheduled Today
          </span>
          <span className="text-2xl font-black text-amber-900 mt-1 block">
            {stats.scheduledTodayCount || 0}
          </span>
          <span className="text-[11px] text-amber-700">Callbacks due today</span>
        </div>

        <div
          onClick={() => setActiveFilter('UPCOMING')}
          className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 shadow-sm cursor-pointer hover:border-blue-300 transition"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-800 block">
            Upcoming
          </span>
          <span className="text-2xl font-black text-blue-900 mt-1 block">
            {stats.upcomingCount || 0}
          </span>
          <span className="text-[11px] text-blue-700">Future reminders</span>
        </div>

        <div
          onClick={() => setActiveFilter('ALL')}
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm cursor-pointer hover:border-slate-300 transition"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
            Total Remarks
          </span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">
            {stats.totalRemarks || 0}
          </span>
          <span className="text-[11px] text-slate-500">All call logs saved</span>
        </div>

        <div
          onClick={() => setActiveFilter('COMPLETED')}
          className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-sm cursor-pointer hover:border-emerald-300 transition"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 block">
            Completed
          </span>
          <span className="text-2xl font-black text-emerald-800 mt-1 block">
            {stats.completedCount || 0}
          </span>
          <span className="text-[11px] text-emerald-600">Resolved follow-ups</span>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {[
              { id: 'ALL', label: 'All Remarks & Follow-ups', count: stats.totalRemarks },
              { id: 'DUE', label: 'Due & Overdue', count: stats.dueNowCount },
              { id: 'TODAY', label: "Today's Callbacks", count: stats.scheduledTodayCount },
              { id: 'UPCOMING', label: 'Upcoming', count: stats.upcomingCount },
              { id: 'COMPLETED', label: 'Completed', count: stats.completedCount },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id as any)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  activeFilter === tab.id
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-black/10">
                  {tab.count || 0}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            {remarks.length > 0 && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selection.isAllSelected}
                  onChange={selection.toggleAll}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                />
                <span>Select All ({remarks.length})</span>
              </label>
            )}
            <span className="text-xs text-slate-500 font-medium">
              Showing <strong className="text-slate-900">{remarks.length}</strong> record(s)
            </span>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by customer name, phone, order number, AWB, or remark text..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
          />
        </div>
      </div>

      <BulkActionBar
        selectedCount={selection.selectedCount}
        totalSelectableCount={selection.totalSelectableCount}
        onSelectAll={selection.selectAll}
        onClear={selection.clearSelection}
        itemLabel="remark"
        exportConfig={{
          data: selection.selectedItems,
          fileName: `Courier_Remarks_${activeFilter}`,
          sheetName: 'Courier Remarks',
          columns: [
            { header: 'Order Number', accessor: (r: any) => r.shipment?.order?.orderNumber || '' },
            { header: 'AWB', accessor: (r: any) => r.shipment?.trackingAwb || '' },
            { header: 'Customer', accessor: (r: any) => r.shipment?.order?.customer?.fullName || '' },
            { header: 'Phone', accessor: (r: any) => r.shipment?.order?.customer?.phoneNumber || '' },
            { header: 'Remark', accessor: 'remark' },
            { header: 'Status', accessor: 'status' },
            { header: 'Follow-Up Time', accessor: (r: any) => (r.followUpAt ? new Date(r.followUpAt).toLocaleString('en-IN') : '') },
          ],
        }}
      >
        <button
          type="button"
          disabled={isBulkRunning}
          onClick={handleBulkCompleteRemarks}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Mark Done</span>
        </button>
        <button
          type="button"
          disabled={isBulkRunning}
          onClick={() => handleBulkSnoozeRemarks(15)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-emerald-950 text-xs font-bold transition disabled:opacity-50 cursor-pointer"
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Snooze +15m</span>
        </button>
        <button
          type="button"
          disabled={isBulkRunning}
          onClick={() => handleBulkSnoozeRemarks(60)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Snooze +1 hr</span>
        </button>
      </BulkActionBar>

      {/* Remarks & Follow-ups List */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-xs text-slate-400">
            Loading client remarks and scheduled follow-ups...
          </div>
        ) : remarks.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-3">
            <BellRing className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No remarks or follow-ups in this view.</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Click <strong>Add Remark / Follow-up</strong> above or click the <strong>Remark</strong> button on any shipment in Out for Delivery, NDR &amp; Re-attempts, or RTO Orders.
            </p>
            <Button variant="primary" size="sm" onClick={openShipmentPicker} icon={<Plus className="w-4 h-4" />}>
              Add First Remark / Follow-up
            </Button>
          </div>
        ) : (
          remarks.map((item) => {
            const shipment = item.shipment;
            const order = shipment?.order;
            const cust = order?.customer;
            const isCod = order?.paymentMode === 'CASH_ON_DELIVERY';
            const total = order?.invoice?.grandTotal || order?.totalAmount || 0;
            const isCompleted = item.status === 'COMPLETED';
            const isDue =
              !isCompleted &&
              item.followUpAt &&
              new Date(item.followUpAt).getTime() <= Date.now();

            const isChecked = selection.isSelected(item.id);
            return (
              <div
                key={item.id}
                className={`rounded-xl border p-4 shadow-sm transition ${
                  isChecked
                    ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-400/40'
                    : isDue
                    ? 'border-red-300 ring-1 ring-red-200 bg-red-50/20'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Left: Checkbox + Client, Order, AWB, Remark */}
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => selection.toggleOne(item.id)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer shrink-0"
                      aria-label="Select remark"
                    />
                    <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-slate-900 text-sm">
                        {cust?.fullName || 'Customer'}
                      </span>
                      {cust?.phoneNumber && (
                        <a
                          href={`tel:${cust.phoneNumber}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-xs font-bold hover:bg-emerald-100"
                        >
                          <PhoneCall className="w-3 h-3" />
                          {cust.phoneNumber}
                        </a>
                      )}
                      <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                        {order?.orderNumber || 'N/A'}
                      </span>
                      {shipment?.trackingAwb && (
                        <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          <Truck className="w-3 h-3 text-blue-600" />
                          {shipment.trackingAwb}
                          <button
                            type="button"
                            onClick={() => copyAwb(shipment.trackingAwb)}
                            className="text-slate-400 hover:text-slate-700 cursor-pointer"
                            title="Copy AWB"
                          >
                            {copiedAwb === shipment.trackingAwb ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                          {shipment.trackingUrl && (
                            <a
                              href={shipment.trackingUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-600 hover:underline"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </span>
                      )}
                      <Badge variant={isCod ? 'warning' : 'success'} className="text-[10px]">
                        ₹{Number(total).toLocaleString('en-IN')} • {isCod ? 'COD' : 'PREPAID'}
                      </Badge>
                    </div>

                    {/* Written Remark Box */}
                    <div className="rounded-lg bg-slate-50 border border-slate-200/90 px-3 py-2 text-xs text-slate-800 font-medium leading-relaxed">
                      {item.remark}
                    </div>

                    {/* Meta & Follow-up Time */}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                      <span>
                        Added by{' '}
                        <strong className="text-slate-700">
                          {item.createdBy
                            ? `${item.createdBy.firstName} ${item.createdBy.lastName} (${item.createdBy.employeeCode})`
                            : 'Staff'}
                        </strong>{' '}
                        on{' '}
                        {new Date(item.createdAt).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </span>

                      {item.followUpAt ? (
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold border ${
                            isCompleted
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : isDue
                              ? 'bg-red-100 text-red-800 border-red-300 animate-pulse'
                              : 'bg-amber-100 text-amber-900 border-amber-300'
                          }`}
                        >
                          {isCompleted ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <BellRing className="w-3 h-3" />
                          )}
                          {isCompleted
                            ? 'Completed'
                            : isDue
                            ? 'Due Now'
                            : 'Live Popup Scheduled'}
                          :{' '}
                          {new Date(item.followUpAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-semibold">
                          Remark Only
                        </span>
                      )}
                    </div>
                  </div>
                  </div>

                  {/* Right: Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {shipment && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setRemarkShipment(shipment)}
                        className="border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 font-semibold text-xs flex items-center gap-1 cursor-pointer"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5 text-amber-700" />
                        <span>Add Remark</span>
                      </Button>
                    )}

                    {!isCompleted && item.followUpAt && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openRescheduleModal(item)}
                          className="text-xs flex items-center gap-1 cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                          <span>Reschedule</span>
                        </Button>

                        <Button
                          size="sm"
                          isLoading={actionBusyId === item.id}
                          onClick={() => handleMarkComplete(item.id)}
                          className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Mark Done</span>
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Shipment Picker Modal (Add New Remark / Follow-up) */}
      <Modal
        isOpen={isPickerOpen}
        onClose={() => setIsPickerOpen(false)}
        title="Select Shipment for Remark & Follow-up"
        description="Pick any consignment to write a call remark and schedule a live date/time reminder popup."
        maxWidth="2xl"
      >
        <div className="space-y-3 py-1">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder="Search order #, AWB, customer name, or phone..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {loadingShipments ? (
              <div className="p-6 text-center text-xs text-slate-400">Loading shipments...</div>
            ) : filteredPickerShipments.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">No matching shipments found.</div>
            ) : (
              filteredPickerShipments.map((s) => (
                <div
                  key={s.id}
                  className="p-3 flex items-center justify-between gap-3 hover:bg-emerald-50/50 transition"
                >
                  <div className="min-w-0 text-xs space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <strong className="text-slate-900">{s.order?.customer?.fullName || 'Customer'}</strong>
                      <span className="font-mono text-emerald-700 font-bold">
                        {s.order?.customer?.phoneNumber}
                      </span>
                      <span className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                        {s.order?.orderNumber}
                      </span>
                    </div>
                    <div className="text-slate-500 font-mono text-[11px]">
                      AWB: {s.trackingAwb} • {s.order?.customer?.city || 'India'}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => {
                      setIsPickerOpen(false);
                      setRemarkShipment(s);
                    }}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Select
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Reschedule Follow-up Modal */}
      <Modal
        isOpen={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title="Reschedule Live Follow-up Popup"
        description={`Choose a new exact date & time for ${rescheduleTarget?.shipment?.order?.customer?.fullName || 'Client'}`}
        maxWidth="md"
      >
        <form onSubmit={handleSaveReschedule} className="space-y-4 py-1">
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: '+15 min', mins: 15 },
              { label: '+30 min', mins: 30 },
              { label: '+1 hour', mins: 60 },
              { label: '+2 hours', mins: 120 },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  const dt = new Date(Date.now() + p.mins * 60 * 1000);
                  setRescheduleDate(toLocalDateStr(dt));
                  setRescheduleTime(toLocalTimeStr(dt));
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-amber-700" /> Date
              </label>
              <input
                type="date"
                value={rescheduleDate}
                min={toLocalDateStr(new Date())}
                onChange={(e) => setRescheduleDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-semibold"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-amber-700" /> Exact Time
              </label>
              <input
                type="time"
                value={rescheduleTime}
                onChange={(e) => setRescheduleTime(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-semibold"
                required
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button type="button" variant="outline" onClick={() => setRescheduleTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              isLoading={isRescheduling}
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold"
            >
              Update Live Reminder
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Remark & Follow-up Modal */}
      <CourierRemarkModal
        isOpen={Boolean(remarkShipment)}
        onClose={() => setRemarkShipment(null)}
        shipment={remarkShipment}
        onSuccess={() => {
          setSuccessMsg('Client remark saved & live follow-up reminder scheduled!');
          fetchData();
          setTimeout(() => setSuccessMsg(null), 4000);
        }}
      />
    </div>
  );
}
