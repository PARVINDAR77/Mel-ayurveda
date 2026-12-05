'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { DataTable, Column } from '../../../components/ui/data-table';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Modal } from '../../../components/ui/modal';
import { runBulkBatch } from '../../../hooks/use-bulk-selection';
import { OFDCallingModal } from '../../../components/operations/ofd-calling-modal';
import { CourierRemarkModal } from '../../../components/operations/courier-remark-modal';
import { openCourierClientHistorySearch } from '../../../components/operations/courier-client-history-modal';
import {
  CalendarClock,
  PhoneCall,
  Phone,
  Truck,
  Search,
  RefreshCw,
  Copy,
  Check,
  ExternalLink,
  AlertTriangle,
  MessageSquarePlus,
  BellRing,
  Clock,
  RotateCcw,
  CheckCircle2,
  Send,
} from 'lucide-react';

export default function NDRReattemptsPage() {
  const [activeTab, setActiveTab] = useState<'NDR_ACTION' | 'REATTEMPT' | 'UNREACHABLE' | 'ALL_ACTIVE'>('NDR_ACTION');
  const [shipments, setShipments] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedAwb, setCopiedAwb] = useState<string | null>(null);
  const [pushingNdrId, setPushingNdrId] = useState<string | null>(null);

  const [callingShipment, setCallingShipment] = useState<any | null>(null);
  const [remarkShipment, setRemarkShipment] = useState<any | null>(null);
  const [isBulkRunning, setIsBulkRunning] = useState(false);
  const [bulkRemarkTargets, setBulkRemarkTargets] = useState<any[]>([]);
  const [bulkRemarkClearFn, setBulkRemarkClearFn] = useState<(() => void) | null>(null);
  const [bulkRemarkText, setBulkRemarkText] = useState('');
  const [bulkFollowUpDate, setBulkFollowUpDate] = useState('');
  const [bulkFollowUpTime, setBulkFollowUpTime] = useState('');

  const handleBulkDelhiveryReattempt = async (selected: any[], clear: () => void) => {
    if (!window.confirm(`Submit Delhivery RE-ATTEMPT instruction for ${selected.length} selected shipment(s)?`)) return;
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(selected, (s) =>
        apiClient.post(`/delhivery/shipment/${s.id}/ndr-action`, {
          action: 'RE-ATTEMPT',
          remarks: s.ofdCallNotes || 'Bulk Delhivery NDR re-attempt requested by Courier Tracking',
        }),
      );
      if (res.succeeded === 0) {
        setSuccessMsg(null);
        setError(`Bulk Delhivery RE-ATTEMPT failed: ${res.errors[0] || 'Unknown error'}`);
      } else {
        setSuccessMsg(`Bulk Delhivery RE-ATTEMPT: ${res.succeeded} submitted${res.failed ? `, ${res.failed} failed` : ''}.`);
        if (res.failed > 0 && res.errors[0]) setError(`Partial failure: ${res.errors[0]}`);
      }
      clear();
      fetchShipments();
    } finally {
      setIsBulkRunning(false);
    }
  };

  const handleBulkRemarkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkRemarkText.trim() || bulkRemarkTargets.length === 0) return;
    const followUpAt =
      bulkFollowUpDate && bulkFollowUpTime
        ? new Date(`${bulkFollowUpDate}T${bulkFollowUpTime}:00`).toISOString()
        : undefined;
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(bulkRemarkTargets, (s) =>
        apiClient.post(`/dispatch/ofd/${s.id}/remarks`, {
          remark: bulkRemarkText.trim(),
          followUpAt,
        }),
      );
      if (res.succeeded === 0) {
        setSuccessMsg(null);
        setError(`Failed to save bulk remark: ${res.errors[0] || 'Unknown error'}`);
      } else {
        setSuccessMsg(`Bulk remark saved on ${res.succeeded} NDR shipment(s)${res.failed ? ` (${res.failed} failed)` : ''}.`);
        if (res.failed > 0 && res.errors[0]) setError(`Partial failure: ${res.errors[0]}`);
      }
      setBulkRemarkTargets([]);
      setBulkRemarkText('');
      setBulkFollowUpDate('');
      setBulkFollowUpTime('');
      bulkRemarkClearFn?.();
      fetchShipments();
    } finally {
      setIsBulkRunning(false);
    }
  };

  const fetchShipments = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await apiClient.get('/dispatch/ofd/queue?limit=150');
      setShipments(res.data?.data || res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchShipments();
  }, []);

  const copyAwb = (awb: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(awb);
      setCopiedAwb(awb);
      setTimeout(() => setCopiedAwb(null), 1800);
    }
  };

  const handleQuickDelhiveryReattempt = async (shipment: any) => {
    try {
      setPushingNdrId(shipment.id);
      setError(null);
      await apiClient.post(`/delhivery/shipment/${shipment.id}/ndr-action`, {
        action: 'RE-ATTEMPT',
        remarks: shipment.ofdCallNotes || 'Courier Tracking requested Delhivery delivery re-attempt',
      });
      setSuccessMsg(`Delhivery RE-ATTEMPT instruction submitted for AWB ${shipment.trackingAwb}!`);
      fetchShipments();
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setPushingNdrId(null);
    }
  };

  const isNdrCandidate = (s: any) => {
    if (s.status === 'DELIVERED' || s.ofdCallStatus === 'DELIVERED_CONFIRMED') return false;
    return (
      s.ofdCallStatus === 'RE_ATTEMPT_SCHEDULED' ||
      s.ofdCallStatus === 'CUSTOMER_UNREACHABLE' ||
      Boolean(s.pendingNdrAction) ||
      Boolean(s.delhiveryNslCode) ||
      (s.deliveryAttemptCount || 0) >= 1 ||
      (s.delhiveryStatusType || '').toUpperCase() === 'UD'
    );
  };

  const counts = useMemo(() => {
    const nonDelivered = shipments.filter(
      (s) => s.status !== 'DELIVERED' && s.ofdCallStatus !== 'DELIVERED_CONFIRMED',
    );
    return {
      ndrAction: nonDelivered.filter(isNdrCandidate).length,
      reattempt: nonDelivered.filter((s) => s.ofdCallStatus === 'RE_ATTEMPT_SCHEDULED').length,
      unreachable: nonDelivered.filter((s) => s.ofdCallStatus === 'CUSTOMER_UNREACHABLE').length,
      allActive: nonDelivered.length,
    };
  }, [shipments]);

  const filteredShipments = useMemo(() => {
    return shipments.filter((item) => {
      if (item.status === 'DELIVERED' || item.ofdCallStatus === 'DELIVERED_CONFIRMED') {
        return false;
      }

      if (activeTab === 'NDR_ACTION' && !isNdrCandidate(item)) return false;
      if (activeTab === 'REATTEMPT' && item.ofdCallStatus !== 'RE_ATTEMPT_SCHEDULED') return false;
      if (activeTab === 'UNREACHABLE' && item.ofdCallStatus !== 'CUSTOMER_UNREACHABLE') return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const awb = (item.trackingAwb || '').toLowerCase();
        const ord = (item.order?.orderNumber || '').toLowerCase();
        const name = (item.order?.customer?.fullName || '').toLowerCase();
        const phone = (item.order?.customer?.phoneNumber || '').toLowerCase();
        const city = (item.order?.customer?.city || '').toLowerCase();
        const nsl = (item.delhiveryNslCode || '').toLowerCase();
        return (
          awb.includes(q) ||
          ord.includes(q) ||
          name.includes(q) ||
          phone.includes(q) ||
          city.includes(q) ||
          nsl.includes(q)
        );
      }

      return true;
    });
  }, [shipments, activeTab, searchQuery]);

  const columns: Column<any>[] = [
    {
      key: 'order',
      header: 'Order & AWB',
      render: (row: any) => (
        <div className="space-y-1">
          <div className="font-bold text-slate-900 text-sm">
            {row.order?.orderNumber || 'N/A'}
          </div>
          <div className="flex items-center gap-1">
            <span className="font-mono text-xs font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
              {row.trackingAwb}
            </span>
            <button
              type="button"
              onClick={() => copyAwb(row.trackingAwb)}
              className="text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
              title="Copy AWB"
            >
              {copiedAwb === row.trackingAwb ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            {row.trackingUrl && (
              <a
                href={row.trackingUrl}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 hover:underline p-0.5"
                title="Track on Delhivery"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer Details',
      render: (row: any) => {
        const cust = row.order?.customer;
        return (
          <div className="space-y-0.5">
            <div className="font-semibold text-slate-900 text-sm">
              {cust?.fullName || 'Customer'}
            </div>
            <div className="flex items-center gap-2">
              <a
                href={`tel:${cust?.phoneNumber}`}
                className="text-xs font-mono font-bold text-emerald-700 hover:underline flex items-center gap-1"
              >
                <Phone className="w-3 h-3" />
                {cust?.phoneNumber || 'N/A'}
              </a>
              {cust?.city && <span className="text-xs text-slate-400">• {cust.city}</span>}
            </div>
            <div className="text-[11px] text-slate-500 truncate max-w-[200px]" title={cust?.address}>
              {cust?.address || 'Address on file'}
            </div>
          </div>
        );
      },
    },
    {
      key: 'ndrStatus',
      header: 'NDR / Re-Attempt Status',
      render: (row: any) => (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            {row.ofdCallStatus === 'RE_ATTEMPT_SCHEDULED' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                <CalendarClock className="w-3 h-3" /> Re-Attempt Scheduled
              </span>
            ) : row.ofdCallStatus === 'CUSTOMER_UNREACHABLE' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                <Clock className="w-3 h-3" /> Phone Unreachable
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                <Truck className="w-3 h-3" /> {row.delhiveryRawStatus || row.status}
              </span>
            )}
            {row.delhiveryNslCode && (
              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                NSL: {row.delhiveryNslCode}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500">
            Delivery Attempts: <strong>{row.deliveryAttemptCount || 0}</strong> • Calls:{' '}
            <strong>{row.ofdCallAttempts || 0}</strong>
          </div>
          {row.ofdRescheduleDate && (
            <div className="text-[11px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 inline-block">
              Re-attempt Date: {new Date(row.ofdRescheduleDate).toLocaleDateString('en-IN')}
            </div>
          )}
          {row.pendingNdrAction && (
            <div className="text-[10px] font-bold text-purple-800">
              Queued Delhivery NDR: {row.pendingNdrAction}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'remark',
      header: 'Latest Remark & Follow-up',
      render: (row: any) => {
        const latest = row.remarks?.[0];
        const openFollowUp = row.remarks?.find(
          (r: any) => r.followUpAt && r.status !== 'COMPLETED',
        );
        return (
          <div className="space-y-1 max-w-[230px]">
            {latest ? (
              <p className="text-xs text-slate-700 line-clamp-2 font-medium" title={latest.remark}>
                {latest.remark}
              </p>
            ) : row.ofdCallNotes ? (
              <p className="text-xs text-slate-600 line-clamp-2">{row.ofdCallNotes}</p>
            ) : (
              <span className="text-[11px] text-slate-400 italic">No remark added yet</span>
            )}
            {openFollowUp?.followUpAt && (
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                <BellRing className="w-3 h-3" />
                {new Date(openFollowUp.followUpAt).toLocaleString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: true,
                })}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row: any) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <Button
            size="sm"
            onClick={() => setCallingShipment(row)}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Call Client</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRemarkShipment(row)}
            className="border-amber-300 bg-amber-50/70 hover:bg-amber-100 text-amber-900 font-semibold text-xs flex items-center gap-1 cursor-pointer"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>Remark</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            isLoading={pushingNdrId === row.id}
            onClick={() => handleQuickDelhiveryReattempt(row)}
            className="border-blue-200 text-blue-700 hover:bg-blue-50 text-xs flex items-center gap-1 cursor-pointer"
            title="Send Official Delhivery NDR Re-Attempt Instruction"
          >
            <Send className="w-3 h-3" />
            <span>Re-Attempt</span>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-amber-600 text-white rounded-xl shadow-sm">
            <CalendarClock className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              NDR &amp; Re-attempts Section
            </h1>
            <p className="text-xs sm:text-sm text-slate-500">
              Manage undelivered parcels, schedule Delhivery delivery re-attempts, log client call remarks, and set live follow-up reminders.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="primary"
            size="sm"
            onClick={() => openCourierClientHistorySearch('', 'ALL')}
            icon={<Search className="w-4 h-4" />}
          >
            Search Client History
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchShipments}
            isLoading={isLoading}
            icon={<RefreshCw className="w-4 h-4" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2 text-emerald-800 text-xs font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-700 text-xs font-semibold">
          <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
          <span>{error}</span>
        </div>
      )}

      {/* Tabs + Search */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {[
              { id: 'NDR_ACTION', label: 'NDR Action Queue', count: counts.ndrAction },
              { id: 'REATTEMPT', label: 'Re-Attempt Scheduled', count: counts.reattempt },
              { id: 'UNREACHABLE', label: 'Unreachable Clients', count: counts.unreachable },
              { id: 'ALL_ACTIVE', label: 'All Active Consignments', count: counts.allActive },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-black/10">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-red-50 text-red-800 border border-red-200">
            <Truck className="w-3.5 h-3.5 text-red-700" />
            Official Carrier: Delhivery
          </span>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by customer name, phone, order #, AWB, city, or Delhivery NSL code..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
          />
        </div>
      </div>

      {/* NDR Data Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <DataTable
          columns={columns}
          data={filteredShipments}
          isLoading={isLoading}
          emptyMessage="No NDR or re-attempt consignments found in this tab."
          selectable
          bulkItemLabel="NDR shipment"
          exportConfig={{
            fileName: `NDR_Reattempts_${activeTab}`,
            sheetName: 'NDR Queue',
            columns: [
              { header: 'Order Number', accessor: (r: any) => r.order?.orderNumber || '' },
              { header: 'AWB', accessor: 'trackingAwb' },
              { header: 'Customer', accessor: (r: any) => r.order?.customer?.fullName || '' },
              { header: 'Phone', accessor: (r: any) => r.order?.customer?.phoneNumber || '' },
              { header: 'City', accessor: (r: any) => r.order?.customer?.city || '' },
              { header: 'NSL Code', accessor: (r: any) => r.delhiveryNslCode || '' },
              { header: 'OFD Call Status', accessor: (r: any) => r.ofdCallStatus || '' },
              { header: 'Attempts', accessor: (r: any) => r.deliveryAttemptCount || 0 },
            ],
          }}
          bulkActions={(selected, clear) => (
            <>
              <button
                type="button"
                disabled={isBulkRunning}
                onClick={() => handleBulkDelhiveryReattempt(selected, clear)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Delhivery Re-Attempt</span>
              </button>
              <button
                type="button"
                disabled={isBulkRunning}
                onClick={() => {
                  setBulkRemarkTargets(selected);
                  setBulkRemarkClearFn(() => clear);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-emerald-950 text-xs font-bold transition disabled:opacity-50 cursor-pointer"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>Add Remark / Follow-up</span>
              </button>
            </>
          )}
        />
      </div>

      <Modal
        isOpen={bulkRemarkTargets.length > 0}
        onClose={() => setBulkRemarkTargets([])}
        title={`Bulk Add NDR Remark (${bulkRemarkTargets.length} Shipments)`}
        description="Log a remark and optional exact-time follow-up popup across all selected NDR consignments."
      >
        <form onSubmit={handleBulkRemarkSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase text-slate-700 mb-1">
              Remark Text <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={bulkRemarkText}
              onChange={(e) => setBulkRemarkText(e.target.value)}
              placeholder="e.g. Client asked for re-attempt tomorrow afternoon..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-slate-700 mb-1">Follow-Up Date</label>
              <input
                type="date"
                value={bulkFollowUpDate}
                onChange={(e) => setBulkFollowUpDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-700 mb-1">Exact Time</label>
              <input
                type="time"
                value={bulkFollowUpTime}
                onChange={(e) => setBulkFollowUpTime(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setBulkRemarkTargets([])}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isBulkRunning}>
              Save Bulk Remark ({bulkRemarkTargets.length})
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modals */}
      <OFDCallingModal
        isOpen={Boolean(callingShipment)}
        onClose={() => setCallingShipment(null)}
        shipment={callingShipment}
        onSuccess={() => {
          setSuccessMsg('NDR call outcome & follow-up saved successfully!');
          fetchShipments();
          setTimeout(() => setSuccessMsg(null), 4000);
        }}
      />

      <CourierRemarkModal
        isOpen={Boolean(remarkShipment)}
        onClose={() => setRemarkShipment(null)}
        shipment={remarkShipment}
        onSuccess={() => {
          setSuccessMsg('Remark saved & live follow-up reminder scheduled!');
          fetchShipments();
          setTimeout(() => setSuccessMsg(null), 4000);
        }}
      />
    </div>
  );
}
