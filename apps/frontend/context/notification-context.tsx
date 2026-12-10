'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, getAccessToken } from '../lib/api-client';
import { useAuth } from './auth-context';

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  createdAt: string;
  link?: string;
}

interface NotificationContextType {
  notifications: NotificationItem[];
  unreadCount: number;
  unreadCountByPath: Record<string, number>;
  activeToast: NotificationItem | null;
  isLoading: boolean;
  fetchNotifications: () => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  markPathAsRead: (path: string) => Promise<void>;
  dismissToast: () => void;
  navigateToNotification: (notif: NotificationItem) => void;
  hasUnreadForPath: (path: string) => boolean;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

const PANEL_ROOT_PATHS = new Set(['/admin', '/sales', '/approval', '/management', '/billing', '/pending']);

// Synthesize pleasant ambient notification sound using native Web Audio API and release AudioContext afterward
function playNotificationChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gainNode = ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc1.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(880, ctx.currentTime + 0.1);
    osc2.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.3); // D6

    gainNode.gain.setValueAtTime(0.08, ctx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(ctx.destination);

    osc1.start(ctx.currentTime);
    osc2.start(ctx.currentTime + 0.08);
    osc1.stop(ctx.currentTime + 0.45);
    osc2.stop(ctx.currentTime + 0.45);
    osc2.onended = () => {
      ctx.close().catch(() => {});
    };
  } catch {
    // Ignore audio permission or context restrictions
  }
}

function detectFollowUpReminderPanel(
  notif: NotificationItem,
): 'COURIER' | 'SALES' | 'RESELL' | 'APPROVAL' | null {
  if (notif.type !== 'URGENT') return null;
  const link = notif.link || '';
  const title = notif.title || '';
  if (link.startsWith('/management/follow-ups')) return 'COURIER';
  if (link.startsWith('/approval')) return 'APPROVAL';
  if (link.startsWith('/sales/customer-care')) return 'RESELL';
  if (link.startsWith('/sales/calling') || link.startsWith('/sales/follow-ups')) return 'SALES';
  if (title.startsWith('⏰')) {
    const lower = title.toLowerCase();
    if (lower.includes('approval')) return 'APPROVAL';
    return lower.includes('resell') ? 'RESELL' : 'SALES';
  }
  return null;
}

function isOrderOrDelhiverySyncNotification(notif: NotificationItem): boolean {
  const link = notif.link || '';
  if (
    link.startsWith('/billing') ||
    link.startsWith('/management/dispatch') ||
    link.startsWith('/management/invoices') ||
    link.startsWith('/sales/orders') ||
    link.startsWith('/sales/leads') ||
    link.startsWith('/sales/follow-ups')
  ) {
    return true;
  }
  return /delhivery|cancelled|canceled|rejected|disqualified|sent back|rectification|returned|rto|label voided|label cancelled/i.test(
    `${notif.title || ''} ${notif.message || ''}`,
  );
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const router = useRouter();

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [unreadCountByPath, setUnreadCountByPath] = useState<Record<string, number>>({});
  const [activeToast, setActiveToast] = useState<NotificationItem | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const eventSourceRef = useRef<EventSource | null>(null);
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const seenSyncNotifIdsRef = useRef<Set<string>>(new Set());
  const hasHydratedNotifsRef = useRef<boolean>(false);

  const emitOrderStatusSyncEvent = useCallback((notif: NotificationItem) => {
    if (typeof window === 'undefined') return;
    if (!isOrderOrDelhiverySyncNotification(notif)) return;
    if (notif.id && seenSyncNotifIdsRef.current.has(notif.id)) return;
    if (notif.id) seenSyncNotifIdsRef.current.add(notif.id);
    window.dispatchEvent(
      new CustomEvent('melayurveda:order-status-updated', {
        detail: notif,
      }),
    );
  }, []);

  // Fetch full notification list and unread summary from API
  const fetchNotifications = useCallback(async () => {
    if (!user) return;
    try {
      setIsLoading(true);
      const [listRes, summaryRes] = await Promise.all([
        apiClient.get('/notifications?limit=15'),
        apiClient.get('/notifications/unread-summary'),
      ]);

      const items: NotificationItem[] = listRes.data?.data || [];
      const summary = summaryRes.data || { totalUnread: 0, byPath: {} };

      if (!hasHydratedNotifsRef.current) {
        items.forEach((n) => {
          if (n.id) seenSyncNotifIdsRef.current.add(n.id);
        });
        hasHydratedNotifsRef.current = true;
      } else {
        for (const item of items) {
          if (!item.isRead && item.id && !seenSyncNotifIdsRef.current.has(item.id)) {
            emitOrderStatusSyncEvent(item);
          }
        }
      }

      setNotifications(items);
      setUnreadCount(summary.totalUnread ?? listRes.data?.meta?.unreadCount ?? 0);
      setUnreadCountByPath(summary.byPath || {});
    } catch {
      // Quiet fail on network transient issues
    } finally {
      setIsLoading(false);
    }
  }, [user, emitOrderStatusSyncEvent]);

  // Display floating toast banner
  const triggerToast = useCallback((notif: NotificationItem) => {
    playNotificationChime();
    setActiveToast(notif);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => {
      setActiveToast(null);
    }, 7000); // Auto dismiss after 7 seconds
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setActiveToast(null);
  }, []);

  // Connect to live SSE stream and reconnect automatically whenever access JWT refreshes
  useEffect(() => {
    if (!user) {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      setNotifications([]);
      setUnreadCount(0);
      setUnreadCountByPath({});
      return;
    }

    fetchNotifications();

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100/api/v1';
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let consecutiveErrors = 0;
    let isCancelled = false;

    const connectEventSource = async () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (isCancelled || !getAccessToken() || typeof window === 'undefined' || !window.EventSource) return;

      try {
        // Exchange Bearer token via POST for a 30-second single-use SSE ticket (never put reusable JWTs in URLs)
        const ticketRes = await apiClient.post('/notifications/stream-ticket');
        const ticket = ticketRes.data?.ticket;
        if (isCancelled || !ticket) return;

        const streamUrl = `${apiUrl}/notifications/stream?ticket=${encodeURIComponent(ticket)}`;
        const es = new EventSource(streamUrl);
        eventSourceRef.current = es;

        es.onopen = () => {
          consecutiveErrors = 0;
        };

        es.onmessage = (event) => {
          consecutiveErrors = 0;
          try {
            const parsed = JSON.parse(event.data);
            if (parsed.type === 'NOTIFICATION' && parsed.payload) {
              const newNotif: NotificationItem = parsed.payload;

              // Prepend to notifications list
              setNotifications((prev) => [newNotif, ...prev.filter((n) => n.id !== newNotif.id)]);
              setUnreadCount((prev) => prev + 1);

              if (newNotif.link) {
                setUnreadCountByPath((prev) => ({
                  ...prev,
                  [newNotif.link!]: (prev[newNotif.link!] || 0) + 1,
                }));
              }

              // Trigger real-time refresh for Billing, Dispatch, Admin Invoices & Sales Orders on Delhivery / cancellation events
              emitOrderStatusSyncEvent(newNotif);

              // Trigger instant chat refresh if an internal Sales <-> Approval message arrived
              if (newNotif.link && newNotif.link.includes('/messages')) {
                window.dispatchEvent(
                  new CustomEvent('melayurveda:internal-message', {
                    detail: { notification: newNotif },
                  }),
                );
              }

              // Scheduled follow-up reminders are sounded & rendered exclusively by the matching panel's popup
              const followUpPanel = detectFollowUpReminderPanel(newNotif);
              if (followUpPanel) {
                window.dispatchEvent(
                  new CustomEvent('melayurveda:followup-reminder-due', {
                    detail: { panel: followUpPanel, notification: newNotif },
                  }),
                );
              } else {
                triggerToast(newNotif);
              }
            }
          } catch {
            // Ignore heartbeat or non-json message
          }
        };

        es.onerror = () => {
          // Close stale EventSource and request a fresh single-use SSE ticket with bounded backoff
          es.close();
          if (eventSourceRef.current === es) {
            eventSourceRef.current = null;
          }
          if (isCancelled) return;
          consecutiveErrors += 1;
          const delayMs = Math.min(30_000, 3000 * Math.pow(2, Math.min(consecutiveErrors - 1, 3)));
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            void connectEventSource();
          }, delayMs);
        };
      } catch {
        // SSE not supported, ticket expired, or transient network hiccup — retry with bounded backoff
        if (isCancelled) return;
        consecutiveErrors += 1;
        const delayMs = Math.min(30_000, 3000 * Math.pow(2, Math.min(consecutiveErrors - 1, 3)));
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          void connectEventSource();
        }, delayMs);
      }
    };

    void connectEventSource();

    const handleTokenRefreshed = () => {
      if (getAccessToken() && !eventSourceRef.current) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        void connectEventSource();
      }
    };
    window.addEventListener('melayurveda:token-refreshed', handleTokenRefreshed);

    // Resilient fallback polling every 12 seconds to ensure zero missed notifications
    const pollInterval = setInterval(() => {
      fetchNotifications();
    }, 12000);

    return () => {
      isCancelled = true;
      window.removeEventListener('melayurveda:token-refreshed', handleTokenRefreshed);
      clearInterval(pollInterval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };
  }, [user, fetchNotifications, triggerToast, emitOrderStatusSyncEvent]);

  const markAsRead = async (id: string) => {
    try {
      await apiClient.patch(`/notifications/${id}/read`);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));

      // Recalculate unreadCountByPath
      const targetNotif = notifications.find((n) => n.id === id);
      if (targetNotif?.link) {
        setUnreadCountByPath((prev) => {
          const current = prev[targetNotif.link!] || 0;
          if (current <= 1) {
            const next = { ...prev };
            delete next[targetNotif.link!];
            return next;
          }
          return { ...prev, [targetNotif.link!]: current - 1 };
        });
      }
    } catch {
      // Ignore transient errors
    }
  };

  const markAllAsRead = async () => {
    try {
      await apiClient.patch('/notifications/read-all');
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
      setUnreadCountByPath({});
    } catch {
      // Ignore transient errors
    }
  };

  const markPathAsRead = async (path: string) => {
    if (!path) return;
    const isRoot = PANEL_ROOT_PATHS.has(path);
    try {
      await apiClient.patch('/notifications/mark-path-read', { path });
      setNotifications((prev) =>
        prev.map((n) =>
          n.link && (isRoot ? n.link === path : n.link.startsWith(path))
            ? { ...n, isRead: true }
            : n,
        ),
      );
      setUnreadCountByPath((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      // Refresh count
      const summaryRes = await apiClient.get('/notifications/unread-summary');
      if (summaryRes.data) {
        setUnreadCount(summaryRes.data.totalUnread || 0);
        setUnreadCountByPath(summaryRes.data.byPath || {});
      }
    } catch {
      // Ignore transient errors
    }
  };

  // One-click contextual redirection: marks as read & navigates
  const navigateToNotification = (notif: NotificationItem) => {
    dismissToast();
    if (!notif.isRead) {
      markAsRead(notif.id);
    }
    if (notif.link) {
      router.push(notif.link);
    }
  };

  // Helper to check if a navigation route has any unread alerts (exact match for panel root dashboards)
  const hasUnreadForPath = (path: string): boolean => {
    if (unreadCountByPath[path] && unreadCountByPath[path] > 0) return true;
    if (PANEL_ROOT_PATHS.has(path)) return false;
    for (const [k, v] of Object.entries(unreadCountByPath)) {
      if (v > 0 && k.startsWith(path)) return true;
    }
    return false;
  };

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        unreadCountByPath,
        activeToast,
        isLoading,
        fetchNotifications,
        markAsRead,
        markAllAsRead,
        markPathAsRead,
        dismissToast,
        navigateToNotification,
        hasUnreadForPath,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return context;
}
