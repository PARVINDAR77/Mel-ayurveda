'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import {
  computeGstPreview,
  formatGstModeLabel,
  FrontendGstMode,
  GstConfigState,
} from '../../lib/gst-calculator';
import { DataTable, Column } from '../../components/ui/data-table';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Drawer } from '../../components/ui/drawer';
import { Modal } from '../../components/ui/modal';
import { ExportButton } from '../../components/ui/export-button';
import { runBulkBatch } from '../../hooks/use-bulk-selection';
import { ExcelColumnDef } from '../../lib/export-excel';
import { TaxInvoiceDocument } from '../../components/billing/tax-invoice-document';
import {
  DelhiveryShippingLabelDocument,
  DelhiveryLabelRecord,
  DelhiveryLabelSellerConfig,
  invoiceToDelhiveryLabelRecord,
} from '../../components/billing/delhivery-shipping-label-document';
import {
  isNonDelhiveryPaymentMode,
  getPaymentModeShortLabel,
  getNonDelhiveryCarrierEmoji,
} from '../../lib/payment-mode';
import {
  FileText,
  Boxes,
  PackageCheck,
  RefreshCw,
  Search,
  X,
  Eye,
  Printer,
  CheckCircle2,
  AlertCircle,
  Building,
  Layers,
  ArrowRight,
  ShieldCheck,
  Truck,
  Leaf,
  PlusCircle,
  Clock,
  Phone,
  MapPin,
  Plus,
  Minus,
  History,
  SlidersHorizontal,
  Calendar,
  XCircle,
  Ban,
  Radio,
} from 'lucide-react';

const BILLING_CANCEL_PRESETS = [
  'Customer called to cancel order',
  'Wrong address / non-serviceable pincode',
  'Duplicate order created',
  'Wrong product / quantity / price',
  'Payment / COD refusal by customer',
  'Out of stock / packing issue',
];

const PRE_PICKUP_SHIPMENT_STATUSES = ['MANIFESTED', 'NOT_PICKED'];

function extractBillingCancelInfo(order: any, shipment?: any) {
  const shp = shipment || order?.shipment;
  const isCancelled = order?.status === 'CANCELLED' || shp?.status === 'CANCELLED';
  const notes: string = order?.notes || '';
  const instructions: string = shp?.delhiveryInstructions || '';

  const billingLine = notes
    .split('\n')
    .find((l) => l.includes('[BILLING CANCELLED'));
  const delhiveryLine = notes
    .split('\n')
    .find((l) => l.includes('[DELHIVERY CANCELLED]'));
  const genericCancelMatch = notes.match(/\[Cancelled:\s*([^\]]+)\]/i);

  const nslCode = String(shp?.delhiveryNslCode || '').trim().toUpperCase();
  const isBillingCancelled =
    Boolean(billingLine) || instructions.toLowerCase().startsWith('cancelled by billing');
  const isDelhiveryCancelled =
    !isBillingCancelled &&
    (Boolean(delhiveryLine) ||
      nslCode === 'X-PNP' ||
      nslCode === 'DTUP-210' ||
      (shp?.status === 'CANCELLED' &&
        !genericCancelMatch &&
        (instructions.toLowerCase().includes('delhivery') ||
          instructions.toLowerCase().includes('seller cancelled') ||
          instructions.toLowerCase().includes('shipment not received from client'))));

  let reason = '';
  if (billingLine) {
    const idx = billingLine.indexOf(']:');
    reason = idx >= 0 ? billingLine.slice(idx + 2).trim() : billingLine.trim();
  } else if (
    instructions.toLowerCase().includes('shipment not received from client') ||
    nslCode === 'X-PNP'
  ) {
    reason = 'Seller cancelled the order on Delhivery (X-PNP)';
  } else if (instructions) {
    reason = instructions;
  } else if (delhiveryLine) {
    reason = delhiveryLine.replace('[DELHIVERY CANCELLED]', '').trim();
  } else if (genericCancelMatch?.[1]) {
    reason = genericCancelMatch[1].trim();
  } else if (isBillingCancelled) {
    reason = 'Cancelled at Billing Desk';
  } else if (isDelhiveryCancelled) {
    reason = 'Cancelled on Delhivery portal';
  } else {
    reason = 'Order Cancelled';
  }

  return {
    isCancelled,
    isBillingCancelled,
    isDelhiveryCancelled,
    badgeLabel: isBillingCancelled
      ? 'CANCELLED BY BILLING'
      : isDelhiveryCancelled
      ? 'CANCELLED ON DELHIVERY'
      : 'ORDER CANCELLED',
    reason,
  };
}

function canCancelOrderFromBilling(order: any, shipment?: any): boolean {
  if (!order) return false;
  const shp = shipment || order.shipment;
  if (order.status === 'CANCELLED' || shp?.status === 'CANCELLED') return false;
  if (order.status === 'DELIVERED' || order.status === 'RETURNED') return false;
  if (shp) {
    return PRE_PICKUP_SHIPMENT_STATUSES.includes(shp.status);
  }
  return order.status !== 'SHIPPED';
}

function BillingWorkspaceContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'MANAGEMENT';
  const tabParam = searchParams?.get('tab');

  const getInitialTab = (): 'QUEUE' | 'STOCK' | 'INVOICES' => {
    if (tabParam === 'history' || tabParam === 'invoices') return 'INVOICES';
    if (tabParam === 'stock') return 'STOCK';
    return 'QUEUE';
  };

  const [activeTab, setActiveTab] = useState<'QUEUE' | 'STOCK' | 'INVOICES'>(getInitialTab);

  useEffect(() => {
    if (tabParam === 'history' || tabParam === 'invoices') {
      setActiveTab('INVOICES');
    } else if (tabParam === 'stock') {
      setActiveTab('STOCK');
    } else if (tabParam === 'queue') {
      setActiveTab('QUEUE');
    }
  }, [tabParam]);

  // Stats
  const [stats, setStats] = useState({
    awaitingBillingCount: 0,
    billedTodayCount: 0,
    totalInvoicedRevenue: 0,
    lowStockAlerts: 0,
    totalInvoicesCount: 0,
    totalInventoryCount: 0,
  });

  // Billing Queue State
  const [billingQueue, setBillingQueue] = useState<any[]>([]);
  const [queueSearch, setQueueSearch] = useState('');
  const [queueDateFilter, setQueueDateFilter] = useState('');
  const [isLoadingQueue, setIsLoadingQueue] = useState(true);

  // Stock Inventory State
  const [inventoryList, setInventoryList] = useState<any[]>([]);
  const [stockSearch, setStockSearch] = useState('');
  const [isLoadingStock, setIsLoadingStock] = useState(false);

  // Issued Invoices State
  const [invoices, setInvoices] = useState<any[]>([]);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceDateFilter, setInvoiceDateFilter] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'ALL' | 'ACTIVE' | 'CANCELLED'>('ALL');

  // Billing Order Cancel Modal (supports single order from Queue/History or Bulk Cancel)
  const [cancelTargets, setCancelTargets] = useState<
    Array<{
      orderId: string;
      orderNumber: string;
      invoiceNumber?: string | null;
      trackingAwb?: string | null;
      customerName?: string;
      grandTotal?: number;
      source: 'QUEUE' | 'HISTORY';
    }>
  >([]);
  const [cancelReason, setCancelReason] = useState('');
  const [isCancellingOrder, setIsCancellingOrder] = useState(false);

  const openBillingCancelModal = (
    targets: Array<{
      orderId: string;
      orderNumber: string;
      invoiceNumber?: string | null;
      trackingAwb?: string | null;
      customerName?: string;
      grandTotal?: number;
      source: 'QUEUE' | 'HISTORY';
    }>,
  ) => {
    if (targets.length === 0) return;
    setCancelTargets(targets);
    setCancelReason('');
    setError(null);
  };

  const handleConfirmBillingCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cancelReason.trim();
    if (trimmed.length < 3) {
      setError('Please enter a valid cancellation reason / remark (at least 3 characters).');
      return;
    }
    if (cancelTargets.length === 0) return;

    setIsCancellingOrder(true);
    setError(null);
    try {
      const res = await runBulkBatch(
        cancelTargets,
        (target) =>
          apiClient.post(`/invoices/orders/${target.orderId}/cancel`, {
            reason: trimmed,
          }),
        3,
      );

      if (res.succeeded === 0 && res.errors.length > 0) {
        setError(res.errors[0] || 'Failed to cancel order.');
        return;
      }

      const anyAwb = cancelTargets.some((t) => Boolean(t.trackingAwb));
      if (cancelTargets.length === 1 && res.succeeded === 1) {
        const t = cancelTargets[0];
        setSuccessMsg(
          `Order ${t.orderNumber} cancelled from Billing Desk.${anyAwb ? ` Delhivery AWB ${t.trackingAwb} cancelled & label voided.` : ''} Warehouse stock restored & Salesperson notified. Remark: "${trimmed}"`,
        );
      } else {
        setSuccessMsg(
          `Cancelled ${res.succeeded} of ${cancelTargets.length} order(s) from Billing Desk${res.failed > 0 ? ` (${res.failed} failed: ${res.errors[0] || 'check status'})` : ''}. Labels voided, warehouse stock restored & Salespersons notified.`,
        );
      }

      const cancelledOrderIds = new Set(cancelTargets.map((t) => t.orderId));
      setCancelTargets([]);
      setCancelReason('');
      setSelectedQueueIds((prev) => prev.filter((id) => !cancelledOrderIds.has(id)));
      setSelectedInvoiceIds([]);

      // Close invoice drawer if the currently inspected invoice was just cancelled
      if (invoiceDetail?.orderId && cancelledOrderIds.has(invoiceDetail.orderId)) {
        setSelectedInvoiceId(null);
        setInvoiceDetail(null);
      }

      await Promise.all([fetchBillingQueue(), fetchInvoices(), fetchStock(), fetchStats()]);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsCancellingOrder(false);
    }
  };
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);

  // Bill Generation Modal State + Super Admin GST (+/-) Override
  const [selectedOrderForBilling, setSelectedOrderForBilling] = useState<any | null>(null);
  const [billOverrideMode, setBillOverrideMode] = useState<FrontendGstMode>('INCLUSIVE');
  const [billOverrideRate, setBillOverrideRate] = useState<number>(12);
  const [billManualAdj, setBillManualAdj] = useState<number>(0);
  const [isGenerating, setIsGenerating] = useState(false);

  // Global GST Policy State
  const [gstConfig, setGstConfig] = useState<GstConfigState>({
    gstMode: 'INCLUSIVE',
    defaultGstRate: 12,
    overrideProductGst: true,
    roundOffEnabled: true,
    companyState: 'Gujarat',
    companyGstin: '24AAUCM4880D1Z6',
  });

  // Printable Invoice & Shipping Label Drawer State
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [invoiceDetail, setInvoiceDetail] = useState<any | null>(null);
  const [loadingInvoiceDetail, setLoadingInvoiceDetail] = useState(false);
  const [drawerDocTab, setDrawerDocTab] = useState<'LABEL' | 'INVOICE'>('LABEL');

  // Batch Billing & 4-Up A4 Shipping Label Sheet State
  const [selectedQueueIds, setSelectedQueueIds] = useState<string[]>([]);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [isBulkBilling, setIsBulkBilling] = useState(false);
  const [bulkStockTargets, setBulkStockTargets] = useState<any[]>([]);
  const [bulkStockClearFn, setBulkStockClearFn] = useState<(() => void) | null>(null);
  const [bulkStockQty, setBulkStockQty] = useState('50');
  const [bulkStockNotes, setBulkStockNotes] = useState('');
  const [isBulkRestocking, setIsBulkRestocking] = useState(false);

  const handleBulkRestockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = parseInt(bulkStockQty, 10);
    if (!qty || qty <= 0 || bulkStockTargets.length === 0) return;
    setIsBulkRestocking(true);
    setError(null);
    try {
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const exp = new Date(Date.now() + 730 * 86400000).toISOString();
      const res = await runBulkBatch(bulkStockTargets, (inv) =>
        apiClient.post('/inventory/restock', {
          productId: inv.productId,
          quantity: qty,
          batchNumber: `BULK-${dateStr}`,
          expiryDate: exp,
          notes: bulkStockNotes.trim() || `Bulk restock (+${qty} units) from Billing Desk`,
        }),
      );
      if (res.succeeded > 0) {
        setSuccessMsg(`Bulk restocked +${qty} units across ${res.succeeded} SKU(s)${res.failed ? ` (${res.failed} failed)` : ''}.`);
        setBulkStockTargets([]);
        setBulkStockNotes('');
        bulkStockClearFn?.();
        fetchStock();
        fetchStats();
      } else {
        setError(`Failed to bulk restock selected SKUs (${res.failed} failed).`);
      }
    } finally {
      setIsBulkRestocking(false);
    }
  };
  const [isLoadingBatchLabels, setIsLoadingBatchLabels] = useState(false);
  const [isSyncingDelhivery, setIsSyncingDelhivery] = useState(false);
  const [delhiveryWebhookLive, setDelhiveryWebhookLive] = useState<boolean>(true);
  const lastAutoSyncAtRef = useRef<number>(0);
  const [retryingOrderId, setRetryingOrderId] = useState<string | null>(null);
  const [sellerConfig, setSellerConfig] = useState<DelhiveryLabelSellerConfig | undefined>(undefined);
  const [batchLabelDrawer, setBatchLabelDrawer] = useState<{
    labels: DelhiveryLabelRecord[];
    sellerConfig?: DelhiveryLabelSellerConfig;
    officialPdfUrl?: string | null;
  } | null>(null);

  // Manage Stock Modal State (Add / Remove / Calibrate)
  const [selectedInventoryForManage, setSelectedInventoryForManage] = useState<any | null>(null);
  const [stockAction, setStockAction] = useState<'ADD' | 'REMOVE' | 'SET_COUNT'>('ADD');
  const [stockQuantity, setStockQuantity] = useState<number>(50);
  const [stockReason, setStockReason] = useState<string>('Factory Restock Batch');
  const [stockBatch, setStockBatch] = useState<string>('');
  const [stockThreshold, setStockThreshold] = useState<number>(20);
  const [stockNotes, setStockNotes] = useState<string>('');
  const [isSubmittingStock, setIsSubmittingStock] = useState(false);

  // General Quick Restock Modal
  const [isGeneralRestockOpen, setIsGeneralRestockOpen] = useState(false);
  const [generalProductId, setGeneralProductId] = useState('');

  // Stock History Drawer State
  const [selectedInventoryForHistory, setSelectedInventoryForHistory] = useState<any | null>(null);
  const [historyTransactions, setHistoryTransactions] = useState<any[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  // Feedback Messages
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // -------------------------------------------------------------
  // DATA FETCHING
  // -------------------------------------------------------------
  const fetchStats = async () => {
    try {
      const res = await apiClient.get('/invoices/billing-stats');
      setStats(res.data);
    } catch (err: any) {
      console.warn('Could not fetch billing stats:', err.message);
    }
  };

  const fetchBillingQueue = async (customSearch = queueSearch, customDate = queueDateFilter) => {
    try {
      setIsLoadingQueue(true);
      setError(null);
      const params = new URLSearchParams();
      if (customSearch) params.append('search', customSearch);
      if (customDate) params.append('date', customDate);
      const res = await apiClient.get(`/invoices/billing-queue?${params.toString()}`);
      setBillingQueue(res.data?.data || res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingQueue(false);
    }
  };

  const fetchStock = async () => {
    try {
      setIsLoadingStock(true);
      const res = await apiClient.get('/inventory');
      setInventoryList(res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingStock(false);
    }
  };

  const fetchInvoices = async () => {
    try {
      setIsLoadingInvoices(true);
      const res = await apiClient.get('/invoices?limit=100');
      setInvoices(res.data?.data || res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingInvoices(false);
    }
  };

  const fetchGstConfig = async () => {
    try {
      const res = await apiClient.get('/invoices/gst-config');
      if (res.data) {
        setGstConfig({
          id: res.data.id,
          gstMode: (res.data.gstMode as FrontendGstMode) || 'INCLUSIVE',
          defaultGstRate: Number(res.data.defaultGstRate ?? 12),
          overrideProductGst: res.data.overrideProductGst !== false,
          roundOffEnabled: res.data.roundOffEnabled !== false,
          companyState: res.data.companyState || 'Gujarat',
          companyGstin: res.data.companyGstin || '24AAUCM4880D1Z6',
        });
      }
    } catch {
      // Quiet fallback
    }
  };

  const refreshAll = () => {
    fetchGstConfig();
    fetchStats();
    fetchBillingQueue();
    fetchInvoices();
    fetchStock();
  };

  const handleSyncDelhiveryStatus = async () => {
    try {
      setIsSyncingDelhivery(true);
      setError(null);
      const res = await apiClient.post('/delhivery/sync-tracking', {});
      const updated = res.data?.updated ?? 0;
      const cancelledCount = res.data?.cancelledCount ?? 0;
      lastAutoSyncAtRef.current = Date.now();
      setSuccessMsg(
        cancelledCount > 0
          ? `Delhivery live tracking synced (${updated} checked — ${cancelledCount} portal-cancelled order(s) updated & stock restored).`
          : `Delhivery live tracking synced (${updated} consignment(s) checked). All active statuses & cancellations are up to date.`,
      );
      refreshAll();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSyncingDelhivery(false);
    }
  };

  const triggerSilentDelhiverySync = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastAutoSyncAtRef.current < 45_000) return;
    lastAutoSyncAtRef.current = now;
    try {
      const res = await apiClient.post('/delhivery/sync-tracking', {});
      if ((res.data?.cancelledCount ?? 0) > 0 || (res.data?.updated ?? 0) > 0) {
        fetchStats();
        fetchInvoices();
        fetchStock();
      }
    } catch {
      // Quiet background reconciliation — never interrupt user workflow
    }
  }, []);

  const fetchDelhiverySellerConfig = async () => {
    try {
      const res = await apiClient.get('/delhivery/config');
      const cfg = res.data?.config || res.data;
      if (cfg) {
        if (cfg.webhookTelemetry) {
          setDelhiveryWebhookLive(Boolean(cfg.webhookTelemetry.webhookActive));
        }
        setSellerConfig({
          sellerName: cfg.sellerName || 'MELAYURVEDA (INDIA) PRIVATE LIMITED',
          sellerAddress: cfg.sellerAddress || 'Shop 441, Maruti Plaza, Krishna Nagar, Ahmedabad, Gujarat 382345',
          sellerGstin: cfg.sellerGstin || '24AAUCM4880D1Z6',
          sellerBrandLogoUrl: cfg.sellerBrandLogoUrl || '/images/melayurveda-logo.png',
          returnAddress: cfg.returnAddress || cfg.sellerAddress || '441, Maruti Plaza, Near Vijay Park BRTS, Krishnanagar, Ahmedabad, Gujarat 382345',
        });
      }
    } catch {
      // Quiet fallback
    }
  };

  const hasMountedTabRef = useRef(false);

  useEffect(() => {
    fetchGstConfig();
    fetchDelhiverySellerConfig();
    fetchStats();
    fetchBillingQueue();
    fetchInvoices();
    fetchStock();
  }, []);

  useEffect(() => {
    if (!hasMountedTabRef.current) {
      hasMountedTabRef.current = true;
      if (activeTab === 'INVOICES') {
        triggerSilentDelhiverySync();
      }
      return;
    }
    if (activeTab === 'QUEUE') fetchBillingQueue();
    if (activeTab === 'STOCK') fetchStock();
    if (activeTab === 'INVOICES') {
      fetchInvoices();
      triggerSilentDelhiverySync();
    }
  }, [activeTab, triggerSilentDelhiverySync]);

  // Real-time SSE auto-refresh when Delhivery Scan Push webhook cancels/updates an order, plus tab-focus reconciliation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleLiveOrderSync = () => {
      fetchStats();
      fetchInvoices();
      fetchBillingQueue();
      fetchStock();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && activeTab === 'INVOICES') {
        fetchInvoices();
        triggerSilentDelhiverySync();
      }
    };
    window.addEventListener('melayurveda:order-status-updated', handleLiveOrderSync);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('melayurveda:order-status-updated', handleLiveOrderSync);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeTab, triggerSilentDelhiverySync]);

  const openBillingModalForOrder = (order: any) => {
    setSelectedOrderForBilling(order);
    setBillOverrideMode((order.gstMode as FrontendGstMode) || gstConfig.gstMode || 'INCLUSIVE');
    setBillOverrideRate(
      order.appliedGstRate !== undefined && order.appliedGstRate !== null
        ? Number(order.appliedGstRate)
        : Number(gstConfig.defaultGstRate ?? 12),
    );
    setBillManualAdj(0);
  };

  // -------------------------------------------------------------
  // ACTIONS: BILLING
  // -------------------------------------------------------------
  const handleGenerateInvoice = async () => {
    if (!selectedOrderForBilling) return;

    try {
      setIsGenerating(true);
      setError(null);
      const payload = isSuperAdmin
        ? {
            gstMode: billOverrideMode,
            gstRate: billOverrideMode === 'EXEMPT' ? 0 : Number(billOverrideRate),
            manualAdjustment: Number(billManualAdj || 0),
            roundOffEnabled: gstConfig.roundOffEnabled,
          }
        : {};
      const res = await apiClient.post(`/invoices/generate/${selectedOrderForBilling.id}`, payload);
      const createdInvoice = res.data;
      const awb = createdInvoice?.shipment?.trackingAwb || createdInvoice?.order?.shipment?.trackingAwb;
      const mode = selectedOrderForBilling?.paymentMode || createdInvoice?.order?.paymentMode;
      const isNonDelhivery = Boolean(
        createdInvoice?.nonDelhiveryMode || isNonDelhiveryPaymentMode(mode),
      );

      setSuccessMsg(
        awb
          ? `GST Bill ${createdInvoice?.invoiceNumber || ''} & Delhivery Shipping Label (AWB# ${awb}) created! Ready to print.`
          : isNonDelhivery
          ? `GST Bill ${createdInvoice?.invoiceNumber || ''} & ${getPaymentModeShortLabel(mode)} Shipping Label created! (No Delhivery AWB required — ready to print).`
          : `GST Tax Bill ${createdInvoice?.invoiceNumber || ''} generated!${
              createdInvoice?.delhiveryWarning ? ` (${createdInvoice.delhiveryWarning})` : ''
            }`,
      );

      setSelectedOrderForBilling(null);
      fetchStats();
      fetchBillingQueue();
      fetchInvoices();
      fetchStock();

      // Automatically open the unified Bill + Shipping Label drawer
      if (createdInvoice?.id) {
        openInvoiceDetail(createdInvoice.id, awb || isNonDelhivery ? 'LABEL' : 'INVOICE');
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleBulkBillAndGenerateLabels = async () => {
    if (selectedQueueIds.length === 0) return;
    try {
      setIsBulkBilling(true);
      setError(null);
      const res = await apiClient.post('/invoices/generate-bulk', {
        orderIds: selectedQueueIds,
      });
      const data = res.data;
      setSelectedQueueIds([]);
      refreshAll();

      setSuccessMsg(
        `Generated ${data.generatedCount} GST Bill(s) & Delhivery Shipping Label(s)${
          data.failedCount > 0 ? ` (${data.failedCount} skipped)` : ''
        }. Ready to print 4-Up A4 Label Sheet!`,
      );

      if (data.batchLabels?.labels?.length > 0) {
        setBatchLabelDrawer({
          labels: data.batchLabels.labels,
          sellerConfig: data.batchLabels.sellerConfig || sellerConfig,
          officialPdfUrl: data.batchLabels.officialBatchPdfUrl || null,
        });
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsBulkBilling(false);
    }
  };

  const handlePrintBatchLabelsFromHistory = async (targetInvoiceIds?: string[]) => {
    const ids = targetInvoiceIds && targetInvoiceIds.length > 0 ? targetInvoiceIds : selectedInvoiceIds;
    if (ids.length === 0) return;
    try {
      setIsLoadingBatchLabels(true);
      setError(null);
      const res = await apiClient.post('/delhivery/labels/batch', {
        invoiceIds: ids,
        size: 'A4',
      });
      const data = res.data;
      if (data?.labels?.length > 0) {
        setBatchLabelDrawer({
          labels: data.labels,
          sellerConfig: data.sellerConfig || sellerConfig,
          officialPdfUrl: data.officialBatchPdfUrl || null,
        });
      }
      fetchInvoices();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingBatchLabels(false);
    }
  };

  const handleRetryDelhiveryManifest = async (orderId: string, invoiceId?: string) => {
    try {
      setRetryingOrderId(orderId);
      setError(null);
      const res = await apiClient.post(`/delhivery/manifest/${orderId}`, {});
      setSuccessMsg(
        `Delhivery Shipping Label created! Live AWB# ${res.data?.trackingAwb || 'Assigned'}.`,
      );
      fetchInvoices();
      if (invoiceId && selectedInvoiceId === invoiceId) {
        openInvoiceDetail(invoiceId, 'LABEL');
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setRetryingOrderId(null);
    }
  };

  const openInvoiceDetail = async (invoiceId: string, defaultTab: 'LABEL' | 'INVOICE' = 'INVOICE') => {
    setSelectedInvoiceId(invoiceId);
    setDrawerDocTab(defaultTab);
    setLoadingInvoiceDetail(true);
    try {
      const res = await apiClient.get(`/invoices/${invoiceId}`);
      setInvoiceDetail(res.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
      setSelectedInvoiceId(null);
    } finally {
      setLoadingInvoiceDetail(false);
    }
  };

  // -------------------------------------------------------------
  // ACTIONS: STOCK MANAGEMENT (ADD / REMOVE / ADJUST)
  // -------------------------------------------------------------
  const openManageStockModal = (inv: any, defaultAction: 'ADD' | 'REMOVE' | 'SET_COUNT' = 'ADD') => {
    setSelectedInventoryForManage(inv);
    setStockAction(defaultAction);
    setStockQuantity(defaultAction === 'REMOVE' ? 5 : 50);
    setStockReason(defaultAction === 'REMOVE' ? 'Damaged Packaging' : 'Factory Restock Batch');
    setStockBatch(`BATCH-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
    setStockThreshold(inv.lowStockThreshold || 20);
    setStockNotes('');
  };

  const openGeneralRestockModal = () => {
    if (inventoryList.length > 0) {
      setGeneralProductId(inventoryList[0].productId || inventoryList[0].product?.id);
    }
    setStockAction('ADD');
    setStockQuantity(50);
    setStockReason('Factory Restock Batch');
    setStockBatch(`BATCH-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
    setStockThreshold(20);
    setStockNotes('');
    setIsGeneralRestockOpen(true);
  };

  const handleStockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const targetProductId = selectedInventoryForManage
      ? selectedInventoryForManage.productId || selectedInventoryForManage.product?.id
      : generalProductId;

    if (!targetProductId) return;

    try {
      setIsSubmittingStock(true);
      setError(null);

      const res = await apiClient.post('/inventory/adjust', {
        productId: targetProductId,
        action: stockAction,
        quantity: Number(stockQuantity),
        reason: stockReason.trim(),
        batchNumber: stockBatch.trim() || undefined,
        lowStockThreshold: Number(stockThreshold) || 20,
        notes: stockNotes.trim() || undefined,
      });

      setSuccessMsg(res.data?.message || 'Warehouse stock updated successfully.');
      setSelectedInventoryForManage(null);
      setIsGeneralRestockOpen(false);
      fetchStock();
      fetchStats();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmittingStock(false);
    }
  };

  const openStockHistory = async (inv: any) => {
    setSelectedInventoryForHistory(inv);
    setIsLoadingHistory(true);
    try {
      const res = await apiClient.get(`/inventory/transactions?productId=${inv.productId || inv.product?.id}&limit=50`);
      setHistoryTransactions(res.data?.data || res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
      setSelectedInventoryForHistory(null);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  // -------------------------------------------------------------
  // IST DATE MATCHING HELPERS (Asia/Kolkata UTC+05:30)
  // -------------------------------------------------------------
  const toIstYmd = (dateValue: Date | string | number): string => {
    const d = new Date(dateValue);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  };

  const istTodayYmd = toIstYmd(new Date());
  const istYesterdayYmd = toIstYmd(new Date(Date.now() - 86400000));

  const matchesDateText = (dateValue: any, query: string): boolean => {
    if (!dateValue || !query) return false;
    const d = new Date(dateValue);
    if (isNaN(d.getTime())) return false;
    const q = query.toLowerCase().trim();
    const iso = toIstYmd(d); // 2026-11-27 in IST
    const enIn = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).toLowerCase();
    const numSlash = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }).toLowerCase();
    const monthName = d.toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', month: 'long' }).toLowerCase();
    const shortMonth = d.toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', month: 'short' }).toLowerCase();
    const [, , day] = iso.split('-');
    const year = iso.split('-')[0] || '';

    return (
      iso.includes(q) ||
      enIn.includes(q) ||
      numSlash.includes(q) ||
      monthName.includes(q) ||
      shortMonth.includes(q) ||
      `${day} ${shortMonth}`.includes(q) ||
      `${shortMonth} ${year}`.includes(q)
    );
  };

  const isSameDay = (dateValue: any, targetYmd: string): boolean => {
    if (!dateValue || !targetYmd) return true;
    return toIstYmd(dateValue) === targetYmd;
  };

  // -------------------------------------------------------------
  // BILLING QUEUE COLUMNS
  // -------------------------------------------------------------
  const queueColumns: Column<any>[] = [
    {
      key: 'select',
      header: '✓',
      className: 'w-[36px] text-center',
      render: (order) => {
        const checked = selectedQueueIds.includes(order.id);
        return (
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => {
              if (e.target.checked) {
                setSelectedQueueIds((prev) => Array.from(new Set([...prev, order.id])));
              } else {
                setSelectedQueueIds((prev) => prev.filter((id) => id !== order.id));
              }
            }}
            className="h-4 w-4 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700 cursor-pointer"
          />
        );
      },
    },
    {
      key: 'orderNumber',
      header: 'Order Reference',
      className: 'whitespace-nowrap w-[130px]',
      render: (order) => (
        <div className="space-y-1">
          <span className="font-mono text-xs font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 whitespace-nowrap inline-block shadow-2xs">
            {order.orderNumber}
          </span>
          <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-600">
            <Calendar className="h-3 w-3 text-emerald-700 shrink-0" />
            <span>
              {new Date(order.createdAt).toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Patient Details',
      className: 'min-w-[140px]',
      render: (order) => (
        <div>
          <span className="font-bold text-xs text-slate-900 block">{order.customer?.fullName || 'N/A'}</span>
          <div className="flex items-center gap-1 text-[11px] font-mono text-slate-600 mt-0.5 whitespace-nowrap">
            <Phone className="h-3 w-3 text-slate-400 shrink-0" />
            <span>{order.customer?.phoneNumber || 'N/A'}</span>
          </div>
          <div className="flex items-center gap-1 text-[10px] text-slate-500 mt-0.5">
            <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
            <span className="truncate">
              {[order.customer?.city, order.customer?.state].filter(Boolean).join(', ')} {order.customer?.pincode ? `(${order.customer.pincode})` : ''}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Formulation Prescription',
      className: 'min-w-[200px]',
      render: (order) => {
        let cleanNotes = '';
        if (order.notes) {
          cleanNotes = order.notes
            .split('|')
            .map((s: string) => s.trim())
            .filter(
              (s: string) =>
                !s.startsWith('[LEAD:') &&
                !s.startsWith('Booking Date:') &&
                !s.startsWith('Booking Agent:') &&
                !s.startsWith('[LEAD_CUSTOMER:')
            )
            .join(' | ');
        }
        return (
          <div className="space-y-1.5 py-0.5">
            <div className="bg-slate-50/90 rounded-lg p-2 border border-slate-200/80 space-y-1">
              {order.items?.map((item: any, idx: number) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5 truncate">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0" />
                    <span className="truncate">{item.product?.name || 'Ayurvedic Medicine'}</span>
                  </span>
                  <div className="flex items-center gap-1 shrink-0 font-mono text-[11px]">
                    <span className="font-bold text-emerald-800">×{item.quantity}</span>
                    <span className="text-slate-400">(@ ₹{Number(item.unitPrice).toLocaleString('en-IN')})</span>
                  </div>
                </div>
              ))}
            </div>
            {cleanNotes && (
              <p className="text-[10px] text-slate-500 italic line-clamp-1">
                📝 &quot;{cleanNotes}&quot;
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'financials',
      header: 'Tax & Grand Total',
      className: 'whitespace-nowrap w-[130px]',
      render: (order) => {
        const isGujarat = (order.customer?.state || '').trim().toLowerCase() === 'gujarat';
        const mode = order.paymentMode || 'CASH_ON_DELIVERY';
        let paymentBadgeVariant: any = 'success';
        if (mode === 'HOLD') paymentBadgeVariant = 'warning';
        else if (mode === 'PREPAID' || mode === 'ADVANCE_PAYMENT') paymentBadgeVariant = 'info';
        else if (isNonDelhiveryPaymentMode(mode)) paymentBadgeVariant = 'role';

        return (
          <div className="space-y-1">
            <span className="font-mono text-sm font-black text-slate-900 block">
              ₹{Number(order.totalAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] font-mono font-medium text-slate-500 block">
              Tax: ₹{Number(order.taxAmount).toFixed(2)} ({isGujarat ? 'CGST+SGST 12%' : 'IGST 12%'})
            </span>
            <Badge variant={paymentBadgeVariant} className="text-[10px] px-1.5 py-0.2">
              {getPaymentModeShortLabel(mode)}
              {isNonDelhiveryPaymentMode(mode) ? ' • No AWB' : ''}
            </Badge>
            {mode === 'ADVANCE_PAYMENT' && Number(order.advancePayment || 0) > 0 && (
              <span className="block text-[10px] font-mono font-bold text-teal-800">
                Adv (Bill Info): ₹{Number(order.advancePayment).toLocaleString('en-IN')}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'approvalStatus',
      header: 'Workflow Stage',
      className: 'whitespace-nowrap w-[130px]',
      render: () => (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200 shadow-2xs whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span>Approved • Bill</span>
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Billing Operations',
      className: 'text-right whitespace-nowrap w-[245px]',
      render: (order) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            size="sm"
            onClick={() => openBillingModalForOrder(order)}
            className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs px-3 py-1.5 rounded-xl shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Create Bill</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              openBillingCancelModal([
                {
                  orderId: order.id,
                  orderNumber: order.orderNumber,
                  customerName: order.customer?.fullName,
                  grandTotal: Number(order.totalAmount || 0),
                  source: 'QUEUE',
                },
              ])
            }
            className="border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100 hover:border-red-300 font-bold text-xs px-2.5 py-1.5 rounded-xl inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition"
            title="Cancel order from Billing Queue with mandatory reason"
          >
            <XCircle className="h-3.5 w-3.5" />
            <span>Cancel</span>
          </Button>
        </div>
      ),
    },
  ];

  // -------------------------------------------------------------
  // BILLING QUEUE FILTER (REAL-TIME INSTANT SEARCH & DATE FILTER)
  // -------------------------------------------------------------
  const filteredBillingQueue = useMemo(() => {
    let result = billingQueue;

    // Filter by specific date if date picker is active
    if (queueDateFilter) {
      result = result.filter((ord: any) => isSameDay(ord.createdAt || ord.updatedAt, queueDateFilter));
    }

    // Filter by search term (matches text fields AND any parsed date)
    if (queueSearch.trim()) {
      const q = queueSearch.toLowerCase().trim();
      result = result.filter((ord: any) => {
        const orderNum = (ord.orderNumber || '').toLowerCase();
        const patientName = (ord.customer?.fullName || '').toLowerCase();
        const phone = (ord.customer?.phoneNumber || '').toLowerCase();
        const altPhone = (ord.customer?.alternatePhone || '').toLowerCase();
        const city = (ord.customer?.city || '').toLowerCase();
        const notes = (ord.notes || '').toLowerCase();
        const items = (ord.items || []).map((it: any) => (it.product?.name || '').toLowerCase()).join(' ');
        const matchesDate = matchesDateText(ord.createdAt, q) || matchesDateText(ord.updatedAt, q);

        return (
          orderNum.includes(q) ||
          patientName.includes(q) ||
          phone.includes(q) ||
          altPhone.includes(q) ||
          city.includes(q) ||
          notes.includes(q) ||
          items.includes(q) ||
          matchesDate
        );
      });
    }

    return result;
  }, [billingQueue, queueSearch, queueDateFilter]);

  // -------------------------------------------------------------
  // STOCK INVENTORY COLUMNS WITH ACTIONS (ADD / REMOVE / HISTORY)
  // -------------------------------------------------------------
  const filteredStock = inventoryList.filter((inv) => {
    if (!stockSearch.trim()) return true;
    const q = stockSearch.toLowerCase();
    return (
      inv.product?.name?.toLowerCase().includes(q) ||
      inv.product?.sku?.toLowerCase().includes(q) ||
      inv.product?.targetDisease?.toLowerCase().includes(q)
    );
  });

  const stockColumns: Column<any>[] = [
    {
      key: 'sku',
      header: 'SKU & Code',
      className: 'whitespace-nowrap w-[110px]',
      render: (inv) => <span className="font-mono text-xs font-bold text-slate-800 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">{inv.product?.sku || 'SKU-000'}</span>,
    },
    {
      key: 'product',
      header: 'Formulation Name & Disease',
      className: 'min-w-[170px]',
      render: (inv) => (
        <div>
          <span className="font-bold text-xs text-slate-900 block">{inv.product?.name}</span>
          <span className="text-[10px] text-emerald-800 font-semibold block">{inv.product?.targetDisease || 'General Wellness'}</span>
        </div>
      ),
    },
    {
      key: 'pricing',
      header: 'Pricing & Tax',
      className: 'whitespace-nowrap w-[120px]',
      render: (inv) => (
        <div className="text-xs">
          <span className="font-mono text-slate-900 font-bold block">₹{Number(inv.product?.sellingPrice || 0).toLocaleString('en-IN')}</span>
          <span className="text-[10px] text-slate-400 block line-through">MRP ₹{Number(inv.product?.mrpPrice || 0).toLocaleString('en-IN')}</span>
          <span className="text-[10px] font-mono text-slate-500 block">GST: {Number(inv.product?.gstRate || 12)}%</span>
        </div>
      ),
    },
    {
      key: 'stockLevels',
      header: 'Warehouse Stock',
      className: 'whitespace-nowrap w-[160px]',
      render: (inv) => {
        const isLowStock = inv.availableQuantity <= inv.lowStockThreshold;
        return (
          <div className="flex items-center gap-2">
            <span
              className={`font-mono font-extrabold text-sm px-2.5 py-0.5 rounded-lg border ${
                isLowStock
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {inv.availableQuantity} Units
            </span>
            <span className="text-[10px] text-slate-400 block font-mono">
              (Reserved: {inv.reservedQuantity} | Min: {inv.lowStockThreshold})
            </span>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Stock Readiness',
      className: 'whitespace-nowrap min-w-[140px]',
      render: (inv) => {
        if (inv.availableQuantity <= 0) {
          return <Badge variant="danger">Out of Stock</Badge>;
        }
        if (inv.availableQuantity <= inv.lowStockThreshold) {
          return <Badge variant="warning">Low Stock Alert</Badge>;
        }
        return <Badge variant="success">Fully In Stock</Badge>;
      },
    },
    {
      key: 'actions',
      header: 'Stock Actions',
      className: 'text-right whitespace-nowrap min-w-[240px]',
      render: (inv) => (
        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap shrink-0">
          <button
            onClick={() => openManageStockModal(inv, 'ADD')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-800 text-white hover:bg-emerald-900 shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
            title="Add Units / Batch Restock"
          >
            <Plus className="h-3 w-3" />
            <span>Add Stock</span>
          </button>
          <button
            onClick={() => openManageStockModal(inv, 'REMOVE')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white text-rose-700 hover:bg-rose-50 border border-rose-200 shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
            title="Remove / Deduct Damaged or Expired Units"
          >
            <Minus className="h-3 w-3" />
            <span>Remove</span>
          </button>
          <button
            onClick={() => openStockHistory(inv)}
            className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-slate-200 shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
            title="Inspect Stock Movement Ledger"
          >
            <History className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  // -------------------------------------------------------------
  // ISSUED INVOICES COLUMNS (WITH REAL-TIME INSTANT SEARCH & DATE FILTER)
  // -------------------------------------------------------------
  const filteredInvoices = useMemo(() => {
    let result = invoices;

    if (invoiceStatusFilter === 'ACTIVE') {
      result = result.filter(
        (inv: any) =>
          inv.order?.status !== 'CANCELLED' && inv.order?.shipment?.status !== 'CANCELLED',
      );
    } else if (invoiceStatusFilter === 'CANCELLED') {
      result = result.filter(
        (inv: any) =>
          inv.order?.status === 'CANCELLED' || inv.order?.shipment?.status === 'CANCELLED',
      );
    }

    if (invoiceDateFilter) {
      result = result.filter((inv: any) => isSameDay(inv.issuedAt || inv.createdAt, invoiceDateFilter));
    }

    if (invoiceSearch.trim()) {
      const q = invoiceSearch.toLowerCase().trim();
      result = result.filter((inv: any) => {
        const invNum = (inv.invoiceNumber || '').toLowerCase();
        const orderNum = (inv.order?.orderNumber || '').toLowerCase();
        const patient = (inv.order?.customer?.fullName || '').toLowerCase();
        const phone = (inv.order?.customer?.phoneNumber || '').toLowerCase();
        const city = (inv.order?.customer?.city || '').toLowerCase();
        const state = (inv.order?.customer?.state || '').toLowerCase();
        const awb = (inv.order?.shipment?.trackingAwb || '').toLowerCase();
        const notes = (inv.order?.notes || '').toLowerCase();
        const matchesDate = matchesDateText(inv.issuedAt, q) || matchesDateText(inv.createdAt, q);

        return (
          invNum.includes(q) ||
          orderNum.includes(q) ||
          patient.includes(q) ||
          phone.includes(q) ||
          city.includes(q) ||
          state.includes(q) ||
          awb.includes(q) ||
          notes.includes(q) ||
          matchesDate
        );
      });
    }

    return result;
  }, [invoices, invoiceSearch, invoiceDateFilter, invoiceStatusFilter]);

  const activeInvoicesCount = useMemo(
    () =>
      invoices.filter(
        (inv: any) =>
          inv.order?.status !== 'CANCELLED' && inv.order?.shipment?.status !== 'CANCELLED',
      ).length,
    [invoices],
  );

  const cancelledInvoicesCount = useMemo(
    () =>
      invoices.filter(
        (inv: any) =>
          inv.order?.status === 'CANCELLED' || inv.order?.shipment?.status === 'CANCELLED',
      ).length,
    [invoices],
  );

  const cancellableSelectedInvoices = useMemo(
    () =>
      filteredInvoices.filter(
        (inv: any) =>
          selectedInvoiceIds.includes(inv.id) &&
          canCancelOrderFromBilling(inv.order, inv.order?.shipment),
      ),
    [filteredInvoices, selectedInvoiceIds],
  );

  const invoiceColumns: Column<any>[] = [
    {
      key: 'select',
      header: '✓',
      className: 'w-[36px] text-center',
      render: (inv) => {
        const checked = selectedInvoiceIds.includes(inv.id);
        return (
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => {
              if (e.target.checked) {
                setSelectedInvoiceIds((prev) => Array.from(new Set([...prev, inv.id])));
              } else {
                setSelectedInvoiceIds((prev) => prev.filter((id) => id !== inv.id));
              }
            }}
            className="h-4 w-4 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700 cursor-pointer"
          />
        );
      },
    },
    {
      key: 'invoiceNumber',
      header: 'GST Invoice #',
      className: 'whitespace-nowrap w-[122px]',
      render: (inv) => (
        <div className="space-y-1">
          <span className="font-mono text-[11px] font-black text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 whitespace-nowrap inline-block shadow-2xs">
            {inv.invoiceNumber}
          </span>
          <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-600">
            <Calendar className="h-3 w-3 text-emerald-700 shrink-0" />
            <span>
              {new Date(inv.issuedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'orderNumber',
      header: 'Order Code',
      className: 'whitespace-nowrap w-[112px]',
      render: (inv) => (
        <span className="font-mono text-[11px] font-bold text-slate-800 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
          {inv.order?.orderNumber || 'N/A'}
        </span>
      ),
    },
    {
      key: 'customer',
      header: 'Customer Details',
      className: 'min-w-[125px] max-w-[160px]',
      render: (inv) => (
        <div>
          <span className="font-bold text-xs text-slate-900 block truncate">{inv.order?.customer?.fullName || 'N/A'}</span>
          <div className="flex items-center gap-1 text-[11px] text-slate-600 font-mono mt-0.5 whitespace-nowrap">
            {inv.order?.customer?.phoneNumber && <span>📞 {inv.order.customer.phoneNumber}</span>}
          </div>
          <span className="text-[10px] text-slate-500 block truncate mt-0.5">
            {[inv.order?.customer?.city, inv.order?.customer?.state].filter(Boolean).join(', ')}
          </span>
        </div>
      ),
    },
    {
      key: 'taxBifurcation',
      header: 'GST Breakdown',
      className: 'whitespace-nowrap w-[128px]',
      render: (inv) => {
        const isIntra = Number(inv.igstAmount) === 0;
        return (
          <div className="text-[10px] font-mono text-slate-700 space-y-0.5">
            {isIntra ? (
              <span className="block font-medium">
                CGST: ₹{Number(inv.cgstAmount).toFixed(2)} | SGST: ₹{Number(inv.sgstAmount).toFixed(2)}
              </span>
            ) : (
              <span className="block font-medium">IGST: ₹{Number(inv.igstAmount).toFixed(2)}</span>
            )}
            <span className="block text-[10px] text-slate-500 font-semibold">Total Tax: ₹{Number(inv.totalTax).toFixed(2)}</span>
          </div>
        );
      },
    },
    {
      key: 'grandTotal',
      header: 'Invoice Amount',
      className: 'whitespace-nowrap w-[95px]',
      render: (inv) => (
        <span className="font-mono text-xs font-black text-slate-900 block">
          ₹{Number(inv.grandTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Delhivery Label & AWB',
      className: 'whitespace-nowrap w-[178px]',
      render: (inv) => {
        const shp = inv.order?.shipment;
        const cancelInfo = extractBillingCancelInfo(inv.order, shp);

        if (cancelInfo.isCancelled) {
          return (
            <div className="space-y-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-red-800 bg-red-100 px-2 py-0.5 rounded border border-red-300 whitespace-nowrap">
                ✕ {cancelInfo.badgeLabel}
              </span>
              {shp?.trackingAwb && (
                <span className="block text-[10px] font-mono text-slate-400 line-through">
                  AWB# {shp.trackingAwb}
                </span>
              )}
              <span
                className="block text-[10px] text-red-700 font-semibold max-w-[185px] truncate"
                title={cancelInfo.reason}
              >
                Remark: {cancelInfo.reason}
              </span>
            </div>
          );
        }

        if (shp?.trackingAwb) {
          return (
            <div className="space-y-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-black text-emerald-900 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 whitespace-nowrap">
                <Truck className="h-3 w-3 text-emerald-700 shrink-0" />
                <span>AWB# {shp.trackingAwb}</span>
              </span>
              {shp.delhiverySortCode && (
                <span className="block text-[10px] font-mono font-bold text-slate-500">
                  Sort: {shp.delhiverySortCode} • {shp.shippingMode || 'Surface'}
                </span>
              )}
            </div>
          );
        }
        if (isNonDelhiveryPaymentMode(inv.order?.paymentMode)) {
          return (
            <div className="space-y-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-900 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200 whitespace-nowrap">
                <span>{getNonDelhiveryCarrierEmoji(inv.order?.paymentMode)}</span>
                <span>{getPaymentModeShortLabel(inv.order?.paymentMode)}</span>
              </span>
              <span className="block text-[10px] font-semibold text-slate-500">
                Label &amp; Bill Only (No AWB)
              </span>
            </div>
          );
        }
        return (
          <Button
            size="sm"
            variant="outline"
            isLoading={retryingOrderId === inv.orderId}
            onClick={() => handleRetryDelhiveryManifest(inv.orderId, inv.id)}
            className="text-[10px] font-bold text-amber-800 border-amber-300 bg-amber-50 hover:bg-amber-100 py-1 px-2 h-auto"
          >
            Generate Delhivery AWB
          </Button>
        );
      },
    },
    {
      key: 'actions',
      header: 'Bill & Label',
      className: 'text-right whitespace-nowrap w-[198px]',
      render: (inv) => {
        const shp = inv.order?.shipment;
        const cancelInfo = extractBillingCancelInfo(inv.order, shp);
        const canCancel = canCancelOrderFromBilling(inv.order, shp);
        return (
          <div className="flex items-center justify-end gap-1">
            {cancelInfo.isCancelled ? (
              <span
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold whitespace-nowrap cursor-not-allowed"
                title={`Order cancelled (${cancelInfo.reason}) — Do not pack or print shipping label`}
              >
                Label Voided
              </span>
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={() => openInvoiceDetail(inv.id, 'LABEL')}
                className="bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-bold px-2 py-1 h-auto inline-flex items-center gap-1 whitespace-nowrap shrink-0 shadow-2xs"
              >
                <Printer className="h-3 w-3" />
                <span>Label</span>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => openInvoiceDetail(inv.id, 'INVOICE')}
              className="text-[11px] font-semibold px-2 py-1 h-auto inline-flex items-center gap-1 whitespace-nowrap shrink-0 shadow-2xs"
            >
              <Eye className="h-3 w-3" />
              <span>Bill</span>
            </Button>
            {canCancel && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  openBillingCancelModal([
                    {
                      orderId: inv.orderId || inv.order?.id,
                      orderNumber: inv.order?.orderNumber || inv.invoiceNumber,
                      invoiceNumber: inv.invoiceNumber,
                      trackingAwb: shp?.trackingAwb || null,
                      customerName: inv.order?.customer?.fullName,
                      grandTotal: Number(inv.grandTotal || 0),
                      source: 'HISTORY',
                    },
                  ])
                }
                className="border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100 hover:border-red-300 text-[11px] font-bold px-2 py-1 h-auto inline-flex items-center gap-1 whitespace-nowrap shrink-0 shadow-2xs"
                title="Cancel pre-pickup order, void Delhivery AWB & record remark"
              >
                <XCircle className="h-3 w-3" />
                <span>Cancel</span>
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const billingQueueExportColumns: ExcelColumnDef[] = [
    { header: 'Order Reference', accessor: 'orderNumber' },
    { header: 'Order Date', accessor: (o: any) => o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-IN') : '' },
    { header: 'Patient Name', accessor: 'customer.fullName' },
    { header: 'Contact Phone', accessor: 'customer.phoneNumber' },
    { header: 'City', accessor: 'customer.city' },
    { header: 'State', accessor: 'customer.state' },
    { header: 'Prescription Formulations', accessor: (o: any) => (o.items || []).map((it: any) => `${it.product?.name || 'Item'} (x${it.quantity})`).join(', ') },
    { header: 'Subtotal (₹)', accessor: (o: any) => Number(o.subtotal || 0) },
    { header: 'Tax Amount (₹)', accessor: (o: any) => Number(o.taxAmount || 0) },
    { header: 'Grand Total (₹)', accessor: (o: any) => Number(o.totalAmount || 0) },
    { header: 'Payment Mode', accessor: 'paymentMode' },
    { header: 'Order Status', accessor: (o: any) => o.status || 'CONFIRMED' },
  ];

  const stockExportColumns: ExcelColumnDef[] = [
    { header: 'Formulation SKU', accessor: (inv: any) => inv.product?.sku || '' },
    { header: 'Product Name', accessor: (inv: any) => inv.product?.name || '' },
    { header: 'Dosage Form', accessor: (inv: any) => inv.product?.dosageForm || 'Formulation' },
    { header: 'Target Ailment', accessor: (inv: any) => inv.product?.targetDisease || inv.product?.category?.name || 'General Ayurvedic' },
    { header: 'Total Physical Stock', accessor: (inv: any) => Number(inv.availableQuantity || 0) + Number(inv.reservedQuantity || 0) },
    { header: 'Reserved for Orders', accessor: (inv: any) => Number(inv.reservedQuantity || 0) },
    { header: 'Net Available Stock', accessor: (inv: any) => Number(inv.availableQuantity || 0) },
    { header: 'Low Stock Threshold', accessor: (inv: any) => Number(inv.lowStockThreshold ?? 20) },
    { header: 'Latest Batch #', accessor: (inv: any) => inv.batchNumber || '' },
    { header: 'Batch Expiry', accessor: (inv: any) => inv.expiryDate ? new Date(inv.expiryDate).toLocaleDateString('en-IN') : '' },
    { header: 'Unit Price (₹)', accessor: (inv: any) => Number(inv.product?.sellingPrice || inv.product?.mrpPrice || 0) },
  ];

  const billingInvoicesExportColumns: ExcelColumnDef[] = [
    { header: 'GST Invoice #', accessor: 'invoiceNumber' },
    { header: 'Invoice Date', accessor: (inv: any) => inv.issuedAt ? new Date(inv.issuedAt).toLocaleString('en-IN') : '' },
    { header: 'Order Reference', accessor: 'order.orderNumber' },
    { header: 'Patient Name', accessor: 'order.customer.fullName' },
    { header: 'Contact Phone', accessor: 'order.customer.phoneNumber' },
    { header: 'City', accessor: 'order.customer.city' },
    { header: 'State', accessor: 'order.customer.state' },
    { header: 'Taxable Subtotal (₹)', accessor: (inv: any) => Number(inv.taxableAmount ?? inv.subtotal ?? 0) },
    { header: 'CGST (₹)', accessor: (inv: any) => Number(inv.cgstAmount || 0) },
    { header: 'SGST (₹)', accessor: (inv: any) => Number(inv.sgstAmount || 0) },
    { header: 'IGST (₹)', accessor: (inv: any) => Number(inv.igstAmount || 0) },
    { header: 'Total GST (₹)', accessor: (inv: any) => Number(inv.totalTax || 0) },
    { header: 'Grand Total (₹)', accessor: (inv: any) => Number(inv.grandTotal || 0) },
    { header: 'Payment Mode', accessor: (inv: any) => getPaymentModeShortLabel(inv.order?.paymentMode || 'CASH_ON_DELIVERY') },
    {
      header: 'Delhivery AWB',
      accessor: (inv: any) =>
        inv.order?.shipment?.trackingAwb ||
        (isNonDelhiveryPaymentMode(inv.order?.paymentMode)
          ? `No AWB (${getPaymentModeShortLabel(inv.order?.paymentMode)})`
          : 'Not Manifested'),
    },
    {
      header: 'Order Status',
      accessor: (inv: any) => {
        const info = extractBillingCancelInfo(inv.order, inv.order?.shipment);
        return info.isCancelled ? info.badgeLabel : inv.order?.status || 'ACTIVE';
      },
    },
    {
      header: 'Cancellation Reason / Remark',
      accessor: (inv: any) => {
        const info = extractBillingCancelInfo(inv.order, inv.order?.shipment);
        return info.isCancelled ? info.reason : '';
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-md border border-emerald-200/80 uppercase tracking-widest">
              Panel 07 • Billing & Inventory Desk
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Gujarat GST (HSN 30049011) Compliant
            </span>
          </div>
          <h2 className="mt-1.5 text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            Billing & Stock Management Workspace
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage warehouse inventory (add new batches, remove write-offs, calibrate counts), verify formulation stock allocation, and generate GST tax bills. Once billed, orders automatically transition to Courier Dispatch.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant={activeTab === 'INVOICES' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setActiveTab('INVOICES')}
            className={activeTab === 'INVOICES' ? 'bg-emerald-800 text-white font-bold shadow-xs whitespace-nowrap' : 'text-slate-700 font-semibold whitespace-nowrap'}
            icon={<History className="h-3.5 w-3.5" />}
          >
            Billing History ({stats.totalInvoicesCount ?? invoices.length})
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={refreshAll}
            className="whitespace-nowrap shadow-2xs"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh Desk
          </Button>
        </div>
      </div>

      {/* Notifications */}
      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="font-bold hover:underline">✕</button>
        </div>
      )}

      {successMsg && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 shadow-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('INVOICES')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-800 hover:bg-emerald-900 text-white rounded-lg font-bold text-xs shadow-xs transition cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              <span>Open Billing History ({stats.totalInvoicesCount ?? invoices.length}) →</span>
            </button>
            <button onClick={() => setSuccessMsg(null)} className="font-bold text-slate-400 hover:text-slate-700 px-1">✕</button>
          </div>
        </div>
      )}

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Awaiting Billing</span>
            <span className="text-2xl font-black text-amber-600 mt-1 block">{stats.awaitingBillingCount} Orders</span>
            <span className="text-[11px] text-slate-400 mt-0.5 block">Approved by Medical Officer</span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600 border border-amber-200">
            <Clock className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Billed Today</span>
            <span className="text-2xl font-black text-emerald-700 mt-1 block">{stats.billedTodayCount} Bills</span>
            <span className="text-[11px] text-emerald-600 mt-0.5 block">Released to Dispatch</span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-700 border border-emerald-200">
            <PackageCheck className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Invoiced Revenue</span>
            <span className="text-2xl font-black text-slate-900 mt-1 block">
              ₹{stats.totalInvoicedRevenue.toLocaleString('en-IN')}
            </span>
            <span className="text-[11px] text-slate-400 mt-0.5 block">Statutory GST Inclusive</span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-700 border border-blue-200">
            <FileText className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Low Stock Alerts</span>
            <span className="text-2xl font-black text-rose-600 mt-1 block">{stats.lowStockAlerts} SKUs</span>
            <span className="text-[11px] text-slate-400 mt-0.5 block">Below threshold (&lt;20 units)</span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-rose-50 flex items-center justify-center text-rose-600 border border-rose-200">
            <Boxes className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Segmented Control Tabs (Zero Native Scrollbar) */}
      <div className="bg-slate-100/80 p-1.5 rounded-2xl border border-slate-200/80 flex flex-wrap items-center gap-1.5 md:gap-2 shadow-2xs">
        <button
          onClick={() => setActiveTab('QUEUE')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer select-none ${
            activeTab === 'QUEUE'
              ? 'bg-emerald-800 text-white shadow-sm ring-1 ring-emerald-900/10'
              : 'bg-white/80 hover:bg-white text-slate-700 hover:text-slate-900 border border-slate-200/80 shadow-2xs'
          }`}
        >
          <Clock className="h-3.5 w-3.5" />
          <span>Billing Queue (Awaiting Invoicing)</span>
          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full ${
              activeTab === 'QUEUE' ? 'bg-emerald-950 text-emerald-200' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {stats?.awaitingBillingCount ?? billingQueue.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('INVOICES')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer select-none ${
            activeTab === 'INVOICES'
              ? 'bg-emerald-800 text-white shadow-sm ring-1 ring-emerald-900/10'
              : 'bg-white/80 hover:bg-white text-slate-700 hover:text-slate-900 border border-slate-200/80 shadow-2xs'
          }`}
        >
          <History className="h-3.5 w-3.5" />
          <span>📜 Billing History & Issued Invoices</span>
          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full ${
              activeTab === 'INVOICES' ? 'bg-emerald-950 text-emerald-200' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {stats?.totalInvoicesCount ?? invoices.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('STOCK')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer select-none ${
            activeTab === 'STOCK'
              ? 'bg-emerald-800 text-white shadow-sm ring-1 ring-emerald-900/10'
              : 'bg-white/80 hover:bg-white text-slate-700 hover:text-slate-900 border border-slate-200/80 shadow-2xs'
          }`}
        >
          <Boxes className="h-3.5 w-3.5" />
          <span>Warehouse Stock & Inventory Control</span>
          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full ${
              activeTab === 'STOCK' ? 'bg-emerald-950 text-emerald-200' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {stats?.totalInventoryCount ?? inventoryList.length}
          </span>
        </button>
      </div>

      {/* TAB 1: BILLING QUEUE */}
      {activeTab === 'QUEUE' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Approved Orders Ready for GST Invoicing</h3>
              <p className="text-xs text-slate-500">
                These formulation orders have passed medical sign-off and approval. Generate the official GST invoice to release each order into the Dispatch Queue.
              </p>
            </div>

            {/* Unified Search, Date Filter & Export Control Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/80 p-3 rounded-2xl border border-slate-200/80">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                {/* Search Text Input */}
                <div className="relative min-w-[260px] flex-1 max-w-md">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search by order #, patient, phone, city, medicine, or date..."
                    value={queueSearch}
                    onChange={(e) => setQueueSearch(e.target.value)}
                    className="w-full pl-9 pr-8 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 shadow-2xs font-medium"
                  />
                  {queueSearch && (
                    <button
                      type="button"
                      onClick={() => setQueueSearch('')}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="Clear Search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Date Picker Input */}
                <div className="flex items-center gap-1.5 bg-white px-3 py-1.5 rounded-xl border border-slate-300 shadow-2xs">
                  <Calendar className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  <span className="text-[11px] font-bold text-slate-700">Date:</span>
                  <input
                    type="date"
                    value={queueDateFilter}
                    onChange={(e) => setQueueDateFilter(e.target.value)}
                    className="text-xs text-slate-800 bg-transparent focus:outline-none cursor-pointer font-semibold"
                  />
                  {queueDateFilter && (
                    <button
                      type="button"
                      onClick={() => setQueueDateFilter('')}
                      className="text-slate-400 hover:text-slate-600 ml-1 cursor-pointer"
                      title="Clear Date"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Quick Date Pills */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setQueueDateFilter('')}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      !queueDateFilter
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    All Dates
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueueDateFilter(istTodayYmd)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      queueDateFilter === istTodayYmd
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueueDateFilter(istYesterdayYmd)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      queueDateFilter === istYesterdayYmd
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    Yesterday
                  </button>
                </div>
              </div>

              {/* Right: Bulk Bill + Auto-Label, Bulk Cancel & Export */}
              <div className="flex flex-wrap items-center gap-2 justify-end shrink-0">
                {selectedQueueIds.length > 0 && (
                  <>
                    <Button
                      size="sm"
                      onClick={handleBulkBillAndGenerateLabels}
                      isLoading={isBulkBilling}
                      className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs shadow-sm"
                      icon={<Printer className="h-3.5 w-3.5" />}
                    >
                      Bill &amp; Generate Delhivery Labels ({selectedQueueIds.length})
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const targets = filteredBillingQueue
                          .filter((o: any) => selectedQueueIds.includes(o.id))
                          .map((o: any) => ({
                            orderId: o.id,
                            orderNumber: o.orderNumber,
                            customerName: o.customer?.fullName,
                            grandTotal: Number(o.totalAmount || 0),
                            source: 'QUEUE' as const,
                          }));
                        openBillingCancelModal(targets);
                      }}
                      className="border-red-300 bg-red-50 text-red-700 hover:bg-red-100 font-bold text-xs shadow-2xs"
                      icon={<XCircle className="h-3.5 w-3.5" />}
                    >
                      Cancel Selected ({selectedQueueIds.length})
                    </Button>
                  </>
                )}
                {filteredBillingQueue.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setSelectedQueueIds(
                        selectedQueueIds.length === filteredBillingQueue.length
                          ? []
                          : filteredBillingQueue.map((o: any) => o.id),
                      )
                    }
                    className="text-xs font-semibold"
                  >
                    {selectedQueueIds.length === filteredBillingQueue.length ? 'Clear All' : 'Select All'}
                  </Button>
                )}
                <ExportButton
                  data={
                    selectedQueueIds.length > 0
                      ? filteredBillingQueue.filter((o: any) => selectedQueueIds.includes(o.id))
                      : filteredBillingQueue
                  }
                  columns={billingQueueExportColumns}
                  fileName={selectedQueueIds.length > 0 ? 'Melayurveda_Billing_Queue_Selected' : 'Melayurveda_Billing_Queue'}
                  sheetName="Awaiting Invoicing"
                  label={selectedQueueIds.length > 0 ? 'Export Selected' : 'Export to Excel'}
                />
                <span className="text-xs font-mono font-bold text-slate-700 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs whitespace-nowrap">
                  Showing {filteredBillingQueue.length} of {billingQueue.length} orders
                </span>
              </div>
            </div>

            <DataTable
              columns={queueColumns}
              data={filteredBillingQueue}
              isLoading={isLoadingQueue}
              emptyMessage="No approved orders currently awaiting billing. All caught up!"
              hideToolbar={true}
            />
          </div>
        </div>
      )}

      {/* TAB 2: WAREHOUSE STOCK (WITH ADD / REMOVE / ADJUST ACTIONS) */}
      {activeTab === 'STOCK' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Warehouse Stock & Batch Inventory Management</h3>
              <p className="text-xs text-slate-500">
                Full inventory control: add factory stock batches, write off damaged or expired items, calibrate count, and track chronological movements.
              </p>
            </div>

            {/* Unified Search & Quick Restock Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/80 p-3 rounded-2xl border border-slate-200/80">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter stock by name, SKU, target ailment..."
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 shadow-2xs font-medium"
                />
              </div>

              <div className="flex items-center gap-2 justify-end shrink-0">
                <button
                  onClick={openGeneralRestockModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-800 text-white hover:bg-emerald-900 shadow-sm transition shrink-0 cursor-pointer"
                >
                  <PlusCircle className="h-4 w-4" />
                  <span>+ Quick Restock</span>
                </button>
                <ExportButton
                  data={filteredStock}
                  columns={stockExportColumns}
                  fileName="Melayurveda_Warehouse_Stock"
                  sheetName="Warehouse Inventory"
                  label="Export to Excel"
                />
                <span className="text-xs font-mono font-bold text-slate-700 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs whitespace-nowrap">
                  Showing {filteredStock.length} SKUs
                </span>
              </div>
            </div>

            <DataTable
              columns={stockColumns}
              data={filteredStock}
              isLoading={isLoadingStock}
              emptyMessage="No inventory records found."
              hideToolbar={true}
              selectable
              bulkItemLabel="SKU"
              exportConfig={{
                fileName: 'Melayurveda_Warehouse_Stock',
                sheetName: 'Warehouse Inventory',
                columns: stockExportColumns,
              }}
              bulkActions={(selected, clear) => (
                <button
                  type="button"
                  disabled={isBulkRestocking}
                  onClick={() => {
                    setBulkStockTargets(selected);
                    setBulkStockClearFn(() => clear);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>Bulk Restock (+Qty)</span>
                </button>
              )}
            />
          </div>
        </div>
      )}

      {/* Bulk Warehouse Restock Modal */}
      <Modal
        isOpen={bulkStockTargets.length > 0}
        onClose={() => setBulkStockTargets([])}
        title={`Bulk Restock (${bulkStockTargets.length} SKUs)`}
        description="Add warehouse units simultaneously to all selected products."
        maxWidth="md"
      >
        <form onSubmit={handleBulkRestockSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Units to Add Per SKU *</label>
            <input
              type="number"
              min="1"
              required
              value={bulkStockQty}
              onChange={(e) => setBulkStockQty(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Batch / Audit Notes</label>
            <input
              type="text"
              value={bulkStockNotes}
              onChange={(e) => setBulkStockNotes(e.target.value)}
              placeholder="e.g. Monthly factory replenishment batch"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setBulkStockTargets([])}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isBulkRestocking}>
              Add +{bulkStockQty || 0} Units to {bulkStockTargets.length} SKUs
            </Button>
          </div>
        </form>
      </Modal>

      {/* TAB 3: ISSUED INVOICES (BILLING HISTORY) */}
      {activeTab === 'INVOICES' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <History className="h-4 w-4 text-emerald-700" />
                Statutory Billing History & GST Invoices Ledger
              </h3>
              <p className="text-xs text-slate-500">
                Historical archive of all issued GST tax bills and commercial invoices. Track chronological billing records, print tax invoices, and verify dispatch transitions.
              </p>
            </div>

            {/* Unified Search, Date Filter & Export Control Bar for Invoices */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/80 p-3 rounded-2xl border border-slate-200/80">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                {/* Search Text Input */}
                <div className="relative min-w-[260px] flex-1 max-w-md">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search billing history by invoice #, order #, patient, phone, or date..."
                    value={invoiceSearch}
                    onChange={(e) => setInvoiceSearch(e.target.value)}
                    className="w-full pl-9 pr-8 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 shadow-2xs font-medium"
                  />
                  {invoiceSearch && (
                    <button
                      type="button"
                      onClick={() => setInvoiceSearch('')}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="Clear Search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Date Picker Input */}
                <div className="flex items-center gap-1.5 bg-white px-3 py-1.5 rounded-xl border border-slate-300 shadow-2xs">
                  <Calendar className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  <span className="text-[11px] font-bold text-slate-700">Date:</span>
                  <input
                    type="date"
                    value={invoiceDateFilter}
                    onChange={(e) => setInvoiceDateFilter(e.target.value)}
                    className="text-xs text-slate-800 bg-transparent focus:outline-none cursor-pointer font-semibold"
                  />
                  {invoiceDateFilter && (
                    <button
                      type="button"
                      onClick={() => setInvoiceDateFilter('')}
                      className="text-slate-400 hover:text-slate-600 ml-1 cursor-pointer"
                      title="Clear Date"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Quick Date Pills */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setInvoiceDateFilter('')}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      !invoiceDateFilter
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    All Dates
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceDateFilter(istTodayYmd)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      invoiceDateFilter === istTodayYmd
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceDateFilter(istYesterdayYmd)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      invoiceDateFilter === istYesterdayYmd
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    Yesterday
                  </button>
                </div>

                {/* Status Filter Pills: All / Active / Cancelled */}
                <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
                  <button
                    type="button"
                    onClick={() => setInvoiceStatusFilter('ALL')}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      invoiceStatusFilter === 'ALL'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    All ({invoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceStatusFilter('ACTIVE')}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      invoiceStatusFilter === 'ACTIVE'
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'bg-white text-emerald-800 hover:bg-emerald-50 border border-emerald-200'
                    }`}
                  >
                    Active ({activeInvoicesCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceStatusFilter('CANCELLED')}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      invoiceStatusFilter === 'CANCELLED'
                        ? 'bg-red-700 text-white shadow-xs'
                        : 'bg-white text-red-700 hover:bg-red-50 border border-red-200'
                    }`}
                  >
                    Cancelled ({cancelledInvoicesCount})
                  </button>
                </div>
              </div>

              {/* Right: Live Webhook Status, Sync, Batch 4-Up A4 Label Print, Bulk Cancel & Export */}
              <div className="flex flex-wrap items-center gap-2 justify-end shrink-0">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border whitespace-nowrap ${
                    delhiveryWebhookLive
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                  title="Delhivery Scan Push Webhook + automatic 2-minute reconciliation are active for cancellations"
                >
                  <Radio className={`h-3 w-3 ${delhiveryWebhookLive ? 'text-emerald-600 animate-pulse' : 'text-slate-400'}`} />
                  <span>{delhiveryWebhookLive ? 'Webhook Live' : 'Auto-Sync'}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  isLoading={isSyncingDelhivery}
                  onClick={handleSyncDelhiveryStatus}
                  className="text-xs font-bold border-red-200 bg-red-50/60 text-red-800 hover:bg-red-100"
                  icon={<RefreshCw className={`h-3.5 w-3.5 ${isSyncingDelhivery ? 'animate-spin' : ''}`} />}
                  title="Sync live statuses & cancellations from Delhivery portal (one.delhivery.com)"
                >
                  Sync Delhivery Status
                </Button>
                {selectedInvoiceIds.length > 0 && (
                  <>
                    <Button
                      size="sm"
                      onClick={() => handlePrintBatchLabelsFromHistory()}
                      isLoading={isLoadingBatchLabels}
                      className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs shadow-sm"
                      icon={<Printer className="h-3.5 w-3.5" />}
                    >
                      Print 4-Up A4 Labels ({selectedInvoiceIds.length})
                    </Button>
                    {cancellableSelectedInvoices.length > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          openBillingCancelModal(
                            cancellableSelectedInvoices.map((inv: any) => ({
                              orderId: inv.orderId || inv.order?.id,
                              orderNumber: inv.order?.orderNumber || inv.invoiceNumber,
                              invoiceNumber: inv.invoiceNumber,
                              trackingAwb: inv.order?.shipment?.trackingAwb || null,
                              customerName: inv.order?.customer?.fullName,
                              grandTotal: Number(inv.grandTotal || 0),
                              source: 'HISTORY' as const,
                            })),
                          )
                        }
                        className="border-red-300 bg-red-50 text-red-700 hover:bg-red-100 font-bold text-xs shadow-2xs"
                        icon={<XCircle className="h-3.5 w-3.5" />}
                      >
                        Cancel Selected ({cancellableSelectedInvoices.length})
                      </Button>
                    )}
                  </>
                )}
                {filteredInvoices.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const printable = filteredInvoices.filter(
                        (inv: any) =>
                          inv.order?.status !== 'CANCELLED' &&
                          inv.order?.shipment?.status !== 'CANCELLED',
                      );
                      setSelectedInvoiceIds(
                        selectedInvoiceIds.length === printable.length && printable.length > 0
                          ? []
                          : printable.map((inv: any) => inv.id),
                      );
                    }}
                    className="text-xs font-semibold"
                  >
                    {selectedInvoiceIds.length > 0 ? 'Clear All' : 'Select All'}
                  </Button>
                )}
                <ExportButton
                  data={
                    selectedInvoiceIds.length > 0
                      ? filteredInvoices.filter((inv: any) => selectedInvoiceIds.includes(inv.id))
                      : filteredInvoices
                  }
                  columns={billingInvoicesExportColumns}
                  fileName={
                    selectedInvoiceIds.length > 0
                      ? 'Melayurveda_Billing_History_Selected'
                      : 'Melayurveda_Billing_History_Invoices'
                  }
                  sheetName="Issued GST Invoices"
                  label={selectedInvoiceIds.length > 0 ? 'Export Selected' : 'Export to Excel'}
                />
                <span className="text-xs font-mono font-bold text-slate-700 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs whitespace-nowrap">
                  Showing {filteredInvoices.length} of {invoices.length} bills
                </span>
              </div>
            </div>

            <DataTable
              columns={invoiceColumns}
              data={filteredInvoices}
              isLoading={isLoadingInvoices}
              emptyMessage="No GST tax invoices issued yet in billing history."
              hideToolbar={true}
            />
          </div>
        </div>
      )}

      {/* CREATE BILL & DISPATCH MODAL */}
      <Modal
        isOpen={!!selectedOrderForBilling}
        onClose={() => setSelectedOrderForBilling(null)}
        title="Generate Official GST Tax Bill & Release to Dispatch"
        description="Verify prescription items and tax jurisdiction before issuing official fiscal invoice."
      >
        {selectedOrderForBilling && (
          <div className="space-y-4 text-xs text-slate-700">
            {/* Order & Customer Summary */}
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
              <div className="flex justify-between items-center">
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {selectedOrderForBilling.orderNumber}
                </span>
                <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                  Medical Clearance Verified
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-slate-600">
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase font-bold">Patient Name</span>
                  <span className="font-semibold text-slate-800">{selectedOrderForBilling.customer?.fullName}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase font-bold">Shipping Destination</span>
                  <span className="font-semibold text-slate-800">
                    {selectedOrderForBilling.customer?.city || 'Gujarat'}, {selectedOrderForBilling.customer?.state || 'Gujarat'}
                  </span>
                </div>
              </div>
            </div>

            {/* Formulation Line Items Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-600 font-bold text-[10px] uppercase">
                  <tr>
                    <th className="p-2">Formulation</th>
                    <th className="p-2 text-center">Qty</th>
                    <th className="p-2 text-right">Agreed Rate</th>
                    <th className="p-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedOrderForBilling.items?.map((item: any, i: number) => (
                    <tr key={i}>
                      <td className="p-2 font-medium text-slate-800">{item.product?.name}</td>
                      <td className="p-2 text-center font-mono font-bold text-emerald-800">{item.quantity}</td>
                      <td className="p-2 text-right font-mono">₹{Number(item.unitPrice).toFixed(2)}</td>
                      <td className="p-2 text-right font-mono font-bold">₹{Number(item.totalPrice).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Tax Calculation Card (+ Super Admin Per-Bill GST Plus/Minus Override) */}
            {(() => {
              const customerState = (selectedOrderForBilling.customer?.state || 'Gujarat').trim().toLowerCase();
              const homeState = (gstConfig.companyState || 'Gujarat').trim().toLowerCase();
              const isIntraState = customerState.includes(homeState);
              const activeMode = isSuperAdmin
                ? billOverrideMode
                : ((selectedOrderForBilling.gstMode as FrontendGstMode) || gstConfig.gstMode);
              const activeRate = isSuperAdmin
                ? billOverrideRate
                : Number(selectedOrderForBilling.appliedGstRate ?? gstConfig.defaultGstRate);

              const preview = computeGstPreview({
                agreedSubtotal: Number(selectedOrderForBilling.subtotal || 0),
                discountAmount: Number(selectedOrderForBilling.discountAmount || 0),
                gstMode: activeMode,
                gstRate: activeRate,
                isIntraState,
                manualAdjustment: isSuperAdmin ? billManualAdj : 0,
                roundOffEnabled: gstConfig.roundOffEnabled,
              });

              return (
                <div className="space-y-3">
                  {isSuperAdmin && (
                    <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-black uppercase tracking-wider text-slate-800">
                          Admin Control Manual GST (+/-) Override
                        </span>
                        <button
                          type="button"
                          onClick={() => router.push('/management/invoices?tab=gst-settings')}
                          className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Open Global GST Policy →
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setBillOverrideMode('EXCLUSIVE');
                            if (billOverrideRate === 0) setBillOverrideRate(12);
                          }}
                          className={`py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                            billOverrideMode === 'EXCLUSIVE'
                              ? 'bg-blue-700 text-white border-blue-800'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          + GST Plus
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBillOverrideMode('INCLUSIVE');
                            if (billOverrideRate === 0) setBillOverrideRate(12);
                          }}
                          className={`py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                            billOverrideMode === 'INCLUSIVE'
                              ? 'bg-emerald-800 text-white border-emerald-900'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          − GST Minus
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBillOverrideMode('EXEMPT');
                            setBillOverrideRate(0);
                          }}
                          className={`py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                            billOverrideMode === 'EXEMPT'
                              ? 'bg-amber-600 text-white border-amber-700'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          0% Exempt
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setBillOverrideRate((r) => Math.max(0, r - 1))}
                            className="px-2.5 py-1 bg-rose-50 text-rose-800 font-black cursor-pointer"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="50"
                            disabled={billOverrideMode === 'EXEMPT'}
                            value={billOverrideMode === 'EXEMPT' ? 0 : billOverrideRate}
                            onChange={(e) =>
                              setBillOverrideRate(Math.max(0, Math.min(50, parseFloat(e.target.value) || 0)))
                            }
                            className="w-full text-center font-mono font-bold py-1 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setBillOverrideRate((r) => Math.min(50, r + 1))}
                            className="px-2.5 py-1 bg-emerald-50 text-emerald-800 font-black cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                        <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setBillManualAdj((v) => v - 10)}
                            className="px-2 py-1 bg-rose-50 text-rose-800 font-bold cursor-pointer"
                          >
                            -₹10
                          </button>
                          <input
                            type="number"
                            value={billManualAdj}
                            onChange={(e) => setBillManualAdj(parseFloat(e.target.value) || 0)}
                            className="w-full text-center font-mono font-bold py-1 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setBillManualAdj((v) => v + 10)}
                            className="px-2 py-1 bg-emerald-50 text-emerald-800 font-bold cursor-pointer"
                          >
                            +₹10
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="bg-emerald-50/70 p-3.5 rounded-xl border border-emerald-200 space-y-1.5">
                    <div className="flex justify-between items-center text-slate-600">
                      <span>Taxable Value ({formatGstModeLabel(activeMode)}):</span>
                      <span className="font-mono font-semibold">₹{preview.taxableAmount.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center text-slate-600">
                      <span>
                        GST Bifurcation (
                        {isIntraState
                          ? `CGST ${preview.cgstRate}% + SGST ${preview.sgstRate}%`
                          : `IGST ${preview.igstRate}%`}
                        ):
                      </span>
                      <span className="font-mono font-semibold">+ ₹{preview.totalTax.toFixed(2)}</span>
                    </div>
                    {preview.roundOffAmount !== 0 && (
                      <div className="flex justify-between items-center text-slate-500">
                        <span>Round Off:</span>
                        <span className="font-mono">
                          {preview.roundOffAmount > 0 ? '+' : ''}₹{preview.roundOffAmount.toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between items-center text-emerald-950 font-black text-sm pt-1 border-t border-emerald-200">
                      <span>Invoice Grand Total:</span>
                      <span className="font-mono">₹{preview.grandTotal.toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Modal Actions */}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedOrderForBilling(null)}
                disabled={isGenerating}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleGenerateInvoice}
                isLoading={isGenerating}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
              >
                Confirm Bill & Release to Dispatch
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* MANAGE STOCK MODAL (ADD / REMOVE / CALIBRATE) */}
      <Modal
        isOpen={!!selectedInventoryForManage || isGeneralRestockOpen}
        onClose={() => {
          setSelectedInventoryForManage(null);
          setIsGeneralRestockOpen(false);
        }}
        title={
          selectedInventoryForManage
            ? `Manage Warehouse Stock: ${selectedInventoryForManage.product?.name}`
            : 'Warehouse Stock Replenishment'
        }
        description="Add new factory batches, deduct damaged or expired units, or calibrate physical warehouse count."
      >
        <form onSubmit={handleStockSubmit} className="space-y-4 text-xs text-slate-700">
          {/* Product Selector for General Restock */}
          {isGeneralRestockOpen && !selectedInventoryForManage && (
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">Select Formulation SKU</label>
              <select
                value={generalProductId}
                onChange={(e) => setGeneralProductId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white font-medium focus:ring-2 focus:ring-emerald-700 focus:outline-none"
                required
              >
                {inventoryList.map((inv) => (
                  <option key={inv.product?.id || inv.productId} value={inv.product?.id || inv.productId}>
                    {inv.product?.name} ({inv.product?.sku}) • Available: {inv.availableQuantity} units
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Current Stock Banner */}
          {selectedInventoryForManage && (
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between">
              <div>
                <span className="font-bold text-slate-900 block">{selectedInventoryForManage.product?.name}</span>
                <span className="text-[10px] font-mono text-slate-400 block">{selectedInventoryForManage.product?.sku}</span>
              </div>
              <div className="text-right">
                <span className="font-mono font-black text-sm text-emerald-800 block">
                  {selectedInventoryForManage.availableQuantity} Units
                </span>
                <span className="text-[10px] text-slate-400 block font-mono">
                  Reserved: {selectedInventoryForManage.reservedQuantity}
                </span>
              </div>
            </div>
          )}

          {/* Operation Mode Selector */}
          <div className="space-y-1">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Select Stock Action
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setStockAction('ADD');
                  setStockReason('Factory Restock Batch');
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold flex flex-col items-center gap-1 border transition cursor-pointer ${
                  stockAction === 'ADD'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-400 ring-2 ring-emerald-600/20'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Plus className="h-4 w-4 text-emerald-700" />
                <span>Add Stock</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStockAction('REMOVE');
                  setStockReason('Damaged Packaging');
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold flex flex-col items-center gap-1 border transition cursor-pointer ${
                  stockAction === 'REMOVE'
                    ? 'bg-rose-50 text-rose-800 border-rose-400 ring-2 ring-rose-600/20'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Minus className="h-4 w-4 text-rose-700" />
                <span>Remove Stock</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStockAction('SET_COUNT');
                  setStockReason('Audit Physical Count');
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold flex flex-col items-center gap-1 border transition cursor-pointer ${
                  stockAction === 'SET_COUNT'
                    ? 'bg-blue-50 text-blue-800 border-blue-400 ring-2 ring-blue-600/20'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="h-4 w-4 text-blue-700" />
                <span>Calibrate</span>
              </button>
            </div>
          </div>

          {/* Quantity Input */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {stockAction === 'ADD'
                  ? 'Units to Add'
                  : stockAction === 'REMOVE'
                  ? 'Units to Deduct'
                  : 'New Exact Unit Count'}
              </label>
              <input
                type="number"
                min="1"
                max={
                  stockAction === 'REMOVE' && selectedInventoryForManage
                    ? selectedInventoryForManage.availableQuantity
                    : 999999
                }
                value={stockQuantity}
                onChange={(e) => setStockQuantity(Math.max(1, parseInt(e.target.value) || 0))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 font-mono font-bold focus:ring-2 focus:ring-emerald-700 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Low-Stock Threshold
              </label>
              <input
                type="number"
                min="1"
                value={stockThreshold}
                onChange={(e) => setStockThreshold(Math.max(1, parseInt(e.target.value) || 20))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 font-mono focus:ring-2 focus:ring-emerald-700 focus:outline-none"
              />
            </div>
          </div>

          {/* Reason & Batch Inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Reason / Category</label>
              {stockAction === 'REMOVE' ? (
                <select
                  value={stockReason}
                  onChange={(e) => setStockReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white font-medium focus:ring-2 focus:ring-emerald-700 focus:outline-none"
                >
                  <option value="Damaged Packaging">Damaged Packaging</option>
                  <option value="Expired Formulation">Expired Formulation</option>
                  <option value="Quality Scrap / QC Rejection">Quality Scrap / QC Rejection</option>
                  <option value="Doctor Sampling / Promotion">Doctor Sampling / Promotion</option>
                  <option value="Audit Physical Discrepancy">Audit Physical Discrepancy</option>
                </select>
              ) : (
                <input
                  type="text"
                  value={stockReason}
                  onChange={(e) => setStockReason(e.target.value)}
                  placeholder="e.g. Factory Batch Inward"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-700 focus:outline-none"
                  required
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Batch # / Lot Ref</label>
              <input
                type="text"
                value={stockBatch}
                onChange={(e) => setStockBatch(e.target.value)}
                placeholder="e.g. BATCH-2026-NOV-15"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 font-mono focus:ring-2 focus:ring-emerald-700 focus:outline-none"
              />
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Operational Notes (Optional)</label>
            <input
              type="text"
              value={stockNotes}
              onChange={(e) => setStockNotes(e.target.value)}
              placeholder="e.g. Received from Bharuch manufacturing unit via transport manifest"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-700 focus:outline-none"
            />
          </div>

          {/* Live Balance Preview Calculation */}
          {(() => {
            const targetInv =
              selectedInventoryForManage ||
              inventoryList.find(
                (i) => i.productId === generalProductId || i.product?.id === generalProductId,
              );
            const current = Number(targetInv?.availableQuantity ?? 0);
            let after = current;
            if (stockAction === 'ADD') after = current + stockQuantity;
            else if (stockAction === 'REMOVE') after = Math.max(0, current - stockQuantity);
            else if (stockAction === 'SET_COUNT') after = stockQuantity;

            return (
              <div className="bg-emerald-50/80 p-3 rounded-xl border border-emerald-200 flex justify-between items-center text-xs">
                <div>
                  <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-bold">Balance Impact</span>
                  <span className="text-slate-700">
                    Current: <strong>{current} Units</strong> ➔ New: <strong>{after} Units</strong>
                  </span>
                </div>
                <span className="font-mono font-black text-sm text-emerald-900 bg-white px-2.5 py-1 rounded-lg border border-emerald-300">
                  {stockAction === 'ADD' ? `+${stockQuantity}` : stockAction === 'REMOVE' ? `-${stockQuantity}` : `=${after}`} Units
                </span>
              </div>
            );
          })()}

          {/* Modal Actions */}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSelectedInventoryForManage(null);
                setIsGeneralRestockOpen(false);
              }}
              disabled={isSubmittingStock}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              isLoading={isSubmittingStock}
              className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
            >
              Confirm & Save Stock Update
            </Button>
          </div>
        </form>
      </Modal>

      {/* STOCK HISTORY DRAWER */}
      <Drawer
        isOpen={!!selectedInventoryForHistory}
        onClose={() => {
          setSelectedInventoryForHistory(null);
          setHistoryTransactions([]);
        }}
        title={`Stock Movement Ledger: ${selectedInventoryForHistory?.product?.name || ''}`}
        width="lg"
      >
        <div className="space-y-4 text-xs text-slate-700">
          <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 flex justify-between items-center">
            <div>
              <span className="font-bold text-slate-900 block">{selectedInventoryForHistory?.product?.name}</span>
              <span className="font-mono text-[10px] text-slate-500 block">SKU: {selectedInventoryForHistory?.product?.sku}</span>
            </div>
            <div className="text-right">
              <span className="font-mono font-black text-sm text-emerald-800 block">
                {selectedInventoryForHistory?.availableQuantity} Units Available
              </span>
              <span className="text-[10px] text-slate-400 font-mono block">
                Threshold: {selectedInventoryForHistory?.lowStockThreshold} Units
              </span>
            </div>
          </div>

          {isLoadingHistory ? (
            <div className="py-16 text-center text-xs text-slate-400">Loading chronological ledger...</div>
          ) : historyTransactions.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400">No previous inventory transactions recorded.</div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-600 font-bold text-[10px] uppercase">
                  <tr>
                    <th className="p-2.5">Date & Time</th>
                    <th className="p-2.5">Operation</th>
                    <th className="p-2.5 text-center">Change</th>
                    <th className="p-2.5 text-right">Balance</th>
                    <th className="p-2.5">Audit Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                  {historyTransactions.map((tx, idx) => {
                    const isPositive = tx.quantity > 0;
                    return (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="p-2.5 text-slate-500 whitespace-nowrap">
                          {new Date(tx.createdAt).toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                          })}{' '}
                          {new Date(tx.createdAt).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="p-2.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-bold ${
                              tx.type === 'RESTOCK'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : tx.type === 'ADJUSTMENT'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {tx.type}
                          </span>
                        </td>
                        <td className="p-2.5 text-center font-bold">
                          <span className={isPositive ? 'text-emerald-700' : 'text-rose-700'}>
                            {isPositive ? `+${tx.quantity}` : tx.quantity}
                          </span>
                        </td>
                        <td className="p-2.5 text-right font-bold text-slate-900">{tx.balanceAfter}</td>
                        <td className="p-2.5 text-[10px] text-slate-600 font-sans max-w-xs truncate" title={tx.notes}>
                          {tx.notes || 'Automated transaction'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Drawer>

      {/* OFFICIAL PRINTABLE TAX INVOICE & DELHIVERY SHIPPING LABEL DRAWER */}
      <Drawer
        isOpen={!!selectedInvoiceId}
        onClose={() => {
          setSelectedInvoiceId(null);
          setInvoiceDetail(null);
        }}
        title="Official GST Tax Invoice & Auto-Generated Delhivery Shipping Label"
        width="3xl"
      >
        {loadingInvoiceDetail ? (
          <div className="py-20 text-center text-xs text-slate-400">Loading bill &amp; Delhivery label...</div>
        ) : !invoiceDetail ? (
          <div className="py-20 text-center text-xs text-slate-400">Invoice document not found</div>
        ) : (() => {
          const detailCancelInfo = extractBillingCancelInfo(
            invoiceDetail.order,
            invoiceDetail.order?.shipment,
          );
          const detailCanCancel = canCancelOrderFromBilling(
            invoiceDetail.order,
            invoiceDetail.order?.shipment,
          );
          const effectiveDocTab = detailCancelInfo.isCancelled ? 'INVOICE' : drawerDocTab;

          return (
            <div className="p-2 sm:p-4 bg-slate-50 min-h-full space-y-3">
              {/* VOID / CANCELLED ORDER WATERMARK BANNER */}
              {detailCancelInfo.isCancelled && (
                <div className="no-print rounded-2xl border-2 border-red-300 bg-red-50 p-3.5 flex items-start gap-3 shadow-xs">
                  <div className="h-9 w-9 rounded-xl bg-red-100 border border-red-200 flex items-center justify-center shrink-0">
                    <Ban className="h-5 w-5 text-red-700" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-red-900">
                        {detailCancelInfo.badgeLabel} — SHIPPING LABEL VOIDED
                      </span>
                      {invoiceDetail.order?.shipment?.trackingAwb && (
                        <span className="text-[11px] font-mono text-red-600 line-through">
                          AWB# {invoiceDetail.order.shipment.trackingAwb}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-red-800 font-semibold">
                      Cancellation Remark: <span className="font-bold">{detailCancelInfo.reason}</span>
                    </p>
                    <p className="text-[11px] text-red-700">
                      Do not pack or hand over this parcel to Delhivery. Warehouse stock has been restored.
                    </p>
                  </div>
                </div>
              )}

              {/* Switch between Delhivery Shipping Label & GST Tax Invoice */}
              <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-2xs">
                <div className="flex items-center gap-1.5">
                  {!detailCancelInfo.isCancelled && (
                    <button
                      type="button"
                      onClick={() => setDrawerDocTab('LABEL')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                        effectiveDocTab === 'LABEL'
                          ? 'bg-emerald-800 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <Truck className="h-3.5 w-3.5" />
                      <span>
                        {isNonDelhiveryPaymentMode(invoiceDetail.order?.paymentMode)
                          ? `Shipping Label (${getPaymentModeShortLabel(invoiceDetail.order?.paymentMode)})`
                          : 'Delhivery Shipping Label'}
                      </span>
                      {invoiceDetail.order?.shipment?.trackingAwb && (
                        <span className="font-mono text-[10px] bg-black/20 px-1.5 py-0.5 rounded">
                          {invoiceDetail.order.shipment.trackingAwb}
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDrawerDocTab('INVOICE')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                      effectiveDocTab === 'INVOICE'
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Official GST Tax Invoice</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {!detailCancelInfo.isCancelled &&
                    !invoiceDetail.order?.shipment?.trackingAwb &&
                    !isNonDelhiveryPaymentMode(invoiceDetail.order?.paymentMode) && (
                    <Button
                      size="sm"
                      variant="outline"
                      isLoading={retryingOrderId === invoiceDetail.orderId}
                      onClick={() => handleRetryDelhiveryManifest(invoiceDetail.orderId, invoiceDetail.id)}
                      className="text-xs font-bold text-amber-900 border-amber-300 bg-amber-50 hover:bg-amber-100"
                    >
                      Connect &amp; Fetch Live Delhivery AWB
                    </Button>
                  )}
                  {detailCanCancel && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        openBillingCancelModal([
                          {
                            orderId: invoiceDetail.orderId || invoiceDetail.order?.id,
                            orderNumber: invoiceDetail.order?.orderNumber || invoiceDetail.invoiceNumber,
                            invoiceNumber: invoiceDetail.invoiceNumber,
                            trackingAwb: invoiceDetail.order?.shipment?.trackingAwb || null,
                            customerName: invoiceDetail.order?.customer?.fullName,
                            grandTotal: Number(invoiceDetail.grandTotal || 0),
                            source: 'HISTORY',
                          },
                        ])
                      }
                      className="text-xs font-bold text-red-700 border-red-200 bg-red-50 hover:bg-red-100"
                      icon={<XCircle className="h-3.5 w-3.5" />}
                    >
                      Cancel Order
                    </Button>
                  )}
                </div>
              </div>

              {effectiveDocTab === 'LABEL' ? (
                <DelhiveryShippingLabelDocument
                  labels={[invoiceToDelhiveryLabelRecord(invoiceDetail)]}
                  sellerConfig={sellerConfig}
                  officialPdfUrl={invoiceDetail.order?.shipment?.labelPdfUrl || null}
                  onClose={() => {
                    setSelectedInvoiceId(null);
                    setInvoiceDetail(null);
                  }}
                  showToolbar={true}
                />
              ) : (
                <TaxInvoiceDocument
                  invoice={invoiceDetail}
                  onClose={() => {
                    setSelectedInvoiceId(null);
                    setInvoiceDetail(null);
                  }}
                  showToolbar={true}
                />
              )}
            </div>
          );
        })()}
      </Drawer>

      {/* BILLING ORDER CANCELLATION & MANDATORY REMARK MODAL (SINGLE & BULK) */}
      <Modal
        isOpen={cancelTargets.length > 0}
        onClose={() => {
          if (!isCancellingOrder) {
            setCancelTargets([]);
            setCancelReason('');
          }
        }}
        title={
          cancelTargets.length === 1
            ? `Cancel Order ${cancelTargets[0].orderNumber}`
            : `Cancel ${cancelTargets.length} Selected Orders`
        }
        description="Add a clear cancellation reason/remark. Pre-pickup Delhivery AWB labels will be cancelled automatically, warehouse stock restored, and the assigned Salesperson notified."
      >
        <form onSubmit={handleConfirmBillingCancel} className="space-y-4 text-xs">
          {/* Affected Order Summary */}
          <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5 space-y-2">
            {cancelTargets.length === 1 ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-black text-red-950 text-sm">
                    {cancelTargets[0].orderNumber}
                  </span>
                  {cancelTargets[0].invoiceNumber && (
                    <span className="font-mono text-[11px] font-bold bg-white text-red-900 px-2 py-0.5 rounded border border-red-200">
                      Bill: {cancelTargets[0].invoiceNumber}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-red-900">
                  <span>
                    Patient: <strong>{cancelTargets[0].customerName || 'Customer'}</strong>
                  </span>
                  {typeof cancelTargets[0].grandTotal === 'number' && cancelTargets[0].grandTotal > 0 && (
                    <span className="font-mono font-bold">
                      ₹{cancelTargets[0].grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </span>
                  )}
                </div>
                {cancelTargets[0].trackingAwb && (
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-red-800 bg-white/80 px-2.5 py-1.5 rounded-lg border border-red-200">
                    <Truck className="h-3.5 w-3.5 text-red-600 shrink-0" />
                    <span>
                      Live Delhivery AWB <strong className="font-mono">{cancelTargets[0].trackingAwb}</strong> will be cancelled automatically &amp; shipping label voided.
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="font-bold text-red-900">
                  You are about to cancel <strong>{cancelTargets.length} orders</strong> from the Billing Desk:
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {cancelTargets.map((t) => (
                    <span
                      key={t.orderId}
                      className="font-mono text-[10px] font-bold bg-white text-red-900 px-2 py-0.5 rounded border border-red-200"
                    >
                      {t.orderNumber}
                      {t.trackingAwb ? ` • AWB ${t.trackingAwb}` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 1-Click Quick Reason Chips */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Quick Cancellation Reasons (Click to Fill)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {BILLING_CANCEL_PRESETS.map((preset) => {
                const isSelected = cancelReason.trim() === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCancelReason(preset)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      isSelected
                        ? 'bg-red-700 text-white border-red-700 shadow-2xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-red-50 hover:text-red-800 hover:border-red-200'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mandatory Remark / Reason Input */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700">
              Cancellation Reason / Remark <span className="text-red-600">*</span>
            </label>
            <textarea
              rows={3}
              required
              minLength={3}
              maxLength={500}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Explain why this order is being cancelled (e.g., Customer called to cancel before pickup, wrong address, duplicate bill)..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
            />
            <p className="text-[11px] text-slate-500">
              This remark will be saved on the order audit trail and shown immediately in Billing History &amp; the Salesperson&apos;s panel.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isCancellingOrder}
              onClick={() => {
                setCancelTargets([]);
                setCancelReason('');
              }}
            >
              Keep Order
            </Button>
            <Button
              type="submit"
              size="sm"
              isLoading={isCancellingOrder}
              disabled={cancelReason.trim().length < 3 || isCancellingOrder}
              className="bg-red-700 hover:bg-red-800 text-white font-bold shadow-sm"
              icon={<XCircle className="h-3.5 w-3.5" />}
            >
              {cancelTargets.length === 1
                ? 'Confirm Cancellation & Void Label'
                : `Confirm Cancel (${cancelTargets.length} Orders)`}
            </Button>
          </div>
        </form>
      </Modal>

      {/* BATCH 4-UP A4 DELHIVERY SHIPPING LABELS DRAWER */}
      <Drawer
        isOpen={!!batchLabelDrawer}
        onClose={() => setBatchLabelDrawer(null)}
        title={`Batch Delhivery Shipping Labels — 4-Up A4 Sheet (${batchLabelDrawer?.labels?.length || 0} Labels)`}
        width="3xl"
      >
        {batchLabelDrawer && (
          <div className="p-2 sm:p-4 bg-slate-50 min-h-full">
            <DelhiveryShippingLabelDocument
              labels={batchLabelDrawer.labels}
              sellerConfig={batchLabelDrawer.sellerConfig || sellerConfig}
              officialPdfUrl={batchLabelDrawer.officialPdfUrl}
              initialLayout="A4_4UP"
              onClose={() => setBatchLabelDrawer(null)}
              showToolbar={true}
            />
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function BillingWorkspacePage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500">Loading Billing Workspace...</div>}>
      <BillingWorkspaceContent />
    </Suspense>
  );
}
