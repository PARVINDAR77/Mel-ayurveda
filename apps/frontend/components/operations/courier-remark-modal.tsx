'use client';

import React, { useState, useEffect } from 'react';
import { Modal } from '../ui/modal';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import {
  MessageSquarePlus,
  BellRing,
  PhoneCall,
  Phone,
  Clock,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  Truck,
  History,
  MapPin,
} from 'lucide-react';

interface CourierRemarkModalProps {
  isOpen: boolean;
  onClose: () => void;
  shipment: any | null;
  defaultEnableFollowUp?: boolean;
  onSuccess: () => void;
}

const QUICK_REMARKS = [
  'Client asked to call back',
  'Phone switched off / unreachable',
  'Will receive parcel tomorrow',
  'COD cash arranged & ready',
  'Address / landmark confirmed',
  'Requested evening delivery',
];

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toLocalDateStr(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toLocalTimeStr(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function CourierRemarkModal({
  isOpen,
  onClose,
  shipment,
  defaultEnableFollowUp = true,
  onSuccess,
}: CourierRemarkModalProps) {
  const [remark, setRemark] = useState('');
  const [scheduleFollowUp, setScheduleFollowUp] = useState(defaultEnableFollowUp);
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpTime, setFollowUpTime] = useState('');
  const [logCallAttempt, setLogCallAttempt] = useState(true);
  const [history, setHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !shipment) return;
    setRemark('');
    setScheduleFollowUp(defaultEnableFollowUp);
    setLogCallAttempt(true);
    setError(null);

    // Default follow-up time: +30 minutes from now in local browser timezone
    const defaultDt = new Date(Date.now() + 30 * 60 * 1000);
    setFollowUpDate(toLocalDateStr(defaultDt));
    setFollowUpTime(toLocalTimeStr(defaultDt));

    // Fetch existing remark history for this shipment
    setLoadingHistory(true);
    apiClient
      .get(`/dispatch/ofd/${shipment.id}/remarks`)
      .then((res) => setHistory(Array.isArray(res.data) ? res.data : []))
      .catch(() => setHistory(Array.isArray(shipment.remarks) ? shipment.remarks : []))
      .finally(() => setLoadingHistory(false));
  }, [isOpen, shipment, defaultEnableFollowUp]);

  if (!shipment) return null;

  const order = shipment.order;
  const customer = order?.customer;
  const isCod = order?.paymentMode === 'CASH_ON_DELIVERY';
  const grandTotal = order?.invoice?.grandTotal || order?.totalAmount || 0;

  const applyPresetMinutes = (minutesFromNow: number) => {
    const dt = new Date(Date.now() + minutesFromNow * 60 * 1000);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!remark.trim()) {
      setError('Please write a call remark or follow-up note.');
      return;
    }

    let followUpIso: string | undefined;
    if (scheduleFollowUp) {
      if (!followUpDate || !followUpTime) {
        setError('Please select both Follow-up Date and Time for the live reminder popup.');
        return;
      }
      const parsed = new Date(`${followUpDate}T${followUpTime}:00`);
      if (Number.isNaN(parsed.getTime())) {
        setError('Invalid follow-up date or time.');
        return;
      }
      followUpIso = parsed.toISOString();
    }

    try {
      setIsSubmitting(true);
      await apiClient.post(`/dispatch/ofd/${shipment.id}/remarks`, {
        remark: remark.trim(),
        followUpAt: followUpIso,
        callOutcome: followUpIso ? 'CALLBACK_SCHEDULED' : 'REMARK_ADDED',
        logCallAttempt,
      });
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Client Remark & Live Follow-Up Reminder"
      description={`Order #${order?.orderNumber || 'N/A'} • AWB: ${shipment.trackingAwb || 'N/A'}`}
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 py-1">
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-red-700 text-xs font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Customer Strip */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-slate-900 text-sm">
                {customer?.fullName || 'Customer'}
              </span>
              <Badge variant={isCod ? 'warning' : 'success'} className="text-[10px]">
                ₹{Number(grandTotal).toLocaleString('en-IN')} • {isCod ? 'COD' : 'PREPAID'}
              </Badge>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                <Truck className="w-3 h-3 text-emerald-600" />
                {shipment.trackingAwb}
              </span>
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate max-w-md">
                {customer?.address ? `${customer.address}, ` : ''}
                {customer?.city || ''} {customer?.pincode ? `- ${customer.pincode}` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {customer?.phoneNumber && (
              <a
                href={`tel:${customer.phoneNumber}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-sm transition"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>{customer.phoneNumber}</span>
              </a>
            )}
            {customer?.alternatePhone && (
              <a
                href={`tel:${customer.alternatePhone}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg text-xs font-semibold transition"
                title="Alternate Phone"
              >
                <Phone className="w-3 h-3" />
                <span>Alt</span>
              </a>
            )}
          </div>
        </div>

        {/* Remark Textarea + Quick Chips */}
        <div className="space-y-2">
          <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
            Call Remark / Client Response <span className="text-red-500">*</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_REMARKS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() =>
                  setRemark((prev) => (prev.trim() ? `${prev.trim()} — ${chip}` : chip))
                }
                className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300 border border-slate-200 text-slate-700 transition cursor-pointer"
              >
                + {chip}
              </button>
            ))}
          </div>
          <textarea
            rows={3}
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            placeholder="Write what the customer said on the call, delivery instructions, or callback details..."
            className="w-full px-3 py-2.5 text-sm border-2 border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 text-slate-900"
            required
          />
        </div>

        {/* Live Follow-Up Date & Time Scheduler */}
        <div className="rounded-xl border-2 border-amber-200 bg-amber-50/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={scheduleFollowUp}
                onChange={(e) => setScheduleFollowUp(e.target.checked)}
                className="h-4 w-4 rounded border-amber-400 text-emerald-700 focus:ring-emerald-600"
              />
              <span className="text-sm font-extrabold text-amber-950 flex items-center gap-1.5">
                <BellRing className="w-4 h-4 text-amber-600" />
                Set Follow-Up Date &amp; Time (Live Popup Reminder)
              </span>
            </label>

            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={logCallAttempt}
                onChange={(e) => setLogCallAttempt(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-700"
              />
              <span>Count as Call Attempt</span>
            </label>
          </div>

          {scheduleFollowUp && (
            <>
              {/* Quick Time Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-amber-800 mr-1">
                  Quick Set:
                </span>
                <button
                  type="button"
                  onClick={() => applyPresetMinutes(15)}
                  className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  +15 min
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetMinutes(30)}
                  className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  +30 min
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetMinutes(60)}
                  className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  +1 hour
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetMinutes(120)}
                  className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  +2 hours
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetClock(0, 18, 0)}
                  className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  Today 6:00 PM
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetClock(1, 11, 0)}
                  className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  Tomorrow 11:00 AM
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-amber-700" />
                    Follow-Up Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={followUpDate}
                    min={toLocalDateStr(new Date())}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-amber-300 bg-white rounded-lg focus:ring-2 focus:ring-amber-500 focus:border-amber-500 font-semibold text-slate-900"
                    required={scheduleFollowUp}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-amber-700" />
                    Exact Follow-Up Time <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    value={followUpTime}
                    onChange={(e) => setFollowUpTime(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-amber-300 bg-white rounded-lg focus:ring-2 focus:ring-amber-500 focus:border-amber-500 font-semibold text-slate-900"
                    required={scheduleFollowUp}
                  />
                </div>
              </div>

              {computedFollowUpDateObj && !Number.isNaN(computedFollowUpDateObj.getTime()) && (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  <BellRing className="w-4 h-4 text-emerald-700 shrink-0 animate-pulse" />
                  <span>
                    Live popup alert with chime will appear on screen at:{' '}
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
            </>
          )}
        </div>

        {/* Previous Remarks History */}
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-slate-500" />
              Previous Remarks ({history.length})
            </h5>
          </div>

          {loadingHistory ? (
            <div className="text-xs text-slate-400 py-2 text-center">Loading remarks...</div>
          ) : history.length === 0 ? (
            <div className="text-xs text-slate-400 py-2 text-center">
              No previous remarks recorded for this shipment yet.
            </div>
          ) : (
            <div className="max-h-36 overflow-y-auto space-y-2 pr-1">
              {history.map((item: any) => (
                <div
                  key={item.id}
                  className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-700">
                      {item.createdBy
                        ? `${item.createdBy.firstName} ${item.createdBy.lastName} (${item.createdBy.employeeCode})`
                        : 'Staff'}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {new Date(item.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      })}
                    </span>
                  </div>
                  <p className="text-slate-800 font-medium">{item.remark}</p>
                  {item.followUpAt && (
                    <div className="flex items-center gap-2 pt-0.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          item.status === 'COMPLETED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {item.status === 'COMPLETED' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <BellRing className="w-3 h-3" />
                        )}
                        Follow-up:{' '}
                        {new Date(item.followUpAt).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })}
                        {item.status === 'COMPLETED' ? ' (Done)' : ''}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            isLoading={isSubmitting}
            className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold shadow-sm flex items-center gap-1.5"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>
              {scheduleFollowUp ? 'Save Remark & Set Live Reminder' : 'Save Call Remark'}
            </span>
          </Button>
        </div>
      </form>
    </Modal>
  );
}
