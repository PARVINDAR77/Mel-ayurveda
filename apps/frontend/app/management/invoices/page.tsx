'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { useAuth } from '../../../context/auth-context';
import {
  computeGstPreview,
  formatGstModeLabel,
  FrontendGstMode,
  GstConfigState,
} from '../../../lib/gst-calculator';
import { DataTable, Column } from '../../../components/ui/data-table';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Drawer } from '../../../components/ui/drawer';
import { Modal } from '../../../components/ui/modal';
import { ExportButton } from '../../../components/ui/export-button';
import { ExcelColumnDef } from '../../../lib/export-excel';
import { TaxInvoiceDocument } from '../../../components/billing/tax-invoice-document';
import {
  DelhiveryShippingLabelDocument,
  DelhiveryLabelRecord,
  DelhiveryLabelSellerConfig,
  invoiceToDelhiveryLabelRecord,
} from '../../../components/billing/delhivery-shipping-label-document';
import {
  isNonDelhiveryPaymentMode,
  getPaymentModeShortLabel,
  getNonDelhiveryCarrierEmoji,
} from '../../../lib/payment-mode';
import {
  FileText,
  RefreshCw,
  Search,
  Eye,
  Printer,
  Truck,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Clock,
  History,
  Phone,
  MapPin,
  ShieldCheck,
  Package,
  TrendingUp,
  Plus,
  Minus,
  SlidersHorizontal,
  Calculator,
  Save,
} from 'lucide-react';

const PRESET_GST_RATES = [0, 5, 6, 12, 18, 28];

function GSTInvoicingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'MANAGEMENT';
  const tabParam = searchParams?.get('tab');

  const getInitialTab = (): 'HISTORY' | 'QUEUE' | 'GST_SETTINGS' => {
    if (tabParam === 'queue') return 'QUEUE';
    if (tabParam === 'gst-settings') return 'GST_SETTINGS';
    return 'HISTORY';
  };

  const [activeTab, setActiveTab] = useState<'HISTORY' | 'QUEUE' | 'GST_SETTINGS'>(getInitialTab);

  useEffect(() => {
    if (tabParam === 'queue') {
      setActiveTab('QUEUE');
    } else if (tabParam === 'gst-settings') {
      setActiveTab('GST_SETTINGS');
    } else if (tabParam === 'history') {
      setActiveTab('HISTORY');
    }
  }, [tabParam]);

  // Invoices & Queue Data
  const [invoices, setInvoices] = useState<any[]>([]);
  const [billingQueue, setBillingQueue] = useState<any[]>([]);
  const [stats, setStats] = useState({
    awaitingBillingCount: 0,
    billedTodayCount: 0,
    totalInvoicedRevenue: 0,
    totalCollectedGst: 0,
    totalInvoicesCount: 0,
  });

  // Global GST Configuration State
  const [gstConfig, setGstConfig] = useState<GstConfigState>({
    gstMode: 'INCLUSIVE',
    defaultGstRate: 12,
    overrideProductGst: true,
    roundOffEnabled: true,
    companyState: 'Gujarat',
    companyGstin: '24AAUCM4880D1Z6',
  });
  const [applyToPendingQueue, setApplyToPendingQueue] = useState(true);
  const [isSavingGstConfig, setIsSavingGstConfig] = useState(false);

  // Live Simulator State (in GST Settings Tab)
  const [simAmount, setSimAmount] = useState<number>(1000);
  const [simIntraState, setSimIntraState] = useState<boolean>(true);
  const [simManualAdj, setSimManualAdj] = useState<number>(0);

  const [isLoadingInvoices, setIsLoadingInvoices] = useState(true);
  const [isLoadingQueue, setIsLoadingQueue] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Search & Date Filters
  const [invoiceSearchQuery, setInvoiceSearchQuery] = useState('');
  const [invoiceDateFilter, setInvoiceDateFilter] = useState('');
  const [queueSearchQuery, setQueueSearchQuery] = useState('');
  const [queueDateFilter, setQueueDateFilter] = useState('');

  // Invoice Detail Drawer + Super Admin Per-Invoice Recalculate + Delhivery Label Tab
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [invoiceDetail, setInvoiceDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [drawerDocTab, setDrawerDocTab] = useState<'LABEL' | 'INVOICE'>('LABEL');
  const [drawerGstMode, setDrawerGstMode] = useState<FrontendGstMode>('INCLUSIVE');
  const [drawerGstRate, setDrawerGstRate] = useState<number>(12);
  const [drawerManualAdj, setDrawerManualAdj] = useState<number>(0);
  const [isRecalculatingInvoice, setIsRecalculatingInvoice] = useState(false);

  // Batch Billing & 4-Up A4 Shipping Label Sheet State
  const [selectedQueueIds, setSelectedQueueIds] = useState<string[]>([]);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [isBulkBilling, setIsBulkBilling] = useState(false);
  const [isLoadingBatchLabels, setIsLoadingBatchLabels] = useState(false);
  const [retryingOrderId, setRetryingOrderId] = useState<string | null>(null);
  const [sellerConfig, setSellerConfig] = useState<DelhiveryLabelSellerConfig | undefined>(undefined);
  const [batchLabelDrawer, setBatchLabelDrawer] = useState<{
    labels: DelhiveryLabelRecord[];
    sellerConfig?: DelhiveryLabelSellerConfig;
    officialPdfUrl?: string | null;
  } | null>(null);

  // Bill Generation Action Modal + Super Admin Per-Bill Override State
  const [selectedOrderForBilling, setSelectedOrderForBilling] = useState<any | null>(null);
  const [billOverrideMode, setBillOverrideMode] = useState<FrontendGstMode>('INCLUSIVE');
  const [billOverrideRate, setBillOverrideRate] = useState<number>(12);
  const [billManualAdj, setBillManualAdj] = useState<number>(0);
  const [isGenerating, setIsGenerating] = useState(false);

  // IST (Asia/Kolkata) Date helper calculations
  const toIstYmd = (dateVal: Date | string | number): string => {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  };
  const todayStr = useMemo(() => toIstYmd(new Date()), []);
  const yesterdayStr = useMemo(() => {
    const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return toIstYmd(d);
  }, []);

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

  const fetchStats = async () => {
    try {
      const res = await apiClient.get('/invoices/billing-stats');
      setStats(res.data);
    } catch {
      // Quiet fail on stats
    }
  };

  const fetchInvoices = async () => {
    try {
      setIsLoadingInvoices(true);
      setError(null);
      const res = await apiClient.get('/invoices?limit=100');
      setInvoices(res.data?.data || res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingInvoices(false);
    }
  };

  const fetchBillingQueue = async () => {
    try {
      setIsLoadingQueue(true);
      setError(null);
      const res = await apiClient.get('/invoices/billing-queue?limit=100');
      setBillingQueue(res.data?.data || res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingQueue(false);
    }
  };

  const refreshAll = () => {
    fetchGstConfig();
    fetchStats();
    fetchInvoices();
    fetchBillingQueue();
  };

  const fetchDelhiverySellerConfig = async () => {
    try {
      const res = await apiClient.get('/delhivery/config');
      const cfg = res.data?.config || res.data;
      if (cfg) {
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

  useEffect(() => {
    fetchGstConfig();
    fetchDelhiverySellerConfig();
    fetchStats();
    fetchInvoices();
    fetchBillingQueue();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleLiveOrderSync = () => {
      fetchStats();
      fetchInvoices();
      fetchBillingQueue();
    };
    window.addEventListener('melayurveda:order-status-updated', handleLiveOrderSync);
    return () => {
      window.removeEventListener('melayurveda:order-status-updated', handleLiveOrderSync);
    };
  }, []);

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

  const openInvoiceDetail = async (invoiceId: string, defaultTab: 'LABEL' | 'INVOICE' = 'INVOICE') => {
    setSelectedInvoiceId(invoiceId);
    setDrawerDocTab(defaultTab);
    setLoadingDetail(true);
    try {
      const res = await apiClient.get(`/invoices/${invoiceId}`);
      const inv = res.data;
      setInvoiceDetail(inv);
      setDrawerGstMode((inv?.gstMode as FrontendGstMode) || gstConfig.gstMode || 'INCLUSIVE');
      setDrawerGstRate(inv?.gstRate !== undefined ? Number(inv.gstRate) : 12);
      setDrawerManualAdj(Number(inv?.manualAdjustment || 0));
    } catch (err: any) {
      setError(getErrorMessage(err));
      setSelectedInvoiceId(null);
    } finally {
      setLoadingDetail(false);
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

  const handlePrintBatchLabelsFromHistory = async () => {
    if (selectedInvoiceIds.length === 0) return;
    try {
      setIsLoadingBatchLabels(true);
      setError(null);
      const res = await apiClient.post('/delhivery/labels/batch', {
        invoiceIds: selectedInvoiceIds,
        size: 'A4',
      });
      if (res.data?.labels?.length > 0) {
        setBatchLabelDrawer({
          labels: res.data.labels,
          sellerConfig: res.data.sellerConfig || sellerConfig,
          officialPdfUrl: res.data.officialBatchPdfUrl || null,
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
      setSuccessMsg(`Delhivery Shipping Label created! Live AWB# ${res.data?.trackingAwb || 'Assigned'}.`);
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

  const handleSaveGlobalGstConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;

    try {
      setIsSavingGstConfig(true);
      setError(null);
      const res = await apiClient.put('/invoices/gst-config', {
        gstMode: gstConfig.gstMode,
        defaultGstRate: gstConfig.gstMode === 'EXEMPT' ? 0 : Number(gstConfig.defaultGstRate),
        overrideProductGst: gstConfig.overrideProductGst,
        roundOffEnabled: gstConfig.roundOffEnabled,
        companyState: gstConfig.companyState,
        companyGstin: gstConfig.companyGstin,
        applyToPendingQueue,
      });

      const updatedCount = res.data?.recalculatedQueueOrdersCount ?? 0;
      setSuccessMsg(
        `GST Policy saved (${formatGstModeLabel(gstConfig.gstMode)} @ ${
          gstConfig.gstMode === 'EXEMPT' ? 0 : gstConfig.defaultGstRate
        }%). ${
          applyToPendingQueue
            ? `${updatedCount} awaiting order(s) in Billing Queue updated automatically.`
            : ''
        }`,
      );
      refreshAll();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSavingGstConfig(false);
    }
  };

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
          : `GST Tax Bill ${createdInvoice?.invoiceNumber || ''} generated (₹${Number(
              createdInvoice?.grandTotal || 0,
            ).toLocaleString('en-IN')})!${
              createdInvoice?.delhiveryWarning ? ` (${createdInvoice.delhiveryWarning})` : ''
            }`,
      );

      setSelectedOrderForBilling(null);
      refreshAll();

      if (createdInvoice?.id) {
        openInvoiceDetail(createdInvoice.id, awb || isNonDelhivery ? 'LABEL' : 'INVOICE');
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRecalculateIssuedInvoice = async () => {
    if (!invoiceDetail?.id || !isSuperAdmin) return;

    try {
      setIsRecalculatingInvoice(true);
      setError(null);
      const res = await apiClient.patch(`/invoices/${invoiceDetail.id}/recalculate-gst`, {
        gstMode: drawerGstMode,
        gstRate: drawerGstMode === 'EXEMPT' ? 0 : Number(drawerGstRate),
        manualAdjustment: Number(drawerManualAdj || 0),
        roundOffEnabled: gstConfig.roundOffEnabled,
      });
      setInvoiceDetail(res.data);
      setSuccessMsg(
        `Invoice ${res.data.invoiceNumber} GST updated to ${formatGstModeLabel(drawerGstMode)} (${
          drawerGstMode === 'EXEMPT' ? 0 : drawerGstRate
        }%) — New Total: ₹${Number(res.data.grandTotal).toLocaleString('en-IN', {
          minimumFractionDigits: 2,
        })}`,
      );
      fetchInvoices();
      fetchStats();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsRecalculatingInvoice(false);
    }
  };

  const stepGlobalRate = (delta: number) => {
    setGstConfig((prev) => {
      const next = Math.max(0, Math.min(50, Math.round((Number(prev.defaultGstRate) + delta) * 100) / 100));
      return {
        ...prev,
        gstMode: next === 0 && prev.gstMode === 'EXEMPT' ? 'EXEMPT' : prev.gstMode === 'EXEMPT' ? 'INCLUSIVE' : prev.gstMode,
        defaultGstRate: next,
      };
    });
  };

  // Live Simulator Preview Calculation
  const simulatorPreview = useMemo(() => {
    return computeGstPreview({
      agreedSubtotal: simAmount,
      gstMode: gstConfig.gstMode,
      gstRate: gstConfig.defaultGstRate,
      isIntraState: simIntraState,
      manualAdjustment: simManualAdj,
      roundOffEnabled: gstConfig.roundOffEnabled,
    });
  }, [simAmount, simIntraState, simManualAdj, gstConfig]);

  // Helper date matching (IST)
  const matchesDate = (dateVal: any, targetYmd: string): boolean => {
    if (!targetYmd) return true;
    if (!dateVal) return false;
    return toIstYmd(dateVal) === targetYmd;
  };

  // Filtered Invoices
  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (invoiceDateFilter && !matchesDate(inv.issuedAt, invoiceDateFilter)) {
        return false;
      }
      if (!invoiceSearchQuery.trim()) return true;
      const q = invoiceSearchQuery.toLowerCase().trim();
      const num = inv.invoiceNumber?.toLowerCase() || '';
      const ordNum = inv.order?.orderNumber?.toLowerCase() || '';
      const custName = inv.order?.customer?.fullName?.toLowerCase() || '';
      const phone = inv.order?.customer?.phoneNumber || '';
      const city = inv.order?.customer?.city?.toLowerCase() || '';
      const dateStr = inv.issuedAt ? new Date(inv.issuedAt).toLocaleDateString('en-IN') : '';

      return (
        num.includes(q) ||
        ordNum.includes(q) ||
        custName.includes(q) ||
        phone.includes(q) ||
        city.includes(q) ||
        dateStr.includes(q)
      );
    });
  }, [invoices, invoiceDateFilter, invoiceSearchQuery]);

  // Filtered Queue
  const filteredQueue = useMemo(() => {
    return billingQueue.filter((ord) => {
      if (queueDateFilter && !matchesDate(ord.createdAt, queueDateFilter)) {
        return false;
      }
      if (!queueSearchQuery.trim()) return true;
      const q = queueSearchQuery.toLowerCase().trim();
      const ordNum = ord.orderNumber?.toLowerCase() || '';
      const custName = ord.customer?.fullName?.toLowerCase() || '';
      const phone = ord.customer?.phoneNumber || '';
      const city = ord.customer?.city?.toLowerCase() || '';
      const dateStr = ord.createdAt ? new Date(ord.createdAt).toLocaleDateString('en-IN') : '';

      return (
        ordNum.includes(q) ||
        custName.includes(q) ||
        phone.includes(q) ||
        city.includes(q) ||
        dateStr.includes(q)
      );
    });
  }, [billingQueue, queueDateFilter, queueSearchQuery]);

  // Columns: Invoices
  const invoiceColumns: Column<any>[] = [
    {
      key: 'select',
      header: '✓',
      className: 'w-[36px] text-center',
      render: (item) => {
        const isCancelled =
          item.order?.status === 'CANCELLED' ||
          item.order?.status === 'RETURNED' ||
          item.order?.shipment?.status === 'CANCELLED';
        const checked = !isCancelled && selectedInvoiceIds.includes(item.id);
        return (
          <input
            type="checkbox"
            checked={checked}
            disabled={isCancelled}
            title={isCancelled ? 'Voided / cancelled invoices cannot be batch-printed' : 'Select for batch label print'}
            onChange={(e) => {
              if (isCancelled) return;
              if (e.target.checked) {
                setSelectedInvoiceIds((prev) => Array.from(new Set([...prev, item.id])));
              } else {
                setSelectedInvoiceIds((prev) => prev.filter((id) => id !== item.id));
              }
            }}
            className="h-4 w-4 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          />
        );
      },
    },
    {
      key: 'invoiceNumber',
      header: 'Invoice Number',
      className: 'whitespace-nowrap w-[130px]',
      render: (item) => (
        <div className="space-y-1">
          <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2.5 py-1 rounded border border-slate-200 inline-block">
            {item.invoiceNumber}
          </span>
          <div>
            <span
              className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded border uppercase ${
                item.gstMode === 'INCLUSIVE'
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : item.gstMode === 'EXEMPT'
                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                  : 'bg-blue-50 text-blue-800 border-blue-200'
              }`}
            >
              {item.gstMode === 'INCLUSIVE'
                ? `- GST (${Number(item.gstRate ?? 12)}%)`
                : item.gstMode === 'EXEMPT'
                ? '0% Exempt'
                : `+ GST (${Number(item.gstRate ?? 12)}%)`}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'orderNumber',
      header: 'Order Reference',
      className: 'whitespace-nowrap w-[110px]',
      render: (item) => (
        <span className="font-mono font-semibold text-slate-700 text-xs">
          {item.order?.orderNumber}
        </span>
      ),
    },
    {
      key: 'customer',
      header: 'Billed To (Patient)',
      className: 'min-w-[140px]',
      render: (item) => (
        <div>
          <span className="font-semibold text-slate-900 block">{item.order?.customer?.fullName}</span>
          <span className="block font-mono text-[11px] text-slate-500">
            {item.order?.customer?.phoneNumber}
          </span>
          <span className="block text-[10px] text-slate-400">
            {item.order?.customer?.city || 'Gujarat'}, {item.order?.customer?.state || 'Gujarat'}
          </span>
        </div>
      ),
    },
    {
      key: 'supplyType',
      header: 'Supply Type',
      className: 'whitespace-nowrap w-[130px]',
      render: (item) => {
        const isIntraState =
          Number(item.cgstAmount) > 0 ||
          Number(item.sgstAmount) > 0 ||
          (item.order?.customer?.state || 'Gujarat').toLowerCase().includes('gujarat');
        return (
          <Badge variant={isIntraState ? 'info' : 'warning'}>
            {isIntraState ? 'Intra-State' : 'Inter-State'}
          </Badge>
        );
      },
    },
    {
      key: 'taxSplit',
      header: 'GST Breakdown',
      className: 'whitespace-nowrap w-[150px]',
      render: (item) => (
        <div className="text-xs font-mono">
          {Number(item.taxableAmount) > 0 && (
            <span className="text-[10px] text-slate-500 block">
              Taxable: ₹{Number(item.taxableAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
          )}
          {Number(item.cgstAmount) > 0 ? (
            <div className="text-[11px] text-slate-700">
              <span>CGST: ₹{Number(item.cgstAmount).toFixed(2)}</span> •{' '}
              <span>SGST: ₹{Number(item.sgstAmount).toFixed(2)}</span>
            </div>
          ) : Number(item.igstAmount) > 0 ? (
            <span className="text-[11px] text-slate-700">
              IGST: ₹{Number(item.igstAmount).toFixed(2)}
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">GST: ₹0.00</span>
          )}
          <span className="text-[10px] text-emerald-700 font-semibold block">
            Total Tax: ₹{Number(item.totalTax).toFixed(2)}
          </span>
        </div>
      ),
    },
    {
      key: 'grandTotal',
      header: 'Invoice Total',
      className: 'whitespace-nowrap w-[110px]',
      render: (item) => (
        <span className="font-mono font-bold text-slate-900 text-sm">
          ₹{Number(item.grandTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
        </span>
      ),
    },
    {
      key: 'issuedAt',
      header: 'Issued Date',
      className: 'whitespace-nowrap w-[100px]',
      render: (item) => (
        <span className="text-xs text-slate-500 font-mono">
          {item.issuedAt ? new Date(item.issuedAt).toLocaleDateString('en-IN') : 'N/A'}
        </span>
      ),
    },
    {
      key: 'delhiveryLabel',
      header: 'Delhivery AWB',
      className: 'whitespace-nowrap w-[180px]',
      render: (item) => {
        const shp = item.order?.shipment;
        const notes: string = item.order?.notes || '';
        const instructions: string = shp?.delhiveryInstructions || '';
        const nslCode = String(shp?.delhiveryNslCode || '').trim().toUpperCase();
        const isCancelled = item.order?.status === 'CANCELLED' || shp?.status === 'CANCELLED';
        const billingLine = notes.split('\n').find((l) => l.includes('[BILLING CANCELLED'));
        const delhiveryLine = notes.split('\n').find((l) => l.includes('[DELHIVERY CANCELLED]'));
        const isBillingCancelled =
          Boolean(billingLine) || instructions.toLowerCase().startsWith('cancelled by billing');
        const isDelhiveryCancelled =
          !isBillingCancelled &&
          (Boolean(delhiveryLine) ||
            nslCode === 'X-PNP' ||
            nslCode === 'DTUP-210' ||
            instructions.toLowerCase().includes('delhivery') ||
            instructions.toLowerCase().includes('seller cancelled') ||
            instructions.toLowerCase().includes('shipment not received from client'));

        if (isCancelled) {
          const badgeLabel = isBillingCancelled
            ? 'CANCELLED BY BILLING'
            : isDelhiveryCancelled
            ? 'CANCELLED ON DELHIVERY'
            : 'ORDER CANCELLED';
          const reason = billingLine
            ? billingLine.includes(']:')
              ? billingLine.slice(billingLine.indexOf(']:') + 2).trim()
              : billingLine.trim()
            : instructions.toLowerCase().includes('shipment not received from client') || nslCode === 'X-PNP'
            ? 'Seller cancelled on Delhivery (X-PNP)'
            : instructions || 'Cancelled on Delhivery portal';

          return (
            <div className="space-y-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-red-800 bg-red-100 px-2 py-0.5 rounded border border-red-300 whitespace-nowrap">
                ✕ {badgeLabel}
              </span>
              {shp?.trackingAwb && (
                <span className="block text-[10px] font-mono text-slate-400 line-through">
                  AWB# {shp.trackingAwb}
                </span>
              )}
              <span className="block text-[10px] text-red-700 font-semibold max-w-[185px] truncate" title={reason}>
                Remark: {reason}
              </span>
            </div>
          );
        }

        if (shp?.trackingAwb) {
          return (
            <div className="space-y-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-black text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                <Truck className="h-3 w-3 text-emerald-700 shrink-0" />
                <span>{shp.trackingAwb}</span>
              </span>
              {shp.delhiverySortCode && (
                <span className="block text-[10px] font-mono text-slate-500">
                  Sort: {shp.delhiverySortCode}
                </span>
              )}
            </div>
          );
        }
        if (isNonDelhiveryPaymentMode(item.order?.paymentMode)) {
          return (
            <div className="space-y-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-900 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200 whitespace-nowrap">
                <span>{getNonDelhiveryCarrierEmoji(item.order?.paymentMode)}</span>
                <span>{getPaymentModeShortLabel(item.order?.paymentMode)}</span>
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
            isLoading={retryingOrderId === item.orderId}
            onClick={() => handleRetryDelhiveryManifest(item.orderId, item.id)}
            className="text-[10px] font-bold text-amber-800 border-amber-300 bg-amber-50 hover:bg-amber-100 py-1 px-2 h-auto"
          >
            Generate AWB
          </Button>
        );
      },
    },
    {
      key: 'actions',
      header: 'Bill & Label',
      className: 'text-right whitespace-nowrap w-[175px]',
      render: (item) => {
        const isCancelled =
          item.order?.status === 'CANCELLED' || item.order?.shipment?.status === 'CANCELLED';
        return (
          <div className="flex items-center justify-end gap-1.5">
            {isCancelled ? (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold whitespace-nowrap cursor-not-allowed">
                Label Voided
              </span>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={() => openInvoiceDetail(item.id, 'LABEL')}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
                icon={<Printer className="h-3 w-3" />}
              >
                Label
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => openInvoiceDetail(item.id, 'INVOICE')}
              icon={<Eye className="h-3 w-3" />}
            >
              {isSuperAdmin ? 'Bill / GST' : 'Bill'}
            </Button>
          </div>
        );
      },
    },
  ];

  // Columns: Queue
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
              {[order.customer?.city, order.customer?.state].filter(Boolean).join(', ')}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Formulation Prescription',
      className: 'min-w-[200px]',
      render: (order) => (
        <div className="space-y-1">
          {order.items?.map((item: any, idx: number) => (
            <div key={idx} className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-800 truncate">
                • {item.product?.name || 'Formulation Kit'}
                <span className="font-mono text-[11px] text-slate-500 ml-1 font-semibold">×{item.quantity}</span>
              </span>
              <span className="font-mono text-[11px] text-slate-500 shrink-0">
                (@ ₹{Number(item.unitPrice || 0).toLocaleString('en-IN')})
              </span>
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'totals',
      header: 'Tax & Grand Total',
      className: 'whitespace-nowrap w-[145px]',
      render: (order) => {
        const isHold = order.notes?.toUpperCase().includes('HOLD') || order.status === 'HOLD';
        const modeLabel =
          order.gstMode === 'INCLUSIVE'
            ? `-GST ${Number(order.appliedGstRate ?? 12)}%`
            : order.gstMode === 'EXEMPT'
            ? '0% Exempt'
            : `+GST ${Number(order.appliedGstRate ?? 12)}%`;
        return (
          <div className="space-y-0.5">
            <span className="font-mono text-xs font-black text-slate-900 block">
              ₹{Number(order.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] font-mono text-slate-500 block">
              Tax: ₹{Number(order.taxAmount || 0).toFixed(2)} ({modeLabel})
            </span>
            <div className="pt-0.5">
              {isHold ? (
                <span className="inline-block px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase tracking-wider bg-rose-100 text-rose-800 border border-rose-300">
                  HOLD
                </span>
              ) : isNonDelhiveryPaymentMode(order.paymentMode) ? (
                <span className="inline-block px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase tracking-wider bg-indigo-50 text-indigo-800 border border-indigo-200">
                  {getPaymentModeShortLabel(order.paymentMode)} • No AWB
                </span>
              ) : (
                <span className="inline-block px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
                  {getPaymentModeShortLabel(order.paymentMode)}
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Billing Action',
      className: 'text-right whitespace-nowrap w-[150px]',
      render: (order) => (
        <Button
          variant="primary"
          size="sm"
          onClick={() => openBillingModalForOrder(order)}
          className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
          icon={<FileText className="h-3.5 w-3.5" />}
        >
          Create Bill & Dispatch
        </Button>
      ),
    },
  ];

  // Excel Export Definitions
  const invoicesExportColumns: ExcelColumnDef[] = [
    { header: 'GST Invoice #', accessor: 'invoiceNumber' },
    { header: 'Issued Date', accessor: (inv: any) => inv.issuedAt ? new Date(inv.issuedAt).toLocaleDateString('en-IN') : '' },
    { header: 'Order Reference', accessor: 'order.orderNumber' },
    { header: 'Patient Name', accessor: 'order.customer.fullName' },
    { header: 'Contact Phone', accessor: 'order.customer.phoneNumber' },
    { header: 'City', accessor: 'order.customer.city' },
    { header: 'State', accessor: 'order.customer.state' },
    { header: 'GST Mode', accessor: (inv: any) => formatGstModeLabel(inv.gstMode) },
    { header: 'GST Rate (%)', accessor: (inv: any) => Number(inv.gstRate ?? 12) },
    { header: 'Taxable Value (₹)', accessor: (inv: any) => Number(inv.taxableAmount || inv.order?.subtotal || 0) },
    { header: 'CGST (₹)', accessor: (inv: any) => Number(inv.cgstAmount || 0) },
    { header: 'SGST (₹)', accessor: (inv: any) => Number(inv.sgstAmount || 0) },
    { header: 'IGST (₹)', accessor: (inv: any) => Number(inv.igstAmount || 0) },
    { header: 'Total Tax (₹)', accessor: (inv: any) => Number(inv.totalTax || 0) },
    { header: 'Grand Total (₹)', accessor: (inv: any) => Number(inv.grandTotal || 0) },
    { header: 'Payment Mode', accessor: (inv: any) => inv.order?.paymentMode || 'COD' },
  ];

  const queueExportColumns: ExcelColumnDef[] = [
    { header: 'Order Number', accessor: 'orderNumber' },
    { header: 'Booking Date', accessor: (o: any) => o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-IN') : '' },
    { header: 'Patient Name', accessor: 'customer.fullName' },
    { header: 'Phone Number', accessor: 'customer.phoneNumber' },
    { header: 'City', accessor: 'customer.city' },
    { header: 'State', accessor: 'customer.state' },
    { header: 'Agreed Subtotal (₹)', accessor: (o: any) => Number(o.subtotal || 0) },
    { header: 'GST Mode', accessor: (o: any) => formatGstModeLabel(o.gstMode) },
    { header: 'GST Rate (%)', accessor: (o: any) => Number(o.appliedGstRate ?? 12) },
    { header: 'Tax Amount (₹)', accessor: (o: any) => Number(o.taxAmount || 0) },
    { header: 'Grand Total (₹)', accessor: (o: any) => Number(o.totalAmount || 0) },
    { header: 'Payment Mode', accessor: 'paymentMode' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold text-forest-800 bg-forest-50 px-2 py-0.5 rounded border border-forest-200 uppercase tracking-widest">
              Panel 07 • Operations Billing Desk
            </span>
            <Badge variant="role">Statutory GST & Invoices</Badge>
            <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-300">
              Active Policy: {formatGstModeLabel(gstConfig.gstMode)} •{' '}
              {gstConfig.gstMode === 'EXEMPT' ? '0%' : `${gstConfig.defaultGstRate}%`}
            </span>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Billing History & GST Tax Invoicing
          </h2>
          <p className="text-xs text-slate-500">
            Inspect issued GST bills, verify statutory tax bifurcations (CGST/SGST vs IGST), configure manual GST Plus (+) / Minus (-), and release consignments to Dispatch.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setActiveTab('GST_SETTINGS');
                router.replace('/management/invoices?tab=gst-settings');
              }}
              className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
              icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
            >
              Manual GST (+/-) Setup
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={refreshAll}
            isLoading={isLoadingInvoices || isLoadingQueue}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh Desk
          </Button>
        </div>
      </div>

      {/* KPI Stats Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Issued Bills & Invoices
            </span>
            <span className="text-2xl font-black text-slate-900 mt-1 block">
              {stats.totalInvoicesCount || invoices.length}
            </span>
            <span className="text-[10px] text-emerald-700 font-medium">Official GST tax invoices</span>
          </div>
          <div className="p-3 bg-emerald-50 rounded-xl text-emerald-700 border border-emerald-100">
            <History className="h-6 w-6" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Awaiting Billing
            </span>
            <span className="text-2xl font-black text-amber-700 mt-1 block">
              {stats.awaitingBillingCount || billingQueue.length}
            </span>
            <span className="text-[10px] text-amber-800 font-medium">Approved by Medical Officer</span>
          </div>
          <div className="p-3 bg-amber-50 rounded-xl text-amber-700 border border-amber-100">
            <Clock className="h-6 w-6" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Billed Today
            </span>
            <span className="text-2xl font-black text-emerald-800 mt-1 block">
              {stats.billedTodayCount} Bills
            </span>
            <span className="text-[10px] text-emerald-700 font-medium">Released to Dispatch Queue</span>
          </div>
          <div className="p-3 bg-emerald-50 rounded-xl text-emerald-700 border border-emerald-100">
            <Package className="h-6 w-6" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Invoiced Revenue
            </span>
            <span className="text-2xl font-black text-slate-900 mt-1 block">
              ₹{Number(stats.totalInvoicedRevenue || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </span>
            <span className="text-[10px] text-slate-500 font-medium">
              {formatGstModeLabel(gstConfig.gstMode)} ({gstConfig.gstMode === 'EXEMPT' ? '0%' : `${gstConfig.defaultGstRate}%`})
            </span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl text-slate-700 border border-slate-200">
            <TrendingUp className="h-6 w-6" />
          </div>
        </div>
      </div>

      {/* Notifications */}
      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 shadow-xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="font-bold hover:underline">
            ✕
          </button>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800 shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="font-bold hover:underline">
            ✕
          </button>
        </div>
      )}

      {/* Tab Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        <button
          onClick={() => {
            setActiveTab('HISTORY');
            router.replace('/management/invoices?tab=history');
          }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
            activeTab === 'HISTORY'
              ? 'border-forest-700 text-forest-800 bg-forest-50/50'
              : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
          }`}
        >
          <History className="h-4 w-4" />
          <span>Billing History & Issued Invoices ({invoices.length})</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('QUEUE');
            router.replace('/management/invoices?tab=queue');
          }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
            activeTab === 'QUEUE'
              ? 'border-forest-700 text-forest-800 bg-forest-50/50'
              : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
          }`}
        >
          <Clock className="h-4 w-4" />
          <span>Billing Queue (Awaiting Invoicing) ({billingQueue.length})</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('GST_SETTINGS');
            router.replace('/management/invoices?tab=gst-settings');
          }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
            activeTab === 'GST_SETTINGS'
              ? 'border-emerald-800 text-emerald-900 bg-emerald-50/70'
              : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>GST Settings (Plus + / Minus -)</span>
          {isSuperAdmin && (
            <span className="px-1.5 py-0.5 text-[9px] font-extrabold uppercase rounded bg-amber-100 text-amber-900 border border-amber-300">
              Admin Control
            </span>
          )}
        </button>
      </div>

      {/* TAB 1: Billing History & Invoices */}
      {activeTab === 'HISTORY' && (
        <div className="space-y-4">
          <div className="p-3 bg-white rounded-xl border border-slate-200/90 shadow-2xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by invoice #, order #, patient name, phone, or date..."
                  value={invoiceSearchQuery}
                  onChange={(e) => setInvoiceSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50/60 focus:bg-white focus:border-forest-600 focus:outline-none transition"
                />
                {invoiceSearchQuery && (
                  <button
                    onClick={() => setInvoiceSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setInvoiceDateFilter('')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    !invoiceDateFilter
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Dates
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceDateFilter(todayStr)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    invoiceDateFilter === todayStr
                      ? 'bg-white text-emerald-800 shadow-2xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceDateFilter(yesterdayStr)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    invoiceDateFilter === yesterdayStr
                      ? 'bg-white text-emerald-800 shadow-2xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Yesterday
                </button>
              </div>

              <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 px-2 py-1 rounded-lg">
                <Calendar className="h-3.5 w-3.5 text-slate-500" />
                <input
                  type="date"
                  value={invoiceDateFilter}
                  onChange={(e) => setInvoiceDateFilter(e.target.value)}
                  className="bg-transparent text-xs text-slate-800 outline-none font-medium cursor-pointer"
                />
                {invoiceDateFilter && (
                  <button
                    onClick={() => setInvoiceDateFilter('')}
                    className="text-slate-400 hover:text-slate-600 text-xs ml-1"
                    title="Clear date filter"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedInvoiceIds.length > 0 && (
                <Button
                  size="sm"
                  onClick={handlePrintBatchLabelsFromHistory}
                  isLoading={isLoadingBatchLabels}
                  className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs"
                  icon={<Printer className="h-3.5 w-3.5" />}
                >
                  Print 4-Up A4 Labels ({selectedInvoiceIds.length})
                </Button>
              )}
              {filteredInvoices.some(
                (inv: any) =>
                  inv.order?.status !== 'CANCELLED' &&
                  inv.order?.status !== 'RETURNED' &&
                  inv.order?.shipment?.status !== 'CANCELLED',
              ) && (() => {
                const printableIds = filteredInvoices
                  .filter(
                    (inv: any) =>
                      inv.order?.status !== 'CANCELLED' &&
                      inv.order?.status !== 'RETURNED' &&
                      inv.order?.shipment?.status !== 'CANCELLED',
                  )
                  .map((inv: any) => inv.id);
                const allPrintableSelected =
                  printableIds.length > 0 &&
                  printableIds.every((id: string) => selectedInvoiceIds.includes(id));
                return (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setSelectedInvoiceIds(allPrintableSelected ? [] : printableIds)
                    }
                    className="text-xs font-semibold"
                  >
                    {allPrintableSelected ? 'Clear All' : 'Select All Active'}
                  </Button>
                );
              })()}
              <ExportButton
                data={filteredInvoices}
                columns={invoicesExportColumns}
                fileName="Melayurveda_GST_Invoices"
                sheetName="Issued Invoices"
              />
            </div>
          </div>

          <DataTable
            columns={invoiceColumns}
            data={filteredInvoices}
            isLoading={isLoadingInvoices}
            emptyMessage="No GST tax invoices found matching your filters."
            hideToolbar={true}
          />
        </div>
      )}

      {/* TAB 2: Billing Queue (Orders Awaiting Bill) */}
      {activeTab === 'QUEUE' && (
        <div className="space-y-4">
          <div className="p-3 bg-white rounded-xl border border-slate-200/90 shadow-2xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search queue by order #, patient name, phone, or date..."
                  value={queueSearchQuery}
                  onChange={(e) => setQueueSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50/60 focus:bg-white focus:border-forest-600 focus:outline-none transition"
                />
                {queueSearchQuery && (
                  <button
                    onClick={() => setQueueSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setQueueDateFilter('')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    !queueDateFilter
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Dates
                </button>
                <button
                  type="button"
                  onClick={() => setQueueDateFilter(todayStr)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    queueDateFilter === todayStr
                      ? 'bg-white text-emerald-800 shadow-2xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setQueueDateFilter(yesterdayStr)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    queueDateFilter === yesterdayStr
                      ? 'bg-white text-emerald-800 shadow-2xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Yesterday
                </button>
              </div>

              <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 px-2 py-1 rounded-lg">
                <Calendar className="h-3.5 w-3.5 text-slate-500" />
                <input
                  type="date"
                  value={queueDateFilter}
                  onChange={(e) => setQueueDateFilter(e.target.value)}
                  className="bg-transparent text-xs text-slate-800 outline-none font-medium cursor-pointer"
                />
                {queueDateFilter && (
                  <button
                    onClick={() => setQueueDateFilter('')}
                    className="text-slate-400 hover:text-slate-600 text-xs ml-1"
                    title="Clear date filter"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedQueueIds.length > 0 && (
                <Button
                  size="sm"
                  onClick={handleBulkBillAndGenerateLabels}
                  isLoading={isBulkBilling}
                  className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs"
                  icon={<Printer className="h-3.5 w-3.5" />}
                >
                  Bill &amp; Generate Delhivery Labels ({selectedQueueIds.length})
                </Button>
              )}
              {filteredQueue.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSelectedQueueIds(
                      selectedQueueIds.length === filteredQueue.length
                        ? []
                        : filteredQueue.map((o: any) => o.id),
                    )
                  }
                  className="text-xs font-semibold"
                >
                  {selectedQueueIds.length === filteredQueue.length ? 'Clear All' : 'Select All'}
                </Button>
              )}
              <ExportButton
                data={filteredQueue}
                columns={queueExportColumns}
                fileName="Melayurveda_Billing_Queue"
                sheetName="Awaiting Billing"
              />
            </div>
          </div>

          <DataTable
            columns={queueColumns}
            data={filteredQueue}
            isLoading={isLoadingQueue}
            emptyMessage="No approved orders awaiting billing. All confirmed orders are billed!"
            hideToolbar={true}
          />
        </div>
      )}

      {/* TAB 3: Super Admin Manual GST Plus (+) / GST Minus (-) Configuration */}
      {activeTab === 'GST_SETTINGS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Manual GST Control Form */}
          <form
            onSubmit={handleSaveGlobalGstConfig}
            className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-emerald-700" />
                  <span>Admin Control Manual GST Plus (+) / Minus (-) Engine</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Control whether GST is added on top of order prices (+ Plus) or reverse-deducted from agreed prices (- Minus), and set manual GST %.
                </p>
              </div>
              {!isSuperAdmin && (
                <Badge variant="warning">Read-Only (Admin Control Required)</Badge>
              )}
            </div>

            {/* 1. 3-Card GST Mode Selector */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-600 block">
                1. Select GST Calculation Mode (Plus vs Minus)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  disabled={!isSuperAdmin}
                  onClick={() =>
                    setGstConfig((p) => ({
                      ...p,
                      gstMode: 'EXCLUSIVE',
                      defaultGstRate: p.defaultGstRate === 0 ? 12 : p.defaultGstRate,
                    }))
                  }
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    gstConfig.gstMode === 'EXCLUSIVE'
                      ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/25 shadow-xs'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  } ${!isSuperAdmin ? 'opacity-70 cursor-not-allowed' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-blue-600 text-white font-black text-sm">
                      +
                    </span>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-800 bg-blue-100 px-2 py-0.5 rounded">
                      GST Plus
                    </span>
                  </div>
                  <div className="font-black text-xs text-slate-900 mt-2">
                    + GST Extra (Exclusive)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    Adds GST on top of item price. Example: ₹1,000 + 12% GST = <strong>₹1,120</strong> bill.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={!isSuperAdmin}
                  onClick={() =>
                    setGstConfig((p) => ({
                      ...p,
                      gstMode: 'INCLUSIVE',
                      defaultGstRate: p.defaultGstRate === 0 ? 12 : p.defaultGstRate,
                    }))
                  }
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    gstConfig.gstMode === 'INCLUSIVE'
                      ? 'border-emerald-700 bg-emerald-50/80 ring-2 ring-emerald-600/25 shadow-xs'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  } ${!isSuperAdmin ? 'opacity-70 cursor-not-allowed' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-emerald-800 text-white font-black text-sm">
                      −
                    </span>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-900 bg-emerald-100 px-2 py-0.5 rounded">
                      GST Minus
                    </span>
                  </div>
                  <div className="font-black text-xs text-slate-900 mt-2">
                    − GST Included (Inclusive)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    Deducts GST from inside price. Example: ₹1,000 = ₹892.86 + ₹107.14 GST = <strong>₹1,000</strong> bill.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={!isSuperAdmin}
                  onClick={() =>
                    setGstConfig((p) => ({
                      ...p,
                      gstMode: 'EXEMPT',
                      defaultGstRate: 0,
                    }))
                  }
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    gstConfig.gstMode === 'EXEMPT'
                      ? 'border-amber-600 bg-amber-50/80 ring-2 ring-amber-500/25 shadow-xs'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  } ${!isSuperAdmin ? 'opacity-70 cursor-not-allowed' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-amber-600 text-white font-black text-xs">
                      0%
                    </span>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-900 bg-amber-100 px-2 py-0.5 rounded">
                      Zero GST
                    </span>
                  </div>
                  <div className="font-black text-xs text-slate-900 mt-2">
                    GST Exempt (0% Tax)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    No GST charged or split. Example: ₹1,000 taxable = <strong>₹1,000</strong> bill.
                  </p>
                </button>
              </div>
            </div>

            {/* 2. Manual GST Rate (%) Stepper (+/-) & Presets */}
            <div className="space-y-2.5 bg-slate-50/80 p-4 rounded-xl border border-slate-200">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  2. Manual GST Rate Percentage (%) — Plus / Minus Stepper
                </label>
                <span className="font-mono text-xs font-black text-emerald-900 bg-white px-2.5 py-0.5 rounded border border-slate-300">
                  Intra-State: {((gstConfig.gstMode === 'EXEMPT' ? 0 : gstConfig.defaultGstRate) / 2).toFixed(2)}% CGST +{' '}
                  {((gstConfig.gstMode === 'EXEMPT' ? 0 : gstConfig.defaultGstRate) / 2).toFixed(2)}% SGST
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center rounded-xl border border-slate-300 bg-white overflow-hidden shadow-2xs">
                  <button
                    type="button"
                    disabled={!isSuperAdmin}
                    onClick={() => stepGlobalRate(-1)}
                    className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-800 font-black text-xs border-r border-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    title="Decrease GST by 1%"
                  >
                    <Minus className="h-3.5 w-3.5" /> 1%
                  </button>
                  <button
                    type="button"
                    disabled={!isSuperAdmin}
                    onClick={() => stepGlobalRate(-0.5)}
                    className="px-2.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs border-r border-slate-200 cursor-pointer disabled:opacity-50"
                  >
                    -0.5
                  </button>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="50"
                    disabled={!isSuperAdmin || gstConfig.gstMode === 'EXEMPT'}
                    value={gstConfig.gstMode === 'EXEMPT' ? 0 : gstConfig.defaultGstRate}
                    onChange={(e) =>
                      setGstConfig((p) => ({
                        ...p,
                        defaultGstRate: Math.max(0, Math.min(50, parseFloat(e.target.value) || 0)),
                      }))
                    }
                    className="w-20 text-center font-mono font-black text-sm text-slate-900 py-1.5 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!isSuperAdmin}
                    onClick={() => stepGlobalRate(0.5)}
                    className="px-2.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs border-l border-slate-200 cursor-pointer disabled:opacity-50"
                  >
                    +0.5
                  </button>
                  <button
                    type="button"
                    disabled={!isSuperAdmin}
                    onClick={() => stepGlobalRate(1)}
                    className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black text-xs border-l border-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    title="Increase GST by 1%"
                  >
                    <Plus className="h-3.5 w-3.5" /> 1%
                  </button>
                </div>

                {/* Quick GST Slab Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {PRESET_GST_RATES.map((rate) => {
                    const isSelected =
                      (gstConfig.gstMode === 'EXEMPT' ? 0 : Number(gstConfig.defaultGstRate)) === rate;
                    return (
                      <button
                        key={rate}
                        type="button"
                        disabled={!isSuperAdmin}
                        onClick={() =>
                          setGstConfig((p) => ({
                            ...p,
                            gstMode: rate === 0 ? 'EXEMPT' : p.gstMode === 'EXEMPT' ? 'INCLUSIVE' : p.gstMode,
                            defaultGstRate: rate,
                          }))
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold border transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-800 text-white border-emerald-900 shadow-2xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {rate}%
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 3. Policy Checkboxes & Statutory Identity */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Company Home State (CGST/SGST Base)
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={gstConfig.companyState}
                  onChange={(e) => setGstConfig((p) => ({ ...p, companyState: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Official GSTIN on Tax Invoice
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={gstConfig.companyGstin}
                  onChange={(e) => setGstConfig((p) => ({ ...p, companyGstin: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white font-mono font-bold"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex items-center gap-2.5 text-xs text-slate-800 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isSuperAdmin}
                  checked={gstConfig.overrideProductGst}
                  onChange={(e) =>
                    setGstConfig((p) => ({ ...p, overrideProductGst: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                />
                <span>
                  Apply this manual GST rate across all formulation products (override per-SKU GST rate)
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-xs text-slate-800 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isSuperAdmin}
                  checked={gstConfig.roundOffEnabled}
                  onChange={(e) =>
                    setGstConfig((p) => ({ ...p, roundOffEnabled: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                />
                <span>
                  Auto round-off final Tax Invoice Net Amount to nearest ₹1.00 (shows exact Round Off Value on bill)
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-xs text-emerald-900 font-bold cursor-pointer bg-emerald-50/70 p-2.5 rounded-xl border border-emerald-200">
                <input
                  type="checkbox"
                  disabled={!isSuperAdmin}
                  checked={applyToPendingQueue}
                  onChange={(e) => setApplyToPendingQueue(e.target.checked)}
                  className="h-4 w-4 rounded border-emerald-400 text-emerald-800 focus:ring-emerald-700"
                />
                <span>
                  Immediately recalculate all awaiting orders in Billing Queue ({billingQueue.length} pending orders)
                </span>
              </label>
            </div>

            {isSuperAdmin && (
              <div className="pt-2 border-t border-slate-100 flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  isLoading={isSavingGstConfig}
                  className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold px-6"
                  icon={<Save className="h-4 w-4" />}
                >
                  Save & Apply Global GST Policy
                </Button>
              </div>
            )}
          </form>

          {/* Right Column: Live Interactive Bill Effect Simulator */}
          <div className="lg:col-span-5 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 text-white rounded-2xl p-5 border border-emerald-800/60 shadow-md flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Calculator className="h-5 w-5 text-amber-400" />
                  <h4 className="text-sm font-black tracking-wide uppercase text-white">
                    Live Tax Bill Effect Preview
                  </h4>
                </div>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/30">
                  {formatGstModeLabel(gstConfig.gstMode)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-emerald-200 mb-1">
                    Sample Order Price (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={simAmount}
                    onChange={(e) => setSimAmount(Math.max(0, parseFloat(e.target.value) || 0))}
                    style={{ color: '#ffffff', backgroundColor: 'rgba(255,255,255,0.12)' }}
                    className="w-full px-3 py-1.5 rounded-lg border border-white/30 text-white font-mono font-bold text-xs focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-emerald-200 mb-1">
                    Manual +/- Tax (₹)
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSimManualAdj((v) => v - 10)}
                      className="px-2 py-1.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-bold text-xs cursor-pointer"
                    >
                      -10
                    </button>
                    <input
                      type="number"
                      value={simManualAdj}
                      onChange={(e) => setSimManualAdj(parseFloat(e.target.value) || 0)}
                      style={{ color: '#ffffff', backgroundColor: 'rgba(255,255,255,0.12)' }}
                      className="w-full px-2 py-1.5 rounded-lg border border-white/30 text-center text-white font-mono font-bold text-xs focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setSimManualAdj((v) => v + 10)}
                      className="px-2 py-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 font-bold text-xs cursor-pointer"
                    >
                      +10
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSimIntraState(true)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    simIntraState
                      ? 'bg-emerald-700 text-white border-emerald-500'
                      : 'bg-white/5 text-slate-300 border-white/10'
                  }`}
                >
                  Intra-State (Gujarat: CGST + SGST)
                </button>
                <button
                  type="button"
                  onClick={() => setSimIntraState(false)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    !simIntraState
                      ? 'bg-amber-600 text-white border-amber-400'
                      : 'bg-white/5 text-slate-300 border-white/10'
                  }`}
                >
                  Inter-State (IGST)
                </button>
              </div>

              {/* Simulated Invoice Breakdown Receipt */}
              <div className="bg-white text-slate-900 rounded-xl p-4 space-y-2 text-xs shadow-inner">
                <div className="flex justify-between text-slate-500">
                  <span>Agreed Order Item Value:</span>
                  <span className="font-mono font-semibold">₹{simAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between font-bold text-slate-900 border-t border-slate-100 pt-1.5">
                  <span>Bill Taxable Value:</span>
                  <span className="font-mono">₹{simulatorPreview.taxableAmount.toFixed(2)}</span>
                </div>

                {simIntraState ? (
                  <>
                    <div className="flex justify-between text-slate-700">
                      <span>Add CGST ({simulatorPreview.cgstRate.toFixed(2)}%):</span>
                      <span className="font-mono">+ ₹{simulatorPreview.cgstAmount.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Add SGST ({simulatorPreview.sgstRate.toFixed(2)}%):</span>
                      <span className="font-mono">+ ₹{simulatorPreview.sgstAmount.toFixed(2)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between text-slate-700">
                    <span>Add IGST ({simulatorPreview.igstRate.toFixed(2)}%):</span>
                    <span className="font-mono">+ ₹{simulatorPreview.igstAmount.toFixed(2)}</span>
                  </div>
                )}

                {simulatorPreview.manualAdjustment !== 0 && (
                  <div className="flex justify-between text-amber-800 font-semibold">
                    <span>Manual Tax Adjustment:</span>
                    <span className="font-mono">
                      {simulatorPreview.manualAdjustment > 0 ? '+' : ''}₹
                      {simulatorPreview.manualAdjustment.toFixed(2)}
                    </span>
                  </div>
                )}

                <div className="flex justify-between text-slate-500">
                  <span>Round Off Value:</span>
                  <span className="font-mono">
                    {simulatorPreview.roundOffAmount >= 0 ? '+' : ''}₹
                    {simulatorPreview.roundOffAmount.toFixed(2)}
                  </span>
                </div>

                <div className="flex justify-between items-center pt-2 border-t-2 border-slate-900 text-sm font-black">
                  <span>Printed Bill Net Total:</span>
                  <span className="font-mono text-emerald-800 text-base">
                    ₹{simulatorPreview.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>

            <div className="text-[11px] text-emerald-200/90 bg-white/5 rounded-xl p-3 border border-white/10">
              Every line item, CGST/SGST/IGST box, Round Off Value, and Total in Words on the official A4{' '}
              <strong>TAX INVOICE</strong> automatically reflects these exact figures.
            </div>
          </div>
        </div>
      )}

      {/* Bill Generation Confirmation Modal (with Super Admin Per-Bill Manual +/- Controls) */}
      <Modal
        isOpen={!!selectedOrderForBilling}
        onClose={() => setSelectedOrderForBilling(null)}
        title="Confirm GST Tax Bill Generation"
        description="Verify prescription items and GST Plus (+) / Minus (-) bifurcation before official invoice issuance."
        maxWidth="md"
      >
        {selectedOrderForBilling &&
          (() => {
            const customerState = (selectedOrderForBilling.customer?.state || 'Gujarat')
              .trim()
              .toLowerCase();
            const homeState = (gstConfig.companyState || 'Gujarat').trim().toLowerCase();
            const isIntraState = customerState.includes(homeState);
            const activeMode = isSuperAdmin
              ? billOverrideMode
              : ((selectedOrderForBilling.gstMode as FrontendGstMode) || gstConfig.gstMode);
            const activeRate = isSuperAdmin
              ? billOverrideRate
              : Number(selectedOrderForBilling.appliedGstRate ?? gstConfig.defaultGstRate);

            const liveBillPreview = computeGstPreview({
              agreedSubtotal: Number(selectedOrderForBilling.subtotal || 0),
              discountAmount: Number(selectedOrderForBilling.discountAmount || 0),
              gstMode: activeMode,
              gstRate: activeRate,
              isIntraState,
              manualAdjustment: isSuperAdmin ? billManualAdj : 0,
              roundOffEnabled: gstConfig.roundOffEnabled,
            });

            return (
              <div className="space-y-4 text-xs">
                {/* Super Admin Per-Bill Manual GST Plus / Minus Override Bar */}
                {isSuperAdmin && (
                  <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-[11px] uppercase tracking-wider text-emerald-950 flex items-center gap-1.5">
                        <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-700" />
                        Admin Control Manual GST (+/-) Control
                      </span>
                      <span className="text-[10px] font-bold text-emerald-800">Per-Bill Override</span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setBillOverrideMode('EXCLUSIVE');
                          if (billOverrideRate === 0) setBillOverrideRate(12);
                        }}
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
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
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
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
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
                          billOverrideMode === 'EXEMPT'
                            ? 'bg-amber-600 text-white border-amber-700'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        0% Exempt
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-slate-600 block mb-1">
                          GST Rate (%)
                        </label>
                        <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setBillOverrideRate((r) => Math.max(0, r - 1))}
                            className="px-2 py-1 bg-rose-50 text-rose-800 font-black cursor-pointer"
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
                              setBillOverrideRate(
                                Math.max(0, Math.min(50, parseFloat(e.target.value) || 0)),
                              )
                            }
                            className="w-full text-center font-mono font-bold py-1 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setBillOverrideRate((r) => Math.min(50, r + 1))}
                            className="px-2 py-1 bg-emerald-50 text-emerald-800 font-black cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-slate-600 block mb-1">
                          Manual Tax +/- (₹)
                        </label>
                        <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setBillManualAdj((v) => v - 10)}
                            className="px-2 py-1 bg-rose-50 text-rose-800 font-bold cursor-pointer"
                          >
                            -10
                          </button>
                          <input
                            type="number"
                            step="1"
                            value={billManualAdj}
                            onChange={(e) => setBillManualAdj(parseFloat(e.target.value) || 0)}
                            className="w-full text-center font-mono font-bold py-1 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setBillManualAdj((v) => v + 10)}
                            className="px-2 py-1 bg-emerald-50 text-emerald-800 font-bold cursor-pointer"
                          >
                            +10
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/90 space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-slate-600">Order Reference:</span>
                    <span className="font-mono font-bold text-slate-900">
                      {selectedOrderForBilling.orderNumber}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-slate-600">Patient:</span>
                    <span className="font-bold text-slate-900">
                      {selectedOrderForBilling.customer?.fullName} (
                      {selectedOrderForBilling.customer?.state || 'Gujarat'})
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-slate-600">Agreed Order Subtotal:</span>
                    <span className="font-mono font-semibold text-slate-800">
                      ₹{Number(selectedOrderForBilling.subtotal || 0).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-slate-600">Taxable Bill Value:</span>
                    <span className="font-mono font-bold text-slate-900">
                      ₹{liveBillPreview.taxableAmount.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-slate-600">
                      {isIntraState
                        ? `CGST (${liveBillPreview.cgstRate}%) + SGST (${liveBillPreview.sgstRate}%):`
                        : `IGST (${liveBillPreview.igstRate}%):`}
                    </span>
                    <span className="font-mono font-bold text-forest-800">
                      + ₹{liveBillPreview.totalTax.toFixed(2)}
                    </span>
                  </div>
                  {liveBillPreview.roundOffAmount !== 0 && (
                    <div className="flex justify-between items-center text-slate-500">
                      <span>Round Off:</span>
                      <span className="font-mono">
                        {liveBillPreview.roundOffAmount > 0 ? '+' : ''}₹
                        {liveBillPreview.roundOffAmount.toFixed(2)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                    <span className="font-bold text-slate-800">Final Bill Grand Total:</span>
                    <span className="font-mono font-black text-sm text-forest-900">
                      ₹{liveBillPreview.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-[11px] text-amber-900 flex items-start gap-2">
                  <ShieldCheck className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Once confirmed, sequential invoice (`MEL-INV-YYYY-XXXXX`) will be issued with{' '}
                    <strong>{formatGstModeLabel(activeMode)}</strong> and released to{' '}
                    <strong>Courier Dispatch</strong>.
                  </span>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedOrderForBilling(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleGenerateInvoice}
                    isLoading={isGenerating}
                    className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
                  >
                    Confirm & Release to Dispatch
                  </Button>
                </div>
              </div>
            );
          })()}
      </Modal>

      {/* Official Printable Tax Invoice & Delhivery Shipping Label Drawer */}
      <Drawer
        isOpen={!!selectedInvoiceId}
        onClose={() => {
          setSelectedInvoiceId(null);
          setInvoiceDetail(null);
        }}
        title="Official Tax Invoice & Auto-Generated Delhivery Shipping Label"
        width="3xl"
      >
        {loadingDetail ? (
          <div className="py-16 text-center text-xs text-slate-400">Loading tax invoice &amp; Delhivery label...</div>
        ) : !invoiceDetail ? (
          <div className="py-16 text-center text-xs text-slate-400">Invoice not found</div>
        ) : (
          <div className="p-2 sm:p-4 bg-slate-50 min-h-full space-y-3">
            {/* Document Switcher (Delhivery Shipping Label vs GST Tax Invoice) */}
            <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-2xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDrawerDocTab('LABEL')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    drawerDocTab === 'LABEL'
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
                <button
                  type="button"
                  onClick={() => setDrawerDocTab('INVOICE')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    drawerDocTab === 'INVOICE'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Official GST Tax Invoice</span>
                </button>
              </div>

              {!invoiceDetail.order?.shipment?.trackingAwb &&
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
            </div>

            {drawerDocTab === 'LABEL' ? (
              invoiceDetail.order?.status === 'CANCELLED' ||
              invoiceDetail.order?.status === 'RETURNED' ||
              invoiceDetail.order?.shipment?.status === 'CANCELLED' ? (
                <div className="rounded-2xl border-2 border-red-200 bg-red-50 p-6 text-center space-y-2">
                  <div className="text-sm font-black text-red-800 uppercase tracking-wide">
                    Shipping Label Voided — Order {invoiceDetail.order?.status || 'CANCELLED'}
                  </div>
                  <p className="text-xs text-red-700 max-w-md mx-auto">
                    This order or its Delhivery consignment has been cancelled/returned. Printing a shipping label is disabled to prevent dispatching voided parcels.
                  </p>
                </div>
              ) : (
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
              )
            ) : (
              <>
                {/* Super Admin Live GST Plus / Minus Bill Adjuster (Hidden on Print) */}
                {isSuperAdmin && (
                  <div className="no-print bg-white border border-emerald-200 rounded-2xl p-3.5 shadow-xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal className="h-4 w-4 text-emerald-700" />
                        <span className="text-xs font-black text-slate-900">
                          Admin Control Manual Bill GST (+/-) Adjuster
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">
                        Agreed Order Subtotal: ₹{Number(invoiceDetail.order?.subtotal || 0).toFixed(2)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          GST Mode
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerGstMode('EXCLUSIVE');
                              if (drawerGstRate === 0) setDrawerGstRate(12);
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                              drawerGstMode === 'EXCLUSIVE'
                                ? 'bg-blue-700 text-white border-blue-800'
                                : 'bg-slate-50 text-slate-700 border-slate-300'
                            }`}
                          >
                            + GST Plus
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerGstMode('INCLUSIVE');
                              if (drawerGstRate === 0) setDrawerGstRate(12);
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                              drawerGstMode === 'INCLUSIVE'
                                ? 'bg-emerald-800 text-white border-emerald-900'
                                : 'bg-slate-50 text-slate-700 border-slate-300'
                            }`}
                          >
                            − GST Minus
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerGstMode('EXEMPT');
                              setDrawerGstRate(0);
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                              drawerGstMode === 'EXEMPT'
                                ? 'bg-amber-600 text-white border-amber-700'
                                : 'bg-slate-50 text-slate-700 border-slate-300'
                            }`}
                          >
                            0% Exempt
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          GST %
                        </label>
                        <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setDrawerGstRate((r) => Math.max(0, r - 1))}
                            className="px-2 py-1.5 bg-rose-50 text-rose-800 font-black text-xs cursor-pointer"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="50"
                            disabled={drawerGstMode === 'EXEMPT'}
                            value={drawerGstMode === 'EXEMPT' ? 0 : drawerGstRate}
                            onChange={(e) =>
                              setDrawerGstRate(Math.max(0, Math.min(50, parseFloat(e.target.value) || 0)))
                            }
                            className="w-14 text-center font-mono font-bold text-xs py-1.5 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setDrawerGstRate((r) => Math.min(50, r + 1))}
                            className="px-2 py-1.5 bg-emerald-50 text-emerald-800 font-black text-xs cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          Manual Tax +/- (₹)
                        </label>
                        <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setDrawerManualAdj((v) => v - 10)}
                            className="px-2 py-1.5 bg-rose-50 text-rose-800 font-bold text-xs cursor-pointer"
                          >
                            -10
                          </button>
                          <input
                            type="number"
                            step="1"
                            value={drawerManualAdj}
                            onChange={(e) => setDrawerManualAdj(parseFloat(e.target.value) || 0)}
                            className="w-16 text-center font-mono font-bold text-xs py-1.5 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setDrawerManualAdj((v) => v + 10)}
                            className="px-2 py-1.5 bg-emerald-50 text-emerald-800 font-bold text-xs cursor-pointer"
                          >
                            +10
                          </button>
                        </div>
                      </div>

                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        isLoading={isRecalculatingInvoice}
                        onClick={handleRecalculateIssuedInvoice}
                        className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
                      >
                        Update Bill GST
                      </Button>
                    </div>
                  </div>
                )}

                <TaxInvoiceDocument
                  invoice={invoiceDetail}
                  onClose={() => {
                    setSelectedInvoiceId(null);
                    setInvoiceDetail(null);
                  }}
                  showToolbar={true}
                />
              </>
            )}
          </div>
        )}
      </Drawer>

      {/* Batch 4-Up A4 Delhivery Shipping Labels Drawer */}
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

export default function GSTInvoicingPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500">Loading GST Invoices Desk...</div>}>
      <GSTInvoicingContent />
    </Suspense>
  );
}
