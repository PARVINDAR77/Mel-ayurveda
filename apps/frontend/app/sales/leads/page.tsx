'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { DataTable, Column } from '../../../components/ui/data-table';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Modal } from '../../../components/ui/modal';
import { runBulkBatch } from '../../../hooks/use-bulk-selection';
import { CreateLeadModal } from '../../../components/sales/create-lead-modal';
import { CreateOrderModal } from '../../../components/sales/create-order-modal';
import { ScheduleFollowUpModal } from '../../../components/sales/schedule-follow-up-modal';
import { ExportButton } from '../../../components/ui/export-button';
import { ImportButton } from '../../../components/ui/import-button';
import { ExcelColumnDef } from '../../../lib/export-excel';
import { OFFICIAL_SALES_LEADS_EXPORT_COLUMNS } from '../../../lib/official-sales-export';
import { getPaymentModeShortLabel, isNonDelhiveryPaymentMode } from '../../../lib/payment-mode';
import {
  extractApprovalPendingFromLead,
  extractApprovalPendingFromOrder,
} from '../../../lib/approval-pending';
import {
  UserPlus,
  RefreshCw,
  PhoneCall,
  MapPin,
  AlertCircle,
  CheckCircle2,
  Clock,
  ShoppingBag,
  CalendarClock,
  Sparkles,
  TrendingUp,
  Package,
  BarChart3,
  Calendar,
} from 'lucide-react';

function getIstDateKey(input?: string | Date | null): string {
  if (!input) return '';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function getIstMonthKey(input?: string | Date | null): string {
  const dateKey = getIstDateKey(input);
  return dateKey ? dateKey.slice(0, 7) : '';
}

function getLeadApprovalPendingInfo(lead: any, ordersList: any[]) {
  return extractApprovalPendingFromLead(lead, ordersList);
}

function getLeadOrderRejectionInfo(lead: any, ordersList: any[]) {
  const leadPhoneDigits = String(lead?.phoneNumber || '').replace(/\D/g, '').slice(-10);

  // Match orders from either backend lead.latestOrder or the loaded orders list
  const matchingOrders = (ordersList || []).filter((o) => {
    if (!o) return false;
    if (o.customer?.convertedFromId && o.customer.convertedFromId === lead.id) return true;
    if (o.notes && String(o.notes).includes(`[LEAD:${lead.id}]`)) return true;
    if (leadPhoneDigits.length === 10) {
      const custDigits = String(o.customer?.phoneNumber || '').replace(/\D/g, '').slice(-10);
      if (custDigits === leadPhoneDigits) return true;
    }
    return false;
  });

  const hasActiveOrderInList = matchingOrders.some(
    (o) =>
      o.status !== 'CANCELLED' &&
      o.status !== 'RETURNED' &&
      o.shipment?.status !== 'CANCELLED',
  );
  const hasActiveOrder =
    lead?.hasActiveOrder !== undefined
      ? Boolean(lead.hasActiveOrder) || hasActiveOrderInList
      : hasActiveOrderInList;

  const latestFromList = matchingOrders[0]
    ? {
        orderNumber: matchingOrders[0].orderNumber,
        status: matchingOrders[0].status,
        notes: matchingOrders[0].notes,
        shipmentStatus: matchingOrders[0].shipment?.status || null,
        delhiveryInstructions: matchingOrders[0].shipment?.delhiveryInstructions || null,
        delhiveryNslCode: matchingOrders[0].shipment?.delhiveryNslCode || null,
      }
    : null;

  const latestOrder = lead?.latestOrder || latestFromList;
  const orderStatus = String(latestOrder?.status || '').toUpperCase();
  const shipmentStatus = String(latestOrder?.shipmentStatus || '').toUpperCase();
  const isOrderCancelled = orderStatus === 'CANCELLED' || shipmentStatus === 'CANCELLED';
  const isOrderReturned = orderStatus === 'RETURNED';

  if (hasActiveOrder) {
    return {
      isRejectedOrCancelled: false,
      badgeLabel: '',
      reason: '',
      orderNumber: latestOrder?.orderNumber || null,
    };
  }

  if (!isOrderCancelled && !isOrderReturned && lead?.status !== 'REJECTED') {
    return {
      isRejectedOrCancelled: false,
      badgeLabel: '',
      reason: '',
      orderNumber: latestOrder?.orderNumber || null,
    };
  }

  const notes = String(latestOrder?.notes || '');
  const instructions = String(latestOrder?.delhiveryInstructions || '');
  const nslCode = String(latestOrder?.delhiveryNslCode || '').trim().toUpperCase();

  const billingLine = notes.split('\n').find((l) => l.includes('[BILLING CANCELLED'));
  const delhiveryLine = notes.split('\n').find((l) => l.includes('[DELHIVERY CANCELLED]'));
  const doctorRejectLine = notes
    .split('\n')
    .find((l) => l.includes('[DOCTOR REJECTED') || l.includes('[ORDER REJECTED'));
  const verifyCancelLine = notes
    .split('\n')
    .find((l) => l.includes('[CANCELLED IN VERIFICATION'));
  const genericCancelMatch = notes.match(/\[Cancelled:\s*([^\]]+)\]/i);

  const isBillingCancelled =
    Boolean(billingLine) || instructions.toLowerCase().startsWith('cancelled by billing');
  const isDelhiveryCancelled =
    !isBillingCancelled &&
    (Boolean(delhiveryLine) ||
      nslCode === 'X-PNP' ||
      nslCode === 'DTUP-210' ||
      (shipmentStatus === 'CANCELLED' &&
        !genericCancelMatch &&
        (instructions.toLowerCase().includes('delhivery') ||
          instructions.toLowerCase().includes('seller cancelled') ||
          instructions.toLowerCase().includes('shipment not received from client'))));

  let badgeLabel = 'REJECTED';
  if (isBillingCancelled) badgeLabel = 'CANCELLED BY BILLING';
  else if (isDelhiveryCancelled) badgeLabel = 'CANCELLED ON DELHIVERY';
  else if (doctorRejectLine) badgeLabel = 'REJECTED BY APPROVAL';
  else if (verifyCancelLine) badgeLabel = 'CANCELLED IN VERIFICATION';
  else if (isOrderReturned) badgeLabel = 'RTO / RETURNED';
  else if (isOrderCancelled) badgeLabel = 'ORDER CANCELLED';

  let reason = '';
  if (billingLine) {
    const idx = billingLine.indexOf(']:');
    reason = idx >= 0 ? billingLine.slice(idx + 2).trim() : billingLine.trim();
  } else if (
    instructions.toLowerCase().includes('shipment not received from client') ||
    nslCode === 'X-PNP'
  ) {
    reason = 'Seller cancelled on Delhivery (X-PNP)';
  } else if (instructions) {
    reason = instructions;
  } else if (doctorRejectLine) {
    reason = doctorRejectLine.replace(/^\[[^\]]+\]\s*/, '').trim();
  } else if (verifyCancelLine) {
    reason = verifyCancelLine.replace(/^\[[^\]]+\]\s*/, '').trim();
  } else if (delhiveryLine) {
    reason = delhiveryLine.replace('[DELHIVERY CANCELLED]', '').trim();
  } else if (genericCancelMatch?.[1]) {
    reason = genericCancelMatch[1].trim();
  } else if (isOrderReturned) {
    reason = 'Shipment returned (RTO)';
  } else if (isOrderCancelled) {
    reason = 'Order cancelled';
  }

  return {
    isRejectedOrCancelled: true,
    badgeLabel,
    reason,
    orderNumber: latestOrder?.orderNumber || null,
  };
}

function MyAssignedLeadsContent() {
  const searchParams = useSearchParams();
  const initialStatusParam = (searchParams.get('status') || 'ALL').toUpperCase();

  const normalizeStatusTab = (raw: string) => {
    if (raw === 'TODAY_LEADS' || raw === 'TODAYS_LEADS') return 'TODAYS_LEADS';
    if (raw === 'TODAY_SALES' || raw === 'TODAYS_SALES') return 'TODAYS_SALES';
    if (raw === 'MONTHLY_SALES' || raw === 'MONTH_SALES') return 'MONTHLY_SALES';
    if (raw === 'NEW_LEAD' || raw === 'NEW' || raw === 'ASSIGNED') return 'FRESH';
    if (raw === 'FOLLOW_UP' || raw === 'FOLLOW_UP_REQUIRED') return 'FOLLOW_UP_REQUIRED';
    if (raw === 'INTERESTED') return 'INTERESTED';
    if (raw === 'CONTACTED') return 'CONTACTED';
    if (raw === 'NOT_INTERESTED') return 'NOT_INTERESTED';
    if (raw === 'REJECTED' || raw === 'CANCELLED' || raw === 'REJECTED_CANCELLED') return 'REJECTED_CANCELLED';
    if (raw === 'INVALID_NUMBER') return 'INVALID_NUMBER';
    if (['APPROVAL_REQUESTED', 'APPROVED', 'CONVERTED', 'PENDING_REVIEW'].includes(raw)) return 'CONVERTED_APPROVAL';
    return 'ALL';
  };

  const [leads, setLeads] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [statusTab, setStatusTab] = useState<string>(() => normalizeStatusTab(initialStatusParam));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getIstMonthKey(new Date()));
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bulkFollowUpTargets, setBulkFollowUpTargets] = useState<any[]>([]);
  const [bulkFollowUpClearFn, setBulkFollowUpClearFn] = useState<(() => void) | null>(null);
  const [bulkFollowUpDate, setBulkFollowUpDate] = useState('');
  const [bulkFollowUpTime, setBulkFollowUpTime] = useState('');
  const [bulkFollowUpNotes, setBulkFollowUpNotes] = useState('');
  const [isBulkScheduling, setIsBulkScheduling] = useState(false);

  const handleBulkScheduleFollowUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkFollowUpDate || !bulkFollowUpTime || bulkFollowUpTargets.length === 0) return;
    const iso = new Date(`${bulkFollowUpDate}T${bulkFollowUpTime}:00`).toISOString();
    setIsBulkScheduling(true);
    setError(null);
    try {
      const res = await runBulkBatch(bulkFollowUpTargets, (lead) =>
        apiClient.post('/follow-ups', {
          leadId: lead.id,
          scheduledTime: iso,
          reminderNotes: bulkFollowUpNotes.trim() || `Bulk scheduled callback for ${lead.customerName}`,
        }),
      );
      if (res.succeeded === 0) {
        setSuccessMsg(null);
        setError(`Failed to schedule follow-ups: ${res.errors[0] || 'Unknown error'}`);
      } else {
        setSuccessMsg(`Scheduled follow-up popup for ${res.succeeded} lead(s)${res.failed ? ` (${res.failed} failed)` : ''}.`);
        if (res.failed > 0 && res.errors[0]) setError(`Partial failure: ${res.errors[0]}`);
      }
      setBulkFollowUpTargets([]);
      setBulkFollowUpNotes('');
      bulkFollowUpClearFn?.();
      fetchLeads();
    } finally {
      setIsBulkScheduling(false);
    }
  };
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const param = searchParams.get('status');
    setStatusTab(param ? normalizeStatusTab(param.toUpperCase()) : 'ALL');
  }, [searchParams]);

  // Modals state
  const [isCreateLeadOpen, setIsCreateLeadOpen] = useState(false);
  const [isCreateOrderOpen, setIsCreateOrderOpen] = useState(false);
  const [selectedLeadForOrder, setSelectedLeadForOrder] = useState<any | null>(null);
  const [isScheduleFollowUpOpen, setIsScheduleFollowUpOpen] = useState(false);
  const [selectedLeadForFollowUp, setSelectedLeadForFollowUp] = useState<any | null>(null);

  const fetchLeads = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [leadsRes, ordersRes] = await Promise.all([
        apiClient.get('/leads?limit=200'),
        apiClient.get('/orders?limit=500').catch(() => ({ data: { data: [] } })),
      ]);
      setLeads(leadsRes.data?.data || []);
      setOrders(ordersRes.data?.data || ordersRes.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  const todayIstKey = getIstDateKey(new Date());

  const todaysLeads = useMemo(() => {
    return leads.filter(
      (l) =>
        getIstDateKey(l.assignedAt) === todayIstKey ||
        getIstDateKey(l.createdAt) === todayIstKey,
    );
  }, [leads, todayIstKey]);

  const todaysSalesOrders = useMemo(() => {
    return orders.filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        o.status !== 'RETURNED' &&
        o.shipment?.status !== 'CANCELLED' &&
        getIstDateKey(o.createdAt) === todayIstKey,
    );
  }, [orders, todayIstKey]);

  const todaysSalesAmount = useMemo(() => {
    return todaysSalesOrders.reduce(
      (sum, o) => sum + Number(o.invoice?.grandTotal || o.totalAmount || 0),
      0,
    );
  }, [todaysSalesOrders]);

  const monthlySalesOrders = useMemo(() => {
    return orders.filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        o.status !== 'RETURNED' &&
        o.shipment?.status !== 'CANCELLED' &&
        getIstMonthKey(o.createdAt) === selectedMonth,
    );
  }, [orders, selectedMonth]);

  const monthlySalesAmount = useMemo(() => {
    return monthlySalesOrders.reduce(
      (sum, o) => sum + Number(o.invoice?.grandTotal || o.totalAmount || 0),
      0,
    );
  }, [monthlySalesOrders]);

  const selectedMonthLabel = useMemo(() => {
    if (!selectedMonth || !/^\d{4}-\d{2}$/.test(selectedMonth)) return 'This Month';
    const [yr, mo] = selectedMonth.split('-').map(Number);
    return new Date(yr, mo - 1, 1).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric',
    });
  }, [selectedMonth]);

  const statusCounts = useMemo(() => {
    return {
      ALL: leads.length,
      TODAYS_LEADS: todaysLeads.length,
      TODAYS_SALES: todaysSalesOrders.length,
      MONTHLY_SALES: monthlySalesOrders.length,
      FRESH: leads.filter((l) => ['NEW', 'ASSIGNED'].includes(l.status)).length,
      FOLLOW_UP_REQUIRED: leads.filter((l) => l.status === 'FOLLOW_UP_REQUIRED').length,
      INTERESTED: leads.filter((l) => l.status === 'INTERESTED').length,
      CONTACTED: leads.filter((l) => l.status === 'CONTACTED').length,
      NOT_INTERESTED: leads.filter((l) => l.status === 'NOT_INTERESTED').length,
      REJECTED_CANCELLED: leads.filter(
        (l) => l.status === 'REJECTED' || getLeadOrderRejectionInfo(l, orders).isRejectedOrCancelled,
      ).length,
      INVALID_NUMBER: leads.filter((l) => l.status === 'INVALID_NUMBER').length,
      CONVERTED_APPROVAL: leads.filter(
        (l) =>
          !getLeadOrderRejectionInfo(l, orders).isRejectedOrCancelled &&
          ['APPROVAL_REQUESTED', 'APPROVED', 'CONVERTED', 'PENDING_REVIEW'].includes(l.status),
      ).length,
    };
  }, [leads, orders, todaysLeads, todaysSalesOrders, monthlySalesOrders]);

  const filteredLeads = useMemo(() => {
    if (statusTab === 'ALL') return leads;
    if (statusTab === 'TODAYS_LEADS') return todaysLeads;
    if (statusTab === 'FRESH') return leads.filter((l) => ['NEW', 'ASSIGNED'].includes(l.status));
    if (statusTab === 'FOLLOW_UP_REQUIRED') return leads.filter((l) => l.status === 'FOLLOW_UP_REQUIRED');
    if (statusTab === 'INTERESTED') return leads.filter((l) => l.status === 'INTERESTED');
    if (statusTab === 'CONTACTED') return leads.filter((l) => l.status === 'CONTACTED');
    if (statusTab === 'NOT_INTERESTED') return leads.filter((l) => l.status === 'NOT_INTERESTED');
    if (statusTab === 'REJECTED_CANCELLED') {
      return leads.filter(
        (l) => l.status === 'REJECTED' || getLeadOrderRejectionInfo(l, orders).isRejectedOrCancelled,
      );
    }
    if (statusTab === 'INVALID_NUMBER') return leads.filter((l) => l.status === 'INVALID_NUMBER');
    if (statusTab === 'CONVERTED_APPROVAL') {
      return leads.filter(
        (l) =>
          !getLeadOrderRejectionInfo(l, orders).isRejectedOrCancelled &&
          ['APPROVAL_REQUESTED', 'APPROVED', 'CONVERTED', 'PENDING_REVIEW'].includes(l.status),
      );
    }
    return leads;
  }, [leads, orders, todaysLeads, statusTab]);

  useEffect(() => {
    fetchLeads();

    const onLeadCreated = () => fetchLeads();
    const onOrderCreated = () => fetchLeads();
    const onFollowUpScheduled = () => fetchLeads();
    const onLiveOrderStatusUpdated = () => fetchLeads();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchLeads();
      }
    };
    window.addEventListener('lead-created', onLeadCreated);
    window.addEventListener('order-created', onOrderCreated);
    window.addEventListener('followup-scheduled', onFollowUpScheduled);
    window.addEventListener('melayurveda:order-status-updated', onLiveOrderStatusUpdated);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('lead-created', onLeadCreated);
      window.removeEventListener('order-created', onOrderCreated);
      window.removeEventListener('followup-scheduled', onFollowUpScheduled);
      window.removeEventListener('melayurveda:order-status-updated', onLiveOrderStatusUpdated);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const handleLeadCreated = (newLead: any) => {
    setSuccessMsg(`New Lead ${newLead.leadCode} registered successfully and assigned to your desk!`);
    fetchLeads();
  };

  const handleOrderCreated = (order: any) => {
    setSuccessMsg(`Prescription Order ${order.orderNumber} successfully booked and forwarded to Confirmation Team queue!`);
    fetchLeads();
  };

  const handleFollowUpScheduled = (followUp: any) => {
    const timeFormatted = new Date(followUp.scheduledTime).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    setSuccessMsg(`Follow-up callback scheduled for ${timeFormatted}. You will receive a reminder notification on that date!`);
    fetchLeads();
  };

  // STRICT INVARIANT: ZERO SOURCE COLUMN IN THIS SALES TABLE (SOURCES VISIBLE ONLY IN SUPER ADMIN)
  const columns: Column<any>[] = [
    {
      key: 'leadCode',
      header: 'Lead Code',
      className: 'whitespace-nowrap w-[115px]',
      render: (item) => (
        <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 whitespace-nowrap inline-block text-xs">
          {item.leadCode}
        </span>
      ),
    },
    {
      key: 'customerName',
      header: 'Customer Name',
      className: 'min-w-[130px]',
      render: (item) => (
        <div>
          <span className="font-semibold text-slate-900 text-xs">{item.customerName}</span>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 font-mono mt-0.5 whitespace-nowrap">
            <span>{item.phoneNumber}</span>
            {item.alternatePhone && (
              <span className="text-slate-400">/ {item.alternatePhone}</span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'productInterest',
      header: 'Clinical Concern / Notes',
      className: 'min-w-[140px]',
      render: (item) => (
        <div>
          <span className="font-medium text-slate-800 text-xs">{item.productInterest || 'Ayurvedic Consultation'}</span>
          {item.notes && (
            <p className="text-[11px] text-slate-500 line-clamp-1 italic mt-0.5">&quot;{item.notes}&quot;</p>
          )}
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Location',
      className: 'whitespace-nowrap w-[120px]',
      render: (item) => (
        <div className="flex items-center gap-1 text-xs text-slate-500 whitespace-nowrap shrink-0">
          <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
          <span>{item.city ? `${item.city}, ${item.state || ''}` : 'Location N/A'}</span>
        </div>
      ),
    },
    {
      key: 'priority',
      header: 'Priority',
      className: 'whitespace-nowrap w-[80px]',
      render: (item) => <Badge variant="priority">{item.priority}</Badge>,
    },
    {
      key: 'status',
      header: 'Status',
      className: 'min-w-[220px] max-w-[280px]',
      render: (item) => {
        const rejInfo = getLeadOrderRejectionInfo(item, orders);
        if (rejInfo.isRejectedOrCancelled) {
          return (
            <div className="space-y-1">
              <Badge variant="danger" className="text-[10px] font-black">
                ✕ {rejInfo.badgeLabel}
              </Badge>
              {rejInfo.reason && (
                <p
                  className="text-[11px] text-red-700 font-medium leading-snug whitespace-normal break-words"
                  title={rejInfo.reason}
                >
                  {rejInfo.reason}
                </p>
              )}
            </div>
          );
        }
        const pendingInfo = getLeadApprovalPendingInfo(item, orders);
        if (pendingInfo) {
          const officerLabel = pendingInfo.officerName
            ? `${pendingInfo.officerName}${pendingInfo.officerCode ? ` (${pendingInfo.officerCode})` : ''}`
            : pendingInfo.officerCode;
          return (
            <div className="rounded-lg border border-amber-300 bg-amber-50/90 p-2 space-y-1 max-w-[270px] whitespace-normal shadow-2xs">
              <div className="flex items-center justify-between gap-1 flex-wrap">
                <Badge variant="warning" className="text-[10px] font-black">
                  ⏳ APPROVAL PENDING
                </Badge>
                {officerLabel && (
                  <span className="text-[9px] font-mono font-bold text-amber-800">
                    {officerLabel}
                  </span>
                )}
              </div>
              <div className="text-[11px] font-bold text-amber-950 leading-snug">
                Reason: {pendingInfo.reasonLabel}
              </div>
              {pendingInfo.remarks && (
                <p className="text-[11px] text-amber-900 italic leading-snug break-words">
                  &quot;{pendingInfo.remarks}&quot;
                </p>
              )}
              {pendingInfo.callbackDisplay && (
                <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-800 pt-0.5 border-t border-amber-200/70">
                  <Clock className="h-3 w-3 text-amber-600 shrink-0" />
                  <span>Callback: {pendingInfo.callbackDisplay}</span>
                </div>
              )}
            </div>
          );
        }
        return <Badge variant="leadStatus">{item.status}</Badge>;
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right whitespace-nowrap w-[215px]',
      render: (item) => {
        const rejInfo = getLeadOrderRejectionInfo(item, orders);
        const isLockedDeal =
          !rejInfo.isRejectedOrCancelled &&
          (item.status === 'APPROVAL_REQUESTED' ||
            item.status === 'APPROVED' ||
            item.status === 'CONVERTED');

        return (
          <div className="flex items-center justify-end gap-1 whitespace-nowrap shrink-0">
            {!isLockedDeal ? (
              <>
                {/* Send for Approval: Opens Order Builder to prescribe formulation deal */}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setSelectedLeadForOrder(item);
                    setIsCreateOrderOpen(true);
                  }}
                  className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-[11px] px-2 py-1 h-7 shadow-sm whitespace-nowrap shrink-0"
                  icon={<ShoppingBag className="h-3 w-3 text-amber-300" />}
                  title="Convinced Customer - Prescribe Formulations & Send for Approval"
                >
                  Approval
                </Button>

                {/* Schedule Follow-up Callback */}
                <Button
                  variant="gold"
                  size="sm"
                  onClick={() => {
                    setSelectedLeadForFollowUp(item);
                    setIsScheduleFollowUpOpen(true);
                  }}
                  className="bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-medium text-[11px] px-2 py-1 h-7 whitespace-nowrap shrink-0"
                  icon={<CalendarClock className="h-3 w-3 text-amber-700" />}
                  title="Customer Needs Time - Schedule Callback Date & Time"
                >
                  Follow Up
                </Button>
              </>
            ) : (() => {
              const pendingInfo = getLeadApprovalPendingInfo(item, orders);
              if (pendingInfo) {
                return (
                  <span
                    className="text-[10px] font-bold uppercase tracking-wider text-amber-900 bg-amber-50 px-2 py-1 rounded border border-amber-300 whitespace-nowrap shrink-0"
                    title={`${pendingInfo.reasonLabel}${pendingInfo.remarks ? ` — "${pendingInfo.remarks}"` : ''}`}
                  >
                    ⏳ Pending Callback
                  </span>
                );
              }
              return (
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2 py-1 rounded border border-emerald-200 whitespace-nowrap shrink-0">
                  {item.status === 'APPROVAL_REQUESTED' ? 'In Approval Queue' : 'Deal Cleared'}
                </span>
              );
            })()}

            <Link href={`/sales/calling?leadId=${item.id}`} className="shrink-0">
              <Button
                variant="outline"
                size="sm"
                icon={<PhoneCall className="h-3 w-3 text-blue-600" />}
                className="text-[11px] px-2 py-1 h-7 whitespace-nowrap shrink-0"
                title="Open Telephonic Calling Console"
              >
                Call
              </Button>
            </Link>
          </div>
        );
      },
    },
  ];

  // Official Melayurveda Sales Excel Export Template (strictly excluding marketing source column for Salespersons)
  const leadsExportColumns: ExcelColumnDef[] = useMemo(
    () => OFFICIAL_SALES_LEADS_EXPORT_COLUMNS.filter((col) => col.header !== 'SOURCE OF LEAD'),
    [],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight">
            My Assigned Product Leads
          </h2>
          <p className="text-xs text-slate-500">
            Customer product inquiries allocated to your sales desk. All marketing source tags are strictly quarantined.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ImportButton
            mode="leads"
            label="Import from Excel"
            onImportSuccess={fetchLeads}
          />
          <ExportButton
            data={filteredLeads}
            columns={leadsExportColumns}
            fileName="Melayurveda_Sales_Leads"
            sheetName="Assigned Leads"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={fetchLeads}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsCreateLeadOpen(true)}
            icon={<UserPlus className="h-3.5 w-3.5" />}
            className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
          >
            + Register New Lead
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="font-bold text-emerald-700">
            ✕
          </button>
        </div>
      )}

      {/* Outcome / Status Section Filter Tabs (with Today's Leads & Today's Sales) */}
      <div className="bg-white rounded-xl border border-slate-200 p-2.5 shadow-2xs flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setStatusTab('ALL')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            statusTab === 'ALL'
              ? 'bg-emerald-800 text-white shadow-2xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <span>All Leads</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/15">
            {statusCounts.ALL}
          </span>
        </button>

        {/* Highlighted Today's Leads Pill */}
        <button
          type="button"
          onClick={() => setStatusTab('TODAYS_LEADS')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border ${
            statusTab === 'TODAYS_LEADS'
              ? 'bg-sky-700 text-white border-sky-700 shadow-2xs'
              : 'bg-sky-50 text-sky-900 border-sky-200 hover:bg-sky-100'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Today&apos;s Leads</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              statusTab === 'TODAYS_LEADS' ? 'bg-white/20 text-white' : 'bg-sky-200/80 text-sky-900'
            }`}
          >
            {statusCounts.TODAYS_LEADS}
          </span>
        </button>

        {/* Highlighted Today's Sales Pill */}
        <button
          type="button"
          onClick={() => setStatusTab('TODAYS_SALES')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border ${
            statusTab === 'TODAYS_SALES'
              ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
              : 'bg-amber-50 text-amber-950 border-amber-200 hover:bg-amber-100'
          }`}
        >
          <TrendingUp className="w-3.5 h-3.5" />
          <span>Today&apos;s Sales</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              statusTab === 'TODAYS_SALES' ? 'bg-white/20 text-white' : 'bg-amber-200/80 text-amber-950'
            }`}
          >
            {statusCounts.TODAYS_SALES}
          </span>
          {todaysSalesAmount > 0 && (
            <span
              className={`font-mono text-[10px] font-extrabold ${
                statusTab === 'TODAYS_SALES' ? 'text-amber-100' : 'text-emerald-800'
              }`}
            >
              • ₹{todaysSalesAmount.toLocaleString('en-IN')}
            </span>
          )}
        </button>

        {/* Highlighted Monthly Sales Pill */}
        <button
          type="button"
          onClick={() => setStatusTab('MONTHLY_SALES')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border ${
            statusTab === 'MONTHLY_SALES'
              ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
              : 'bg-emerald-50 text-emerald-950 border-emerald-200 hover:bg-emerald-100'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>Monthly Sales</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              statusTab === 'MONTHLY_SALES' ? 'bg-white/20 text-white' : 'bg-emerald-200/80 text-emerald-950'
            }`}
          >
            {statusCounts.MONTHLY_SALES}
          </span>
          {monthlySalesAmount > 0 && (
            <span
              className={`font-mono text-[10px] font-extrabold ${
                statusTab === 'MONTHLY_SALES' ? 'text-emerald-100' : 'text-emerald-800'
              }`}
            >
              • ₹{monthlySalesAmount.toLocaleString('en-IN')}
            </span>
          )}
        </button>

        {[
          { id: 'FRESH', label: 'Fresh / Assigned', count: statusCounts.FRESH },
          { id: 'FOLLOW_UP_REQUIRED', label: 'Follow-Up Required', count: statusCounts.FOLLOW_UP_REQUIRED },
          { id: 'INTERESTED', label: 'Interested', count: statusCounts.INTERESTED },
          { id: 'CONTACTED', label: 'No Answer / Contacted', count: statusCounts.CONTACTED },
          { id: 'NOT_INTERESTED', label: 'Not Interested', count: statusCounts.NOT_INTERESTED },
          { id: 'REJECTED_CANCELLED', label: 'Rejected / Cancelled', count: statusCounts.REJECTED_CANCELLED, danger: true },
          { id: 'INVALID_NUMBER', label: 'Invalid Number', count: statusCounts.INVALID_NUMBER },
          { id: 'CONVERTED_APPROVAL', label: 'In Confirmation / Converted', count: statusCounts.CONVERTED_APPROVAL },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusTab(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              statusTab === tab.id
                ? tab.danger
                  ? 'bg-red-700 text-white shadow-2xs'
                  : 'bg-emerald-800 text-white shadow-2xs'
                : tab.danger
                ? 'bg-red-50 text-red-800 border border-red-200 hover:bg-red-100'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <span>{tab.label}</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/15">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Conditional View: Today's Sales Orders Table OR Leads Table */}
      {statusTab === 'TODAYS_SALES' ? (
        <div className="space-y-3">
          {/* Today's Sales Summary Strip */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-amber-600 text-white">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-black text-amber-950 uppercase tracking-wider">
                  Today&apos;s Sales Summary (IST)
                </div>
                <div className="text-xs text-amber-900">
                  <strong>{todaysSalesOrders.length}</strong> order(s) booked today • Total Sales Value:{' '}
                  <strong className="text-emerald-800 font-mono text-sm">
                    ₹{todaysSalesAmount.toLocaleString('en-IN')}
                  </strong>
                </div>
              </div>
            </div>
            <Link href="/sales/orders">
              <Button variant="outline" size="sm" icon={<Package className="w-3.5 h-3.5" />}>
                Open All My Booked Orders
              </Button>
            </Link>
          </div>

          <DataTable
            columns={[
              {
                key: 'orderNumber',
                header: 'Order # & Time',
                render: (o: any) => (
                  <div>
                    <span className="font-mono font-bold text-slate-900 text-xs block">
                      {o.orderNumber}
                    </span>
                    <span className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                      <Clock className="w-3 h-3" />
                      {o.createdAt
                        ? new Date(o.createdAt).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : 'Today'}
                    </span>
                  </div>
                ),
              },
              {
                key: 'customer',
                header: 'Customer Details',
                render: (o: any) => (
                  <div>
                    <span className="font-semibold text-slate-900 text-xs block">
                      {o.customer?.fullName || 'Customer'}
                    </span>
                    <span className="font-mono text-xs text-slate-500">
                      {o.customer?.phoneNumber || 'N/A'}
                    </span>
                    {o.customer?.city && (
                      <span className="text-[11px] text-slate-400 block">
                        {[o.customer.city, o.customer.state].filter(Boolean).join(', ')}
                      </span>
                    )}
                  </div>
                ),
              },
              {
                key: 'items',
                header: 'Products',
                render: (o: any) => (
                  <div className="text-xs text-slate-700 max-w-[220px]">
                    {Array.isArray(o.items) && o.items.length > 0
                      ? o.items.map((it: any) => `${it.product?.name || 'Item'} ×${it.quantity}`).join(', ')
                      : 'Ayurvedic Formulation'}
                  </div>
                ),
              },
              {
                key: 'amount',
                header: 'Sale Amount',
                render: (o: any) => {
                  const amt = Number(o.invoice?.grandTotal || o.totalAmount || 0);
                  const isCod = o.paymentMode === 'CASH_ON_DELIVERY';
                  const isManual = isNonDelhiveryPaymentMode(o.paymentMode);
                  return (
                    <div>
                      <span className="font-bold text-emerald-800 text-sm font-mono block">
                        ₹{amt.toLocaleString('en-IN')}
                      </span>
                      <Badge variant={isCod ? 'warning' : isManual ? 'info' : 'success'} className="text-[10px]">
                        {getPaymentModeShortLabel(o.paymentMode)}
                      </Badge>
                    </div>
                  );
                },
              },
              {
                key: 'status',
                header: 'Order Status',
                render: (o: any) => {
                  const pendingInfo = extractApprovalPendingFromOrder(o);
                  if (pendingInfo) {
                    return (
                      <div className="rounded-lg border border-amber-300 bg-amber-50/90 p-2 space-y-1 max-w-[260px] whitespace-normal shadow-2xs">
                        <Badge variant="warning" className="text-[10px] font-black">
                          ⏳ APPROVAL PENDING
                        </Badge>
                        <div className="text-[11px] font-bold text-amber-950 leading-snug">
                          Reason: {pendingInfo.reasonLabel}
                        </div>
                        {pendingInfo.remarks && (
                          <p className="text-[11px] text-amber-900 italic leading-snug break-words">
                            &quot;{pendingInfo.remarks}&quot;
                          </p>
                        )}
                        {pendingInfo.callbackDisplay && (
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-800 pt-0.5 border-t border-amber-200/70">
                            <Clock className="h-3 w-3 text-amber-600 shrink-0" />
                            <span>Callback: {pendingInfo.callbackDisplay}</span>
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <Badge
                      variant={
                        ['CONFIRMED', 'DELIVERED', 'SHIPPED'].includes(o.status)
                          ? 'success'
                          : o.status === 'DRAFT'
                          ? 'info'
                          : 'role'
                      }
                    >
                      {o.status === 'DRAFT' ? 'IN APPROVAL QUEUE' : o.status}
                    </Badge>
                  );
                },
              },
            ]}
            data={todaysSalesOrders}
            isLoading={isLoading}
            selectable
            bulkItemLabel="order"
            exportConfig={{
              fileName: 'Melayurveda_Todays_Sales',
              sheetName: 'Todays Sales',
              columns: [
                { header: 'Order Number', accessor: 'orderNumber' },
                { header: 'Customer Name', accessor: (o: any) => o.customer?.fullName || '' },
                { header: 'Phone', accessor: (o: any) => o.customer?.phoneNumber || '' },
                { header: 'City', accessor: (o: any) => o.customer?.city || '' },
                { header: 'Amount (₹)', accessor: (o: any) => Number(o.totalAmount || 0) },
                { header: 'Payment Mode', accessor: (o: any) => o.paymentMode || '' },
                { header: 'Status', accessor: 'status' },
              ],
            }}
            emptyMessage="No sales orders booked today yet."
          />
        </div>
      ) : statusTab === 'MONTHLY_SALES' ? (
        <div className="space-y-3">
          {/* Monthly Sales Summary Strip + Month Selector */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-800 text-white">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-black text-emerald-950 uppercase tracking-wider">
                  Monthly Sales Summary — {selectedMonthLabel} (IST)
                </div>
                <div className="text-xs text-emerald-900">
                  <strong>{monthlySalesOrders.length}</strong> active order(s) booked • Total Monthly Sales:{' '}
                  <strong className="text-emerald-800 font-mono text-sm">
                    ₹{monthlySalesAmount.toLocaleString('en-IN')}
                  </strong>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-white px-3 py-1.5 rounded-xl border border-emerald-300 shadow-2xs">
                <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="text-[11px] font-bold text-slate-700">Month:</span>
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value || getIstMonthKey(new Date()))}
                  className="text-xs font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                />
              </div>
              <Link href="/sales/orders">
                <Button variant="outline" size="sm" icon={<Package className="w-3.5 h-3.5" />}>
                  Open All My Booked Orders
                </Button>
              </Link>
            </div>
          </div>

          <DataTable
            columns={[
              {
                key: 'orderNumber',
                header: 'Order # & Date',
                render: (o: any) => (
                  <div>
                    <span className="font-mono font-bold text-slate-900 text-xs block">
                      {o.orderNumber}
                    </span>
                    <span className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                      <Clock className="w-3 h-3" />
                      {o.createdAt
                        ? new Date(o.createdAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : 'This Month'}
                    </span>
                  </div>
                ),
              },
              {
                key: 'customer',
                header: 'Customer Details',
                render: (o: any) => (
                  <div>
                    <span className="font-semibold text-slate-900 text-xs block">
                      {o.customer?.fullName || 'Customer'}
                    </span>
                    <span className="font-mono text-xs text-slate-500">
                      {o.customer?.phoneNumber || 'N/A'}
                    </span>
                    {o.customer?.city && (
                      <span className="text-[11px] text-slate-400 block">
                        {[o.customer.city, o.customer.state].filter(Boolean).join(', ')}
                      </span>
                    )}
                  </div>
                ),
              },
              {
                key: 'items',
                header: 'Products',
                render: (o: any) => (
                  <div className="text-xs text-slate-700 max-w-[220px]">
                    {Array.isArray(o.items) && o.items.length > 0
                      ? o.items.map((it: any) => `${it.product?.name || 'Item'} ×${it.quantity}`).join(', ')
                      : 'Ayurvedic Formulation'}
                  </div>
                ),
              },
              {
                key: 'amount',
                header: 'Sale Amount',
                render: (o: any) => {
                  const amt = Number(o.invoice?.grandTotal || o.totalAmount || 0);
                  const isCod = o.paymentMode === 'CASH_ON_DELIVERY';
                  const isManual = isNonDelhiveryPaymentMode(o.paymentMode);
                  return (
                    <div>
                      <span className="font-bold text-emerald-800 text-sm font-mono block">
                        ₹{amt.toLocaleString('en-IN')}
                      </span>
                      <Badge variant={isCod ? 'warning' : isManual ? 'info' : 'success'} className="text-[10px]">
                        {getPaymentModeShortLabel(o.paymentMode)}
                      </Badge>
                    </div>
                  );
                },
              },
              {
                key: 'status',
                header: 'Order Status',
                render: (o: any) => {
                  const pendingInfo = extractApprovalPendingFromOrder(o);
                  if (pendingInfo) {
                    return (
                      <div className="rounded-lg border border-amber-300 bg-amber-50/90 p-2 space-y-1 max-w-[260px] whitespace-normal shadow-2xs">
                        <Badge variant="warning" className="text-[10px] font-black">
                          ⏳ APPROVAL PENDING
                        </Badge>
                        <div className="text-[11px] font-bold text-amber-950 leading-snug">
                          Reason: {pendingInfo.reasonLabel}
                        </div>
                        {pendingInfo.remarks && (
                          <p className="text-[11px] text-amber-900 italic leading-snug break-words">
                            &quot;{pendingInfo.remarks}&quot;
                          </p>
                        )}
                        {pendingInfo.callbackDisplay && (
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-800 pt-0.5 border-t border-amber-200/70">
                            <Clock className="h-3 w-3 text-amber-600 shrink-0" />
                            <span>Callback: {pendingInfo.callbackDisplay}</span>
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <Badge
                      variant={
                        ['CONFIRMED', 'DELIVERED', 'SHIPPED'].includes(o.status)
                          ? 'success'
                          : o.status === 'DRAFT'
                          ? 'info'
                          : 'role'
                      }
                    >
                      {o.status === 'DRAFT' ? 'IN APPROVAL QUEUE' : o.status}
                    </Badge>
                  );
                },
              },
            ]}
            data={monthlySalesOrders}
            isLoading={isLoading}
            selectable
            bulkItemLabel="order"
            exportConfig={{
              fileName: `Melayurveda_Monthly_Sales_${selectedMonth}`,
              sheetName: 'Monthly Sales',
              columns: [
                { header: 'Order Number', accessor: 'orderNumber' },
                {
                  header: 'Order Date',
                  accessor: (o: any) =>
                    o.createdAt ? new Date(o.createdAt).toLocaleString('en-IN') : '',
                },
                { header: 'Customer Name', accessor: (o: any) => o.customer?.fullName || '' },
                { header: 'Phone', accessor: (o: any) => o.customer?.phoneNumber || '' },
                { header: 'City', accessor: (o: any) => o.customer?.city || '' },
                { header: 'Amount (₹)', accessor: (o: any) => Number(o.invoice?.grandTotal || o.totalAmount || 0) },
                { header: 'Payment Mode', accessor: (o: any) => o.paymentMode || '' },
                { header: 'Status', accessor: 'status' },
              ],
            }}
            emptyMessage={`No sales orders booked in ${selectedMonthLabel} yet.`}
          />
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={filteredLeads}
          searchKeys={['customerName', 'phoneNumber', 'alternatePhone', 'leadCode', 'city']}
          searchPlaceholder="Search assigned customer leads by name, phone, code or city..."
          isLoading={isLoading}
          selectable
          bulkItemLabel="lead"
          emptyMessage={
            statusTab === 'TODAYS_LEADS'
              ? 'No new leads assigned or registered today yet.'
              : 'No assigned leads found in this status section.'
          }
          exportConfig={{
            fileName:
              statusTab === 'TODAYS_LEADS'
                ? 'Melayurveda_Todays_Leads'
                : 'Melayurveda_Sales_Leads',
            sheetName: statusTab === 'TODAYS_LEADS' ? 'Todays Leads' : 'Assigned Leads',
            columns: leadsExportColumns,
          }}
          bulkActions={(selected, clear) => (
            <button
              type="button"
              disabled={isBulkScheduling}
              onClick={() => {
                const d = new Date(Date.now() + 30 * 60 * 1000);
                setBulkFollowUpDate(d.toISOString().split('T')[0]);
                setBulkFollowUpTime(
                  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
                );
                setBulkFollowUpTargets(selected);
                setBulkFollowUpClearFn(() => clear);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-emerald-950 text-xs font-bold transition disabled:opacity-50 cursor-pointer"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Schedule Follow-Up</span>
            </button>
          )}
        />
      )}

      {/* Bulk Schedule Follow-Up Modal */}
      <Modal
        isOpen={bulkFollowUpTargets.length > 0}
        onClose={() => setBulkFollowUpTargets([])}
        title={`Bulk Schedule Follow-Up (${bulkFollowUpTargets.length} Leads)`}
        description="Set a callback date & exact time for all selected leads so live reminder popups trigger automatically."
        maxWidth="md"
      >
        <form onSubmit={handleBulkScheduleFollowUpSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Follow-Up Date *</label>
              <input
                type="date"
                required
                value={bulkFollowUpDate}
                onChange={(e) => setBulkFollowUpDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-900"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Exact Time *</label>
              <input
                type="time"
                required
                value={bulkFollowUpTime}
                onChange={(e) => setBulkFollowUpTime(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-900"
              />
            </div>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Reminder Notes</label>
            <input
              type="text"
              value={bulkFollowUpNotes}
              onChange={(e) => setBulkFollowUpNotes(e.target.value)}
              placeholder="e.g. Call back regarding Ayurvedic product kit..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setBulkFollowUpTargets([])}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isBulkScheduling}>
              Schedule for {bulkFollowUpTargets.length} Lead(s)
            </Button>
          </div>
        </form>
      </Modal>

      {/* 6-Field Lead Ingestion Modal */}
      <CreateLeadModal
        isOpen={isCreateLeadOpen}
        onClose={() => setIsCreateLeadOpen(false)}
        onLeadCreated={handleLeadCreated}
      />

      {/* Disease-First Order Creation Modal with Editable Pricing */}
      <CreateOrderModal
        isOpen={isCreateOrderOpen}
        onClose={() => {
          setIsCreateOrderOpen(false);
          setSelectedLeadForOrder(null);
        }}
        lead={selectedLeadForOrder}
        onOrderCreated={handleOrderCreated}
      />

      {/* Manual Callback / Follow-Up Scheduler Modal */}
      <ScheduleFollowUpModal
        isOpen={isScheduleFollowUpOpen}
        onClose={() => {
          setIsScheduleFollowUpOpen(false);
          setSelectedLeadForFollowUp(null);
        }}
        lead={selectedLeadForFollowUp}
        onScheduled={handleFollowUpScheduled}
      />
    </div>
  );
}

export default function MyAssignedLeadsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400">Loading assigned leads...</div>}>
      <MyAssignedLeadsContent />
    </Suspense>
  );
}
