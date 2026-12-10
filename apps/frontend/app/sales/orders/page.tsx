'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { DataTable, Column } from '../../../components/ui/data-table';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Drawer } from '../../../components/ui/drawer';
import { StatCard } from '../../../components/ui/stat-card';
import { EditOrderModal } from '../../../components/orders/edit-order-modal';
import { ExportButton } from '../../../components/ui/export-button';
import { ImportButton } from '../../../components/ui/import-button';
import { ExcelColumnDef } from '../../../lib/export-excel';
import { OFFICIAL_SALES_ORDERS_EXPORT_COLUMNS } from '../../../lib/official-sales-export';
import { extractApprovalPendingFromOrder } from '../../../lib/approval-pending';
import {
  Package,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Eye,
  AlertCircle,
  Clock,
  Boxes,
  Phone,
  Receipt,
  Edit3,
  ShieldAlert,
  AlertTriangle,
  ArrowRight,
  PlusCircle,
  Truck,
  PhoneCall,
  MessageSquare,
} from 'lucide-react';

function SalesOrdersContent() {
  const searchParams = useSearchParams();
  const initialStatus = (searchParams.get('status') || 'ALL').toUpperCase();

  const [orders, setOrders] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>(initialStatus);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncingDelhivery, setIsSyncingDelhivery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const param = searchParams.get('status');
    if (param) {
      setStatusFilter(param.toUpperCase());
    }
  }, [searchParams]);

  // Drawer
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Fix & Edit Order Modal
  const [editingOrder, setEditingOrder] = useState<any | null>(null);

  const fetchOrders = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams();
      params.append('limit', '100');
      if (search.trim()) {
        params.append('search', search.trim());
      }

      const res = await apiClient.get(`/orders?${params.toString()}`);
      setOrders(res.data?.data || res.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  const handleSyncDelhivery = async () => {
    try {
      setIsSyncingDelhivery(true);
      setError(null);
      await apiClient.post('/delhivery/sync-tracking', {});
      setSuccessMsg('Live Delhivery tracking & cancellation statuses refreshed!');
      fetchOrders();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSyncingDelhivery(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleLiveOrderSync = () => {
      fetchOrders();
    };
    window.addEventListener('melayurveda:order-status-updated', handleLiveOrderSync);
    return () => {
      window.removeEventListener('melayurveda:order-status-updated', handleLiveOrderSync);
    };
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchOrders();
  };

  const openOrderDetail = async (orderId: string) => {
    setSelectedOrderId(orderId);
    setLoadingDetail(true);
    try {
      const res = await apiClient.get(`/orders/${orderId}`);
      setOrderDetail(res.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
      setSelectedOrderId(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  // Accurate metrics computed across ALL salesperson orders
  const totalCount = orders.length;
  const draftCount = orders.filter((o) => o.status === 'DRAFT').length;
  const needsFixCount = orders.filter(
    (o) =>
      o.status === 'DRAFT' &&
      o.notes &&
      (o.notes.includes('RECTIFICATION') || o.notes.includes('AMENDMENT')),
  ).length;
  const confirmedCount = orders.filter((o) =>
    ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'].includes(o.status) &&
    o.shipment?.status !== 'CANCELLED',
  ).length;
  const cancelledCount = orders.filter(
    (o) => o.status === 'CANCELLED' || o.shipment?.status === 'CANCELLED',
  ).length;

  const filteredOrders = useMemo(() => {
    if (statusFilter === 'ALL') return orders;
    if (statusFilter === 'DRAFT') return orders.filter((o) => o.status === 'DRAFT');
    if (statusFilter === 'CONFIRMED') {
      return orders.filter(
        (o) =>
          ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'].includes(o.status) &&
          o.shipment?.status !== 'CANCELLED',
      );
    }
    if (statusFilter === 'CANCELLED') {
      return orders.filter(
        (o) => o.status === 'CANCELLED' || o.shipment?.status === 'CANCELLED',
      );
    }
    return orders.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const columns: Column<any>[] = [
    {
      key: 'orderNumber',
      header: 'Order Number',
      render: (o) => (
        <div>
          <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
            {o.orderNumber}
          </span>
          <span className="block text-[10px] text-slate-400 font-mono mt-0.5">
            {new Date(o.createdAt).toLocaleString()}
          </span>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (o) => (
        <div>
          <span className="font-bold text-slate-900 block">{o.customer?.fullName}</span>
          <div className="flex items-center gap-1 text-[11px] text-slate-500 font-mono mt-0.5">
            <Phone className="h-3 w-3 text-slate-400" />
            <span>{o.customer?.phoneNumber}</span>
          </div>
          <span className="text-[10px] text-slate-400">
            {[o.customer?.city, o.customer?.state].filter(Boolean).join(', ')}
          </span>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Prescribed Formulations',
      render: (o) => (
        <div>
          <span className="font-semibold text-slate-800 text-xs">
            {o.items?.length || 0} formulation(s)
          </span>
          <div className="flex flex-wrap gap-1 mt-1 max-w-xs">
            {o.items?.slice(0, 2).map((item: any, idx: number) => (
              <span
                key={idx}
                className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200"
              >
                {item.product?.name} (x{item.quantity})
              </span>
            ))}
            {o.items?.length > 2 && (
              <span className="text-[10px] text-slate-400">+{o.items.length - 2} more</span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'totalAmount',
      header: 'Total Payable',
      render: (o) => (
        <div>
          <span className="font-mono font-bold text-sm text-forest-800">
            ₹{Number(o.totalAmount).toFixed(2)}
          </span>
          <span className="block text-[10px] text-slate-500">{o.paymentMode}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Order & Delhivery Status',
      render: (o) => {
        const hasRectification =
          o.notes &&
          (o.notes.includes('RECTIFICATION') || o.notes.includes('AMENDMENT'));
        const approvalPending = extractApprovalPendingFromOrder(o);
        const notesStr: string = o.notes || '';
        const instructionsStr: string = o.shipment?.delhiveryInstructions || '';
        const billingCancelLine = notesStr
          .split('\n')
          .find((l: string) => l.includes('[BILLING CANCELLED'));
        const delhiveryCancelLine = notesStr
          .split('\n')
          .find((l: string) => l.includes('[DELHIVERY CANCELLED]'));
        const genericCancelMatch = notesStr.match(/\[Cancelled:\s*([^\]]+)\]/i);

        const nslCode = String(o.shipment?.delhiveryNslCode || '').trim().toUpperCase();
        const isBillingCancelled =
          Boolean(billingCancelLine) ||
          instructionsStr.toLowerCase().startsWith('cancelled by billing');
        const isDelhiveryCancelled =
          !isBillingCancelled &&
          (Boolean(delhiveryCancelLine) ||
            nslCode === 'X-PNP' ||
            nslCode === 'DTUP-210' ||
            (o.shipment?.status === 'CANCELLED' &&
              !genericCancelMatch &&
              (instructionsStr.toLowerCase().includes('delhivery') ||
                instructionsStr.toLowerCase().includes('seller cancelled') ||
                instructionsStr.toLowerCase().includes('shipment not received from client'))));
        const isCancelled =
          o.status === 'CANCELLED' ||
          o.shipment?.status === 'CANCELLED' ||
          isBillingCancelled ||
          isDelhiveryCancelled;

        const cancelReason = billingCancelLine
          ? billingCancelLine.includes(']:')
            ? billingCancelLine.slice(billingCancelLine.indexOf(']:') + 2).trim()
            : billingCancelLine.trim()
          : instructionsStr.toLowerCase().includes('shipment not received from client') ||
            nslCode === 'X-PNP'
          ? 'Seller cancelled the order on Delhivery (X-PNP)'
          : instructionsStr ||
            (delhiveryCancelLine
              ? delhiveryCancelLine.replace('[DELHIVERY CANCELLED]', '').trim()
              : null) ||
            genericCancelMatch?.[1]?.trim() ||
            (isBillingCancelled
              ? 'Cancelled at Billing Desk'
              : isDelhiveryCancelled
              ? 'Cancelled on Delhivery portal'
              : 'Order cancelled');

        return (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Badge
                variant={
                  isCancelled
                    ? 'danger'
                    : o.status === 'CONFIRMED' || o.status === 'DELIVERED'
                    ? 'success'
                    : approvalPending
                    ? 'warning'
                    : hasRectification
                    ? 'gold'
                    : 'info'
                }
              >
                {isBillingCancelled
                  ? 'CANCELLED BY BILLING'
                  : isDelhiveryCancelled
                  ? 'CANCELLED ON DELHIVERY'
                  : approvalPending
                  ? 'APPROVAL PENDING'
                  : o.status === 'DRAFT' && hasRectification
                  ? 'RECTIFICATION REQUIRED'
                  : o.status}
              </Badge>
              {o.shipment?.trackingAwb && !isCancelled && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200">
                  <Truck className="w-3 h-3 text-emerald-700" />
                  {o.shipment.trackingAwb}
                </span>
              )}
            </div>

            {/* Billing / Delhivery Cancellation Alert Callout */}
            {isCancelled && (
              <div className="rounded-lg border border-red-200 bg-red-50/90 p-2 text-[11px] text-red-900 font-medium max-w-xs space-y-0.5">
                <div className="flex items-center gap-1 font-extrabold text-red-800 text-[10px] uppercase">
                  <XCircle className="h-3 w-3 text-red-600 shrink-0" />
                  <span>
                    {isBillingCancelled
                      ? 'Cancelled by Billing Desk'
                      : isDelhiveryCancelled
                      ? 'Cancelled on Delhivery'
                      : 'Order Cancelled'}
                  </span>
                  {o.shipment?.trackingAwb && (
                    <span className="font-mono text-[10px] text-red-500 line-through ml-1">
                      {o.shipment.trackingAwb}
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-red-800 leading-snug line-clamp-2" title={cancelReason}>
                  Remark: {cancelReason}
                </p>
              </div>
            )}

            {/* Approval Pending Verification Callback Callout (Visible to Particular Salesperson) */}
            {approvalPending && !isCancelled && (
              <div className="rounded-lg border border-amber-300 bg-amber-50/90 p-2.5 text-[11px] text-amber-950 font-medium max-w-xs space-y-1 shadow-2xs whitespace-normal">
                <div className="flex items-center gap-1 font-extrabold text-amber-900 text-[10px] uppercase">
                  <Clock className="h-3 w-3 text-amber-600 shrink-0" />
                  <span>
                    Approval Pending
                    {approvalPending.officerName
                      ? ` • ${approvalPending.officerName}`
                      : approvalPending.officerCode
                      ? ` (${approvalPending.officerCode})`
                      : ''}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-amber-950 leading-snug">
                  Reason: {approvalPending.reasonLabel}
                </p>
                {approvalPending.remarks && (
                  <p className="text-[11px] text-amber-900 italic leading-snug break-words">
                    Remark: &quot;{approvalPending.remarks}&quot;
                  </p>
                )}
                {approvalPending.callbackDisplay && (
                  <p className="text-[10px] font-semibold text-amber-800 pt-0.5 border-t border-amber-200/70">
                    Callback Scheduled: {approvalPending.callbackDisplay}
                  </p>
                )}
              </div>
            )}

            {/* Approver Remark Callout */}
            {hasRectification && !isCancelled && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950 font-medium max-w-xs shadow-xs">
                <div className="flex items-start gap-1 font-bold text-amber-900 text-[10px] uppercase">
                  <ShieldAlert className="h-3 w-3 text-amber-700 shrink-0 mt-0.5" />
                  <span>Approver Directive:</span>
                </div>
                <p className="font-mono text-[10px] mt-0.5 whitespace-pre-line text-amber-900 line-clamp-2">
                  {o.notes.split('\n').pop()}
                </p>
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (o) => {
        const isDraft = o.status === 'DRAFT';
        const isCancelled = o.status === 'CANCELLED' || o.shipment?.status === 'CANCELLED';
        return (
          <div className="flex items-center justify-end gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => openOrderDetail(o.id)}
              icon={<Eye className="h-3 w-3" />}
            >
              Details
            </Button>
            <Link
              href={`/sales/messages?orderId=${o.id}`}
              className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100 transition whitespace-nowrap"
              title="Message Confirmation (Approval) Team about this order"
            >
              <MessageSquare className="h-3 w-3 text-teal-700" />
              <span>Message</span>
            </Link>
            {isCancelled && o.customer?.convertedFromId ? (
              <Link href={`/sales/calling?leadId=${o.customer.convertedFromId}`}>
                <Button
                  variant="primary"
                  size="sm"
                  icon={<PhoneCall className="h-3 w-3" />}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold"
                >
                  Call Client
                </Button>
              </Link>
            ) : isCancelled && o.customer?.phoneNumber ? (
              <a
                href={`tel:${o.customer.phoneNumber}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
              >
                <PhoneCall className="h-3 w-3" />
                Call
              </a>
            ) : isDraft ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => setEditingOrder(o)}
                icon={<Edit3 className="h-3 w-3" />}
                className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
              >
                Fix &amp; Re-submit
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  // Official 27-column Melayurveda Sales Excel Export Template Matching Exact Layout
  const ordersExportColumns: ExcelColumnDef[] = OFFICIAL_SALES_ORDERS_EXPORT_COLUMNS;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-forest-800 uppercase tracking-widest">
              MEL-SAL-ORD-01
            </span>
            <Badge variant="role">Ayurvedic Consultant Order Desk</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            My Booked Formulation Orders
          </h2>
          <p className="text-xs text-slate-500">
            Track booked patient orders, view confirmation team verification notes, fix requested discrepancies, and re-submit for immediate courier dispatch.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={handleSyncDelhivery}
            isLoading={isSyncingDelhivery}
            icon={<Truck className="h-3.5 w-3.5 text-red-700" />}
            className="border-red-200 bg-red-50/50 text-red-800 hover:bg-red-100 font-semibold"
          >
            Sync Delhivery
          </Button>
          <ImportButton
            mode="orders"
            label="Import from Excel"
            onImportSuccess={fetchOrders}
          />
          <ExportButton
            data={orders}
            columns={ordersExportColumns}
            fileName="Melayurveda_My_Booked_Orders"
            sheetName="Booked Orders"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={fetchOrders}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh Orders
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

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <StatCard
          title="Total Booked"
          value={totalCount}
          icon={Package}
          subtitle="My lifetime booked orders"
        />
        <StatCard
          title="Action Needed"
          value={needsFixCount}
          icon={RotateCcw}
          subtitle="Approver rectification directives"
          trend={
            needsFixCount > 0
              ? { value: `${needsFixCount} directives`, isPositive: false }
              : undefined
          }
        />
        <StatCard
          title="Awaiting Approval"
          value={draftCount}
          icon={Clock}
          subtitle="Pending confirmation review"
        />
        <StatCard
          title="Confirmed & Dispatched"
          value={confirmedCount}
          icon={CheckCircle2}
          subtitle="Active courier pipeline"
        />
        <StatCard
          title="Cancelled / Delhivery"
          value={cancelledCount}
          icon={XCircle}
          colorTheme="purple"
          subtitle="Cancelled orders (incl. Delhivery)"
        />
      </div>

      {/* Toolbar & Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs flex-wrap">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-md font-semibold transition cursor-pointer ${
              statusFilter === 'ALL'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All My Orders ({totalCount})
          </button>
          <button
            onClick={() => setStatusFilter('DRAFT')}
            className={`px-3 py-1.5 rounded-md font-semibold transition cursor-pointer ${
              statusFilter === 'DRAFT'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            In Review / Rectify ({draftCount})
          </button>
          <button
            onClick={() => setStatusFilter('CONFIRMED')}
            className={`px-3 py-1.5 rounded-md font-semibold transition cursor-pointer ${
              statusFilter === 'CONFIRMED'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Confirmed &amp; Dispatched ({confirmedCount})
          </button>
          <button
            onClick={() => setStatusFilter('CANCELLED')}
            className={`px-3 py-1.5 rounded-md font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              statusFilter === 'CANCELLED'
                ? 'bg-red-600 text-white shadow-sm'
                : cancelledCount > 0
                ? 'bg-red-50 text-red-800 hover:bg-red-100'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Cancelled ({cancelledCount})</span>
          </button>
        </div>

        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Search order #, customer, phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full sm:w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-forest-600 focus:outline-none"
          />
          <Button type="submit" variant="secondary" size="sm">
            Search
          </Button>
        </form>
      </div>

      {/* Main Table */}
      <DataTable
        columns={columns}
        data={filteredOrders}
        isLoading={isLoading}
        selectable
        bulkItemLabel="order"
        emptyMessage={
          statusFilter === 'CANCELLED'
            ? 'No cancelled orders found.'
            : 'No booked orders found in your desk.'
        }
        exportConfig={{
          fileName: 'Melayurveda_My_Booked_Orders',
          sheetName: 'Booked Orders',
          columns: ordersExportColumns,
        }}
        bulkActions={(selected) => (
          <button
            type="button"
            onClick={() => {
              const lines = selected
                .map((o: any) =>
                  o.shipment?.trackingAwb
                    ? `${o.orderNumber} | AWB: ${o.shipment.trackingAwb}`
                    : o.orderNumber,
                )
                .join('\n');
              if (lines && navigator.clipboard) {
                navigator.clipboard.writeText(lines);
                setSuccessMsg(`Copied ${selected.length} order code(s) / AWB(s) to clipboard.`);
                setTimeout(() => setSuccessMsg(null), 3000);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition cursor-pointer"
          >
            <span>Copy Order # &amp; AWBs</span>
          </button>
        )}
      />

      {/* Order Details Drawer */}
      <Drawer
        isOpen={!!selectedOrderId}
        onClose={() => {
          setSelectedOrderId(null);
          setOrderDetail(null);
        }}
        title="Formulation Order Dossier"
        width="lg"
      >
        {loadingDetail ? (
          <div className="py-16 text-center text-xs text-slate-400">Loading order dossier...</div>
        ) : !orderDetail ? (
          <div className="py-16 text-center text-xs text-slate-400">Order not found</div>
        ) : (
          <div className="space-y-6 text-xs text-slate-700">
            {/* Header */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-start justify-between">
                <div>
                  <span className="font-mono text-xs font-bold text-slate-500 uppercase">
                    Order Ref: {orderDetail.orderNumber}
                  </span>
                  <h4 className="mt-1 text-base font-bold text-slate-900">
                    {orderDetail.customer?.fullName}
                  </h4>
                  <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                    <span>Phone: {orderDetail.customer?.phoneNumber}</span>
                    <span>City: {orderDetail.customer?.city || 'N/A'}</span>
                    <span>State: {orderDetail.customer?.state || 'N/A'}</span>
                  </div>
                </div>
                <Badge
                  variant={
                    orderDetail.status === 'CONFIRMED'
                      ? 'success'
                      : orderDetail.status === 'CANCELLED'
                      ? 'danger'
                      : 'gold'
                  }
                >
                  {orderDetail.status}
                </Badge>
              </div>

              <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-2 gap-4">
                <div>
                  <span className="font-semibold text-slate-600">Delivery Destination:</span>
                  <p className="mt-0.5 text-slate-900">{orderDetail.customer?.address || 'N/A'}</p>
                </div>
                <div>
                  <span className="font-semibold text-slate-600">Payment Terms:</span>
                  <p className="mt-0.5 font-semibold text-slate-900">{orderDetail.paymentMode}</p>
                </div>
              </div>
            </div>

            {/* Approval Pending Reason Banner inside Drawer */}
            {(() => {
              const drawerPending = extractApprovalPendingFromOrder(orderDetail);
              if (!drawerPending) return null;
              return (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50/90 p-4 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs font-black uppercase text-amber-900">
                      <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                      <span>Order Marked Approval Pending</span>
                    </div>
                    {(drawerPending.officerName || drawerPending.officerCode) && (
                      <span className="rounded-full bg-white border border-amber-300 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
                        By:{' '}
                        {drawerPending.officerName
                          ? `${drawerPending.officerName}${drawerPending.officerCode ? ` (${drawerPending.officerCode})` : ''}`
                          : drawerPending.officerCode}
                      </span>
                    )}
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 p-3 space-y-1.5">
                    <div className="text-xs font-extrabold text-amber-950">
                      Pending Reason: {drawerPending.reasonLabel}
                    </div>
                    {drawerPending.remarks && (
                      <p className="text-xs text-slate-800 italic">
                        Officer Remarks: &quot;{drawerPending.remarks}&quot;
                      </p>
                    )}
                    {drawerPending.callbackDisplay && (
                      <div className="text-[11px] font-bold text-amber-800 pt-1 border-t border-amber-100">
                        Verification Callback Scheduled: {drawerPending.callbackDisplay}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Cancellation Banner inside Drawer */}
            {(orderDetail.status === 'CANCELLED' || orderDetail.shipment?.status === 'CANCELLED') && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-black uppercase text-red-800">
                  <XCircle className="h-4 w-4 text-red-600 shrink-0" />
                  <span>
                    {orderDetail.notes?.includes('[BILLING CANCELLED') ||
                    orderDetail.shipment?.delhiveryInstructions?.toLowerCase().startsWith('cancelled by billing')
                      ? 'Order Cancelled by Billing Desk'
                      : 'Order Cancelled'}
                  </span>
                </div>
                <p className="text-xs text-red-900 font-semibold">
                  Reason / Remark:{' '}
                  {orderDetail.shipment?.delhiveryInstructions ||
                    orderDetail.notes
                      ?.split('\n')
                      .find((l: string) => l.includes('CANCELLED') || l.includes('Cancelled:')) ||
                    'Cancelled prior to dispatch'}
                </p>
              </div>
            )}

            {/* Approver Directives & Timeline */}
            <div>
              <h5 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-amber-600" />
                Approval Authority Directives & Notes History
              </h5>
              {!orderDetail.notes ? (
                <div className="rounded border border-dashed border-slate-200 p-3 text-center text-slate-400">
                  No approval remarks attached to this order.
                </div>
              ) : (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 font-mono whitespace-pre-line">
                  {orderDetail.notes}
                </div>
              )}
            </div>

            {/* Line Items */}
            <div>
              <h5 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                <Boxes className="h-4 w-4 text-forest-700" />
                Prescribed Line Items ({orderDetail.items?.length || 0})
              </h5>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-100 font-bold text-slate-700 uppercase">
                    <tr>
                      <th className="px-3 py-2">Product Name</th>
                      <th className="px-3 py-2 text-center">Qty</th>
                      <th className="px-3 py-2 text-right">Negotiated Unit Price</th>
                      <th className="px-3 py-2">Dosage Instructions</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {orderDetail.items?.map((item: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {item.product?.name}
                          <span className="block font-mono text-[10px] text-slate-400">
                            {item.product?.sku}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold">
                          {item.quantity}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">₹{item.unitPrice}</td>
                        <td className="px-3 py-2 text-slate-600 italic">
                          {item.dosageInstructions || 'As directed by physician'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">
                          ₹{item.totalPrice}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Total Summary */}
              <div className="mt-3 bg-slate-50 p-3 rounded-lg border border-slate-200 text-right space-y-1">
                <div className="text-[11px] text-slate-500">
                  Subtotal: <span className="font-mono">₹{orderDetail.subtotal}</span> | GST (12%):{' '}
                  <span className="font-mono">₹{orderDetail.taxAmount}</span> | Discount:{' '}
                  <span className="font-mono">₹{orderDetail.discountAmount}</span>
                </div>
                <div className="text-sm font-bold text-slate-900">
                  Final Payable:{' '}
                  <span className="text-forest-800 font-black font-mono text-base">
                    ₹{orderDetail.totalAmount}
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom Actions inside Drawer */}
            <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelectedOrderId(null);
                  setOrderDetail(null);
                }}
              >
                Close Dossier
              </Button>
              {orderDetail.status === 'DRAFT' && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setEditingOrder(orderDetail);
                    setSelectedOrderId(null);
                  }}
                  icon={<Edit3 className="h-3.5 w-3.5" />}
                  className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
                >
                  Fix & Re-submit Order
                </Button>
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* Fix & Re-submit Order Modal */}
      {editingOrder && (
        <EditOrderModal
          isOpen={!!editingOrder}
          onClose={() => setEditingOrder(null)}
          order={editingOrder}
          onOrderUpdated={(updated) => {
            setSuccessMsg(`Order ${updated.orderNumber} successfully updated and re-submitted.`);
            fetchOrders();
          }}
        />
      )}
    </div>
  );
}

export default function SalesOrdersPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400">Loading orders...</div>}>
      <SalesOrdersContent />
    </Suspense>
  );
}
