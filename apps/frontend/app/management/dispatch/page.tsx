'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { DataTable, Column } from '../../../components/ui/data-table';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Modal } from '../../../components/ui/modal';
import { Drawer } from '../../../components/ui/drawer';
import { ExportButton } from '../../../components/ui/export-button';
import { ExcelColumnDef } from '../../../lib/export-excel';
import {
  getDefaultManualCourierPartner,
  getPaymentModeLabel,
  getPaymentModeShortLabel,
  isNonDelhiveryPaymentMode,
} from '../../../lib/payment-mode';
import {
  Truck,
  PlusCircle,
  RefreshCw,
  ExternalLink,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Package,
  Clock,
  MapPin,
  Phone,
  ShieldCheck,
  Send,
  Search,
  Filter,
  Eye,
  Copy,
  Check,
  FileText,
  History,
  RotateCcw,
  Sparkles,
  ChevronRight,
  ArrowRight,
  CheckCircle,
  Printer,
  Zap,
  Radio,
  X,
} from 'lucide-react';

export default function CourierDispatchPage() {
  // Main view tab: 'READY' = Orders Awaiting Dispatch, 'HISTORY' = Dispatch History & Consignments
  const [activeViewTab, setActiveViewTab] = useState<'READY' | 'HISTORY'>('READY');

  const [shipments, setShipments] = useState<any[]>([]);
  const [readyOrders, setReadyOrders] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [historyCourierFilter, setHistoryCourierFilter] = useState<string>('ALL');
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [readySearchQuery, setReadySearchQuery] = useState('');

  const [isLoadingShipments, setIsLoadingShipments] = useState(true);
  const [isLoadingReady, setIsLoadingReady] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedAwb, setCopiedAwb] = useState<string | null>(null);

  // Manifest Consignment Modal state
  const [isManifestModalOpen, setIsManifestModalOpen] = useState(false);
  const [manifestMode, setManifestMode] = useState<'DELHIVERY_API' | 'MANUAL'>('DELHIVERY_API');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [courierPartner, setCourierPartner] = useState('Delhivery');
  const [trackingAwb, setTrackingAwb] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [shippingMode, setShippingMode] = useState<'Surface' | 'Express'>('Surface');
  const [weightGrams, setWeightGrams] = useState<number>(500);
  const [lengthCm, setLengthCm] = useState<number>(20);
  const [widthCm, setWidthCm] = useState<number>(15);
  const [heightCm, setHeightCm] = useState<number>(10);
  const [ewbn, setEwbn] = useState<string>('');
  const [pinCheck, setPinCheck] = useState<any | null>(null);
  const [rateEstimate, setRateEstimate] = useState<any | null>(null);
  const [isCheckingLogistics, setIsCheckingLogistics] = useState(false);
  const [manifestSearchQuery, setManifestSearchQuery] = useState('');
  const [isSelectingManifestOrder, setIsSelectingManifestOrder] = useState(false);
  const [isManifesting, setIsManifesting] = useState(false);

  // Bulk Manifest Selection state
  const [selectedReadyIds, setSelectedReadyIds] = useState<string[]>([]);
  const [isBulkManifesting, setIsBulkManifesting] = useState(false);

  // Sync Tracking & Label Printing & Cancel state
  const [isSyncingTracking, setIsSyncingTracking] = useState(false);
  const [printingShipmentId, setPrintingShipmentId] = useState<string | null>(null);
  const [cancellingShipmentId, setCancellingShipmentId] = useState<string | null>(null);

  // Delhivery Pickup Request (PUR) Modal state
  const [isPurModalOpen, setIsPurModalOpen] = useState(false);
  const [purDate, setPurDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [purTime, setPurTime] = useState('15:00:00');
  const [purExpectedCount, setPurExpectedCount] = useState<number>(10);
  const [isSubmittingPur, setIsSubmittingPur] = useState(false);

  // Update Status Modal state
  const [selectedShipment, setSelectedShipment] = useState<any | null>(null);
  const [newStatus, setNewStatus] = useState<'IN_TRANSIT' | 'DELIVERED' | 'RTO'>('IN_TRANSIT');
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // Inspect Consignment Drawer state
  const [inspectingShipment, setInspectingShipment] = useState<any | null>(null);
  const [drawerFeedback, setDrawerFeedback] = useState<{
    type: 'error' | 'success';
    message: string;
  } | null>(null);

  // Active Delhivery Config & Unfiltered KPI Totals (so filters never mutate KPI cards)
  const [delhiveryConfig, setDelhiveryConfig] = useState<{
    pickupWarehouseName?: string;
    originPincode?: string;
    environment?: string;
  } | null>(null);
  const [kpiTotals, setKpiTotals] = useState<{
    total: number;
    inTransit: number;
    delivered: number;
  } | null>(null);

  const fetchDelhiveryConfig = async () => {
    try {
      const res = await apiClient.get('/delhivery/config');
      setDelhiveryConfig(res.data || null);
    } catch {
      // Non-blocking
    }
  };

  const fetchReadyOrders = async () => {
    try {
      setIsLoadingReady(true);
      const res = await apiClient.get('/dispatch/ready-orders');
      setReadyOrders(res.data || []);
    } catch (err: any) {
      // Quiet fail if network hiccups
    } finally {
      setIsLoadingReady(false);
    }
  };

  const fetchShipments = async () => {
    try {
      setIsLoadingShipments(true);
      setError(null);
      const params = new URLSearchParams();
      if (statusFilter && statusFilter !== 'ALL') {
        params.append('status', statusFilter);
      }
      params.append('limit', '100');

      const res = await apiClient.get(`/dispatch?${params.toString()}`);
      const list = res.data?.data || res.data || [];
      setShipments(list);

      // Update unfiltered KPI totals whenever viewing ALL consignments
      if (!statusFilter || statusFilter === 'ALL') {
        setKpiTotals({
          total: list.length,
          inTransit: list.filter(
            (s: any) => s.status === 'IN_TRANSIT' || s.status === 'MANIFESTED',
          ).length,
          delivered: list.filter((s: any) => s.status === 'DELIVERED').length,
        });
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingShipments(false);
    }
  };

  const refreshAll = () => {
    fetchReadyOrders();
    fetchShipments();
    fetchDelhiveryConfig();
  };

  useEffect(() => {
    fetchReadyOrders();
    fetchDelhiveryConfig();
  }, []);

  useEffect(() => {
    fetchShipments();
  }, [statusFilter]);

  const copyToClipboard = (text: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedAwb(text);
      setTimeout(() => setCopiedAwb(null), 2200);
    }
  };

  const openManifestForOrder = (order: any) => {
    const isManualOnly = isNonDelhiveryPaymentMode(order?.paymentMode);
    setSelectedOrderId(order.id);
    setManifestMode(isManualOnly ? 'MANUAL' : 'DELHIVERY_API');
    setCourierPartner(isManualOnly ? getDefaultManualCourierPartner(order.paymentMode) : 'Delhivery');
    setTrackingAwb('');
    setTrackingUrl('');
    setShippingMode('Surface');
    setWeightGrams(500);
    setIsManifestModalOpen(true);
  };

  const openGeneralManifestModal = () => {
    if (readyOrders.length > 0) {
      openManifestForOrder(readyOrders[0]);
    } else {
      setSelectedOrderId('');
      setManifestMode('DELHIVERY_API');
      setCourierPartner('Delhivery');
      setTrackingAwb('');
      setTrackingUrl('');
      setIsManifestModalOpen(true);
    }
  };

  // Fetch live Delhivery pincode serviceability & rate estimate when order changes in Manifest Modal
  useEffect(() => {
    if (!isManifestModalOpen || !selectedOrderId) {
      setPinCheck(null);
      setRateEstimate(null);
      return;
    }
    const ord = readyOrders.find((o) => o.id === selectedOrderId);
    if (isNonDelhiveryPaymentMode(ord?.paymentMode)) {
      setPinCheck(null);
      setRateEstimate(null);
      setIsCheckingLogistics(false);
      return;
    }
    const pin = String(ord?.customer?.pincode || '').replace(/\D/g, '');
    if (pin.length !== 6) {
      setPinCheck({ configured: true, serviceable: false, remarks: 'Customer pincode missing or not 6 digits' });
      setRateEstimate(null);
      return;
    }

    let cancelled = false;
    setIsCheckingLogistics(true);
    Promise.all([
      apiClient.get(`/delhivery/serviceability/${pin}`).catch(() => ({ data: null })),
      apiClient
        .get(
          `/delhivery/rate-estimate?destinationPin=${pin}&weightGrams=${weightGrams}&paymentMode=${
            ord?.paymentMode || 'CASH_ON_DELIVERY'
          }`,
        )
        .catch(() => ({ data: null })),
    ])
      .then(([pinRes, rateRes]) => {
        if (cancelled) return;
        setPinCheck(pinRes.data);
        setRateEstimate(rateRes.data);
      })
      .finally(() => {
        if (!cancelled) setIsCheckingLogistics(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isManifestModalOpen, selectedOrderId, weightGrams, readyOrders]);

  const handleManifestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderId) return;

    try {
      setIsManifesting(true);
      setError(null);

      if (manifestMode === 'DELHIVERY_API') {
        const res = await apiClient.post(`/delhivery/manifest/${selectedOrderId}`, {
          shippingMode,
          weightGrams: Number(weightGrams) || 500,
          lengthCm: Number(lengthCm) || 20,
          widthCm: Number(widthCm) || 15,
          heightCm: Number(heightCm) || 10,
          ewbn: ewbn.trim() || undefined,
        });
        setSuccessMsg(
          `Delhivery B2C Consignment Manifested! Live AWB Assigned: ${res.data?.trackingAwb} (${shippingMode}).`,
        );
      } else {
        const res = await apiClient.post(`/dispatch/${selectedOrderId}`, {
          courierPartner,
          trackingAwb: trackingAwb.trim().toUpperCase(),
          trackingUrl: trackingUrl.trim() || undefined,
        });
        setSuccessMsg(
          `Manual Consignment manifested with ${courierPartner} (AWB: ${res.data?.trackingAwb}). Order moved to SHIPPED.`,
        );
      }

      setIsManifestModalOpen(false);
      refreshAll();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsManifesting(false);
    }
  };

  const handleBulkManifestDelhivery = async () => {
    if (selectedReadyIds.length === 0) return;
    try {
      setIsBulkManifesting(true);
      setError(null);
      const res = await apiClient.post('/delhivery/manifest-bulk', {
        orderIds: selectedReadyIds,
        shippingMode: 'Surface',
        weightGrams: 500,
      });
      const d = res.data;
      if (d.failedCount > 0) {
        setError(
          `Bulk Manifest partial result: ${d.succeededCount} succeeded, ${d.failedCount} failed (${d.failed[0]?.error || ''})`,
        );
      } else {
        setSuccessMsg(
          `Successfully manifested ${d.succeededCount} order(s) on Delhivery B2C!`,
        );
      }
      setSelectedReadyIds([]);
      refreshAll();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsBulkManifesting(false);
    }
  };

  const handleSyncLiveTracking = async (shipmentId?: string) => {
    try {
      setIsSyncingTracking(true);
      setError(null);
      const res = await apiClient.post('/delhivery/sync-tracking', {
        shipmentId,
      });
      setSuccessMsg(
        `Delhivery Live Tracking Synchronized (${res.data?.updated ?? 0} consignment(s) refreshed).`,
      );
      refreshAll();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSyncingTracking(false);
    }
  };

  const handlePrintShippingLabel = async (shipment: any, size: '4R' | 'A4' = '4R') => {
    try {
      setPrintingShipmentId(shipment.id);
      setError(null);
      setDrawerFeedback(null);
      const res = await apiClient.get(`/delhivery/shipment/${shipment.id}/label?size=${size}`);
      if (res.data?.pdfDownloadUrl) {
        window.open(res.data.pdfDownloadUrl, '_blank', 'noopener,noreferrer');
        setDrawerFeedback({
          type: 'success',
          message: `Opened Delhivery ${size} shipping label PDF for AWB ${shipment.trackingAwb}.`,
        });
      } else {
        const msg = 'Delhivery did not return a PDF label URL for this waybill yet (live-manifested Delhivery AWBs generate official PDFs automatically).';
        setError(msg);
        setDrawerFeedback({ type: 'error', message: msg });
      }
    } catch (err: any) {
      const msg = getErrorMessage(err);
      setError(msg);
      setDrawerFeedback({ type: 'error', message: msg });
    } finally {
      setPrintingShipmentId(null);
    }
  };

  const handleCancelDelhiveryShipment = async (shipment: any) => {
    try {
      setCancellingShipmentId(shipment.id);
      setError(null);
      setDrawerFeedback(null);
      const res = await apiClient.post(`/delhivery/shipment/${shipment.id}/cancel`, {});
      setSuccessMsg(
        `Delhivery Shipment ${shipment.trackingAwb} cancelled (${res.data.newStatus}).`,
      );
      setInspectingShipment(null);
      refreshAll();
    } catch (err: any) {
      const msg = getErrorMessage(err);
      setError(msg);
      setDrawerFeedback({ type: 'error', message: msg });
    } finally {
      setCancellingShipmentId(null);
    }
  };

  const handleRaisePickupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSubmittingPur(true);
      setError(null);
      const res = await apiClient.post('/delhivery/pickup-request', {
        pickupDate: purDate,
        pickupTime: purTime,
        expectedPackageCount: Number(purExpectedCount) || 1,
      });
      setSuccessMsg(
        `Delhivery Warehouse Pickup Request (PUR ${res.data?.pickupId || ''}) scheduled for ${purDate} at ${purTime}!`,
      );
      setIsPurModalOpen(false);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmittingPur(false);
    }
  };

  const openUpdateStatusModal = (shipment: any) => {
    setSelectedShipment(shipment);
    setNewStatus('DELIVERED');
  };

  const handleUpdateStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedShipment) return;

    try {
      setIsUpdatingStatus(true);
      setError(null);
      await apiClient.patch(`/dispatch/${selectedShipment.id}/status`, {
        status: newStatus,
      });

      setSuccessMsg(
        `Shipment ${selectedShipment.trackingAwb} updated to ${newStatus}. Order status & inventory synchronized.`,
      );
      setSelectedShipment(null);
      if (inspectingShipment && inspectingShipment.id === selectedShipment.id) {
        setInspectingShipment({ ...inspectingShipment, status: newStatus });
      }
      refreshAll();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const getCourierBadge = (courier: string) => {
    const c = (courier || '').toLowerCase();
    if (!c || c.includes('delhivery')) {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-red-50 text-red-700 border border-red-200 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap">
          {courier && courier.toLowerCase() !== 'delhivery' ? courier : 'Delhivery'}
        </span>
      );
    }
    if (c.includes('india') && c.includes('post')) {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-orange-50 text-orange-800 border border-orange-200 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap">
          {courier}
        </span>
      );
    }
    if (c.includes('nandan')) {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap">
          {courier}
        </span>
      );
    }
    if (c.includes('face')) {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-teal-50 text-teal-800 border border-teal-200 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap">
          {courier}
        </span>
      );
    }
    // Safe read-only fallback for any legacy historical shipment already in DB
    return (
      <span className="inline-flex items-center gap-1 rounded bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap">
        {courier}
      </span>
    );
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'MANIFESTED':
        return <Badge variant="info">MANIFESTED</Badge>;
      case 'NOT_PICKED':
        return <Badge variant="warning">NOT PICKED</Badge>;
      case 'IN_TRANSIT':
      case 'PICKED_UP':
        return <Badge variant="warning">IN TRANSIT</Badge>;
      case 'OUT_FOR_DELIVERY':
        return <Badge variant="info">OUT FOR DELIVERY</Badge>;
      case 'PENDING_NDR':
        return <Badge variant="danger">NDR ACTION NEEDED</Badge>;
      case 'DELIVERED':
        return <Badge variant="success">DELIVERED</Badge>;
      case 'RTO_IN_TRANSIT':
        return <Badge variant="danger">RTO IN TRANSIT</Badge>;
      case 'RTO':
        return <Badge variant="danger">RTO / RETURNED</Badge>;
      case 'CANCELLED':
        return <Badge variant="danger">CANCELLED ON DELHIVERY</Badge>;
      default:
        return <Badge variant="slate">{status}</Badge>;
    }
  };

  // Filtered Ready Orders
  const filteredReadyOrders = useMemo(() => {
    if (!readySearchQuery.trim()) return readyOrders;
    const q = readySearchQuery.toLowerCase();
    return readyOrders.filter((ord) => {
      const orderNum = (ord.orderNumber || '').toLowerCase();
      const name = (ord.customer?.fullName || '').toLowerCase();
      const phone = (ord.customer?.phoneNumber || '').toLowerCase();
      const city = (ord.customer?.city || '').toLowerCase();
      const state = (ord.customer?.state || '').toLowerCase();
      return (
        orderNum.includes(q) ||
        name.includes(q) ||
        phone.includes(q) ||
        city.includes(q) ||
        state.includes(q)
      );
    });
  }, [readyOrders, readySearchQuery]);

  // Filtered Ready Orders for Manifest Modal Search
  const filteredManifestOrders = useMemo(() => {
    if (!manifestSearchQuery.trim()) return readyOrders;
    const q = manifestSearchQuery.toLowerCase();
    return readyOrders.filter((ord: any) => {
      const orderNum = (ord.orderNumber || '').toLowerCase();
      const name = (ord.customer?.fullName || '').toLowerCase();
      const phone = (ord.customer?.phoneNumber || '').toLowerCase();
      const city = (ord.customer?.city || '').toLowerCase();
      return orderNum.includes(q) || name.includes(q) || phone.includes(q) || city.includes(q);
    });
  }, [readyOrders, manifestSearchQuery]);

  const selectedManifestOrder = useMemo(() => {
    return readyOrders.find((o) => o.id === selectedOrderId) || null;
  }, [readyOrders, selectedOrderId]);

  // Filtered Dispatch History Shipments (Hide CANCELLED from Active Dispatches unless Cancelled tab selected)
  const filteredShipments = useMemo(() => {
    return shipments.filter((item) => {
      if (statusFilter === 'ALL' && (item.status === 'CANCELLED' || item.order?.status === 'CANCELLED')) {
        return false;
      }
      // Courier filter
      if (historyCourierFilter !== 'ALL' && item.courierPartner !== historyCourierFilter) {
        return false;
      }
      // Search query filter
      if (!historySearchQuery.trim()) return true;
      const q = historySearchQuery.toLowerCase();
      const awb = (item.trackingAwb || '').toLowerCase();
      const courier = (item.courierPartner || '').toLowerCase();
      const orderNum = (item.order?.orderNumber || '').toLowerCase();
      const invNum = (item.order?.invoice?.invoiceNumber || '').toLowerCase();
      const customerName = (item.order?.customer?.fullName || '').toLowerCase();
      const phone = (item.order?.customer?.phoneNumber || '').toLowerCase();
      const city = (item.order?.customer?.city || '').toLowerCase();
      const state = (item.order?.customer?.state || '').toLowerCase();

      return (
        awb.includes(q) ||
        courier.includes(q) ||
        orderNum.includes(q) ||
        invNum.includes(q) ||
        customerName.includes(q) ||
        phone.includes(q) ||
        city.includes(q) ||
        state.includes(q)
      );
    });
  }, [shipments, statusFilter, historyCourierFilter, historySearchQuery]);

  // History shipment columns
  const shipmentColumns: Column<any>[] = [
    {
      key: 'trackingAwb',
      header: 'AWB & Courier Logistics',
      render: (item) => (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="font-mono font-bold text-xs text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-300">
              {item.trackingAwb}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                copyToClipboard(item.trackingAwb);
              }}
              className="text-slate-400 hover:text-slate-700 p-0.5 rounded transition"
              title="Copy AWB Tracking Number"
            >
              {copiedAwb === item.trackingAwb ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            {item.trackingUrl && (
              <a
                href={item.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-forest-700 hover:text-forest-900 hover:underline bg-forest-50 px-1.5 py-0.5 rounded border border-forest-200"
                title="Track Parcel on Courier Network"
              >
                <span>Track</span>
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
          </div>
          <div>{getCourierBadge(item.courierPartner)}</div>
        </div>
      ),
    },
    {
      key: 'orderNumber',
      header: 'Order & Invoice Reference',
      render: (item) => (
        <div className="space-y-0.5">
          <span className="font-mono font-bold text-slate-900 text-xs block">
            {item.order?.orderNumber}
          </span>
          {item.order?.invoice?.invoiceNumber ? (
            <span className="font-mono text-[10px] text-emerald-800 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200 block w-fit">
              Tax Inv: {item.order.invoice.invoiceNumber}
            </span>
          ) : (
            <span className="font-mono text-[10px] text-slate-400 block">Inv: Standard</span>
          )}
          <span className="text-[11px] font-semibold text-slate-600 block">
            ₹{Number(item.order?.totalAmount || 0).toFixed(2)} •{' '}
            {getPaymentModeShortLabel(item.order?.paymentMode)}
          </span>
        </div>
      ),
    },
    {
      key: 'destination',
      header: 'Recipient & Destination',
      render: (item) => (
        <div className="space-y-0.5">
          <span className="font-bold text-slate-900 text-xs block">
            {item.order?.customer?.fullName || 'Customer'}
          </span>
          {item.order?.customer?.phoneNumber && (
            <span className="flex items-center gap-1 text-[11px] text-slate-500 font-mono">
              <Phone className="h-3 w-3 text-slate-400" />
              {item.order.customer.phoneNumber}
            </span>
          )}
          <span
            className="text-[10px] text-slate-500 block truncate max-w-[200px]"
            title={
              [
                item.order?.customer?.address,
                item.order?.customer?.city,
                item.order?.customer?.state,
                item.order?.customer?.pincode,
              ]
                .filter(Boolean)
                .join(', ') || 'Gujarat'
            }
          >
            {[item.order?.customer?.city, item.order?.customer?.state]
              .filter(Boolean)
              .join(', ') || 'Gujarat'}
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Delivery Status',
      render: (item) => getStatusBadge(item.status),
    },
    {
      key: 'timestamps',
      header: 'Dispatch & Delivery Timeline',
      render: (item) => (
        <div className="text-xs text-slate-600 font-mono space-y-1">
          <div className="flex items-center gap-1 text-slate-500">
            <Calendar className="h-3 w-3 text-slate-400" />
            <span>Shipped: {new Date(item.dispatchedAt || item.createdAt).toLocaleDateString()}</span>
          </div>
          {item.deliveredAt ? (
            <div className="flex items-center gap-1 text-emerald-700 font-bold text-[11px]">
              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
              <span>Delivered: {new Date(item.deliveredAt).toLocaleDateString()}</span>
            </div>
          ) : (
            <span className="text-[10px] text-amber-600 block font-medium">In Transit</span>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Consignment Actions',
      className: 'text-right',
      render: (item) => (
        <div className="flex items-center justify-end gap-1.5">
          {(item.courierPartner || '').toLowerCase().includes('delhivery') &&
            item.status !== 'CANCELLED' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePrintShippingLabel(item, '4R')}
                isLoading={printingShipmentId === item.id}
                icon={<Printer className="h-3 w-3 text-emerald-700" />}
                title="Download / Print Delhivery 4R Thermal Barcode Label"
              >
                4R Label
              </Button>
            )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setInspectingShipment(item)}
            icon={<Eye className="h-3 w-3" />}
            title="Inspect Full Consignment Details"
          >
            Inspect
          </Button>
          {item.status !== 'DELIVERED' && item.status !== 'RTO' && item.status !== 'CANCELLED' && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => openUpdateStatusModal(item)}
              icon={<Truck className="h-3 w-3" />}
              title="Update Transit / Delivery Status"
            >
              Update
            </Button>
          )}
          {item.status === 'RTO' && (
            <Link href="/management/returns">
              <Button
                variant="outline"
                size="sm"
                icon={<RotateCcw className="h-3 w-3" />}
                className="border-red-300 text-red-700 hover:bg-red-50"
                title="View in Returns & RTO Desk"
              >
                Return File
              </Button>
            </Link>
          )}
        </div>
      ),
    },
  ];

  const readyDispatchExportColumns: ExcelColumnDef[] = [
    { header: 'Order Reference', accessor: 'orderNumber' },
    { header: 'Order Date', accessor: (o: any) => o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-IN') : '' },
    { header: 'Patient Name', accessor: 'customer.fullName' },
    { header: 'Contact Phone', accessor: 'customer.phoneNumber' },
    { header: 'Shipping Address', accessor: (o: any) => o.customer?.address || o.shippingAddress || '' },
    { header: 'City', accessor: 'customer.city' },
    { header: 'State', accessor: 'customer.state' },
    { header: 'Pincode', accessor: 'customer.pincode' },
    { header: 'Prescribed Items', accessor: (o: any) => o.items?.map((it: any) => `${it.product?.name || it.productName || 'Item'} (x${it.quantity})`).join(', ') || '' },
    { header: 'Total Value (₹)', accessor: (o: any) => Number(o.grandTotal || o.totalAmount || 0) },
    { header: 'Payment Mode', accessor: (o: any) => getPaymentModeLabel(o.paymentMode) },
    { header: 'Invoice Reference', accessor: (o: any) => o.invoice?.invoiceNumber || 'Standard' },
  ];

  const dispatchHistoryExportColumns: ExcelColumnDef[] = [
    { header: 'Consignment AWB', accessor: (s: any) => s.trackingAwb || s.trackingNumber || '' },
    { header: 'Courier Partner', accessor: 'courierPartner' },
    { header: 'Order Reference', accessor: 'order.orderNumber' },
    { header: 'Tax Invoice Number', accessor: (s: any) => s.order?.invoice?.invoiceNumber || '' },
    { header: 'Patient Name', accessor: 'order.customer.fullName' },
    { header: 'Contact Phone', accessor: 'order.customer.phoneNumber' },
    { header: 'City', accessor: 'order.customer.city' },
    { header: 'State', accessor: 'order.customer.state' },
    { header: 'Pincode', accessor: 'order.customer.pincode' },
    { header: 'Consignment Value (₹)', accessor: (s: any) => Number(s.order?.totalAmount || 0) },
    { header: 'Payment Mode', accessor: (s: any) => getPaymentModeLabel(s.order?.paymentMode) },
    { header: 'Dispatch Status', accessor: 'status' },
    { header: 'Dispatched Date', accessor: (s: any) => s.dispatchedAt ? new Date(s.dispatchedAt).toLocaleString('en-IN') : '' },
    { header: 'Delivered Date', accessor: (s: any) => s.deliveredAt ? new Date(s.deliveredAt).toLocaleString('en-IN') : '' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-forest-800 uppercase tracking-widest">
              MEL-MGT-001
            </span>
            <Badge variant="role">Courier Dispatch Operations</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Logistics & Consignment Handover
          </h2>
          <p className="text-xs text-slate-500">
            Confirmed customer formulation orders automatically queue here for packaging, courier assignment, and AWB dispatch.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExportButton
            data={activeViewTab === 'READY' ? filteredReadyOrders : filteredShipments}
            columns={activeViewTab === 'READY' ? readyDispatchExportColumns : dispatchHistoryExportColumns}
            fileName={activeViewTab === 'READY' ? 'Melayurveda_Dispatch_Ready_Queue' : 'Melayurveda_Dispatch_Consignments_History'}
            sheetName={activeViewTab === 'READY' ? 'Awaiting Dispatch' : 'Dispatch History'}
            label={activeViewTab === 'READY' ? 'Export Ready Queue' : 'Export Consignments'}
          />

          <Link href="/management/returns">
            <Button
              variant="outline"
              size="sm"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
            >
              Returns & RTO Desk
            </Button>
          </Link>

          <Link href="/management/delhivery">
            <Button
              variant="outline"
              size="sm"
              icon={<Radio className="h-3.5 w-3.5 text-red-600" />}
            >
              Delhivery API Config
            </Button>
          </Link>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const manifestedCount = shipments.filter(
                (s) =>
                  (s.courierPartner || '').toLowerCase().includes('delhivery') &&
                  (s.status === 'MANIFESTED' || s.status === 'NOT_PICKED'),
              ).length;
              setPurExpectedCount(Math.max(1, manifestedCount));
              setIsPurModalOpen(true);
            }}
            icon={<Calendar className="h-3.5 w-3.5 text-amber-700" />}
          >
            Raise Pickup (PUR)
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => handleSyncLiveTracking()}
            isLoading={isSyncingTracking}
            icon={<Zap className="h-3.5 w-3.5 text-emerald-700" />}
          >
            Sync Live Tracking
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={refreshAll}
            isLoading={isLoadingShipments || isLoadingReady}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={openGeneralManifestModal}
            icon={<PlusCircle className="h-3.5 w-3.5" />}
          >
            Manifest Consignment
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="font-bold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="font-bold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Overview Stat Cards (Interactive Filters) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {/* Card 1: Awaiting Dispatch */}
        <div
          onClick={() => setActiveViewTab('READY')}
          className={`cursor-pointer rounded-xl border p-4 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
            activeViewTab === 'READY'
              ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-400/50'
              : 'border-amber-200 bg-amber-50/60 hover:bg-amber-50'
          }`}
          title="Click to view Orders Awaiting Dispatch"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-900 uppercase tracking-wider">
              Awaiting Dispatch
            </span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-black text-amber-950 font-mono">
            {readyOrders.length}
          </div>
          <p className="mt-0.5 text-[11px] text-amber-700 flex items-center justify-between">
            <span>Confirmed & waiting for courier</span>
            <ChevronRight className="h-3 w-3 opacity-60" />
          </p>
        </div>

        {/* Card 2: In Transit */}
        <div
          onClick={() => {
            setActiveViewTab('HISTORY');
            setStatusFilter('IN_TRANSIT');
          }}
          className={`cursor-pointer rounded-xl border p-4 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
            activeViewTab === 'HISTORY' && statusFilter === 'IN_TRANSIT'
              ? 'border-blue-400 bg-blue-50 ring-2 ring-blue-400/50'
              : 'border-blue-200 bg-blue-50/60 hover:bg-blue-50'
          }`}
          title="Click to filter Dispatch History by In Transit"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-blue-900 uppercase tracking-wider">
              In Transit
            </span>
            <Truck className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-black text-blue-950 font-mono">
            {kpiTotals
              ? kpiTotals.inTransit
              : shipments.filter((s) => s.status === 'IN_TRANSIT' || s.status === 'MANIFESTED')
                  .length}
          </div>
          <p className="mt-0.5 text-[11px] text-blue-700 flex items-center justify-between">
            <span>On the road with courier</span>
            <ChevronRight className="h-3 w-3 opacity-60" />
          </p>
        </div>

        {/* Card 3: Delivered */}
        <div
          onClick={() => {
            setActiveViewTab('HISTORY');
            setStatusFilter('DELIVERED');
          }}
          className={`cursor-pointer rounded-xl border p-4 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
            activeViewTab === 'HISTORY' && statusFilter === 'DELIVERED'
              ? 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-400/50'
              : 'border-emerald-200 bg-emerald-50/60 hover:bg-emerald-50'
          }`}
          title="Click to filter Dispatch History by Delivered"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-900 uppercase tracking-wider">
              Delivered
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-black text-emerald-950 font-mono">
            {kpiTotals
              ? kpiTotals.delivered
              : shipments.filter((s) => s.status === 'DELIVERED').length}
          </div>
          <p className="mt-0.5 text-[11px] text-emerald-700 flex items-center justify-between">
            <span>Fulfilled & customer delivered</span>
            <ChevronRight className="h-3 w-3 opacity-60" />
          </p>
        </div>

        {/* Card 4: Total Consignments / Dispatch History */}
        <div
          onClick={() => {
            setActiveViewTab('HISTORY');
            setStatusFilter('ALL');
          }}
          className={`cursor-pointer rounded-xl border p-4 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
            activeViewTab === 'HISTORY' && statusFilter === 'ALL'
              ? 'border-forest-600 bg-forest-50/40 ring-2 ring-forest-500/50'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
          title="Click to view All Previous Dispatch History"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Total Consignments
            </span>
            <Package className="h-4 w-4 text-slate-500" />
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 font-mono">
            {kpiTotals ? kpiTotals.total : shipments.length}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500 flex items-center justify-between">
            <span>All historical shipments</span>
            <ChevronRight className="h-3 w-3 opacity-60" />
          </p>
        </div>
      </div>

      {/* EXECUTIVE SEGMENTED TABS: Switch between Awaiting Queue and Dispatch History */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="bg-slate-100/90 p-1.5 rounded-2xl border border-slate-200/90 flex flex-wrap items-center gap-1.5 md:gap-2 shadow-2xs">
          <button
            type="button"
            onClick={() => setActiveViewTab('READY')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all ${
              activeViewTab === 'READY'
                ? 'bg-forest-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            <span>Orders Awaiting Dispatch</span>
            <span
              className={`ml-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                activeViewTab === 'READY'
                  ? 'bg-forest-800 text-forest-100'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {readyOrders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveViewTab('HISTORY')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all ${
              activeViewTab === 'HISTORY'
                ? 'bg-forest-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>Dispatch History & Consignments</span>
            <span
              className={`ml-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                activeViewTab === 'HISTORY'
                  ? 'bg-forest-800 text-forest-100'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {kpiTotals ? kpiTotals.total : shipments.length}
            </span>
          </button>
        </div>

        <div className="text-xs text-slate-500 font-medium">
          {activeViewTab === 'READY' ? (
            <span>Showing confirmed orders awaiting physical dispatch</span>
          ) : (
            <span>Audited log of previously dispatched consignments</span>
          )}
        </div>
      </div>

      {/* VIEW 1: ORDERS AWAITING DISPATCH */}
      {activeViewTab === 'READY' && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
                <Package className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <span>Orders Ready for Courier Dispatch</span>
                  {readyOrders.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white animate-pulse">
                      <span className="h-1.5 w-1.5 rounded-full bg-white" />
                      {readyOrders.length} Pending
                    </span>
                  )}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Orders confirmed by Courier Tracking or Admin Control that need physical packaging and courier handover.
                </p>
              </div>
            </div>

            {/* Ready Orders Search & Bulk Delhivery Action */}
            <div className="flex flex-wrap items-center gap-2">
              {(() => {
                const delhiveryEligibleReady = filteredReadyOrders.filter(
                  (o: any) => !isNonDelhiveryPaymentMode(o.paymentMode),
                );
                if (delhiveryEligibleReady.length === 0) return null;
                const allEligibleSelected =
                  selectedReadyIds.length === delhiveryEligibleReady.length &&
                  delhiveryEligibleReady.every((o: any) => selectedReadyIds.includes(o.id));
                return (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (allEligibleSelected) {
                        setSelectedReadyIds([]);
                      } else {
                        setSelectedReadyIds(delhiveryEligibleReady.map((o: any) => o.id));
                      }
                    }}
                  >
                    {allEligibleSelected
                      ? 'Clear Selection'
                      : `Select Delhivery (${delhiveryEligibleReady.length})`}
                  </Button>
                );
              })()}

              {selectedReadyIds.length > 0 && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleBulkManifestDelhivery}
                  isLoading={isBulkManifesting}
                  className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
                  icon={<Zap className="h-3.5 w-3.5" />}
                >
                  Bulk Manifest on Delhivery ({selectedReadyIds.length})
                </Button>
              )}

              <div className="relative w-full sm:w-64">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search pending orders..."
                  value={readySearchQuery}
                  onChange={(e) => setReadySearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-forest-600"
                />
              </div>
            </div>
          </div>

          {isLoadingReady ? (
            <div className="p-12 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="h-5 w-5 animate-spin text-forest-700" />
              <span>Loading confirmed orders queue...</span>
            </div>
          ) : filteredReadyOrders.length === 0 ? (
            <div className="p-12 text-center">
              <ShieldCheck className="mx-auto h-10 w-10 text-emerald-500 mb-2 opacity-80" />
              <p className="text-sm font-bold text-slate-800">
                {readyOrders.length === 0
                  ? 'All confirmed orders have been dispatched!'
                  : 'No orders match your search query.'}
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                {readyOrders.length === 0
                  ? 'When an order is approved and invoiced, it will automatically queue here for courier packaging and dispatch.'
                  : 'Try clearing your search keyword to view all pending orders.'}
              </p>
              {readyOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setReadySearchQuery('')}
                  className="mt-3 text-xs font-bold text-forest-700 hover:underline"
                >
                  Clear Search Filter
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto divide-y divide-slate-100">
              {filteredReadyOrders.map((ord: any) => {
                const customer = ord.customer;
                const isManualOnly = isNonDelhiveryPaymentMode(ord.paymentMode);
                const addressStr = [customer?.address, customer?.city, customer?.state, customer?.pincode]
                  .filter(Boolean)
                  .join(', ');

                return (
                  <div
                    key={ord.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={isManualOnly}
                          checked={!isManualOnly && selectedReadyIds.includes(ord.id)}
                          onChange={(e) => {
                            if (isManualOnly) return;
                            if (e.target.checked) {
                              setSelectedReadyIds([...selectedReadyIds, ord.id]);
                            } else {
                              setSelectedReadyIds(selectedReadyIds.filter((id) => id !== ord.id));
                            }
                          }}
                          className={`rounded border-slate-300 text-emerald-700 ${
                            isManualOnly ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                          }`}
                          title={
                            isManualOnly
                              ? `Delhivery bulk AWB disabled for ${getPaymentModeLabel(ord.paymentMode)}`
                              : 'Select for Bulk Delhivery Manifest'
                          }
                        />
                        <span className="font-mono text-xs font-black text-slate-900 bg-slate-100 px-2.5 py-0.5 rounded border border-slate-300">
                          {ord.orderNumber}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          Confirmed: {new Date(ord.updatedAt || ord.createdAt).toLocaleDateString()}
                        </span>
                        <Badge variant="success" className="text-[10px] py-0">
                          CONFIRMED
                        </Badge>
                        {ord.invoice?.invoiceNumber && (
                          <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            Inv: {ord.invoice.invoiceNumber}
                          </span>
                        )}
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                            isManualOnly
                              ? 'text-indigo-800 bg-indigo-50 border border-indigo-200'
                              : 'text-forest-800 bg-forest-50'
                          }`}
                        >
                          {getPaymentModeShortLabel(ord.paymentMode)} • ₹
                          {Number(ord.totalAmount).toFixed(2)}
                        </span>
                        {isManualOnly && (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                            No Delhivery AWB
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-4 text-xs text-slate-700 font-medium">
                        <span className="font-bold text-slate-900">{customer?.fullName}</span>
                        {customer?.phoneNumber && (
                          <span className="flex items-center gap-1 text-slate-500 text-[11px] font-mono">
                            <Phone className="h-3 w-3 text-slate-400" />
                            {customer.phoneNumber}
                          </span>
                        )}
                      </div>

                      <div className="flex items-start gap-1 text-[11px] text-slate-500">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400 mt-0.5" />
                        <span className="line-clamp-1">{addressStr || 'Gujarat, India'}</span>
                      </div>

                      <div className="text-[11px] text-slate-600 bg-slate-50/80 p-2 rounded-lg border border-slate-100">
                        <span className="font-semibold text-slate-700">Prescription Medicines: </span>
                        {ord.items && ord.items.length > 0 ? (
                          ord.items.map((it: any) => `${it.product?.name} (Qty: ${it.quantity})`).join(', ')
                        ) : (
                          'Standard Ayurvedic Formulation'
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => openManifestForOrder(ord)}
                        icon={<Truck className="h-3.5 w-3.5" />}
                      >
                        Dispatch Parcel
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: HISTORICAL DISPATCH & COURIER MANIFESTS */}
      {activeViewTab === 'HISTORY' && (
        <div className="space-y-4">
          {/* Dispatch History Header & Search / Filter Controls */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <History className="h-4 w-4 text-forest-700" />
                  <span>Consignment Dispatch History & Live Tracking</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Complete historical record of dispatched consignments, AWB tracking numbers, courier logistics, and proof of delivery.
                </p>
              </div>

              {/* Status Filter Tabs (no-scrollbar applied) */}
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs overflow-x-auto no-scrollbar w-fit">
                {[
                  { id: 'ALL', label: 'Active Dispatches' },
                  { id: 'IN_TRANSIT', label: 'In Transit' },
                  { id: 'DELIVERED', label: 'Delivered' },
                  { id: 'MANIFESTED', label: 'Manifested' },
                  { id: 'RTO', label: 'RTO' },
                  { id: 'CANCELLED', label: 'Cancelled' },
                ].map((st) => (
                  <button
                    key={st.id}
                    onClick={() => setStatusFilter(st.id)}
                    className={`px-3 py-1.5 rounded-lg font-bold text-xs whitespace-nowrap transition ${
                      statusFilter === st.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Filter Controls Row: Search Input + Courier Partner Selector */}
            <div className="flex flex-col sm:flex-row items-center gap-3 pt-2 border-t border-slate-100">
              <div className="relative flex-1 w-full">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by AWB code, Order #, Customer Name, Phone, or Courier..."
                  value={historySearchQuery}
                  onChange={(e) => setHistorySearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50/50 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-forest-600"
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-3 py-1.5 text-[11px] font-bold text-red-800 whitespace-nowrap">
                  <Truck className="h-3.5 w-3.5 text-red-700" />
                  Official Carrier: Delhivery
                </span>

                {(historySearchQuery || statusFilter !== 'ALL') && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setHistorySearchQuery('');
                      setHistoryCourierFilter('ALL');
                      setStatusFilter('ALL');
                    }}
                    icon={<RotateCcw className="h-3 w-3" />}
                    title="Reset all filters"
                  >
                    Reset
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Historical Shipments DataTable */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <DataTable
              columns={shipmentColumns}
              data={filteredShipments}
              isLoading={isLoadingShipments}
              emptyMessage={
                historySearchQuery || historyCourierFilter !== 'ALL'
                  ? 'No historical consignments match your search query.'
                  : 'No courier consignments manifested yet.'
              }
              exportConfig={{
                fileName: 'Melayurveda_Dispatch_Consignments_History',
                sheetName: 'Dispatch History',
                columns: dispatchHistoryExportColumns,
              }}
            />
          </div>
        </div>
      )}

      {/* CONSIGNMENT INSPECTION DRAWER */}
      <Drawer
        isOpen={!!inspectingShipment}
        onClose={() => {
          setInspectingShipment(null);
          setDrawerFeedback(null);
        }}
        title="Consignment Dispatch Details"
        subtitle={`AWB: ${inspectingShipment?.trackingAwb} • ${inspectingShipment?.courierPartner}`}
        width="xl"
      >
        {inspectingShipment && (
          <div className="p-6 space-y-6 text-xs">
            {drawerFeedback && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
                  drawerFeedback.type === 'error'
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                }`}
              >
                <span>{drawerFeedback.message}</span>
                <button
                  type="button"
                  onClick={() => setDrawerFeedback(null)}
                  className="text-[11px] font-black opacity-70 hover:opacity-100 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}
            {/* Courier & Transit Status Banner */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Logistics Carrier
                  </span>
                  <div className="mt-1 flex items-center gap-2">
                    {getCourierBadge(inspectingShipment.courierPartner)}
                    <span className="font-mono font-bold text-slate-900 text-sm">
                      {inspectingShipment.trackingAwb}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(inspectingShipment.trackingAwb)}
                      className="text-slate-400 hover:text-slate-700 p-1 rounded"
                      title="Copy AWB Number"
                    >
                      {copiedAwb === inspectingShipment.trackingAwb ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                    Transit State
                  </span>
                  {getStatusBadge(inspectingShipment.status)}
                </div>
              </div>

              {inspectingShipment.trackingUrl && (
                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between">
                  <span className="text-[11px] text-slate-600">Online Tracking Portal</span>
                  <a
                    href={inspectingShipment.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-forest-800 hover:text-forest-900 bg-forest-50 hover:bg-forest-100 px-3 py-1 rounded-lg border border-forest-200 transition"
                  >
                    <span>Track on {inspectingShipment.courierPartner}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}
            </div>

            {/* Destination Customer Info */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-forest-700" />
                <span>Recipient & Delivery Destination</span>
              </h4>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <span className="text-[10px] text-slate-400 block">Customer Name</span>
                  <span className="font-bold text-slate-900 text-xs">
                    {inspectingShipment.order?.customer?.fullName || 'Valued Customer'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">Contact Phone</span>
                  <span className="font-mono font-bold text-slate-900 text-xs">
                    {inspectingShipment.order?.customer?.phoneNumber || 'N/A'}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-400 block">Shipping Address</span>
                  <span className="text-slate-700 text-xs leading-relaxed">
                    {[
                      inspectingShipment.order?.customer?.address,
                      inspectingShipment.order?.customer?.city,
                      inspectingShipment.order?.customer?.state,
                      inspectingShipment.order?.customer?.pincode,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'Gujarat, India'}
                  </span>
                </div>
              </div>
            </div>

            {/* Order & Invoicing Information */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-forest-700" />
                <span>Order & Commercial Invoice</span>
              </h4>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <span className="text-[10px] text-slate-400 block">Order Reference</span>
                  <span className="font-mono font-bold text-slate-900 text-xs">
                    {inspectingShipment.order?.orderNumber}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">GST Tax Invoice</span>
                  <span className="font-mono font-bold text-emerald-800 text-xs">
                    {inspectingShipment.order?.invoice?.invoiceNumber || 'Standard Invoice'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">Payment Method</span>
                  <span className="font-bold text-slate-800 text-xs">
                    {getPaymentModeLabel(inspectingShipment.order?.paymentMode)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">Total Amount</span>
                  <span className="font-mono font-bold text-forest-800 text-xs">
                    ₹{Number(inspectingShipment.order?.totalAmount || 0).toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            {/* Ayurvedic Formulations Shipped */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Package className="h-3.5 w-3.5 text-forest-700" />
                <span>Consignment Items & Prescription</span>
              </h4>
              {inspectingShipment.order?.items && inspectingShipment.order?.items.length > 0 ? (
                <div className="divide-y divide-slate-100 pt-1">
                  {inspectingShipment.order.items.map((it: any, idx: number) => (
                    <div key={idx} className="py-2 flex items-center justify-between">
                      <div>
                        <span className="font-bold text-slate-800 text-xs block">{it.product?.name}</span>
                        <span className="font-mono text-[10px] text-slate-400">{it.product?.sku}</span>
                      </div>
                      <div className="text-right">
                        <span className="font-bold text-slate-900 text-xs">Qty: {it.quantity}</span>
                        {it.unitPrice && (
                          <span className="block font-mono text-[10px] text-slate-500">
                            ₹{Number(it.unitPrice).toFixed(2)} ea
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 italic pt-1">
                  Prescription Ayurvedic formulations dispatched per order specifications.
                </p>
              )}
            </div>

            {/* Lifecycle Timestamps & Delhivery Hub Scan Timeline */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500">Manifested & Dispatched:</span>
                <span className="font-mono font-bold text-slate-800">
                  {new Date(inspectingShipment.dispatchedAt || inspectingShipment.createdAt).toLocaleString()}
                </span>
              </div>
              {inspectingShipment.lastScanLocation && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-500">Latest Hub Location:</span>
                  <span className="font-bold text-slate-800">
                    {inspectingShipment.lastScanLocation}{' '}
                    {inspectingShipment.delhiveryNslCode
                      ? `(${inspectingShipment.delhiveryNslCode})`
                      : ''}
                  </span>
                </div>
              )}
              {inspectingShipment.deliveredAt && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-emerald-700 font-semibold">Customer Delivered:</span>
                  <span className="font-mono font-bold text-emerald-800">
                    {new Date(inspectingShipment.deliveredAt).toLocaleString()}
                  </span>
                </div>
              )}

              {Array.isArray(inspectingShipment.scanEvents) &&
                inspectingShipment.scanEvents.length > 0 && (
                  <div className="pt-2.5 mt-2 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                        Live Delhivery Scan Ledger
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSyncLiveTracking(inspectingShipment.id)}
                        className="text-[10px] font-bold text-emerald-700 hover:underline"
                      >
                        Refresh Scans
                      </button>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {inspectingShipment.scanEvents.map((ev: any) => (
                        <div
                          key={ev.id}
                          className="bg-white rounded-lg border border-slate-200 p-2 text-[11px] flex items-start justify-between gap-2"
                        >
                          <div>
                            <div className="font-bold text-slate-900">
                              [{ev.statusType}] {ev.status}{' '}
                              {ev.nslCode ? (
                                <span className="font-mono text-[10px] text-amber-700">
                                  ({ev.nslCode})
                                </span>
                              ) : null}
                            </div>
                            {ev.scannedLocation && (
                              <div className="text-[10px] text-slate-600">{ev.scannedLocation}</div>
                            )}
                            {ev.instructions && (
                              <div className="text-[10px] text-slate-500 italic">
                                {ev.instructions}
                              </div>
                            )}
                          </div>
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">
                            {new Date(ev.scanDateTime).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            {/* Bottom Actions inside Drawer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setInspectingShipment(null)}
                >
                  Close
                </Button>

                {(inspectingShipment.courierPartner || '').toLowerCase().includes('delhivery') &&
                  inspectingShipment.status !== 'CANCELLED' && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handlePrintShippingLabel(inspectingShipment, '4R')}
                        isLoading={printingShipmentId === inspectingShipment.id}
                        icon={<Printer className="h-3.5 w-3.5 text-emerald-700" />}
                      >
                        Print 4R Label
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handlePrintShippingLabel(inspectingShipment, 'A4')}
                        icon={<FileText className="h-3.5 w-3.5" />}
                      >
                        A4 Label
                      </Button>
                    </>
                  )}
              </div>

              <div className="flex items-center gap-2">
                {(inspectingShipment.courierPartner || '').toLowerCase().includes('delhivery') &&
                  (inspectingShipment.status === 'MANIFESTED' ||
                    inspectingShipment.status === 'NOT_PICKED' ||
                    inspectingShipment.status === 'IN_TRANSIT') && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleCancelDelhiveryShipment(inspectingShipment)}
                      isLoading={cancellingShipmentId === inspectingShipment.id}
                      className="border-red-300 text-red-700 hover:bg-red-50"
                    >
                      Cancel on Delhivery
                    </Button>
                  )}

                {inspectingShipment.status !== 'DELIVERED' &&
                  inspectingShipment.status !== 'RTO' &&
                  inspectingShipment.status !== 'CANCELLED' && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => openUpdateStatusModal(inspectingShipment)}
                      icon={<Truck className="h-3.5 w-3.5" />}
                    >
                      Update Status
                    </Button>
                  )}
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* Manifest Consignment Modal */}
      <Modal
        isOpen={isManifestModalOpen}
        onClose={() => setIsManifestModalOpen(false)}
        title="Manifest Consignment for Dispatch"
        description="Assign courier partner and tracking AWB for this confirmed customer order."
        maxWidth="md"
      >
        <form onSubmit={handleManifestSubmit} className="space-y-4 text-xs">
          {/* Sleek Single Searchable Order Selector */}
          <div>
            {selectedManifestOrder && !isSelectingManifestOrder ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block font-semibold text-slate-700">
                    Confirmed Order Reference *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsSelectingManifestOrder(true);
                      setManifestSearchQuery('');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-forest-700 hover:text-forest-900 hover:underline"
                  >
                    <Search className="h-3 w-3" />
                    <span>Search / Change Order</span>
                  </button>
                </div>

                <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-3 space-y-1 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-xs text-slate-900 bg-white px-2 py-0.5 rounded border border-emerald-300">
                      {selectedManifestOrder.orderNumber}
                    </span>
                    <span className="font-mono font-bold text-forest-900 text-xs">
                      ₹{Number(selectedManifestOrder.totalAmount).toFixed(2)} (
                      {getPaymentModeShortLabel(selectedManifestOrder.paymentMode)})
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <span className="font-bold text-slate-900">
                      {selectedManifestOrder.customer?.fullName}
                    </span>
                    <span className="font-mono text-slate-600 text-[11px]">
                      {selectedManifestOrder.customer?.phoneNumber}
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 truncate">
                    {[
                      selectedManifestOrder.customer?.address,
                      selectedManifestOrder.customer?.city,
                      selectedManifestOrder.customer?.state,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'Gujarat, India'}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block font-semibold text-slate-700">
                    Search Customer Name or Order # *
                  </label>
                  {selectedManifestOrder && (
                    <button
                      type="button"
                      onClick={() => setIsSelectingManifestOrder(false)}
                      className="text-[11px] text-slate-500 font-bold hover:underline"
                    >
                      Keep Current
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    autoFocus
                    placeholder="Type name, phone number, or order number..."
                    value={manifestSearchQuery}
                    onChange={(e) => setManifestSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-8 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-forest-600 focus:ring-1 focus:ring-forest-600"
                  />
                  {manifestSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setManifestSearchQuery('')}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="max-h-40 overflow-y-auto no-scrollbar rounded-xl border border-slate-200 bg-slate-50/90 divide-y divide-slate-100 p-1 shadow-2xs">
                  {filteredManifestOrders.length === 0 ? (
                    <div className="p-3 text-center text-xs text-slate-400">
                      No confirmed orders match &quot;{manifestSearchQuery}&quot;
                    </div>
                  ) : (
                    filteredManifestOrders.slice(0, 10).map((ord: any) => (
                      <div
                        key={ord.id}
                        onClick={() => {
                          const isManualOnly = isNonDelhiveryPaymentMode(ord.paymentMode);
                          setSelectedOrderId(ord.id);
                          setManifestMode(isManualOnly ? 'MANUAL' : 'DELHIVERY_API');
                          setCourierPartner(
                            isManualOnly ? getDefaultManualCourierPartner(ord.paymentMode) : 'Delhivery',
                          );
                          setTrackingAwb('');
                          setTrackingUrl('');
                          setIsSelectingManifestOrder(false);
                          setManifestSearchQuery('');
                        }}
                        className={`p-2 rounded-lg cursor-pointer transition flex items-center justify-between text-xs ${
                          selectedOrderId === ord.id
                            ? 'bg-emerald-50 border border-emerald-300 font-bold text-emerald-950'
                            : 'hover:bg-white text-slate-700'
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900">{ord.orderNumber}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2">
                            <span className="font-semibold text-slate-800">{ord.customer?.fullName}</span>
                            {ord.customer?.phoneNumber && <span>• {ord.customer.phoneNumber}</span>}
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="font-mono font-bold text-forest-800">
                            ₹{Number(ord.totalAmount).toFixed(2)}
                          </span>
                          <span className="block text-[10px] text-slate-400">Click to pick</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Mode Toggle: Live Delhivery B2C API vs Manual Courier */}
          {selectedManifestOrder && isNonDelhiveryPaymentMode(selectedManifestOrder.paymentMode) ? (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-[11px] text-indigo-900 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <Package className="h-3.5 w-3.5 text-indigo-700" />
                <span>
                  {getPaymentModeLabel(selectedManifestOrder.paymentMode)} — No Delhivery AWB
                </span>
              </div>
              <p className="text-indigo-800/90 leading-relaxed">
                Delhivery auto-manifest is disabled for Face to Face, Indian Post, and Nandan Courier
                orders. You can print the Label &amp; GST Bill directly from Billing, or optionally
                log a manual handover/courier receipt number below.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setManifestMode('DELHIVERY_API')}
                className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                  manifestMode === 'DELHIVERY_API'
                    ? 'bg-emerald-800 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ⚡ Auto-Manifest via Delhivery API
              </button>
              <button
                type="button"
                onClick={() => {
                  setManifestMode('MANUAL');
                  setCourierPartner('Delhivery');
                  if (trackingAwb) {
                    setTrackingUrl(`https://www.delhivery.com/track/package/${trackingAwb}`);
                  }
                }}
                className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                  manifestMode === 'MANUAL'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ✍️ Link Existing Delhivery AWB
              </button>
            </div>
          )}

          {manifestMode === 'DELHIVERY_API' ? (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              {/* Active Pickup Warehouse Confirmation Badge */}
              {delhiveryConfig?.pickupWarehouseName && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-emerald-200 px-2.5 py-1.5 text-[11px]">
                  <span className="text-slate-600 font-semibold">
                    Pickup Warehouse:{' '}
                    <strong className="font-mono text-emerald-900">
                      {delhiveryConfig.pickupWarehouseName}
                    </strong>
                  </span>
                  <span className="font-mono text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                    Pin {delhiveryConfig.originPincode || '382345'} •{' '}
                    {(delhiveryConfig.environment || 'production').toUpperCase()}
                  </span>
                </div>
              )}

              {/* Live Pincode Serviceability & Rate Banner */}
              {isCheckingLogistics ? (
                <div className="text-[11px] text-slate-500">
                  Verifying destination pincode & estimating Delhivery freight...
                </div>
              ) : pinCheck ? (
                <div
                  className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${
                    pinCheck.serviceable
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : pinCheck.configured === false
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="font-bold">
                    {pinCheck.configured === false
                      ? '⚠ Delhivery API Token not configured yet — Go to Delhivery API Config first.'
                      : pinCheck.serviceable
                        ? `✓ Destination ${pinCheck.pincode} Serviceable (${pinCheck.city || ''}) • COD: ${
                            pinCheck.codAvailable ? 'Yes' : 'No'
                          }`
                        : `✕ Destination Not Serviceable: ${pinCheck.remarks || 'Check Pincode'}`}
                  </div>
                  {rateEstimate?.configured && (rateEstimate.surface || rateEstimate.express) && (
                    <div className="font-mono text-[10px] text-slate-700">
                      Est. Freight — Surface: ₹
                      {Number(rateEstimate.surface?.total_amount || 0).toFixed(2)} | Express: ₹
                      {Number(rateEstimate.express?.total_amount || 0).toFixed(2)}
                    </div>
                  )}
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Shipping Mode *</label>
                  <select
                    value={shippingMode}
                    onChange={(e) => setShippingMode(e.target.value as 'Surface' | 'Express')}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900"
                  >
                    <option value="Surface">Delhivery Surface</option>
                    <option value="Express">Delhivery Express Air</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Weight (grams) *</label>
                  <input
                    type="number"
                    min={50}
                    value={weightGrams}
                    onChange={(e) => setWeightGrams(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Length (cm)</label>
                  <input
                    type="number"
                    min={1}
                    value={lengthCm}
                    onChange={(e) => setLengthCm(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Width (cm)</label>
                  <input
                    type="number"
                    min={1}
                    value={widthCm}
                    onChange={(e) => setWidthCm(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Height (cm)</label>
                  <input
                    type="number"
                    min={1}
                    value={heightCm}
                    onChange={(e) => setHeightCm(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            </div>
          ) : (
            (() => {
              const isManualOnly =
                selectedManifestOrder &&
                isNonDelhiveryPaymentMode(selectedManifestOrder.paymentMode);
              return (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {isManualOnly ? 'Dispatch Partner' : 'Official Courier Partner'}
                      </label>
                      {isManualOnly ? (
                        <input
                          type="text"
                          required
                          value={courierPartner}
                          onChange={(e) => setCourierPartner(e.target.value)}
                          placeholder="e.g. India Post / Nandan Courier"
                          className="w-full rounded-md border border-indigo-200 bg-indigo-50/60 px-3 py-1.5 text-xs font-bold text-indigo-950 focus:border-indigo-500 focus:outline-none"
                        />
                      ) : (
                        <div className="w-full rounded-md border border-red-200 bg-red-50/70 px-3 py-1.5 text-xs font-black text-red-800 flex items-center gap-1.5">
                          <Truck className="h-3.5 w-3.5 text-red-700" />
                          <span>Delhivery (API Connected)</span>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {isManualOnly ? 'Receipt / Tracking Ref # *' : 'Delhivery AWB Number *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={trackingAwb}
                        placeholder={
                          isManualOnly ? 'e.g. INDPOST-982311 or F2F-HANDOVER' : 'e.g. 36636310281573'
                        }
                        onChange={(e) => {
                          const val = e.target.value.trim();
                          setTrackingAwb(val);
                          if (!isManualOnly) {
                            setCourierPartner('Delhivery');
                            setTrackingUrl(
                              val ? `https://www.delhivery.com/track/package/${val}` : '',
                            );
                          }
                        }}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-forest-600 focus:outline-none uppercase font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {isManualOnly
                        ? 'Tracking URL (Optional)'
                        : 'Delhivery Tracking URL (Auto-Generated)'}
                    </label>
                    <input
                      type="url"
                      value={trackingUrl}
                      placeholder={
                        isManualOnly
                          ? 'Optional courier tracking link'
                          : 'https://www.delhivery.com/track/package/36636310281573'
                      }
                      onChange={(e) => setTrackingUrl(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-forest-600 focus:outline-none font-mono text-[11px]"
                    />
                  </div>
                </>
              );
            })()
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsManifestModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isManifesting}
              icon={<Send className="h-3 w-3" />}
            >
              {manifestMode === 'DELHIVERY_API'
                ? 'Generate Live Delhivery AWB & Dispatch'
                : 'Manifest & Dispatch'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Step 8: Raise Delhivery Warehouse Pickup Request (PUR) Modal */}
      <Modal
        isOpen={isPurModalOpen}
        onClose={() => setIsPurModalOpen(false)}
        title="Schedule Delhivery Warehouse Pickup (PUR)"
        description="Raises a warehouse-level Pickup Request (/fm/request/new/) for all manifested parcels."
        maxWidth="sm"
      >
        <form onSubmit={handleRaisePickupSubmit} className="space-y-4 text-xs">
          {delhiveryConfig?.pickupWarehouseName && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 space-y-0.5">
              <div className="text-[10px] font-black uppercase tracking-wider text-emerald-800">
                Active Pickup Warehouse ({(delhiveryConfig.environment || 'production').toUpperCase()})
              </div>
              <div className="font-mono font-bold text-slate-900 text-xs">
                {delhiveryConfig.pickupWarehouseName}
              </div>
              <div className="font-mono text-[10px] text-emerald-800">
                Origin Pincode: {delhiveryConfig.originPincode || '382345'}
              </div>
            </div>
          )}
          <div>
            <label className="block font-bold text-slate-700 mb-1">Pickup Date *</label>
            <input
              type="date"
              required
              min={new Date().toISOString().split('T')[0]}
              value={purDate}
              onChange={(e) => setPurDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Pickup Slot Time (HH:mm:ss) *</label>
            <input
              type="text"
              required
              value={purTime}
              onChange={(e) => setPurTime(e.target.value)}
              placeholder="15:00:00"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Expected Ready Parcels *</label>
            <input
              type="number"
              min={1}
              required
              value={purExpectedCount}
              onChange={(e) => setPurExpectedCount(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsPurModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isSubmittingPur}
              className="bg-emerald-800 text-white font-bold"
            >
              Confirm Pickup Request
            </Button>
          </div>
        </form>
      </Modal>

      {/* Update Consignment Status Modal */}
      <Modal
        isOpen={!!selectedShipment}
        onClose={() => setSelectedShipment(null)}
        title="Update Consignment Delivery Status"
        description={`Consignment ${selectedShipment?.trackingAwb} (${selectedShipment?.courierPartner})`}
        maxWidth="sm"
      >
        <form onSubmit={handleUpdateStatusSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Next Tracking Status *</label>
            <select
              value={newStatus}
              onChange={(e: any) => setNewStatus(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-forest-600 focus:outline-none"
            >
              <option value="IN_TRANSIT">IN_TRANSIT - In transit through hub</option>
              <option value="DELIVERED">
                DELIVERED - Successfully delivered to customer (Fulfills order & payment)
              </option>
              <option value="RTO">
                RTO - Return to Origin / Refused (Restocks reserved warehouse stock)
              </option>
            </select>
          </div>

          <div
            className={`p-2.5 rounded-lg border text-[11px] ${
              newStatus === 'DELIVERED'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : newStatus === 'RTO'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-blue-50 border-blue-200 text-blue-800'
            }`}
          >
            {newStatus === 'DELIVERED' && (
              <p>
                <strong>Order Fulfillment:</strong> Marking DELIVERED advances Order to DELIVERED,
                marks payment as COMPLETED (for COD or Online), and atomically fulfills reserved inventory.
              </p>
            )}
            {newStatus === 'RTO' && (
              <p>
                <strong>Return to Origin:</strong> Marking RTO will release reserved inventory back to
                warehouse available stock.
              </p>
            )}
            {newStatus === 'IN_TRANSIT' && (
              <p>
                <strong>In Transit:</strong> Shipment is currently moving between logistics hubs.
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedShipment(null)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isUpdatingStatus}>
              Save Status
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
