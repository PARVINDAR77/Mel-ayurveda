'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { Button } from '../ui/button';
import { CourierRemarkModal } from './courier-remark-modal';
import {
  Search,
  X,
  Phone,
  PhoneCall,
  MapPin,
  Package,
  Truck,
  History,
  Copy,
  Check,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Clock,
  Calendar,
  FileText,
  User,
  MessageSquarePlus,
  BellRing,
  ChevronDown,
  ChevronUp,
  Hash,
  Receipt,
  Sparkles,
} from 'lucide-react';

export type ClientHistorySearchType = 'ALL' | 'AWB' | 'ORDER' | 'PHONE';

const OPEN_EVENT_NAME = 'melayurveda:open-courier-client-history';

export function openCourierClientHistorySearch(
  initialQuery?: string,
  searchType: ClientHistorySearchType = 'ALL',
) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(OPEN_EVENT_NAME, {
      detail: { initialQuery: initialQuery || '', searchType },
    }),
  );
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

function formatCurrency(val?: number | string | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function getOrderStatusBadge(orderStatus?: string, shipmentStatus?: string) {
  if (orderStatus === 'CANCELLED' || shipmentStatus === 'CANCELLED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800 border border-red-300">
        <XCircle className="w-3 h-3" />
        {shipmentStatus === 'CANCELLED' ? 'Cancelled on Delhivery' : 'Cancelled'}
      </span>
    );
  }
  if (orderStatus === 'DELIVERED' || shipmentStatus === 'DELIVERED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
        <CheckCircle2 className="w-3 h-3" /> Delivered
      </span>
    );
  }
  if (
    orderStatus === 'RETURNED' ||
    shipmentStatus === 'RTO' ||
    shipmentStatus === 'RTO_IN_TRANSIT'
  ) {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-900 border border-orange-300">
        <RotateCcw className="w-3 h-3" /> {shipmentStatus === 'RTO_IN_TRANSIT' ? 'RTO In Transit' : 'RTO / Returned'}
      </span>
    );
  }
  if (shipmentStatus === 'OUT_FOR_DELIVERY') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-300">
        <Truck className="w-3 h-3" /> Out for Delivery
      </span>
    );
  }
  if (shipmentStatus === 'PENDING_NDR') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
        <AlertTriangle className="w-3 h-3" /> Pending NDR
      </span>
    );
  }
  if (orderStatus === 'SHIPPED' || shipmentStatus === 'IN_TRANSIT' || shipmentStatus === 'MANIFESTED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
        <Truck className="w-3 h-3" /> {(shipmentStatus || orderStatus || 'SHIPPED').replace(/_/g, ' ')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
      {(orderStatus || 'PENDING').replace(/_/g, ' ')}
    </span>
  );
}

interface CourierClientHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialQuery?: string;
  initialType?: ClientHistorySearchType;
}

export function CourierClientHistoryModal({
  isOpen,
  onClose,
  initialQuery = '',
  initialType = 'ALL',
}: CourierClientHistoryModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [searchType, setSearchType] = useState<ClientHistorySearchType>(initialType);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const [clients, setClients] = useState<any[]>([]);
  const [unmatchedLeads, setUnmatchedLeads] = useState<any[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [activeDetailTab, setActiveDetailTab] = useState<'orders' | 'remarks' | 'sales'>('orders');
  const [expandedScanOrderIds, setExpandedScanOrderIds] = useState<Record<string, boolean>>({});
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Nested CourierRemarkModal state
  const [remarkTargetShipment, setRemarkTargetShipment] = useState<any | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  const executeSearch = useCallback(
    async (qVal: string, typeVal: ClientHistorySearchType) => {
      const trimmed = qVal.trim();
      if (trimmed.length < 2) {
        setError('Please enter at least 2 characters (AWB, Order ID, or Mobile Number).');
        return;
      }

      try {
        setIsSearching(true);
        setError(null);
        setHasSearched(true);

        const params = new URLSearchParams();
        params.set('q', trimmed);
        params.set('type', typeVal);

        const res = await apiClient.get(`/dispatch/client-history/search?${params.toString()}`);
        const foundClients = res.data?.clients || [];
        const foundLeads = res.data?.unmatchedLeads || [];

        setClients(foundClients);
        setUnmatchedLeads(foundLeads);

        if (foundClients.length > 0) {
          const first = foundClients[0];
          setSelectedClientId(first.id);
          setActiveDetailTab('orders');
          // Auto-expand scans for the top/matched order
          const topOrderId = first.orders?.[0]?.id;
          setExpandedScanOrderIds(topOrderId ? { [topOrderId]: true } : {});
        } else {
          setSelectedClientId(null);
        }
      } catch (err: any) {
        setError(getErrorMessage(err));
      } finally {
        setIsSearching(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (initialQuery && initialQuery.trim().length >= 2) {
      setQuery(initialQuery);
      setSearchType(initialType);
      executeSearch(initialQuery, initialType);
    } else {
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [isOpen, initialQuery, initialType, executeSearch]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !remarkTargetShipment) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose, remarkTargetShipment]);

  if (!isOpen) return null;

  const selectedClient = clients.find((c) => c.id === selectedClientId) || clients[0] || null;

  const copyValue = (text: string) => {
    if (navigator.clipboard && text) {
      navigator.clipboard.writeText(text);
      setCopiedText(text);
      setTimeout(() => setCopiedText(null), 1600);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeSearch(query, searchType);
  };

  const toggleScans = (orderId: string) => {
    setExpandedScanOrderIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const allClientRemarks = selectedClient
    ? (selectedClient.orders || [])
        .flatMap((ord: any) =>
          (ord.shipment?.remarks || []).map((r: any) => ({
            ...r,
            orderNumber: ord.orderNumber,
            trackingAwb: ord.shipment?.trackingAwb,
            shipmentObj: ord.shipment
              ? {
                  ...ord.shipment,
                  order: {
                    orderNumber: ord.orderNumber,
                    customer: {
                      fullName: selectedClient.fullName,
                      phoneNumber: selectedClient.phoneNumber,
                      city: selectedClient.city,
                      address: selectedClient.address,
                    },
                  },
                }
              : null,
          })),
        )
        .sort(
          (a: any, b: any) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        )
    : [];

  const salesCallLogs = selectedClient?.lead?.callLogs || [];
  const postSalesFollowUps = selectedClient?.postSalesFollowUps || [];
  const totalSalesHistoryCount =
    salesCallLogs.length +
    postSalesFollowUps.reduce((acc: number, f: any) => acc + (f.logs?.length || 1), 0);

  const searchPlaceholder =
    searchType === 'AWB'
      ? 'Enter Delhivery AWB number (e.g. 36636310283710)...'
      : searchType === 'ORDER'
      ? 'Enter Order ID or Invoice # (e.g. MEL-ORD-2026-00109)...'
      : searchType === 'PHONE'
      ? 'Enter Client Mobile Number (e.g. 9979492464)...'
      : 'Search by AWB Number, Order ID, Mobile Number, or Client Name...';

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
        {/* Backdrop */}
        <div
          className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
          onClick={onClose}
        />

        {/* Modal Container */}
        <div className="relative z-10 w-full max-w-5xl max-h-[93vh] flex flex-col rounded-2xl bg-slate-50 shadow-2xl border border-slate-200 overflow-hidden">
          {/* Dark Brand Header */}
          <div className="bg-[#071912] px-5 py-4 flex items-center justify-between gap-3 border-b border-emerald-900/60 shrink-0">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-300">
                <History className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight flex items-center gap-2">
                  <span>Search Client History</span>
                  <span className="hidden sm:inline-flex text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30">
                    AWB • Order ID • Mobile
                  </span>
                </h2>
                <p className="text-xs text-slate-300">
                  Instant 360° lookup of orders, Delhivery tracking scans, OFD calls, remarks &amp; RTO history
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Search Controls Bar */}
          <div className="bg-white px-5 py-4 border-b border-slate-200 shrink-0 space-y-3">
            {/* Search Mode Selector */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                Search By:
              </span>
              {(
                [
                  { id: 'ALL', label: 'All (Smart)', icon: Sparkles },
                  { id: 'AWB', label: 'AWB Number', icon: Truck },
                  { id: 'ORDER', label: 'Order ID', icon: Hash },
                  { id: 'PHONE', label: 'Mobile Number', icon: Phone },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = searchType === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSearchType(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      active
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Input + Search Button */}
            <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full pl-10 pr-9 py-2.5 text-sm font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 focus:bg-white transition"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setError(null);
                      inputRef.current?.focus();
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Clear"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <Button
                type="submit"
                isLoading={isSearching}
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-5 py-2.5 rounded-xl flex items-center justify-center gap-2 shrink-0 cursor-pointer"
              >
                <Search className="w-4 h-4" />
                <span>Search History</span>
              </Button>
            </form>

            {error && (
              <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* Initial Guidance State */}
            {!hasSearched && !isSearching && (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-5">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                  <Search className="w-7 h-7" />
                </div>
                <div className="max-w-lg mx-auto">
                  <h3 className="text-base font-extrabold text-slate-900">
                    Look Up Complete Client &amp; Consignment History
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-500 mt-1">
                    Enter any <strong>Delhivery AWB</strong>, <strong>Order ID</strong>, or{' '}
                    <strong>Customer Mobile Number</strong> above to inspect every order, tracking scan, OFD call note, remark, and RTO record in one place.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl mx-auto text-left">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="flex items-center gap-2 text-emerald-700 font-bold text-xs mb-1">
                      <Truck className="w-4 h-4" /> By AWB Number
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Full or partial waybill e.g. <span className="font-mono font-semibold text-slate-700">36636310283710</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="flex items-center gap-2 text-blue-700 font-bold text-xs mb-1">
                      <Hash className="w-4 h-4" /> By Order ID / Bill #
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Order or Invoice code e.g. <span className="font-mono font-semibold text-slate-700">MEL-ORD-2026-00109</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="flex items-center gap-2 text-amber-700 font-bold text-xs mb-1">
                      <Phone className="w-4 h-4" /> By Mobile Number
                    </div>
                    <p className="text-[11px] text-slate-500">
                      10-digit or partial phone e.g. <span className="font-mono font-semibold text-slate-700">9979492464</span>
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Loading State */}
            {isSearching && (
              <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
                <div className="w-8 h-8 mx-auto border-3 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                <p className="text-sm font-semibold text-slate-600">
                  Searching orders, Delhivery AWBs, mobile records &amp; call remarks...
                </p>
              </div>
            )}

            {/* Empty Search Result */}
            {hasSearched && !isSearching && clients.length === 0 && unmatchedLeads.length === 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
                <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                  <Search className="w-6 h-6" />
                </div>
                <h3 className="text-base font-bold text-slate-800">
                  No Client History Found for &ldquo;{query}&rdquo;
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Double-check the AWB number, Order ID, or 10-digit Mobile Number, or switch the search mode to <strong>All (Smart)</strong>.
                </p>
              </div>
            )}

            {/* Multiple Matched Clients Switcher */}
            {!isSearching && clients.length > 1 && (
              <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {clients.length} Matching Clients Found — Select Client to Inspect
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {clients.map((c) => {
                    const isSelected = selectedClient?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedClientId(c.id);
                          setActiveDetailTab('orders');
                          const topOrd = c.orders?.[0]?.id;
                          setExpandedScanOrderIds(topOrd ? { [topOrd]: true } : {});
                        }}
                        className={`shrink-0 text-left px-3.5 py-2 rounded-xl border transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500'
                            : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="font-bold text-xs text-slate-900">{c.fullName}</div>
                        <div className="text-[11px] font-mono text-emerald-700">{c.phoneNumber}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {c.summary?.totalOrders || 0} orders • Matched {c.matchContext?.matchedBy}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Selected Client 360° History */}
            {!isSearching && selectedClient && (
              <div className="space-y-4">
                {/* Client Profile + KPI Banner */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                  <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-lg font-black text-slate-900">
                          {selectedClient.fullName}
                        </h3>
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                          {selectedClient.customerCode}
                        </span>
                        {selectedClient.matchContext?.matchedBy && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                            <CheckCircle2 className="w-3 h-3" />
                            Matched via {selectedClient.matchContext.matchedBy.replace('_', ' ')}
                            {selectedClient.matchContext.matchedAwb
                              ? `: ${selectedClient.matchContext.matchedAwb}`
                              : selectedClient.matchContext.matchedOrderNumber
                              ? `: ${selectedClient.matchContext.matchedOrderNumber}`
                              : ''}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 flex-wrap text-xs">
                        <a
                          href={`tel:${selectedClient.phoneNumber}`}
                          className="inline-flex items-center gap-1.5 font-mono font-bold text-emerald-700 hover:underline bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                          {selectedClient.phoneNumber}
                        </a>
                        <button
                          type="button"
                          onClick={() => copyValue(selectedClient.phoneNumber)}
                          className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                          title="Copy Phone"
                        >
                          {copiedText === selectedClient.phoneNumber ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {selectedClient.alternatePhone && (
                          <a
                            href={`tel:${selectedClient.alternatePhone}`}
                            className="inline-flex items-center gap-1 font-mono text-slate-600 hover:text-emerald-700 hover:underline"
                          >
                            <Phone className="w-3 h-3" /> Alt: {selectedClient.alternatePhone}
                          </a>
                        )}
                        {selectedClient.lead?.assignedTo && (
                          <span className="inline-flex items-center gap-1 text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                            <User className="w-3 h-3 text-slate-500" />
                            Sales:{' '}
                            <strong>
                              {selectedClient.lead.assignedTo.firstName}{' '}
                              {selectedClient.lead.assignedTo.lastName}
                            </strong>
                          </span>
                        )}
                      </div>

                      <div className="flex items-start gap-1.5 text-xs text-slate-600">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>
                          {[
                            selectedClient.address,
                            selectedClient.city,
                            selectedClient.state,
                            selectedClient.pincode,
                          ]
                            .filter(Boolean)
                            .join(', ') || 'No address on file'}
                        </span>
                      </div>
                    </div>

                    {/* Lifetime KPIs */}
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 shrink-0">
                      <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-center">
                        <div className="text-[10px] font-bold uppercase text-slate-500">Orders</div>
                        <div className="text-base font-black text-slate-900">
                          {selectedClient.summary?.totalOrders || 0}
                        </div>
                      </div>
                      <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-center">
                        <div className="text-[10px] font-bold uppercase text-emerald-700">Delivered</div>
                        <div className="text-base font-black text-emerald-800">
                          {selectedClient.summary?.deliveredOrders || 0}
                        </div>
                      </div>
                      <div className="rounded-xl bg-blue-50 border border-blue-200 px-3 py-2 text-center">
                        <div className="text-[10px] font-bold uppercase text-blue-700">In Transit</div>
                        <div className="text-base font-black text-blue-800">
                          {selectedClient.summary?.inTransitOrOfdOrders || 0}
                        </div>
                      </div>
                      <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-center">
                        <div className="text-[10px] font-bold uppercase text-red-700">RTO / Canc.</div>
                        <div className="text-base font-black text-red-800">
                          {(selectedClient.summary?.rtoOrders || 0) +
                            (selectedClient.summary?.cancelledOrders || 0)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-center col-span-2 sm:col-span-1">
                        <div className="text-[10px] font-bold uppercase text-amber-800">Total Value</div>
                        <div className="text-sm font-black text-amber-950 mt-0.5">
                          {formatCurrency(selectedClient.summary?.totalSpent)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Detail Navigation Tabs */}
                  <div className="px-4 py-2.5 bg-slate-50 flex items-center gap-2 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setActiveDetailTab('orders')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                        activeDetailTab === 'orders'
                          ? 'bg-emerald-700 text-white shadow-xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>Orders &amp; Courier Tracking ({selectedClient.orders?.length || 0})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveDetailTab('remarks')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                        activeDetailTab === 'remarks'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      <span>Courier Remarks &amp; Follow-ups ({allClientRemarks.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveDetailTab('sales')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                        activeDetailTab === 'sales'
                          ? 'bg-blue-700 text-white shadow-xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>Sales &amp; Call History ({totalSalesHistoryCount})</span>
                    </button>
                  </div>
                </div>

                {/* TAB 1: ORDERS & COURIER TRACKING */}
                {activeDetailTab === 'orders' && (
                  <div className="space-y-3">
                    {(selectedClient.orders || []).length === 0 ? (
                      <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-500">
                        No orders placed yet for this client.
                      </div>
                    ) : (
                      selectedClient.orders.map((ord: any) => {
                        const shp = ord.shipment;
                        const scans = shp?.scanEvents || [];
                        const remarks = shp?.remarks || [];
                        const returns = ord.returns || [];
                        const isScansOpen = Boolean(expandedScanOrderIds[ord.id]);
                        const isCancelled =
                          ord.status === 'CANCELLED' || shp?.status === 'CANCELLED';

                        return (
                          <div
                            key={ord.id}
                            className={`bg-white rounded-2xl border shadow-xs overflow-hidden ${
                              ord.isSearchMatch
                                ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                                : isCancelled
                                ? 'border-red-200'
                                : 'border-slate-200'
                            }`}
                          >
                            {/* Order Header Row */}
                            <div
                              className={`px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                                ord.isSearchMatch
                                  ? 'bg-emerald-50/70 border-emerald-200'
                                  : isCancelled
                                  ? 'bg-red-50/50 border-red-100'
                                  : 'bg-slate-50/70 border-slate-100'
                              }`}
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                {ord.isSearchMatch && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-700 text-white">
                                    Matched Search
                                  </span>
                                )}
                                <span className="font-mono font-black text-sm text-slate-900">
                                  {ord.orderNumber}
                                </span>
                                {getOrderStatusBadge(ord.status, shp?.status)}
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                    ord.paymentMode === 'CASH_ON_DELIVERY'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  }`}
                                >
                                  {ord.paymentMode === 'CASH_ON_DELIVERY' ? 'COD' : ord.paymentMode} •{' '}
                                  {ord.paymentStatus}
                                </span>
                                {ord.invoice?.invoiceNumber && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                                    <Receipt className="w-3 h-3 text-slate-400" />
                                    {ord.invoice.invoiceNumber}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-3 text-xs">
                                <span className="text-slate-500 flex items-center gap-1">
                                  <Calendar className="w-3.5 h-3.5" />
                                  {formatDateIst(ord.createdAt)}
                                </span>
                                <span className="font-black text-slate-900 text-sm">
                                  {formatCurrency(ord.totalAmount)}
                                </span>
                              </div>
                            </div>

                            {/* Order Body */}
                            <div className="p-4 space-y-3">
                              {/* Products + Booked By */}
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-slate-500">Products:</span>
                                  {(ord.items || []).map((it: any) => (
                                    <span
                                      key={it.id}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-semibold border border-slate-200"
                                    >
                                      {it.product?.name || 'Formulation'} × {it.quantity}
                                    </span>
                                  ))}
                                </div>
                                {ord.createdBy && (
                                  <span className="text-[11px] text-slate-500 shrink-0">
                                    Booked by:{' '}
                                    <strong className="text-slate-700">
                                      {ord.createdBy.firstName} {ord.createdBy.lastName} (
                                      {ord.createdBy.employeeCode})
                                    </strong>
                                  </span>
                                )}
                              </div>

                              {/* Shipment & Delhivery Box */}
                              {shp ? (
                                <div
                                  className={`rounded-xl border p-3.5 space-y-3 ${
                                    shp.status === 'CANCELLED'
                                      ? 'bg-red-50/60 border-red-200'
                                      : 'bg-slate-50/80 border-slate-200'
                                  }`}
                                >
                                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                                    <div className="space-y-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[11px] font-bold uppercase text-slate-500">
                                          {shp.courierPartner || 'Delhivery'} AWB:
                                        </span>
                                        <span
                                          className={`font-mono text-xs font-extrabold px-2.5 py-0.5 rounded border ${
                                            shp.status === 'CANCELLED'
                                              ? 'bg-red-100 text-red-800 border-red-300 line-through'
                                              : 'bg-white text-slate-900 border-slate-300'
                                          }`}
                                        >
                                          {shp.trackingAwb}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => copyValue(shp.trackingAwb)}
                                          className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                          title="Copy AWB"
                                        >
                                          {copiedText === shp.trackingAwb ? (
                                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                                          ) : (
                                            <Copy className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                        {shp.trackingUrl && (
                                          <a
                                            href={shp.trackingUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:underline"
                                          >
                                            Track Live <ExternalLink className="w-3 h-3" />
                                          </a>
                                        )}
                                        {shp.delhiveryNslCode && (
                                          <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-800 border border-red-200">
                                            Code: {shp.delhiveryNslCode}
                                          </span>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-3 flex-wrap text-[11px] text-slate-600">
                                        {shp.delhiveryRawStatus && (
                                          <span>
                                            Courier Status:{' '}
                                            <strong className="text-slate-900">
                                              {shp.delhiveryRawStatus}
                                            </strong>
                                          </span>
                                        )}
                                        {shp.lastScanLocation && (
                                          <span>
                                            Last Hub:{' '}
                                            <strong className="text-slate-800">
                                              {shp.lastScanLocation}
                                            </strong>
                                          </span>
                                        )}
                                        {shp.lastScanAt && (
                                          <span>Updated: {formatDateTimeIst(shp.lastScanAt)}</span>
                                        )}
                                      </div>

                                      {shp.delhiveryInstructions && (
                                        <div
                                          className={`text-xs font-semibold ${
                                            shp.status === 'CANCELLED'
                                              ? 'text-red-700'
                                              : 'text-slate-700'
                                          }`}
                                        >
                                          Delhivery Note: {shp.delhiveryInstructions}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          setRemarkTargetShipment({
                                            ...shp,
                                            order: {
                                              orderNumber: ord.orderNumber,
                                              customer: {
                                                fullName: selectedClient.fullName,
                                                phoneNumber: selectedClient.phoneNumber,
                                                city: selectedClient.city,
                                                address: selectedClient.address,
                                              },
                                            },
                                          })
                                        }
                                        className="border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 font-bold text-xs flex items-center gap-1 cursor-pointer"
                                      >
                                        <MessageSquarePlus className="w-3.5 h-3.5 text-amber-700" />
                                        <span>Add Remark / Follow-up</span>
                                      </Button>
                                    </div>
                                  </div>

                                  {/* OFD Calling Summary Bar */}
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200/80 text-[11px]">
                                    <div>
                                      <span className="text-slate-400 block">OFD Call Status</span>
                                      <strong className="text-slate-800">
                                        {(shp.ofdCallStatus || 'PENDING_CALL').replace(/_/g, ' ')}
                                      </strong>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 block">OFD Calls / Attempts</span>
                                      <strong className="text-slate-800">
                                        {shp.ofdCallAttempts || 0} calls • {shp.deliveryAttemptCount || 0}{' '}
                                        delivery tries
                                      </strong>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 block">Dispatched / Delivered</span>
                                      <strong className="text-slate-800">
                                        {shp.deliveredAt
                                          ? `Del: ${formatDateIst(shp.deliveredAt)}`
                                          : shp.dispatchedAt
                                          ? `Disp: ${formatDateIst(shp.dispatchedAt)}`
                                          : '—'}
                                      </strong>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 block">Latest OFD Note</span>
                                      <strong
                                        className="text-slate-800 truncate block"
                                        title={shp.ofdCallNotes || shp.ofdCustomerReason || ''}
                                      >
                                        {shp.ofdCallNotes || shp.ofdCustomerReason || 'None'}
                                      </strong>
                                    </div>
                                  </div>

                                  {/* Scan Events Accordion */}
                                  {scans.length > 0 && (
                                    <div className="pt-2 border-t border-slate-200/80">
                                      <button
                                        type="button"
                                        onClick={() => toggleScans(ord.id)}
                                        className="w-full flex items-center justify-between text-xs font-bold text-emerald-800 hover:text-emerald-900 cursor-pointer"
                                      >
                                        <span className="flex items-center gap-1.5">
                                          <Truck className="w-3.5 h-3.5" />
                                          Delhivery Live Scan Timeline ({scans.length} scans)
                                        </span>
                                        {isScansOpen ? (
                                          <ChevronUp className="w-4 h-4" />
                                        ) : (
                                          <ChevronDown className="w-4 h-4" />
                                        )}
                                      </button>

                                      {isScansOpen && (
                                        <div className="mt-2.5 space-y-2 pl-3 border-l-2 border-emerald-200">
                                          {scans.map((sc: any) => (
                                            <div
                                              key={sc.id}
                                              className="bg-white rounded-lg border border-slate-200 px-3 py-2 text-xs"
                                            >
                                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                  <span className="font-bold text-slate-900">
                                                    {sc.status}
                                                  </span>
                                                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                                    {sc.statusType}
                                                    {sc.statusCode || sc.nslCode
                                                      ? ` • ${sc.statusCode || sc.nslCode}`
                                                      : ''}
                                                  </span>
                                                </div>
                                                <span className="text-[11px] text-slate-500">
                                                  {formatDateTimeIst(sc.scanDateTime)}
                                                </span>
                                              </div>
                                              {(sc.scannedLocation || sc.instructions) && (
                                                <div className="text-[11px] text-slate-600 mt-0.5">
                                                  {sc.scannedLocation && (
                                                    <span className="font-medium">
                                                      {sc.scannedLocation}
                                                    </span>
                                                  )}
                                                  {sc.scannedLocation && sc.instructions ? ' — ' : ''}
                                                  {sc.instructions && <span>{sc.instructions}</span>}
                                                </div>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {/* Inline Remarks Preview for this Shipment */}
                                  {remarks.length > 0 && (
                                    <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                                      <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                                        <BellRing className="w-3.5 h-3.5 text-amber-600" />
                                        Courier Remarks ({remarks.length})
                                      </div>
                                      {remarks.slice(0, 3).map((rm: any) => (
                                        <div
                                          key={rm.id}
                                          className="bg-white rounded-lg border border-amber-200/80 px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                                        >
                                          <div>
                                            <p className="text-slate-800 font-medium">{rm.remark}</p>
                                            <div className="text-[10px] text-slate-500 mt-0.5">
                                              By {rm.createdBy?.firstName} {rm.createdBy?.lastName} •{' '}
                                              {formatDateTimeIst(rm.createdAt)}
                                            </div>
                                          </div>
                                          {rm.followUpAt && (
                                            <span
                                              className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                                rm.status === 'COMPLETED'
                                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                  : 'bg-amber-100 text-amber-900 border-amber-300'
                                              }`}
                                            >
                                              <Clock className="w-3 h-3" />
                                              {rm.status === 'COMPLETED' ? 'Done: ' : 'Follow-up: '}
                                              {formatDateTimeIst(rm.followUpAt)}
                                            </span>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500 flex items-center gap-2">
                                  <Truck className="w-4 h-4 text-slate-400" />
                                  <span>No courier shipment / AWB generated for this order yet.</span>
                                </div>
                              )}

                              {/* RTO / Return Cases */}
                              {returns.length > 0 && (
                                <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3 space-y-1.5">
                                  <div className="text-xs font-bold text-orange-900 flex items-center gap-1.5">
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    Return / RTO History ({returns.length})
                                  </div>
                                  {returns.map((ret: any) => (
                                    <div
                                      key={ret.id}
                                      className="bg-white rounded-lg border border-orange-200/80 p-2.5 text-xs space-y-1"
                                    >
                                      <div className="flex items-center justify-between gap-2 flex-wrap">
                                        <span className="font-mono font-bold text-orange-900">
                                          {ret.returnCode} • {(ret.status || '').replace(/_/g, ' ')}
                                        </span>
                                        <span className="text-[11px] text-slate-500">
                                          Reason: <strong>{(ret.returnReason || '').replace(/_/g, ' ')}</strong>
                                          {ret.isRestocked ? ' • Restocked' : ''}
                                        </span>
                                      </div>
                                      {(ret.customerRemarks || ret.callNotes) && (
                                        <p className="text-[11px] text-slate-600">
                                          {ret.customerRemarks || ret.callNotes}
                                        </p>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Order Notes (e.g. Cancellation Notes) */}
                              {ord.notes && (
                                <div className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200 flex items-start gap-1.5">
                                  <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                  <span className="whitespace-pre-line">{ord.notes}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {/* TAB 2: ALL COURIER REMARKS & FOLLOW-UPS */}
                {activeDetailTab === 'remarks' && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                    {allClientRemarks.length === 0 ? (
                      <div className="py-8 text-center text-xs text-slate-500">
                        No courier tracking remarks recorded for this client yet.
                      </div>
                    ) : (
                      allClientRemarks.map((rm: any) => (
                        <div
                          key={rm.id}
                          className="rounded-xl border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-bold text-slate-900">
                                {rm.orderNumber}
                              </span>
                              {rm.trackingAwb && (
                                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                  AWB: {rm.trackingAwb}
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  rm.status === 'COMPLETED'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-100 text-amber-900 border-amber-300'
                                }`}
                              >
                                {rm.status}
                              </span>
                            </div>
                            <p className="text-sm text-slate-800 font-medium">{rm.remark}</p>
                            <div className="text-[11px] text-slate-500">
                              Logged by {rm.createdBy?.firstName} {rm.createdBy?.lastName} (
                              {rm.createdBy?.employeeCode}) on {formatDateTimeIst(rm.createdAt)}
                              {rm.followUpAt && (
                                <span className="ml-2 font-semibold text-amber-800">
                                  • Follow-up: {formatDateTimeIst(rm.followUpAt)}
                                </span>
                              )}
                            </div>
                          </div>

                          {rm.shipmentObj && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setRemarkTargetShipment(rm.shipmentObj)}
                              className="shrink-0 border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold cursor-pointer"
                            >
                              <MessageSquarePlus className="w-3.5 h-3.5 mr-1" />
                              Add Remark
                            </Button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* TAB 3: SALES & RESELL CALL HISTORY */}
                {activeDetailTab === 'sales' && (
                  <div className="space-y-3">
                    {selectedClient.lead && (
                      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div className="font-bold text-sm text-slate-900">
                            Original Consultation Lead: {selectedClient.lead.leadCode}
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                            {selectedClient.lead.status}
                          </span>
                        </div>
                        {selectedClient.lead.productInterest && (
                          <p className="text-xs text-slate-600">
                            <strong>Product / Health Focus:</strong>{' '}
                            {selectedClient.lead.productInterest}
                          </p>
                        )}
                        {selectedClient.lead.customerRequirements && (
                          <p className="text-xs text-slate-600">
                            <strong>Requirements / Notes:</strong>{' '}
                            {selectedClient.lead.customerRequirements}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                        Sales Consultation Call Logs ({salesCallLogs.length})
                      </h4>
                      {salesCallLogs.length === 0 ? (
                        <p className="text-xs text-slate-500">No sales call logs recorded.</p>
                      ) : (
                        <div className="space-y-2">
                          {salesCallLogs.map((log: any) => (
                            <div
                              key={log.id}
                              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="font-bold text-slate-900">
                                  {(log.callOutcome || '').replace(/_/g, ' ')}
                                </span>
                                <span className="text-[11px] text-slate-500">
                                  {log.caller?.firstName} {log.caller?.lastName} •{' '}
                                  {formatDateTimeIst(log.calledAt)}
                                </span>
                              </div>
                              {log.notes && (
                                <p className="text-slate-700 mt-1">{log.notes}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {postSalesFollowUps.length > 0 && (
                      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                          Resell Team Post-Sales Follow-ups ({postSalesFollowUps.length})
                        </h4>
                        <div className="space-y-2">
                          {postSalesFollowUps.map((fu: any) => (
                            <div
                              key={fu.id}
                              className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="font-bold text-emerald-900">
                                  {fu.campaignObjective} ({fu.status})
                                </span>
                                <span className="text-[11px] text-slate-500">
                                  {fu.assignedTo?.firstName} {fu.assignedTo?.lastName} •{' '}
                                  {formatDateTimeIst(fu.scheduledTime)}
                                </span>
                              </div>
                              {(fu.logs || []).map((lg: any) => (
                                <div
                                  key={lg.id}
                                  className="bg-white rounded-lg border border-emerald-100 p-2 text-[11px] text-slate-700"
                                >
                                  <strong>{lg.disposition}:</strong> {lg.consultationNotes}
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Unconverted Leads Fallback (when searched by Mobile) */}
            {!isSearching && unmatchedLeads.length > 0 && (
              <div className="bg-white rounded-2xl border border-blue-200 p-4 space-y-3">
                <div className="text-xs font-extrabold uppercase tracking-wider text-blue-800">
                  Matching Sales Leads (No Order Placed Yet) — {unmatchedLeads.length}
                </div>
                <div className="space-y-2.5">
                  {unmatchedLeads.map((ld) => (
                    <div
                      key={ld.id}
                      className="rounded-xl border border-blue-100 bg-blue-50/40 p-3.5 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900 text-sm">
                            {ld.customerName}
                          </span>
                          <span className="font-mono text-[11px] bg-white px-2 py-0.5 rounded border border-blue-200 text-blue-800">
                            {ld.leadCode}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                            {ld.status}
                          </span>
                        </div>
                        <a
                          href={`tel:${ld.phoneNumber}`}
                          className="font-mono font-bold text-emerald-700 hover:underline flex items-center gap-1"
                        >
                          <Phone className="w-3.5 h-3.5" /> {ld.phoneNumber}
                        </a>
                      </div>
                      <div className="text-slate-600">
                        {[ld.address, ld.city, ld.state].filter(Boolean).join(', ') || 'No address'}
                        {ld.assignedTo && (
                          <span className="ml-2">
                            • Sales:{' '}
                            <strong>
                              {ld.assignedTo.firstName} {ld.assignedTo.lastName}
                            </strong>
                          </span>
                        )}
                      </div>
                      {ld.callLogs?.length > 0 && (
                        <div className="pt-1.5 space-y-1">
                          {ld.callLogs.slice(0, 3).map((cl: any) => (
                            <div
                              key={cl.id}
                              className="bg-white rounded border border-slate-200 px-2.5 py-1.5 text-[11px]"
                            >
                              <strong>{(cl.callOutcome || '').replace(/_/g, ' ')}</strong> (
                              {formatDateTimeIst(cl.calledAt)}): {cl.notes || 'No notes'}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Nested Courier Remark Modal (rendered after main overlay so it stacks cleanly on top) */}
      {remarkTargetShipment && (
        <div className="relative z-[70]">
          <CourierRemarkModal
            isOpen={Boolean(remarkTargetShipment)}
            onClose={() => setRemarkTargetShipment(null)}
            shipment={remarkTargetShipment}
            onSuccess={() => {
              setRemarkTargetShipment(null);
              if (query.trim().length >= 2) {
                executeSearch(query, searchType);
              }
            }}
          />
        </div>
      )}
    </>
  );
}

/**
 * Header trigger button + global Panel 05 listener (supports Ctrl+K and page-level Search Client History buttons)
 */
export function CourierClientHistoryTrigger() {
  const [isOpen, setIsOpen] = useState(false);
  const [initialQuery, setInitialQuery] = useState('');
  const [initialType, setInitialType] = useState<ClientHistorySearchType>('ALL');

  useEffect(() => {
    const handleCustomOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      setInitialQuery(detail.initialQuery || '');
      setInitialType(detail.searchType || 'ALL');
      setIsOpen(true);
    };

    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setInitialQuery('');
        setInitialType('ALL');
        setIsOpen(true);
      }
    };

    window.addEventListener(OPEN_EVENT_NAME, handleCustomOpen);
    window.addEventListener('keydown', handleShortcut);
    return () => {
      window.removeEventListener(OPEN_EVENT_NAME, handleCustomOpen);
      window.removeEventListener('keydown', handleShortcut);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setInitialQuery('');
          setInitialType('ALL');
          setIsOpen(true);
        }}
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-100 border border-emerald-400/40 text-xs font-bold shadow-xs transition cursor-pointer"
        title="Search Client History by AWB, Order ID, or Mobile Number (Ctrl+K)"
      >
        <Search className="w-3.5 h-3.5 text-amber-300" />
        <span className="hidden sm:inline">Search Client History</span>
        <span className="sm:hidden">Search</span>
        <span className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-black/35 text-[10px] font-mono text-amber-300/90 border border-emerald-500/30">
          AWB / Order / Mobile
        </span>
      </button>

      <CourierClientHistoryModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        initialQuery={initialQuery}
        initialType={initialType}
      />
    </>
  );
}
