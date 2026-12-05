'use client';

import React, { useState, useEffect } from 'react';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { DataTable, Column } from '../../../components/ui/data-table';
import { runBulkBatch } from '../../../hooks/use-bulk-selection';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Drawer } from '../../../components/ui/drawer';
import { StatCard } from '../../../components/ui/stat-card';
import { EditOrderModal } from '../../../components/orders/edit-order-modal';
import { DecideOrderModal } from '../../../components/orders/decide-order-modal';
import { ExportButton } from '../../../components/ui/export-button';
import { ExcelColumnDef } from '../../../lib/export-excel';
import {
  Package,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Eye,
  AlertCircle,
  User,
  Clock,
  Boxes,
  Phone,
  MapPin,
  TrendingUp,
  Receipt,
  Edit3,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export default function ApprovalOrdersPage() {
  const [orders, setOrders] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [isBulkRunning, setIsBulkRunning] = useState(false);

  const handleBulkConfirmOrders = async (selected: any[], clear: () => void) => {
    const drafts = selected.filter((o) => o.status === 'DRAFT');
    if (drafts.length === 0) {
      setError('Only DRAFT orders awaiting approval can be confirmed in bulk.');
      return;
    }
    if (!window.confirm(`Confirm ${drafts.length} DRAFT order(s) and reserve warehouse stock?`)) return;
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(drafts, (o) => apiClient.post(`/orders/${o.id}/confirm`, {}));
      if (res.succeeded > 0) {
        setSuccessMsg(`Bulk confirmed ${res.succeeded} order(s)${res.failed ? ` (${res.failed} failed)` : ''}.`);
        clear();
        fetchOrders();
      } else {
        setError(`Could not confirm selected order(s) (${res.failed} failed).`);
      }
    } finally {
      setIsBulkRunning(false);
    }
  };

  const handleBulkCancelOrders = async (selected: any[], clear: () => void) => {
    const cancellable = selected.filter((o) => !['CANCELLED', 'DELIVERED', 'RETURNED'].includes(o.status));
    if (cancellable.length === 0) {
      setError('Selected orders are already cancelled or delivered.');
      return;
    }
    if (!window.confirm(`Cancel ${cancellable.length} selected order(s) and release reserved stock?`)) return;
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(cancellable, (o) =>
        apiClient.patch(`/orders/${o.id}/cancel`, { reason: 'Bulk cancelled by Confirmation Team' }),
      );
      if (res.succeeded > 0) {
        setSuccessMsg(`Bulk cancelled ${res.succeeded} order(s)${res.failed ? ` (${res.failed} failed)` : ''}.`);
        clear();
        fetchOrders();
      } else {
        setError(`Could not cancel selected order(s) (${res.failed} failed).`);
      }
    } finally {
      setIsBulkRunning(false);
    }
  };
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Order Details Drawer
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Modals
  const [editingOrder, setEditingOrder] = useState<any | null>(null);
  const [decidingOrder, setDecidingOrder] = useState<any | null>(null);
  const [decidingOrderAction, setDecidingOrderAction] = useState<
    'CONFIRM' | 'REQUEST_RECTIFICATION' | 'REJECT'
  >('CONFIRM');

  const fetchOrders = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (statusFilter && statusFilter !== 'ALL') {
        params.append('status', statusFilter);
      }
      if (search.trim()) {
        params.append('search', search.trim());
      }

      const [ordersRes, metricsRes] = await Promise.all([
        apiClient.get(`/orders?${params.toString()}`),
        apiClient.get('/orders/metrics'),
      ]);

      setOrders(ordersRes.data?.data || ordersRes.data || []);
      setMetrics(metricsRes.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [statusFilter]);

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
      header: 'Customer Details',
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
      key: 'consultant',
      header: 'Booking Consultant',
      render: (o) => (
        <div>
          <span className="font-mono text-xs font-bold text-slate-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
            {o.createdBy?.employeeCode || 'N/A'}
          </span>
          <span className="block text-[11px] text-slate-500 mt-0.5">
            {o.createdBy?.firstName} {o.createdBy?.lastName}
          </span>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Prescribed Items',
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
      header: 'Financials',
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
      header: 'Status & Remarks',
      render: (o) => (
        <div className="space-y-1">
          <Badge
            variant={
              o.status === 'CONFIRMED'
                ? 'success'
                : o.status === 'CANCELLED'
                ? 'danger'
                : 'gold'
            }
          >
            {o.status}
          </Badge>
          {o.notes && (
            <div className="max-w-xs truncate text-[10px] text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 font-mono">
              💬 {o.notes.split('\n').pop()?.slice(0, 45)}...
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (o) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => openOrderDetail(o.id)}
            icon={<Eye className="h-3 w-3" />}
          >
            Inspect
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setEditingOrder(o)}
            icon={<Edit3 className="h-3 w-3 text-amber-600" />}
          >
            Edit
          </Button>
          {o.status === 'DRAFT' && (
            <>
              <Button
                variant="gold"
                size="sm"
                onClick={() => {
                  setDecidingOrder(o);
                  setDecidingOrderAction('REQUEST_RECTIFICATION');
                }}
                icon={<RotateCcw className="h-3 w-3" />}
                className="bg-amber-600 hover:bg-amber-700 text-white"
              >
                Rectify
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setDecidingOrder(o);
                  setDecidingOrderAction('CONFIRM');
                }}
                icon={<CheckCircle2 className="h-3 w-3" />}
                className="bg-emerald-700 hover:bg-emerald-800 text-white"
              >
                Confirm
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const approvalOrdersExportColumns: ExcelColumnDef[] = [
    { header: 'Order Reference', accessor: 'orderNumber' },
    { header: 'Order Date', accessor: (o: any) => o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-IN') : '' },
    { header: 'Patient Name', accessor: 'customer.fullName' },
    { header: 'Contact Phone', accessor: 'customer.phoneNumber' },
    { header: 'City', accessor: 'customer.city' },
    { header: 'State', accessor: 'customer.state' },
    { header: 'Prescribed Items', accessor: (o: any) => o.items?.map((it: any) => `${it.product?.name || it.productName || 'Item'} (x${it.quantity})`).join(', ') || '' },
    { header: 'Subtotal (₹)', accessor: (o: any) => Number(o.subtotal || 0) },
    { header: 'Tax (₹)', accessor: (o: any) => Number(o.taxAmount || 0) },
    { header: 'Grand Total (₹)', accessor: (o: any) => Number(o.totalAmount ?? o.grandTotal ?? 0) },
    { header: 'Payment Mode', accessor: 'paymentMode' },
    { header: 'Approval Status', accessor: (o: any) => (o.status === 'DRAFT' ? 'PENDING_APPROVAL' : o.status) },
    { header: 'Workflow Stage', accessor: 'status' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-forest-800 uppercase tracking-widest">
              MEL-APR-ORD-01
            </span>
            <Badge variant="role">Approval Authority Desk</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Formulation Orders & Commercial Sign-off Desk
          </h2>
          <p className="text-xs text-slate-500">
            Review booked Ayurvedic regimens, edit quantities and pricing, verify dosage instructions, and issue confirmation or structured rectification directives.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ExportButton
            data={orders}
            columns={approvalOrdersExportColumns}
            fileName="Melayurveda_Approval_Orders"
            sheetName="Approval Orders"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={fetchOrders}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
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

      {/* KPI Metrics */}
      {metrics && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <StatCard
            title="Total Booked"
            value={metrics.totalOrders ?? 0}
            icon={Package}
            subtitle="All orders received"
          />
          <StatCard
            title="Awaiting Review"
            value={metrics.draftOrders ?? 0}
            icon={Clock}
            subtitle="Pending approval verification"
            trend={
              metrics.draftOrders > 0
                ? { value: `${metrics.draftOrders} pending`, isPositive: false }
                : undefined
            }
          />
          <StatCard
            title="Confirmed & Invoiced"
            value={metrics.confirmedOrders ?? 0}
            icon={CheckCircle2}
            subtitle="Stock reserved & dispatched"
          />
          <StatCard
            title="Rejected / Cancelled"
            value={metrics.cancelledOrders ?? 0}
            icon={XCircle}
            subtitle="Rectification or clinical deny"
          />
        </div>
      )}

      {/* Toolbar & Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-md font-semibold transition ${
              statusFilter === 'ALL'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Orders
          </button>
          <button
            onClick={() => setStatusFilter('DRAFT')}
            className={`px-3 py-1.5 rounded-md font-semibold transition ${
              statusFilter === 'DRAFT'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Awaiting Approval (DRAFT)
          </button>
          <button
            onClick={() => setStatusFilter('CONFIRMED')}
            className={`px-3 py-1.5 rounded-md font-semibold transition ${
              statusFilter === 'CONFIRMED'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Confirmed
          </button>
          <button
            onClick={() => setStatusFilter('CANCELLED')}
            className={`px-3 py-1.5 rounded-md font-semibold transition ${
              statusFilter === 'CANCELLED'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Cancelled / Denied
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
        data={orders}
        isLoading={isLoading}
        selectable
        bulkItemLabel="order"
        emptyMessage="No formulation orders found matching current filter."
        exportConfig={{
          fileName: 'Melayurveda_Approval_Orders',
          sheetName: 'Approval Orders',
          columns: approvalOrdersExportColumns,
        }}
        bulkActions={(selected, clear) => (
          <>
            <button
              type="button"
              disabled={isBulkRunning}
              onClick={() => handleBulkConfirmOrders(selected, clear)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Confirm Drafts</span>
            </button>
            <button
              type="button"
              disabled={isBulkRunning}
              onClick={() => handleBulkCancelOrders(selected, clear)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600/80 hover:bg-red-600 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Cancel Selected</span>
            </button>
          </>
        )}
      />

      {/* Full Order Inspection Drawer */}
      <Drawer
        isOpen={!!selectedOrderId}
        onClose={() => {
          setSelectedOrderId(null);
          setOrderDetail(null);
        }}
        title="Comprehensive Order & Prescription Dossier"
        width="lg"
      >
        {loadingDetail ? (
          <div className="py-16 text-center text-xs text-slate-400">Loading order dossier...</div>
        ) : !orderDetail ? (
          <div className="py-16 text-center text-xs text-slate-400">Order not found</div>
        ) : (
          <div className="space-y-6 text-xs text-slate-700">
            {/* Header Card */}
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
                  <span className="font-semibold text-slate-600">Booking Ayurvedic Consultant:</span>
                  <p className="mt-0.5 font-mono text-slate-900 font-bold">
                    {orderDetail.createdBy?.employeeCode} ({orderDetail.createdBy?.firstName}{' '}
                    {orderDetail.createdBy?.lastName})
                  </p>
                </div>
                <div>
                  <span className="font-semibold text-slate-600">Payment Mode & Terms:</span>
                  <p className="mt-0.5 font-semibold text-slate-900">
                    {orderDetail.paymentMode} ({orderDetail.paymentStatus})
                  </p>
                </div>
              </div>
            </div>

            {/* Prescribed Items & Formulations */}
            <div>
              <h5 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                <Boxes className="h-4 w-4 text-forest-700" />
                Prescribed Line Items & Dosages ({orderDetail.items?.length || 0})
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

              {/* Financial Calculation summary */}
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

            {/* Chronological Directives and Remarks History */}
            <div>
              <h5 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-forest-700" />
                Chronological Directives & Amendment Timeline
              </h5>
              {!orderDetail.notes ? (
                <div className="rounded border border-dashed border-slate-200 p-3 text-center text-slate-400">
                  No approval remarks or amendment directives recorded yet.
                </div>
              ) : (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 font-mono whitespace-pre-line">
                  {orderDetail.notes}
                </div>
              )}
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
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingOrder(orderDetail);
                  setSelectedOrderId(null);
                }}
                icon={<Edit3 className="h-3.5 w-3.5" />}
              >
                Edit Order & Prices
              </Button>
              {orderDetail.status === 'DRAFT' && (
                <>
                  <Button
                    variant="gold"
                    size="sm"
                    onClick={() => {
                      setDecidingOrder(orderDetail);
                      setDecidingOrderAction('REQUEST_RECTIFICATION');
                      setSelectedOrderId(null);
                    }}
                    icon={<RotateCcw className="h-3.5 w-3.5" />}
                    className="bg-amber-600 hover:bg-amber-700 text-white"
                  >
                    Request Rectification
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setDecidingOrder(orderDetail);
                      setDecidingOrderAction('CONFIRM');
                      setSelectedOrderId(null);
                    }}
                    icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white"
                  >
                    Confirm Order
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* Edit Order Modal */}
      {editingOrder && (
        <EditOrderModal
          isOpen={!!editingOrder}
          onClose={() => setEditingOrder(null)}
          order={editingOrder}
          onOrderUpdated={(updated) => {
            setSuccessMsg(`Order ${updated.orderNumber} successfully updated.`);
            fetchOrders();
          }}
        />
      )}

      {/* Decide Order Modal */}
      {decidingOrder && (
        <DecideOrderModal
          isOpen={!!decidingOrder}
          onClose={() => setDecidingOrder(null)}
          order={decidingOrder}
          initialDecision={decidingOrderAction}
          onDecided={() => {
            setSuccessMsg(`Order decision recorded successfully.`);
            fetchOrders();
          }}
        />
      )}
    </div>
  );
}
