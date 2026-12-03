'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { useNotifications } from '../../context/notification-context';
import {
  BellRing,
  PhoneCall,
  CheckCircle2,
  Clock,
  X,
  ExternalLink,
  CalendarClock,
  AlertCircle,
} from 'lucide-react';

function playSalesFollowUpChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    const tone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
      gain.gain.setValueAtTime(0.11, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + duration);
    };

    tone(659.25, 0, 0.2); // E5
    tone(880, 0.14, 0.22); // A5
    tone(1318.51, 0.28, 0.36); // E6
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export function SalesFollowUpPopup() {
  const { user, isAuthenticated } = useAuth();
  const { activeToast } = useNotifications();
  const router = useRouter();

  const [dueItems, setDueItems] = useState<any[]>([]);
  const [dismissedKeys, setDismissedKeys] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const announcedKeysRef = useRef<Set<string>>(new Set());

  const canPollFollowUps =
    isAuthenticated &&
    Boolean(user) &&
    (user?.role === 'SALESPERSON' ||
      user?.role === 'FOLLOWUP_EXECUTIVE' ||
      user?.role === 'SUPER_ADMIN' ||
      (Array.isArray(user?.extraPermissions) &&
        (user.extraPermissions.includes('SALES_LEADS') ||
          user.extraPermissions.includes('FOLLOWUP_CARE'))));

  const fetchDue = useCallback(async () => {
    if (!canPollFollowUps) return;
    try {
      const res = await apiClient.get('/follow-ups/due');
      setDueItems(Array.isArray(res.data) ? res.data : []);
    } catch {
      // Quiet fail on transient network issues
    }
  }, [canPollFollowUps]);

  // Poll every 10 seconds for exact-time popup triggering
  useEffect(() => {
    if (!canPollFollowUps) {
      setDueItems([]);
      return;
    }

    fetchDue();
    const timer = setInterval(fetchDue, 10000);
    return () => clearInterval(timer);
  }, [canPollFollowUps, fetchDue]);

  // Also trigger instant fetch whenever an URGENT SSE notification arrives
  useEffect(() => {
    if (canPollFollowUps && activeToast?.type === 'URGENT') {
      fetchDue();
    }
  }, [canPollFollowUps, activeToast, fetchDue]);

  const activeItems = dueItems.filter((item) => {
    const key = `${item.kind}_${item.id}_${item.scheduledTime || ''}`;
    return !dismissedKeys[key];
  });

  const current = activeItems[0] || null;

  useEffect(() => {
    if (!current) return;
    const key = `${current.kind}_${current.id}_${current.scheduledTime || ''}`;
    if (!announcedKeysRef.current.has(key)) {
      announcedKeysRef.current.add(key);
      playSalesFollowUpChime();
    }
  }, [current]);

  if (!canPollFollowUps || !current) return null;

  const currentKey = `${current.kind}_${current.id}_${current.scheduledTime || ''}`;
  const isResell = current.kind === 'CUSTOMER_FOLLOWUP';
  const minsLate = current.scheduledTime
    ? Math.max(0, Math.floor((Date.now() - new Date(current.scheduledTime).getTime()) / 60000))
    : 0;

  const handleDismiss = () => {
    setDismissedKeys((prev) => ({ ...prev, [currentKey]: true }));
  };

  const handleComplete = async () => {
    if (isResell) {
      handleDismiss();
      router.push(current.targetLink || '/sales/customer-care');
      return;
    }
    try {
      setBusyId(current.id);
      await apiClient.patch(`/follow-ups/${current.id}/complete`, {});
      setDueItems((prev) => prev.filter((it) => it.id !== current.id));
    } catch {
      // Ignore transient errors
    } finally {
      setBusyId(null);
    }
  };

  const handleSnooze = async (minutes: number) => {
    try {
      setBusyId(current.id);
      const endpoint = isResell
        ? `/follow-ups/customer/${current.id}/snooze`
        : `/follow-ups/${current.id}/snooze`;
      await apiClient.patch(endpoint, { snoozeMinutes: minutes });
      setDueItems((prev) => prev.filter((it) => it.id !== current.id));
    } catch {
      // Ignore transient errors
    } finally {
      setBusyId(null);
    }
  };

  // Avoid overlapping CourierFollowUpPopup (bottom-right) for SUPER_ADMIN
  const positionClass =
    user?.role === 'SUPER_ADMIN'
      ? 'fixed bottom-5 left-4 sm:left-6'
      : 'fixed bottom-5 right-4 sm:right-6';

  return (
    <div
      className={`${positionClass} z-[60] max-w-md w-[calc(100vw-2rem)] animate-in fade-in slide-in-from-bottom-5 duration-200`}
    >
      <div className="rounded-2xl border-2 border-emerald-600 bg-white shadow-2xl ring-4 ring-emerald-500/20 overflow-hidden">
        {/* Pulsing Live Header */}
        <div className="bg-gradient-to-r from-[#0f3822] via-emerald-800 to-teal-700 px-4 py-2.5 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-400" />
            </span>
            <BellRing className="w-4 h-4 shrink-0 text-amber-300 animate-bounce" />
            <span className="text-xs font-black uppercase tracking-wider truncate">
              {isResell ? 'Resell Follow-Up Due' : 'Live Follow-Up Callback'}
            </span>
            {activeItems.length > 1 && (
              <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold shrink-0">
                1 of {activeItems.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            className="p-1 rounded-lg hover:bg-white/20 text-white transition cursor-pointer"
            title="Dismiss for now"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Popup Body */}
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-base font-black text-slate-900 truncate">
                  {current.customerName}
                </h4>
                {current.referenceCode && (
                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                    {current.referenceCode}
                  </span>
                )}
              </div>
              {current.subtitle && (
                <p className="text-xs text-slate-500 mt-0.5 truncate">{current.subtitle}</p>
              )}
            </div>

            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-red-600 text-white shrink-0">
              <CalendarClock className="w-3 h-3" />
              {minsLate <= 1 ? 'Due Now' : `${minsLate}m late`}
            </span>
          </div>

          {/* Scheduled Date & Time Strip */}
          <div className="flex items-center gap-2 text-xs bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-amber-950 font-bold">
            <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              Scheduled:{' '}
              {current.scheduledTime
                ? new Date(current.scheduledTime).toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                  })
                : 'Now'}
            </span>
          </div>

          {/* Reminder Notes */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1">
              <AlertCircle className="w-3 h-3 text-emerald-700" />
              Reminder Notes:
            </span>
            <p className="text-xs font-semibold text-slate-900 leading-relaxed">
              {current.reminderNotes}
            </p>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {current.phoneNumber && (
              <a
                href={`tel:${current.phoneNumber}`}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-sm transition"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Call {current.phoneNumber}</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                handleDismiss();
                router.push(current.targetLink || '/sales/calling');
              }}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
            >
              <span>{isResell ? 'Open Resell Desk' : 'Open Calling'}</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>

          {/* Quick Snooze & Complete Row */}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400 font-semibold">Snooze:</span>
              <button
                type="button"
                disabled={busyId === current.id}
                onClick={() => handleSnooze(15)}
                className="px-2 py-1 rounded-md bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-900 font-bold transition cursor-pointer"
              >
                +15m
              </button>
              <button
                type="button"
                disabled={busyId === current.id}
                onClick={() => handleSnooze(60)}
                className="px-2 py-1 rounded-md bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-900 font-bold transition cursor-pointer"
              >
                +1 hr
              </button>
            </div>

            <div className="flex items-center gap-2">
              {!isResell && (
                <button
                  type="button"
                  disabled={busyId === current.id}
                  onClick={handleComplete}
                  className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900 hover:underline cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Mark Done</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  handleDismiss();
                  router.push(current.agendaLink || '/sales/follow-ups');
                }}
                className="font-bold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
              >
                All Agenda →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
