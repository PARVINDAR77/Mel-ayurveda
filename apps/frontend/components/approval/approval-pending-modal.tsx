'use client';

import React, { useState, useEffect } from 'react';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { APPROVAL_PENDING_REASONS } from '../../lib/approval-pending';
import { Modal } from '../ui/modal';
import { Button } from '../ui/button';
import {
  Clock,
  CalendarClock,
  AlertCircle,
  BellRing,
  Phone,
  CheckCircle2,
} from 'lucide-react';

interface ApprovalPendingModalProps {
  isOpen: boolean;
  onClose: () => void;
  approvalItem: any | null;
  onSuccess: (result?: any) => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const toLocalDateStr = (d: Date) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const toLocalTimeStr = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

export function ApprovalPendingModal({
  isOpen,
  onClose,
  approvalItem,
  onSuccess,
}: ApprovalPendingModalProps) {
  const [pendingReason, setPendingReason] = useState('CALL_NOT_ANSWERED');
  const [callbackDate, setCallbackDate] = useState('');
  const [callbackTime, setCallbackTime] = useState('');
  const [pendingNotes, setPendingNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const defaultDt = new Date(Date.now() + 30 * 60 * 1000);
      setPendingReason('CALL_NOT_ANSWERED');
      setCallbackDate(toLocalDateStr(defaultDt));
      setCallbackTime(toLocalTimeStr(defaultDt));
      setPendingNotes('');
      setError(null);
    }
  }, [isOpen, approvalItem?.id]);

  if (!isOpen || !approvalItem) return null;

  const lead = approvalItem.lead || {};
  const order = approvalItem.order || null;

  const applyQuickOffset = (minutes: number) => {
    const dt = new Date(Date.now() + minutes * 60 * 1000);
    setCallbackDate(toLocalDateStr(dt));
    setCallbackTime(toLocalTimeStr(dt));
  };

  const applyTomorrowMorning = () => {
    const dt = new Date();
    dt.setDate(dt.getDate() + 1);
    dt.setHours(10, 30, 0, 0);
    setCallbackDate(toLocalDateStr(dt));
    setCallbackTime(toLocalTimeStr(dt));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!callbackDate || !callbackTime) {
      setError('Please choose both callback date and exact time.');
      return;
    }
    const parsed = new Date(`${callbackDate}T${callbackTime}:00`);
    if (isNaN(parsed.getTime())) {
      setError('Invalid callback date or time.');
      return;
    }
    if (!pendingNotes.trim()) {
      setError('Please enter brief pending remarks so both you and the salesperson know the exact status.');
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await apiClient.post(`/approvals/${approvalItem.id}/mark-pending`, {
        pendingReason,
        scheduledTime: parsed.toISOString(),
        pendingNotes: pendingNotes.trim(),
      });
      onSuccess(res.data);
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
      title="Mark Approval Pending & Schedule Callback"
      description="Lead stays in Pending Sheet ready to approve later. You will get a live callback alert at the scheduled time, and the booking salesperson will be notified."
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {/* Customer Summary Strip */}
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-slate-900 text-sm">
                {lead.customerName || order?.customer?.fullName || 'Customer'}
              </span>
              {lead.leadCode && (
                <span className="font-mono text-[10px] font-bold bg-white border border-amber-300 text-amber-950 px-1.5 py-0.5 rounded">
                  {lead.leadCode}
                </span>
              )}
              {order?.orderNumber && (
                <span className="font-mono text-[10px] font-bold bg-emerald-50 border border-emerald-200 text-emerald-900 px-1.5 py-0.5 rounded">
                  {order.orderNumber}
                </span>
              )}
            </div>
            {(lead.phoneNumber || order?.customer?.phoneNumber) && (
              <div className="flex items-center gap-1 text-emerald-800 font-mono font-semibold mt-0.5">
                <Phone className="h-3 w-3" />
                <span>{lead.phoneNumber || order?.customer?.phoneNumber}</span>
              </div>
            )}
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-200/80 text-amber-950 font-extrabold text-[10px] uppercase tracking-wider">
            <Clock className="h-3 w-3" /> Stays in Pending Sheet
          </span>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        )}

        {/* 1. Pending Reason */}
        <div className="space-y-1.5">
          <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
            Pending Reason <span className="text-red-500">*</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {APPROVAL_PENDING_REASONS.map((opt) => {
              const selected = pendingReason === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setPendingReason(opt.code)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold transition text-left cursor-pointer ${
                    selected
                      ? 'bg-amber-600 text-white border-amber-700 ring-2 ring-amber-400/50 shadow-xs'
                      : 'bg-white text-slate-800 border-slate-200 hover:bg-amber-50'
                  }`}
                >
                  <span>{opt.icon}</span>
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Callback Schedule Date & Exact Time */}
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800 uppercase tracking-wider">
            <CalendarClock className="h-3.5 w-3.5 text-amber-600" />
            Schedule Live Callback Reminder <span className="text-red-500">*</span>
          </label>

          <div className="flex flex-wrap gap-1.5">
            {[
              { label: '+15 min', mins: 15 },
              { label: '+30 min', mins: 30 },
              { label: '+1 hour', mins: 60 },
              { label: '+2 hours', mins: 120 },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyQuickOffset(p.mins)}
                className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer transition"
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={applyTomorrowMorning}
              className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px] font-bold text-indigo-900 hover:bg-indigo-100 cursor-pointer transition"
            >
              Tomorrow 10:30 AM
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Callback Date *
              </label>
              <input
                type="date"
                required
                min={toLocalDateStr(new Date())}
                value={callbackDate}
                onChange={(e) => setCallbackDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-bold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-600"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Exact Time *
              </label>
              <input
                type="time"
                required
                value={callbackTime}
                onChange={(e) => setCallbackTime(e.target.value)}
                className="w-full px-3 py-2 text-xs font-bold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-600"
              />
            </div>
          </div>
        </div>

        {/* 3. Pending Notes */}
        <div className="space-y-1">
          <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
            Pending Remarks (Visible to You &amp; Booking Salesperson) <span className="text-red-500">*</span>
          </label>
          <textarea
            rows={2}
            required
            maxLength={350}
            value={pendingNotes}
            onChange={(e) => setPendingNotes(e.target.value)}
            placeholder="e.g. Phone ringing, customer was driving and asked to call back at 4:00 PM to confirm COD order..."
            className="w-full px-3 py-2 text-xs bg-white text-slate-900 placeholder:text-slate-400 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-600 font-medium"
          />
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 text-[11px] text-emerald-900">
          <BellRing className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
          <span>
            At the scheduled time, a <strong>live popup + chime</strong> will alert you to call this customer and approve directly from <strong>Pending Sheet</strong>. The booking salesperson will also see <strong>Approval Pending</strong> live on their desk.
          </span>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            icon={<CheckCircle2 className="h-3.5 w-3.5" />}
            className="bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
          >
            Set Pending &amp; Arm Reminder
          </Button>
        </div>
      </form>
    </Modal>
  );
}
