'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { apiClient } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import {
  BellRing,
  PhoneCall,
  CheckCircle2,
  Clock,
  X,
  Truck,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';

function playFollowUpAlarmChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    const playTone = (freq: number, start: number, duration: number) => {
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

    playTone(784, 0, 0.22); // G5
    playTone(987.77, 0.16, 0.22); // B5
    playTone(1174.66, 0.32, 0.35); // D6
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Ignore autoplay/audio restrictions
  }
}

function readSessionSet(storageKey: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function writeSessionSet(storageKey: string, set: Set<string>) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(Array.from(set).slice(-100)));
  } catch {
    // Ignore storage quota / private-mode restrictions
  }
}

export function CourierFollowUpPopup() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const [dueReminders, setDueReminders] = useState<any[]>([]);
  const [dismissedKeys, setDismissedKeys] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const announcedKeysRef = useRef<Set<string>>(new Set());

  const cleanPath = (pathname || '').split('?')[0];
  const isCourierTrackingRoute =
    cleanPath === '/management' || cleanPath.startsWith('/management/');

  const dismissedStorageKey = user?.id ? `mel_courier_dismissed_${user.id}` : '';
  const announcedStorageKey = user?.id ? `mel_courier_announced_${user.id}` : '';

  // Hydrate dismissed & already-rung keys from sessionStorage so navigating sub-pages never re-rings
  useEffect(() => {
    if (!dismissedStorageKey || !announcedStorageKey) {
      setDismissedKeys({});
      announcedKeysRef.current = new Set();
      return;
    }
    const savedDismissed = readSessionSet(dismissedStorageKey);
    const map: Record<string, boolean> = {};
    savedDismissed.forEach((k) => {
      map[k] = true;
    });
    setDismissedKeys(map);
    announcedKeysRef.current = readSessionSet(announcedStorageKey);
  }, [dismissedStorageKey, announcedStorageKey]);

  const canPollCourierReminders =
    isCourierTrackingRoute &&
    isAuthenticated &&
    Boolean(user) &&
    (user?.role === 'MANAGEMENT' ||
      user?.role === 'SUPER_ADMIN' ||
      (Array.isArray(user?.extraPermissions) &&
        (user.extraPermissions.includes('COURIER_REMARKS') ||
          user.extraPermissions.includes('OFD_RETURNS'))));

  const fetchDueReminders = useCallback(async () => {
    if (!canPollCourierReminders) return;
    try {
      const res = await apiClient.get('/dispatch/remarks/due');
      const items: any[] = Array.isArray(res.data) ? res.data : [];
      setDueReminders(items);
    } catch {
      // Quietly ignore transient poll errors
    }
  }, [canPollCourierReminders]);

  useEffect(() => {
    if (!canPollCourierReminders) {
      setDueReminders([]);
      return;
    }

    fetchDueReminders();
    const timer = setInterval(fetchDueReminders, 10000); // Poll every 10 seconds inside Courier Tracking only
    return () => clearInterval(timer);
  }, [canPollCourierReminders, fetchDueReminders]);

  // Trigger instant refresh when a Courier Tracking follow-up SSE arrives
  useEffect(() => {
    if (!canPollCourierReminders) return;
    const handleReminderDue = (e: Event) => {
      const panel = (e as CustomEvent)?.detail?.panel;
      if (panel === 'COURIER') {
        fetchDueReminders();
      }
    };
    window.addEventListener('melayurveda:followup-reminder-due', handleReminderDue);
    return () =>
      window.removeEventListener('melayurveda:followup-reminder-due', handleReminderDue);
  }, [canPollCourierReminders, fetchDueReminders]);

  const activeReminders = dueReminders.filter((item) => {
    const key = `${item.id}_${item.followUpAt || ''}`;
    return !dismissedKeys[key];
  });

  const current = activeReminders[0] || null;

  // Trigger audio chime once per newly surfaced reminder key (persisted in sessionStorage)
  useEffect(() => {
    if (!canPollCourierReminders || !current) return;
    const key = `${current.id}_${current.followUpAt || ''}`;
    if (!announcedKeysRef.current.has(key)) {
      announcedKeysRef.current.add(key);
      if (announcedStorageKey) {
        writeSessionSet(announcedStorageKey, announcedKeysRef.current);
      }
      playFollowUpAlarmChime();
    }
  }, [canPollCourierReminders, current, announcedStorageKey]);

  if (!canPollCourierReminders || !current) return null;

  const customer = current.shipment?.order?.customer;
  const order = current.shipment?.order;
  const isCod = order?.paymentMode === 'CASH_ON_DELIVERY';
  const amount = order?.invoice?.grandTotal || order?.totalAmount || 0;
  const currentKey = `${current.id}_${current.followUpAt || ''}`;

  const minsLate = current.followUpAt
    ? Math.max(0, Math.floor((Date.now() - new Date(current.followUpAt).getTime()) / 60000))
    : 0;

  const handleDismiss = () => {
    setDismissedKeys((prev) => {
      const next = { ...prev, [currentKey]: true };
      if (dismissedStorageKey) {
        writeSessionSet(dismissedStorageKey, new Set(Object.keys(next).filter((k) => next[k])));
      }
      return next;
    });
  };

  const handleComplete = async () => {
    try {
      setBusyId(current.id);
      await apiClient.patch(`/dispatch/remarks/${current.id}/complete`, {});
      setDueReminders((prev) => prev.filter((item) => item.id !== current.id));
    } catch {
      // Ignore transient errors
    } finally {
      setBusyId(null);
    }
  };

  const handleSnooze = async (minutes: number) => {
    try {
      setBusyId(current.id);
      await apiClient.patch(`/dispatch/remarks/${current.id}/snooze`, {
        snoozeMinutes: minutes,
      });
      setDueReminders((prev) => prev.filter((item) => item.id !== current.id));
    } catch {
      // Ignore transient errors
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed bottom-5 right-4 sm:right-6 z-[60] max-w-md w-[calc(100vw-2rem)] animate-in fade-in slide-in-from-bottom-5 duration-200">
      <div className="rounded-2xl border-2 border-amber-500 bg-white shadow-2xl ring-4 ring-amber-500/20 overflow-hidden">
        {/* Pulsing Alarm Top Bar */}
        <div className="bg-gradient-to-r from-amber-600 to-red-600 px-4 py-2.5 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white" />
            </span>
            <BellRing className="w-4 h-4 shrink-0 animate-bounce" />
            <span className="text-xs font-black uppercase tracking-wider truncate">
              Courier Tracking Follow-Up
            </span>
            {activeReminders.length > 1 && (
              <span className="px-1.5 py-0.5 rounded-full bg-white/25 text-[10px] font-extrabold shrink-0">
                1 of {activeReminders.length}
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
          {/* Customer & Order Info */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-base font-black text-slate-900 truncate">
                {customer?.fullName || 'Client Follow-Up'}
              </h4>
              <div className="flex items-center gap-2 flex-wrap mt-0.5 text-xs">
                <span className="font-mono font-bold text-slate-700">
                  {order?.orderNumber || 'Order'}
                </span>
                <span className="text-slate-300">•</span>
                <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                  <Truck className="w-3 h-3 text-emerald-600" />
                  {current.shipment?.trackingAwb || 'AWB'}
                </span>
              </div>
            </div>

            <div className="text-right shrink-0">
              <span className="block text-sm font-black text-slate-900">
                ₹{Number(amount).toLocaleString('en-IN')}
              </span>
              <span
                className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                  isCod
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                }`}
              >
                {isCod ? 'COD' : 'PREPAID'}
              </span>
            </div>
          </div>

          {/* Scheduled Time Strip */}
          <div className="flex items-center justify-between gap-2 text-xs bg-red-50 border border-red-200 rounded-xl px-3 py-2">
            <div className="flex items-center gap-1.5 text-red-800 font-bold">
              <Clock className="w-3.5 h-3.5 text-red-600 shrink-0" />
              <span>
                Scheduled:{' '}
                {current.followUpAt
                  ? new Date(current.followUpAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true,
                    })
                  : 'Now'}
              </span>
            </div>
            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-red-600 text-white shrink-0">
              {minsLate <= 1 ? 'Due Now' : `${minsLate}m late`}
            </span>
          </div>

          {/* Saved Remark Box */}
          <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3 space-y-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-800 flex items-center gap-1">
              <AlertCircle className="w-3 h-3" />
              Saved Remark:
            </span>
            <p className="text-xs font-semibold text-slate-900 leading-relaxed">
              {current.remark}
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {customer?.phoneNumber && (
              <a
                href={`tel:${customer.phoneNumber}`}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm transition"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Call {customer.phoneNumber}</span>
              </a>
            )}
            <button
              type="button"
              disabled={busyId === current.id}
              onClick={handleComplete}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Mark Done</span>
            </button>
          </div>

          {/* Quick Snooze & Desk Link Row */}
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

            <button
              type="button"
              onClick={() => {
                handleDismiss();
                router.push('/management/follow-ups');
              }}
              className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900 hover:underline cursor-pointer"
            >
              <span>Open Desk</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
