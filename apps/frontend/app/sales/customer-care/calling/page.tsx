'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../../../lib/api-client';
import { Badge } from '../../../../components/ui/badge';
import { Button } from '../../../../components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../../../../components/ui/card';
import { CreateRefillOrderModal } from '../../../../components/customer-care/create-refill-order-modal';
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
  AlertTriangle,
  BellRing,
  Search,
  RefreshCw,
  HeartPulse,
  Package,
  ExternalLink,
  HeartHandshake,
  Sparkles,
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

type ResellQueueTab = 'ACTIVE' | 'FOLLOW_UP' | 'REFILL' | 'COMPLETED' | 'CLOSED' | 'ALL';

const HEALTH_RATINGS = [
  { id: 'SIGNIFICANT_RELIEF', label: 'Significant Relief', tone: 'emerald' },
  { id: 'MODERATE_RELIEF', label: 'Moderate Relief', tone: 'teal' },
  { id: 'MILD_RELIEF', label: 'Mild Relief', tone: 'blue' },
  { id: 'NO_CHANGE', label: 'No Change', tone: 'amber' },
  { id: 'ADVERSE_CONCERN', label: 'Concern', tone: 'red' },
] as const;

function isDoctorRejected(item: any) {
  return (
    item?.campaignObjective === 'DOCTOR_REJECTED_REFILL' ||
    Boolean(item?.adminDirectives?.includes('[DOCTOR')) ||
    Boolean(item?.adminDirectives?.includes('[VERIFICATION CANCELLED]'))
  );
}

function hasRefillSignal(item: any) {
  if (Array.isArray(item?.logs)) {
    return item.logs.some(
      (lg: any) =>
        lg.refillRequested ||
        ['CONNECTED_REFILL_NEEDED', 'CONNECTED_REFILL_WANTED'].includes(
          String(lg.disposition || '').toUpperCase(),
        ),
    );
  }
  return false;
}

function ResellCallingWorkspaceContent() {
  const searchParams = useSearchParams();
  const initialFollowUpId = searchParams.get('followUpId');
  const initialCustomerId = searchParams.get('customerId');

  const [followUps, setFollowUps] = useState<any[]>([]);
  const [selectedFollowUp, setSelectedFollowUp] = useState<any | null>(null);
  const [queueTab, setQueueTab] = useState<ResellQueueTab>('ACTIVE');
  const [queueSearch, setQueueSearch] = useState('');

  const [isLoadingQueue, setIsLoadingQueue] = useState(true);
  const [isSubmittingCall, setIsSubmittingCall] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showDeskLink, setShowDeskLink] = useState(false);

  // Refill Order Modal state
  const [isRefillModalOpen, setIsRefillModalOpen] = useState(false);

  // Consultation Outcome Form state (No Call Duration — clean like Sales Calling Workspace)
  const [outcome, setOutcome] = useState('CONNECTED_REFILL_NEEDED');
  const [healthRating, setHealthRating] = useState<string>('MODERATE_RELIEF');
  const [notes, setNotes] = useState('');
  const [refillRequested, setRefillRequested] = useState(false);
  const [scheduleFollowUp, setScheduleFollowUp] = useState(false);
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpTime, setFollowUpTime] = useState('');
  const [reminderNotes, setReminderNotes] = useState('');

  const initializeDefaultFollowUp = () => {
    const dt = new Date(Date.now() + 30 * 60 * 1000);
    setFollowUpDate(toLocalDateStr(dt));
    setFollowUpTime(toLocalTimeStr(dt));
  };

  useEffect(() => {
    initializeDefaultFollowUp();
  }, []);

  const fetchFollowUps = async (preserveId?: string | null) => {
    try {
      setIsLoadingQueue(true);
      setError(null);
      const res = await apiClient.get('/customer-followups/my?limit=200');
      const list: any[] = res.data?.data || res.data || [];
      setFollowUps(list);

      const targetFollowUpId = preserveId || initialFollowUpId;
      if (targetFollowUpId) {
        const found = list.find((f) => f.id === targetFollowUpId);
        if (found) {
          setSelectedFollowUp(found);
          if (!preserveId) {
            if (found.status === 'RESCHEDULED') setQueueTab('FOLLOW_UP');
            else if (found.status === 'COMPLETED') setQueueTab('COMPLETED');
            else if (found.status === 'CANCELLED' || isDoctorRejected(found)) setQueueTab('CLOSED');
            else setQueueTab('ACTIVE');
          }
          return;
        }
      }

      if (!preserveId && initialCustomerId) {
        const byCust = list.find((f) => f.customerId === initialCustomerId);
        if (byCust) {
          setSelectedFollowUp(byCust);
          setQueueTab('ALL');
          return;
        }
      }

      if (list.length > 0) {
        const firstActive = list.find((f) =>
          ['PENDING', 'IN_PROGRESS', 'RESCHEDULED'].includes(f.status),
        );
        setSelectedFollowUp(firstActive || list[0]);
      } else {
        setSelectedFollowUp(null);
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingQueue(false);
    }
  };

  useEffect(() => {
    fetchFollowUps();
  }, [initialFollowUpId, initialCustomerId]);

  const queueCounts = useMemo(() => {
    return {
      ACTIVE: followUps.filter((f) => ['PENDING', 'IN_PROGRESS'].includes(f.status)).length,
      FOLLOW_UP: followUps.filter((f) => f.status === 'RESCHEDULED').length,
      REFILL: followUps.filter(
        (f) => f.status !== 'CANCELLED' && hasRefillSignal(f),
      ).length,
      COMPLETED: followUps.filter((f) => f.status === 'COMPLETED').length,
      CLOSED: followUps.filter(
        (f) => f.status === 'CANCELLED' || isDoctorRejected(f),
      ).length,
      ALL: followUps.length,
    };
  }, [followUps]);

  const filteredQueue = useMemo(() => {
    return followUps.filter((f) => {
      if (queueTab === 'ACTIVE' && !['PENDING', 'IN_PROGRESS'].includes(f.status)) return false;
      if (queueTab === 'FOLLOW_UP' && f.status !== 'RESCHEDULED') return false;
      if (queueTab === 'REFILL' && (f.status === 'CANCELLED' || !hasRefillSignal(f))) return false;
      if (queueTab === 'COMPLETED' && f.status !== 'COMPLETED') return false;
      if (queueTab === 'CLOSED' && f.status !== 'CANCELLED' && !isDoctorRejected(f)) return false;

      if (queueSearch.trim()) {
        const q = queueSearch.toLowerCase();
        const cust = f.customer || {};
        return (
          (cust.fullName || '').toLowerCase().includes(q) ||
          (cust.phoneNumber || '').toLowerCase().includes(q) ||
          (cust.customerCode || '').toLowerCase().includes(q) ||
          (f.campaignObjective || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [followUps, queueTab, queueSearch]);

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

  const requiresCallback = ['FOLLOW_UP_REQUIRED', 'BUSY_CALL_LATER', 'BUSY_CALLBACK'].includes(outcome);
  const isClosedOutcome = ['NOT_INTERESTED', 'INVALID_NUMBER', 'WRONG_NUMBER'].includes(outcome);

  const computedFollowUpDateObj =
    (scheduleFollowUp || requiresCallback) && !isClosedOutcome && followUpDate && followUpTime
      ? new Date(`${followUpDate}T${followUpTime}:00`)
      : null;

  const handleLogCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFollowUp) return;
    setError(null);
    setShowDeskLink(false);

    if (!notes.trim()) {
      setError('Please enter consultation notes or client feedback.');
      return;
    }

    const shouldSchedule = !isClosedOutcome && (scheduleFollowUp || requiresCallback);
    let nextFollowUpIso: string | undefined;

    if (shouldSchedule) {
      if (!followUpDate || !followUpTime) {
        setError('Please select both Follow-Up Date and Exact Time for the live reminder popup.');
        return;
      }
      const parsed = new Date(`${followUpDate}T${followUpTime}:00`);
      if (Number.isNaN(parsed.getTime())) {
        setError('Invalid follow-up date or time selected.');
        return;
      }
      nextFollowUpIso = parsed.toISOString();
    }

    try {
      setIsSubmittingCall(true);

      await apiClient.post(`/customer-followups/${selectedFollowUp.id}/log`, {
        disposition: outcome,
        healthRating: healthRating || undefined,
        consultationNotes: notes.trim(),
        patientFeedback: nextFollowUpIso
          ? reminderNotes.trim() || notes.trim()
          : reminderNotes.trim() || undefined,
        refillRequested: refillRequested || outcome === 'CONNECTED_REFILL_NEEDED',
        nextFollowUpDate: nextFollowUpIso,
      });

      const clientName = selectedFollowUp.customer?.fullName || 'Client';
      if (nextFollowUpIso) {
        const formattedTime = new Date(nextFollowUpIso).toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });
        setSuccessMsg(
          `Call logged! ${clientName} moved to Follow-Up section for ${formattedTime}. A live Resell reminder popup with sound alert will appear at that exact time!`,
        );
        setShowDeskLink(true);
      } else if (outcome === 'CONNECTED_REFILL_NEEDED') {
        setSuccessMsg(
          `Call logged! ${clientName} is ready for refill. Click "Book Refill Order" whenever ready to submit for Confirmation.`,
        );
      } else if (outcome === 'CONNECTED_SATISFIED') {
        setSuccessMsg(`Call logged! ${clientName} follow-up marked Completed.`);
      } else if (isClosedOutcome) {
        setSuccessMsg(
          `Call logged! ${clientName} moved to Closed (${outcome.replace(/_/g, ' ')}).`,
        );
      } else {
        setSuccessMsg(`Call logged (${outcome.replace(/_/g, ' ')}). Client remains in your active queue.`);
      }

      setNotes('');
      setReminderNotes('');
      setRefillRequested(false);
      setScheduleFollowUp(false);
      initializeDefaultFollowUp();

      await fetchFollowUps(selectedFollowUp.id);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmittingCall(false);
    }
  };

  const customer = selectedFollowUp?.customer;
  const orders = customer?.orders || [];
  const latestOrder = orders[0] || null;

  // Consolidate consultation logs across this follow-up and client history
  const clientLogs = useMemo(() => {
    if (!selectedFollowUp) return [];
    const map = new Map<string, any>();
    for (const lg of selectedFollowUp.logs || []) {
      map.set(lg.id, lg);
    }
    for (const fu of customer?.followUps || []) {
      for (const lg of fu.logs || []) {
        if (!map.has(lg.id)) map.set(lg.id, lg);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [selectedFollowUp, customer]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-emerald-900 uppercase tracking-widest bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
              PANEL 06: RESELL TEAM
            </span>
            <Badge variant="role">Calling Workspace</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Resell Team Calling Workspace
          </h2>
          <p className="text-xs text-slate-500">
            Dial assigned repeat clients, log refill &amp; health relief consultations, book refill orders, and schedule exact-time live callback popups.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchFollowUps(selectedFollowUp?.id)}
            isLoading={isLoadingQueue}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Link href="/sales/customer-care">
            <Button
              variant="outline"
              size="sm"
              icon={<HeartHandshake className="h-3.5 w-3.5" />}
            >
              Resell Team Desk
            </Button>
          </Link>
          {customer && (
            <Button
              variant="gold"
              size="sm"
              onClick={() => setIsRefillModalOpen(true)}
              icon={<ShoppingBag className="h-3.5 w-3.5" />}
              className="bg-amber-500 hover:bg-amber-400 text-emerald-950 font-extrabold text-xs shadow-sm"
            >
              Book Refill Order
            </Button>
          )}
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
            {showDeskLink && (
              <button
                type="button"
                onClick={() => setQueueTab('FOLLOW_UP')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white hover:bg-emerald-800 text-[11px] font-bold cursor-pointer"
              >
                <span>View Follow-Up Queue</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSuccessMsg(null)}
              className="font-bold text-emerald-700 px-1 cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Main Grid: Left Queue (4 cols) + Right Workspace (8 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Assigned Resell Queue */}
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <CardHeader className="pb-2 space-y-2.5">
              <div>
                <CardTitle className="text-sm">Assigned Resell Calling Queue</CardTitle>
                <CardDescription>Clients route automatically by outcome &amp; callback schedule</CardDescription>
              </div>

              {/* Outcome Section Filter Pills */}
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { id: 'ACTIVE', label: 'Active', count: queueCounts.ACTIVE },
                    { id: 'FOLLOW_UP', label: 'Follow-Up', count: queueCounts.FOLLOW_UP },
                    { id: 'REFILL', label: 'Refill Ready', count: queueCounts.REFILL },
                    { id: 'COMPLETED', label: 'Completed', count: queueCounts.COMPLETED },
                    { id: 'CLOSED', label: 'Closed', count: queueCounts.CLOSED },
                    { id: 'ALL', label: 'All', count: queueCounts.ALL },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setQueueTab(t.id)}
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
                  placeholder="Search client name, phone, code..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                />
              </div>
            </CardHeader>

            <CardContent className="p-2 space-y-1 max-h-[560px] overflow-y-auto">
              {isLoadingQueue ? (
                <div className="py-8 text-center text-xs text-slate-400">Loading Resell queue...</div>
              ) : filteredQueue.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No clients in this section.
                </div>
              ) : (
                filteredQueue.map((item) => {
                  const c = item.customer || {};
                  const isDue =
                    item.scheduledTime &&
                    ['PENDING', 'RESCHEDULED'].includes(item.status) &&
                    new Date(item.scheduledTime).getTime() <= Date.now();
                  const rejected = isDoctorRejected(item);

                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedFollowUp(item)}
                      className={`p-3 rounded-lg border transition cursor-pointer ${
                        selectedFollowUp?.id === item.id
                          ? 'border-emerald-700 bg-emerald-50/70 shadow-sm'
                          : 'border-slate-100 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-xs font-bold text-slate-900">
                          {c.customerCode || 'CLIENT'}
                        </span>
                        <div className="flex items-center gap-1">
                          {rejected && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-rose-600 text-white">
                              Rejected
                            </span>
                          )}
                          {isDue && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-amber-500 text-white animate-pulse">
                              Due
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                              item.status === 'COMPLETED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : item.status === 'RESCHEDULED'
                                ? 'bg-amber-100 text-amber-900'
                                : item.status === 'CANCELLED'
                                ? 'bg-slate-200 text-slate-700'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                      </div>

                      <p className="mt-1 font-semibold text-xs text-slate-900 truncate">
                        {c.fullName || 'Client'}
                      </p>

                      <div className="flex items-center justify-between mt-1 text-[11px] text-slate-500">
                        <span className="font-mono">{c.phoneNumber || '—'}</span>
                        <span className="text-[10px] truncate max-w-[120px]">
                          {c.orders?.length || 0} order(s)
                        </span>
                      </div>

                      {item.scheduledTime && (
                        <div className="mt-1 text-[10px] text-amber-800 font-semibold flex items-center gap-1">
                          <Clock className="w-3 h-3 text-amber-600" />
                          <span>{formatDateTimeIst(item.scheduledTime)}</span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Active Client Workspace */}
        <div className="lg:col-span-8 space-y-4">
          {selectedFollowUp && customer ? (
            <>
              {/* Rejection / Admin Directive Banner */}
              {(isDoctorRejected(selectedFollowUp) || selectedFollowUp.adminDirectives) && (
                <div
                  className={`rounded-xl border-2 p-4 shadow-sm ${
                    isDoctorRejected(selectedFollowUp)
                      ? 'border-rose-300 bg-rose-50/90'
                      : 'border-amber-300 bg-amber-50/80'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`p-2 text-white rounded-lg shrink-0 mt-0.5 ${
                        isDoctorRejected(selectedFollowUp) ? 'bg-rose-600' : 'bg-amber-500'
                      }`}
                    >
                      <AlertTriangle className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span
                        className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded text-white ${
                          isDoctorRejected(selectedFollowUp) ? 'bg-rose-600' : 'bg-amber-600'
                        }`}
                      >
                        {isDoctorRejected(selectedFollowUp)
                          ? 'Confirmation / Doctor Rejection Directive'
                          : 'Campaign / Admin Directive'}
                      </span>
                      <p className="mt-1.5 text-xs font-semibold text-slate-900 whitespace-pre-line">
                        {selectedFollowUp.adminDirectives || selectedFollowUp.campaignObjective}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Client Dossier Banner */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                        {customer.customerCode}
                      </span>
                      <Badge variant="default">{selectedFollowUp.status}</Badge>
                      {selectedFollowUp.campaignObjective && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200">
                          {selectedFollowUp.campaignObjective}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2 text-xl font-bold text-slate-900">
                      {customer.fullName}
                    </h3>
                    <div className="flex flex-wrap items-center gap-4 mt-1.5 text-xs text-slate-600">
                      <span className="font-mono font-semibold text-slate-900">
                        📞 {customer.phoneNumber}
                      </span>
                      {(customer.city || customer.state) && (
                        <span className="flex items-center gap-1">
                          <MapPin className="h-3 w-3 text-slate-400" />
                          {[customer.city, customer.state].filter(Boolean).join(', ')}
                        </span>
                      )}
                      {selectedFollowUp.scheduledTime && (
                        <span className="flex items-center gap-1 text-amber-800 font-semibold">
                          <Clock className="h-3 w-3 text-amber-600" />
                          Scheduled: {formatDateTimeIst(selectedFollowUp.scheduledTime)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setIsRefillModalOpen(true)}
                      className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold shadow-sm"
                      icon={<ShoppingBag className="h-3.5 w-3.5 text-amber-300" />}
                    >
                      Book Refill Order
                    </Button>
                    <a
                      href={`tel:${customer.phoneNumber}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-900 shadow-sm transition"
                    >
                      <PhoneCall className="h-3.5 w-3.5" />
                      Call Customer
                    </a>
                    <Link
                      href={`/sales/customer-care/history?customerId=${customer.id}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                    >
                      <History className="h-3.5 w-3.5 text-emerald-700" />
                      360° History
                    </Link>
                  </div>
                </div>

                {/* Previous Medication / Order Summary */}
                <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="flex items-start gap-2">
                    <Package className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <span className="text-slate-400 font-medium block">Last Order &amp; Regimen:</span>
                      {latestOrder ? (
                        <div className="mt-0.5 space-y-0.5">
                          <div className="font-bold text-slate-800">
                            {latestOrder.orderNumber} • ₹
                            {Number(latestOrder.totalAmount || 0).toLocaleString('en-IN')} ({latestOrder.status})
                          </div>
                          <div className="text-[11px] text-slate-600">
                            {(latestOrder.items || [])
                              .map((it: any) => `${it.product?.name || 'Formulation'} × ${it.quantity}`)
                              .join(', ') || 'Ayurvedic Formulation'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-500">No previous orders recorded</span>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-slate-400 font-medium block">Delivery Address &amp; Total Orders:</span>
                    <div className="mt-0.5 text-slate-700 font-medium">
                      {customer.address || 'Address on file'}
                    </div>
                    <div className="text-[11px] text-emerald-700 font-bold mt-0.5">
                      Lifetime Orders: {orders.length}
                    </div>
                  </div>
                </div>
              </div>

              {/* Log Resell Consultation Outcome Card (Clean — No Call Duration!) */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <PhoneForwarded className="h-4 w-4 text-emerald-800" />
                    Log Resell Consultation Outcome
                  </CardTitle>
                  <CardDescription>
                    Records immutable patient call history, health relief feedback, and schedules exact-time live Resell callback popups
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleLogCall} className="space-y-4">
                    {/* Outcome Selector */}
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
                          if (val === 'CONNECTED_REFILL_NEEDED') {
                            setRefillRequested(true);
                          }
                        }}
                        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
                      >
                        <option value="CONNECTED_REFILL_NEEDED">
                          💊 REFILL INTERESTED — Wants Next Month Course (Ready to Book Refill)
                        </option>
                        <option value="FOLLOW_UP_REQUIRED">
                          📞 FOLLOW UP REQUIRED — Needs Callback (Sets Live Reminder Popup)
                        </option>
                        <option value="BUSY_CALL_LATER">
                          ⏰ BUSY / CALL LATER — Client Busy (Sets Live Reminder Popup)
                        </option>
                        <option value="NO_ANSWER">
                          📵 NO ANSWER — Did Not Pick Up (Stays Active / Optional Callback)
                        </option>
                        <option value="CONNECTED_SATISFIED">
                          👍 CONNECTED &amp; SATISFIED — Course Going Well (Marks Completed)
                        </option>
                        <option value="CONNECTED_CONCERN">
                          🩺 HEALTH / DOSAGE CONCERN — Needs Guidance (Stays Active)
                        </option>
                        <option value="NOT_INTERESTED">
                          ❌ NOT INTERESTED — Declined Refill (Moves to Closed)
                        </option>
                        <option value="INVALID_NUMBER">
                          ⚠️ INVALID NUMBER — Wrong / Unreachable Number (Moves to Closed)
                        </option>
                      </select>

                      {requiresCallback && (
                        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium flex items-center gap-2">
                          <BellRing className="h-4 w-4 text-amber-600 shrink-0" />
                          <span>
                            Client will move to your <strong>Follow-Up</strong> section and trigger a{' '}
                            <strong>live Resell Team popup with sound alert</strong> at the exact Date &amp; Time chosen below.
                          </span>
                        </div>
                      )}
                      {outcome === 'CONNECTED_REFILL_NEEDED' && (
                        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium flex items-center gap-2">
                          <Sparkles className="h-4 w-4 text-emerald-700 shrink-0" />
                          <span>
                            Client stays in <strong>Refill Ready</strong>. Click{' '}
                            <strong>Book Refill Order</strong> above when ready to submit to Confirmation Team.
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Health Relief Rating Pills */}
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <HeartPulse className="w-3.5 h-3.5 text-emerald-700" />
                        Patient Health Relief Rating (Optional)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {HEALTH_RATINGS.map((hr) => {
                          const active = healthRating === hr.id;
                          return (
                            <button
                              key={hr.id}
                              type="button"
                              onClick={() => setHealthRating(active ? '' : hr.id)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                                active
                                  ? 'bg-emerald-800 text-white border-emerald-800 shadow-xs'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {hr.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Consultation Notes */}
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                        Consultation &amp; Health Feedback Notes <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        rows={3}
                        placeholder="How is the patient feeling? Medicine usage, symptom improvement, refill kit interest..."
                        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
                        required
                      />
                    </div>

                    {/* Refill Interest Toggle */}
                    {!isClosedOutcome && (
                      <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-emerald-900 bg-emerald-50/70 border border-emerald-200 px-3 py-2 rounded-lg">
                        <input
                          type="checkbox"
                          checked={refillRequested || outcome === 'CONNECTED_REFILL_NEEDED'}
                          onChange={(e) => setRefillRequested(e.target.checked)}
                          className="h-4 w-4 rounded border-emerald-400 text-emerald-700 focus:ring-emerald-700"
                        />
                        <span>Mark Client as Interested in Refill / Next Course Order</span>
                      </label>
                    )}

                    {/* Schedule Next Follow-Up Call (Live Popup Trigger inside Resell Team Panel) */}
                    {!isClosedOutcome && (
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
                                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                                  Reminder Note (Shown on Popup)
                                </label>
                                <input
                                  type="text"
                                  value={reminderNotes}
                                  onChange={(e) => setReminderNotes(e.target.value)}
                                  placeholder="e.g. Confirm 2-month refill kit"
                                  className="w-full px-3 py-2 text-xs border border-amber-300 bg-white rounded-lg focus:ring-2 focus:ring-amber-500 text-slate-900"
                                />
                              </div>
                            </div>

                            {computedFollowUpDateObj && !Number.isNaN(computedFollowUpDateObj.getTime()) && (
                              <div className="text-[11px] font-bold text-amber-900 bg-white/90 border border-amber-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                                <BellRing className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>
                                  Live Resell Team popup will ring automatically on{' '}
                                  <strong>{formatDateTimeIst(computedFollowUpDateObj)}</strong>.
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <Button
                        type="submit"
                        variant="primary"
                        isLoading={isSubmittingCall}
                        className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold px-5"
                        icon={<PhoneCall className="h-4 w-4" />}
                      >
                        Submit Consultation Call Log
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>

              {/* Chronological Consultation History Card */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <History className="h-4 w-4 text-emerald-700" />
                    Consultation History for {customer.fullName} ({clientLogs.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {clientLogs.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-4">
                      No previous Resell consultation call logs recorded for this client yet.
                    </p>
                  ) : (
                    clientLogs.map((log: any) => (
                      <div
                        key={log.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-extrabold text-slate-900">
                              {(log.disposition || 'LOGGED').replace(/_/g, ' ')}
                            </span>
                            {log.healthRating && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                {log.healthRating.replace(/_/g, ' ')}
                              </span>
                            )}
                            {log.refillRequested && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                Refill Requested
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {log.caller?.firstName} {log.caller?.lastName} •{' '}
                            {formatDateTimeIst(log.createdAt)}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{log.consultationNotes}</p>
                        {log.patientFeedback && log.patientFeedback !== log.consultationNotes && (
                          <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
                            <strong>Reminder / Feedback:</strong> {log.patientFeedback}
                          </p>
                        )}
                        {log.nextFollowUpDate && (
                          <div className="text-[11px] font-semibold text-amber-800 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>Next Callback: {formatDateTimeIst(log.nextFollowUpDate)}</span>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="py-16 text-center space-y-2">
                <PhoneCall className="w-10 h-10 text-slate-300 mx-auto" />
                <h3 className="text-sm font-bold text-slate-700">No Client Selected</h3>
                <p className="text-xs text-slate-500">
                  Select an assigned repeat client from the left queue to begin calling and logging refill consultations.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Book Refill Order Modal */}
      {customer && (
        <CreateRefillOrderModal
          isOpen={isRefillModalOpen}
          onClose={() => setIsRefillModalOpen(false)}
          customer={customer}
          followUpId={selectedFollowUp?.id}
          onOrderCreated={() => {
            setIsRefillModalOpen(false);
            setSuccessMsg(
              `Refill order booked for ${customer.fullName} and submitted to Confirmation Team!`,
            );
            fetchFollowUps(selectedFollowUp?.id);
          }}
        />
      )}
    </div>
  );
}

export default function ResellCallingWorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-slate-400">
          Loading Resell Team Calling Workspace...
        </div>
      }
    >
      <ResellCallingWorkspaceContent />
    </Suspense>
  );
}
