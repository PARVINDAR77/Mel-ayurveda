'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../../../components/ui/card';
import {
  PhoneCall,
  PhoneForwarded,
  Clock,
  History,
  CheckCircle2,
  AlertCircle,
  Calendar,
  MapPin,
  ShoppingBag,
  UserPlus,
  AlertTriangle,
  RotateCcw,
  BellRing,
  Search,
  Edit3,
  ExternalLink,
} from 'lucide-react';
import { CreateLeadModal } from '../../../components/sales/create-lead-modal';
import { CreateOrderModal } from '../../../components/sales/create-order-modal';
import { EditOrderModal } from '../../../components/orders/edit-order-modal';
import {
  extractApprovalPendingFromLead,
  extractApprovalPendingFromOrder,
} from '../../../lib/approval-pending';

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toLocalDateStr(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toLocalTimeStr(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

type QueueTab = 'ACTIVE' | 'FOLLOW_UP' | 'INTERESTED' | 'NOT_INTERESTED' | 'INVALID' | 'ALL';

function CallingWorkspaceContent() {
  const searchParams = useSearchParams();
  const initialLeadId = searchParams.get('leadId');

  const [leads, setLeads] = useState<any[]>([]);
  const [selectedLead, setSelectedLead] = useState<any | null>(null);
  const [queueTab, setQueueTab] = useState<QueueTab>('ACTIVE');
  const [queueSearch, setQueueSearch] = useState('');
  const [callHistory, setCallHistory] = useState<any[]>([]);
  const [isLoadingLeads, setIsLoadingLeads] = useState(true);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isSubmittingCall, setIsSubmittingCall] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showFollowUpLink, setShowFollowUpLink] = useState(false);

  // Lead & Order Modals
  const [isCreateLeadOpen, setIsCreateLeadOpen] = useState(false);
  const [isCreateOrderOpen, setIsCreateOrderOpen] = useState(false);
  const [linkedOrder, setLinkedOrder] = useState<any | null>(null);
  const [isFixOrderModalOpen, setIsFixOrderModalOpen] = useState(false);

  // Call form state (Call Duration removed; DEAL_CONFIRMED & REJECTED removed)
  const [outcome, setOutcome] = useState('INTERESTED');
  const [notes, setNotes] = useState('');
  const [scheduleFollowUp, setScheduleFollowUp] = useState(false);
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpTime, setFollowUpTime] = useState('');
  const [followUpNotes, setFollowUpNotes] = useState('');

  const initializeDefaultFollowUp = () => {
    const dt = new Date(Date.now() + 30 * 60 * 1000);
    setFollowUpDate(toLocalDateStr(dt));
    setFollowUpTime(toLocalTimeStr(dt));
  };

  useEffect(() => {
    initializeDefaultFollowUp();
  }, []);

  // Fetch all assigned leads
  const fetchLeads = async (preserveLeadId?: string | null) => {
    try {
      setIsLoadingLeads(true);
      const res = await apiClient.get('/leads?limit=200');
      const data = res.data?.data || [];
      setLeads(data);

      const targetId = preserveLeadId || initialLeadId;
      if (targetId) {
        const found = data.find((l: any) => l.id === targetId);
        if (found) {
          setSelectedLead(found);
          // Switch tab automatically if targeted lead is in another bucket
          if (initialLeadId && found.status === 'FOLLOW_UP_REQUIRED') setQueueTab('FOLLOW_UP');
          else if (initialLeadId && ['NOT_INTERESTED'].includes(found.status)) setQueueTab('NOT_INTERESTED');
          else if (initialLeadId && ['INVALID_NUMBER'].includes(found.status)) setQueueTab('INVALID');
          else if (initialLeadId && ['APPROVAL_REQUESTED', 'APPROVED', 'CONVERTED'].includes(found.status)) setQueueTab('ALL');
          return;
        }
      }

      if (data.length > 0) {
        const firstActive = data.find((l: any) =>
          ['NEW', 'ASSIGNED', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP_REQUIRED'].includes(l.status),
        );
        setSelectedLead(firstActive || data[0]);
      } else {
        setSelectedLead(null);
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingLeads(false);
    }
  };

  useEffect(() => {
    fetchLeads();

    const onLeadCreated = () => fetchLeads();
    const onOrderCreated = () => fetchLeads();
    window.addEventListener('lead-created', onLeadCreated);
    window.addEventListener('order-created', onOrderCreated);
    return () => {
      window.removeEventListener('lead-created', onLeadCreated);
      window.removeEventListener('order-created', onOrderCreated);
    };
  }, [initialLeadId]);

  // Fetch call history and linked order when selected lead changes
  useEffect(() => {
    if (!selectedLead) return;

    const fetchHistory = async () => {
      try {
        setIsLoadingHistory(true);
        const [historyRes, orderRes] = await Promise.allSettled([
          apiClient.get(`/calling/logs/lead/${selectedLead.id}`),
          apiClient.get(`/orders/by-lead/${selectedLead.id}`),
        ]);
        if (historyRes.status === 'fulfilled') {
          setCallHistory(historyRes.value.data || []);
        } else {
          setCallHistory([]);
        }
        if (orderRes.status === 'fulfilled' && orderRes.value.data) {
          setLinkedOrder(orderRes.value.data);
        } else {
          setLinkedOrder(null);
        }
      } catch {
        setCallHistory([]);
        setLinkedOrder(null);
      } finally {
        setIsLoadingHistory(false);
      }
    };

    fetchHistory();
  }, [selectedLead]);

  const queueCounts = useMemo(() => {
    return {
      ACTIVE: leads.filter((l) => ['NEW', 'ASSIGNED', 'CONTACTED', 'INTERESTED'].includes(l.status)).length,
      FOLLOW_UP: leads.filter((l) => l.status === 'FOLLOW_UP_REQUIRED').length,
      INTERESTED: leads.filter((l) => l.status === 'INTERESTED').length,
      NOT_INTERESTED: leads.filter((l) => ['NOT_INTERESTED', 'REJECTED'].includes(l.status)).length,
      INVALID: leads.filter((l) => l.status === 'INVALID_NUMBER').length,
      ALL: leads.length,
    };
  }, [leads]);

  const filteredQueueLeads = useMemo(() => {
    return leads.filter((l) => {
      if (queueTab === 'ACTIVE' && !['NEW', 'ASSIGNED', 'CONTACTED', 'INTERESTED'].includes(l.status)) {
        return false;
      }
      if (queueTab === 'FOLLOW_UP' && l.status !== 'FOLLOW_UP_REQUIRED') return false;
      if (queueTab === 'INTERESTED' && l.status !== 'INTERESTED') return false;
      if (queueTab === 'NOT_INTERESTED' && !['NOT_INTERESTED', 'REJECTED'].includes(l.status)) return false;
      if (queueTab === 'INVALID' && l.status !== 'INVALID_NUMBER') return false;

      if (queueSearch.trim()) {
        const q = queueSearch.toLowerCase();
        return (
          (l.customerName || '').toLowerCase().includes(q) ||
          (l.phoneNumber || '').toLowerCase().includes(q) ||
          (l.leadCode || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [leads, queueTab, queueSearch]);

  const applyPresetMinutes = (mins: number) => {
    const dt = new Date(Date.now() + mins * 60 * 1000);
    setScheduleFollowUp(true);
    setFollowUpDate(toLocalDateStr(dt));
    setFollowUpTime(toLocalTimeStr(dt));
  };

  const applyPresetClock = (daysOffset: number, hours: number, minutes: number) => {
    const dt = new Date();
    dt.setDate(dt.getDate() + daysOffset);
    dt.setHours(hours, minutes, 0, 0);
    setScheduleFollowUp(true);
    setFollowUpDate(toLocalDateStr(dt));
    setFollowUpTime(toLocalTimeStr(dt));
  };

  const computedFollowUpDateObj =
    scheduleFollowUp && followUpDate && followUpTime
      ? new Date(`${followUpDate}T${followUpTime}:00`)
      : null;

  const requiresCallback = ['FOLLOW_UP_REQUIRED', 'BUSY_CALL_LATER'].includes(outcome);

  const handleLogCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead) return;
    setError(null);
    setShowFollowUpLink(false);

    const shouldSchedule = scheduleFollowUp || requiresCallback;
    let scheduledIso: string | undefined;

    if (shouldSchedule) {
      if (!followUpDate || !followUpTime) {
        setError('Please select both Follow-Up Date and Exact Time so the live reminder popup can fire.');
        return;
      }
      const parsed = new Date(`${followUpDate}T${followUpTime}:00`);
      if (Number.isNaN(parsed.getTime())) {
        setError('Invalid follow-up date or time selected.');
        return;
      }
      scheduledIso = parsed.toISOString();
    }

    try {
      setIsSubmittingCall(true);

      // Single atomic API call — NEVER sends submitForApproval, NEVER creates duplicate follow-ups
      await apiClient.post('/calling/logs', {
        leadId: selectedLead.id,
        callOutcome: outcome,
        notes: notes.trim(),
        scheduledFollowUpTime: scheduledIso,
        followUpNotes: scheduledIso ? followUpNotes.trim() || notes.trim() : undefined,
      });

      const formattedTime = scheduledIso
        ? new Date(scheduledIso).toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          })
        : '';

      if (scheduledIso) {
        setSuccessMsg(
          `Call logged! ${selectedLead.customerName} moved to Follow-Up Agenda for ${formattedTime}. A live notification popup with sound alert will appear automatically at that exact time!`,
        );
        setShowFollowUpLink(true);
      } else if (outcome === 'INTERESTED') {
        setSuccessMsg(
          `Call logged! ${selectedLead.customerName} marked INTERESTED. Click "Create Order for Approval" whenever you are ready to book their order.`,
        );
      } else if (outcome === 'NOT_INTERESTED') {
        setSuccessMsg(`Call logged! ${selectedLead.customerName} moved to the Not Interested section.`);
      } else if (outcome === 'INVALID_NUMBER') {
        setSuccessMsg(`Call logged! ${selectedLead.customerName} moved to the Invalid Number section.`);
      } else {
        setSuccessMsg(`Call logged with outcome: ${outcome.replace(/_/g, ' ')}.`);
      }

      setNotes('');
      setFollowUpNotes('');
      setScheduleFollowUp(false);
      initializeDefaultFollowUp();

      // Refresh call history and lead list (preserving current lead selection so user sees updated badge/history)
      const histRes = await apiClient.get(`/calling/logs/lead/${selectedLead.id}`);
      setCallHistory(histRes.data || []);
      await fetchLeads(selectedLead.id);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmittingCall(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight">
            Product Sales &amp; Calling Workspace
          </h2>
          <p className="text-xs text-slate-500">
            Dialing queue, outcome-based lead routing, consultation notes, and exact-time live follow-up reminder alerts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsCreateLeadOpen(true)}
            icon={<UserPlus className="h-3.5 w-3.5" />}
            className="text-xs font-semibold"
          >
            + Register Lead
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 font-semibold">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 font-semibold">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {showFollowUpLink && (
              <Link
                href="/sales/follow-ups"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white hover:bg-emerald-800 text-[11px] font-bold"
              >
                <span>Open Follow-up Agenda</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            )}
            <button onClick={() => setSuccessMsg(null)} className="font-bold text-emerald-700 px-1 cursor-pointer">
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Main Grid: Left side lead selector with section tabs; Right side call form & history */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (4 cols): Lead Selector */}
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <CardHeader className="pb-2 space-y-2.5">
              <div>
                <CardTitle className="text-sm">Assigned Calling Queue</CardTitle>
                <CardDescription>Leads route automatically into sections by outcome</CardDescription>
              </div>

              {/* Outcome Section Filter Pills */}
              <div className="flex flex-wrap gap-1">
                {[
                  { id: 'ACTIVE', label: 'Active', count: queueCounts.ACTIVE },
                  { id: 'FOLLOW_UP', label: 'Follow-Up', count: queueCounts.FOLLOW_UP },
                  { id: 'INTERESTED', label: 'Interested', count: queueCounts.INTERESTED },
                  { id: 'NOT_INTERESTED', label: 'Not Int.', count: queueCounts.NOT_INTERESTED },
                  { id: 'INVALID', label: 'Invalid', count: queueCounts.INVALID },
                  { id: 'ALL', label: 'All', count: queueCounts.ALL },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setQueueTab(t.id as QueueTab)}
                    className={`px-2 py-1 rounded-md text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                      queueTab === t.id
                        ? 'bg-emerald-800 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <span>{t.label}</span>
                    <span className="px-1 rounded-full bg-black/15 text-[9px]">{t.count}</span>
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="Search lead name, phone, code..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                />
              </div>
            </CardHeader>

            <CardContent className="p-2 space-y-1 max-h-[520px] overflow-y-auto">
              {isLoadingLeads ? (
                <div className="py-8 text-center text-xs text-slate-400">Loading queue...</div>
              ) : filteredQueueLeads.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No leads in this section.
                </div>
              ) : (
                filteredQueueLeads.map((l) => (
                  <div
                    key={l.id}
                    onClick={() => setSelectedLead(l)}
                    className={`p-3 rounded-lg border transition cursor-pointer ${
                      selectedLead?.id === l.id
                        ? 'border-forest-700 bg-forest-50/60 shadow-sm'
                        : 'border-slate-100 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-slate-900">{l.leadCode}</span>
                      <div className="flex items-center gap-1">
                        {(l.notes?.includes('[MANAGEMENT DIRECTIVE') ||
                          l.customerRequirements?.includes('[MANAGEMENT DIRECTIVE')) && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-amber-500 text-white animate-pulse shadow-xs">
                            ⚡ Recovery
                          </span>
                        )}
                        <Badge variant="priority" className="text-[9px] px-1.5 py-0">
                          {l.priority}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-1 font-semibold text-xs text-slate-900 truncate">
                      {l.customerName}
                    </p>
                    <div className="flex items-center justify-between mt-1 text-[11px] text-slate-500">
                      <span className="font-mono">{l.phoneNumber}</span>
                      {extractApprovalPendingFromLead(l) ? (
                        <Badge variant="warning" className="text-[9px] px-1.5 py-0 font-black">
                          ⏳ PENDING
                        </Badge>
                      ) : (
                        <Badge variant="leadStatus" className="text-[9px] px-1 py-0">
                          {l.status}
                        </Badge>
                      )}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column (8 cols): Consultation Workspace */}
        <div className="lg:col-span-8 space-y-4">
          {selectedLead ? (
            <>
              {/* Management Directive Banner */}
              {(selectedLead.notes?.includes('[MANAGEMENT DIRECTIVE') ||
                selectedLead.customerRequirements?.includes('[MANAGEMENT DIRECTIVE')) && (
                <div className="rounded-xl border-2 border-amber-400 bg-amber-50/90 p-4 shadow-md">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-amber-500 text-white rounded-lg shadow-xs shrink-0 mt-0.5">
                      <AlertTriangle className="h-5 w-5 animate-pulse" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-amber-600 text-white shadow-xs">
                          ⚡ Priority Action Required
                        </span>
                        <span className="text-xs font-bold text-amber-950">
                          Recovery Directive for Customer Lead
                        </span>
                      </div>
                      <div className="mt-2 text-xs font-semibold text-amber-950 whitespace-pre-line leading-relaxed bg-white p-3 rounded-lg border border-amber-200 shadow-xs">
                        {(selectedLead.customerRequirements?.includes('[MANAGEMENT DIRECTIVE')
                          ? selectedLead.customerRequirements
                          : selectedLead.notes
                        )?.split('\n\n')[0]}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Confirmation Team Approval Pending Reason Banner */}
              {(() => {
                const pendingMeta =
                  extractApprovalPendingFromLead(selectedLead) ||
                  extractApprovalPendingFromOrder(linkedOrder);
                if (!pendingMeta) return null;
                return (
                  <div className="rounded-xl border-2 border-amber-300 bg-amber-50/90 p-4 shadow-sm">
                    <div className="flex items-start gap-3">
                      <div className="p-2 bg-amber-600 text-white rounded-lg shadow-xs shrink-0 mt-0.5">
                        <Clock className="h-5 w-5" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-amber-600 text-white">
                            ⏳ Approval Pending
                          </span>
                          {linkedOrder?.orderNumber && (
                            <span className="font-mono text-xs font-bold text-slate-900">
                              Order {linkedOrder.orderNumber}
                            </span>
                          )}
                          {(pendingMeta.officerName || pendingMeta.officerCode) && (
                            <span className="text-[11px] font-semibold text-amber-900">
                              • Marked by{' '}
                              {pendingMeta.officerName
                                ? `${pendingMeta.officerName}${pendingMeta.officerCode ? ` (${pendingMeta.officerCode})` : ''}`
                                : pendingMeta.officerCode}
                            </span>
                          )}
                        </div>
                        <div className="bg-white rounded-lg border border-amber-200 p-3 space-y-1">
                          <div className="text-xs font-extrabold text-amber-950">
                            Reason: {pendingMeta.reasonLabel}
                          </div>
                          {pendingMeta.remarks && (
                            <p className="text-xs text-slate-800 italic">
                              Officer Remark: &quot;{pendingMeta.remarks}&quot;
                            </p>
                          )}
                          {pendingMeta.callbackDisplay && (
                            <div className="text-[11px] font-bold text-amber-800 pt-1 border-t border-amber-100">
                              Verification Callback Scheduled: {pendingMeta.callbackDisplay}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Confirmation Team Rectification Directive Banner */}
              {linkedOrder &&
                linkedOrder.notes &&
                (linkedOrder.notes.includes('RECTIFICATION') ||
                  linkedOrder.notes.includes('AMENDMENT') ||
                  linkedOrder.notes.includes('REJECTED')) && (
                  <div className="rounded-xl border-2 border-rose-300 bg-rose-50/90 p-4 shadow-sm">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="p-2 bg-rose-600 text-white rounded-lg shadow-xs shrink-0 mt-0.5">
                          <RotateCcw className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-rose-600 text-white">
                              ⚠️ Confirmation Team Directive
                            </span>
                            <span className="font-mono text-xs font-bold text-slate-900">
                              Order {linkedOrder.orderNumber}
                            </span>
                          </div>
                          <p className="mt-1.5 font-mono text-xs text-rose-950 font-semibold whitespace-pre-line bg-white p-2.5 rounded border border-rose-200">
                            {linkedOrder.notes.split('\n').pop()}
                          </p>
                        </div>
                      </div>

                      {linkedOrder.status === 'DRAFT' && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => setIsFixOrderModalOpen(true)}
                          className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 shadow-sm"
                          icon={<Edit3 className="h-3.5 w-3.5" />}
                        >
                          Fix &amp; Re-submit Order
                        </Button>
                      )}
                    </div>
                  </div>
                )}

              {/* Customer Banner */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-forest-800 bg-forest-50 px-2 py-0.5 rounded border border-forest-200">
                        {selectedLead.leadCode}
                      </span>
                      <Badge variant="priority">{selectedLead.priority}</Badge>
                      <Badge variant="leadStatus">{selectedLead.status}</Badge>
                    </div>
                    <h3 className="mt-2 text-xl font-bold text-slate-900">
                      {selectedLead.customerName}
                    </h3>
                    <div className="flex flex-wrap items-center gap-4 mt-1.5 text-xs text-slate-600">
                      <span className="font-mono font-semibold text-slate-900">
                        📞 {selectedLead.phoneNumber}
                      </span>
                      {selectedLead.city && (
                        <span className="flex items-center gap-1">
                          <MapPin className="h-3 w-3 text-slate-400" />
                          {selectedLead.city}, {selectedLead.state || ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedLead.status !== 'APPROVAL_REQUESTED' &&
                    selectedLead.status !== 'APPROVED' &&
                    selectedLead.status !== 'CONVERTED' ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => setIsCreateOrderOpen(true)}
                        className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold shadow-sm"
                        icon={<ShoppingBag className="h-3.5 w-3.5 text-amber-300" />}
                      >
                        Create Order for Approval
                      </Button>
                    ) : (
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded border border-emerald-200">
                        {selectedLead.status === 'APPROVAL_REQUESTED'
                          ? 'In Confirmation Queue'
                          : 'Deal Cleared'}
                      </span>
                    )}
                    <a
                      href={`tel:${selectedLead.phoneNumber}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-900 shadow-sm transition"
                    >
                      <PhoneCall className="h-3.5 w-3.5" />
                      Call Customer
                    </a>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-400 font-medium">Medicine / Product Interest:</span>{' '}
                    <span className="font-semibold text-slate-800">
                      {selectedLead.productInterest || 'General Product Inquiry'}
                    </span>
                  </div>
                  {selectedLead.notes && (
                    <div>
                      <span className="text-slate-400 font-medium">Customer Notes:</span>{' '}
                      <span className="text-slate-700">{selectedLead.notes}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Log Consultation Outcome Card (Clean — No Call Duration, No Deal Confirmed, No Rejected) */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <PhoneForwarded className="h-4 w-4 text-forest-800" />
                    Log Consultation Outcome
                  </CardTitle>
                  <CardDescription>
                    Routes this lead strictly to its matching Sales section (only booking an order sends a lead to Confirmation Team)
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleLogCall} className="space-y-4">
                    {/* Consultation Outcome (Full Width — Call Duration removed) */}
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                        Consultation Outcome <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={outcome}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOutcome(val);
                          if (['FOLLOW_UP_REQUIRED', 'BUSY_CALL_LATER'].includes(val)) {
                            setScheduleFollowUp(true);
                            if (!followUpDate || !followUpTime) initializeDefaultFollowUp();
                          } else if (['NOT_INTERESTED', 'INVALID_NUMBER'].includes(val)) {
                            setScheduleFollowUp(false);
                          }
                        }}
                        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
                      >
                        <option value="FOLLOW_UP_REQUIRED">
                          📞 FOLLOW UP REQUIRED — Needs Callback (Routes to Follow-Up Agenda)
                        </option>
                        <option value="BUSY_CALL_LATER">
                          ⏰ BUSY / CALL LATER — Customer Busy (Routes to Follow-Up Agenda)
                        </option>
                        <option value="NO_ANSWER">
                          📵 NO ANSWER — Did Not Pick Up (Contacted / Optional Callback)
                        </option>
                        <option value="INTERESTED">
                          👍 INTERESTED — Qualified for Product Kit (Ready to Create Order)
                        </option>
                        <option value="NOT_INTERESTED">
                          ❌ NOT INTERESTED — Customer Declined (Moves to Not Interested)
                        </option>
                        <option value="INVALID_NUMBER">
                          ⚠️ INVALID NUMBER — Wrong / Unreachable Number (Moves to Invalid)
                        </option>
                      </select>

                      {/* Dynamic Outcome Routing Banner */}
                      {requiresCallback && (
                        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium flex items-center gap-2">
                          <BellRing className="h-4 w-4 text-amber-600 shrink-0" />
                          <span>
                            Lead will move to <strong>Follow-Up Agenda</strong> and trigger a{' '}
                            <strong>live reminder popup with sound alert</strong> at the exact Date &amp; Time chosen below.
                          </span>
                        </div>
                      )}
                      {outcome === 'INTERESTED' && (
                        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                          <span>
                            Lead stays in your <strong>Interested</strong> section (does NOT go to Confirmation Team until you click{' '}
                            <strong>Create Order for Approval</strong>).
                          </span>
                        </div>
                      )}
                      {outcome === 'NO_ANSWER' && (
                        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 font-medium flex items-center gap-2">
                          <Clock className="h-4 w-4 text-slate-500 shrink-0" />
                          <span>
                            Lead stays in <strong>Contacted / Active Queue</strong>. Check the box below if you want a live callback reminder popup.
                          </span>
                        </div>
                      )}
                      {(outcome === 'NOT_INTERESTED' || outcome === 'INVALID_NUMBER') && (
                        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 font-medium flex items-center gap-2">
                          <AlertCircle className="h-4 w-4 text-slate-500 shrink-0" />
                          <span>
                            Lead will be moved out of your active dialing queue into the{' '}
                            <strong>{outcome === 'NOT_INTERESTED' ? 'Not Interested' : 'Invalid Number'}</strong> section.
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Product Consultation Notes */}
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                        Product Consultation Notes <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        rows={3}
                        placeholder="Customer health requirements, pain points, recommended medicines, formulation kit..."
                        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-forest-700"
                        required
                      />
                    </div>

                    {/* Schedule Next Follow-Up Call (Live Popup Trigger) */}
                    {!['NOT_INTERESTED', 'INVALID_NUMBER'].includes(outcome) && (
                      <div className="rounded-xl border-2 border-amber-200 bg-amber-50/60 p-4 space-y-3">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={scheduleFollowUp || requiresCallback}
                            disabled={requiresCallback}
                            onChange={(e) => {
                              setScheduleFollowUp(e.target.checked);
                              if (e.target.checked && (!followUpDate || !followUpTime)) {
                                initializeDefaultFollowUp();
                              }
                            }}
                            className="h-4 w-4 rounded border-amber-400 text-emerald-700 focus:ring-emerald-700"
                          />
                          <span className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                            <BellRing className="w-4 h-4 text-amber-600" />
                            Schedule Next Follow-Up Call (Live Notification Popup at Exact Date &amp; Time)
                          </span>
                        </label>

                        {(scheduleFollowUp || requiresCallback) && (
                          <div className="space-y-3 pt-1">
                            {/* Quick Time Presets */}
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10px] font-bold uppercase text-amber-800 mr-1">
                                Quick Set:
                              </span>
                              <button
                                type="button"
                                onClick={() => applyPresetMinutes(15)}
                                className="px-2 py-1 rounded-md bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                +15 min
                              </button>
                              <button
                                type="button"
                                onClick={() => applyPresetMinutes(30)}
                                className="px-2 py-1 rounded-md bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                +30 min
                              </button>
                              <button
                                type="button"
                                onClick={() => applyPresetMinutes(60)}
                                className="px-2 py-1 rounded-md bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                +1 hour
                              </button>
                              <button
                                type="button"
                                onClick={() => applyPresetMinutes(120)}
                                className="px-2 py-1 rounded-md bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                +2 hours
                              </button>
                              <button
                                type="button"
                                onClick={() => applyPresetClock(0, 18, 0)}
                                className="px-2 py-1 rounded-md bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                Today 6:00 PM
                              </button>
                              <button
                                type="button"
                                onClick={() => applyPresetClock(1, 11, 0)}
                                className="px-2 py-1 rounded-md bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                Tomorrow 11:00 AM
                              </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <div>
                                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1 flex items-center gap-1">
                                  <Calendar className="w-3 h-3 text-amber-700" />
                                  Follow-Up Date <span className="text-red-500">*</span>
                                </label>
                                <input
                                  type="date"
                                  value={followUpDate}
                                  min={toLocalDateStr(new Date())}
                                  onChange={(e) => setFollowUpDate(e.target.value)}
                                  className="w-full px-3 py-2 text-xs font-bold border border-amber-300 bg-white rounded-lg focus:ring-2 focus:ring-amber-500 text-slate-900"
                                  required={scheduleFollowUp || requiresCallback}
                                />
                              </div>

                              <div>
                                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1 flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-amber-700" />
                                  Exact Time <span className="text-red-500">*</span>
                                </label>
                                <input
                                  type="time"
                                  value={followUpTime}
                                  onChange={(e) => setFollowUpTime(e.target.value)}
                                  className="w-full px-3 py-2 text-xs font-bold border border-amber-300 bg-white rounded-lg focus:ring-2 focus:ring-amber-500 text-slate-900"
                                  required={scheduleFollowUp || requiresCallback}
                                />
                              </div>

                              <div>
                                <Input
                                  label="Reminder Notes"
                                  value={followUpNotes}
                                  onChange={(e) => setFollowUpNotes(e.target.value)}
                                  placeholder="e.g. Call back after consulting spouse"
                                />
                              </div>
                            </div>

                            {computedFollowUpDateObj && !Number.isNaN(computedFollowUpDateObj.getTime()) && (
                              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                                <BellRing className="w-4 h-4 text-emerald-700 shrink-0 animate-pulse" />
                                <span>
                                  Live reminder popup &amp; bell notification will fire automatically at:{' '}
                                  <strong>
                                    {computedFollowUpDateObj.toLocaleString('en-IN', {
                                      day: '2-digit',
                                      month: 'short',
                                      year: 'numeric',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      hour12: true,
                                    })}
                                  </strong>
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex justify-end">
                      <Button
                        type="submit"
                        variant="primary"
                        size="md"
                        isLoading={isSubmittingCall}
                        icon={<PhoneCall className="h-4 w-4" />}
                      >
                        Submit Consultation Call Log
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>

              {/* Consultation History Card */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <History className="h-4 w-4 text-forest-800" />
                    Consultation History for {selectedLead.customerName}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {isLoadingHistory ? (
                    <div className="py-6 text-center text-xs text-slate-400">Loading history...</div>
                  ) : callHistory.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">
                      No previous call logs recorded for this customer.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {callHistory.map((call) => (
                        <div key={call.id} className="py-3 text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <Badge variant="slate" className="font-mono text-[10px]">
                              {call.callOutcome}
                            </Badge>
                            <span className="text-[10px] text-slate-400">
                              {new Date(call.calledAt).toLocaleString('en-IN')}
                              {call.durationSeconds > 0 ? ` • ${call.durationSeconds}s` : ''}
                            </span>
                          </div>
                          {call.notes && (
                            <p className="text-slate-700 bg-slate-50 p-2 rounded border border-slate-100">
                              {call.notes}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <div className="py-16 text-center text-slate-400">
              Select a lead from the queue to start consulting.
            </div>
          )}
        </div>
      </div>

      {/* 6-Field Lead Ingestion Modal */}
      <CreateLeadModal
        isOpen={isCreateLeadOpen}
        onClose={() => setIsCreateLeadOpen(false)}
        onLeadCreated={(newLead) => {
          setSuccessMsg(`New Lead ${newLead.leadCode} registered successfully!`);
          fetchLeads(newLead.id);
        }}
      />

      {/* Disease-First Order Creation Modal */}
      <CreateOrderModal
        isOpen={isCreateOrderOpen}
        onClose={() => setIsCreateOrderOpen(false)}
        lead={selectedLead}
        onOrderCreated={(order) => {
          setSuccessMsg(
            `Order ${order.orderNumber} successfully booked and sent to Confirmation Team queue!`,
          );
          fetchLeads(selectedLead?.id);
        }}
      />

      {/* Fix & Re-submit Order Modal */}
      {isFixOrderModalOpen && linkedOrder && (
        <EditOrderModal
          isOpen={isFixOrderModalOpen}
          onClose={() => setIsFixOrderModalOpen(false)}
          order={linkedOrder}
          onOrderUpdated={(updated) => {
            setSuccessMsg(
              `Order ${updated.orderNumber} successfully updated and re-submitted to Confirmation Team!`,
            );
            setLinkedOrder(updated);
            fetchLeads(selectedLead?.id);
          }}
        />
      )}
    </div>
  );
}

export default function CallingWorkspacePage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400">Loading workspace...</div>}>
      <CallingWorkspaceContent />
    </Suspense>
  );
}
