'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { useNotifications } from '../../context/notification-context';
import { getRoleDisplayName } from '../../lib/role-labels';
import { getPaymentModeShortLabel } from '../../lib/payment-mode';
import { Button } from '../ui/button';
import {
  MessageSquare,
  Send,
  Search,
  RefreshCw,
  Check,
  CheckCheck,
  Package,
  X,
  ArrowLeft,
  AlertCircle,
  Sparkles,
  UserCircle2,
} from 'lucide-react';

interface ContactItem {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  fullName: string;
  role: string;
  lastLoginAt?: string | null;
  unreadCount: number;
  lastMessage: {
    body: string;
    createdAt: string;
    fromMe: boolean;
    orderNumber: string | null;
  } | null;
}

interface MessageOrderChip {
  id: string;
  orderNumber: string;
  status: string;
  totalAmount: number | string;
  paymentMode?: string;
  advancePayment?: number | string;
  customer?: {
    fullName?: string;
    phoneNumber?: string;
  };
}

interface ChatMessage {
  id: string;
  senderId: string;
  recipientId: string;
  orderId?: string | null;
  body: string;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
  sender: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    role: string;
  };
  order?: MessageOrderChip | null;
}

interface TeamMessengerProps {
  panelContext: 'SALES' | 'APPROVAL' | 'ADMIN';
  basePath: '/sales/messages' | '/approval/messages' | '/admin/messages';
}

const QUICK_REPLIES: Record<'SALES' | 'APPROVAL' | 'ADMIN', string[]> = {
  APPROVAL: [
    'Customer not answering — please call and confirm',
    'Please confirm complete address & pincode',
    'Please confirm advance payment details',
    'Verified & approved — sent to billing desk',
  ],
  SALES: [
    'Customer is ready for verification call now',
    'Advance payment received — please check & approve',
    'Updated customer address / price — please recheck',
    'Please prioritize this order approval today',
  ],
  ADMIN: [
    'Please share status update on this order',
    'Verified — approved to proceed',
    'Please coordinate and close this order today',
  ],
};

function formatIstTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatIstDayLabel(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const yest = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const targetStr = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (targetStr === todayStr) return 'Today';
  if (targetStr === yest) return 'Yesterday';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'M';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function TeamMessenger({ panelContext, basePath }: TeamMessengerProps) {
  const { user } = useAuth();
  const { markPathAsRead } = useNotifications();
  const searchParams = useSearchParams();

  const initialPeerId = searchParams?.get('with') || '';
  const initialOrderId = searchParams?.get('orderId') || '';

  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPeerId, setSelectedPeerId] = useState<string>(initialPeerId);
  const [activePeer, setActivePeer] = useState<ContactItem | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threadOrders, setThreadOrders] = useState<MessageOrderChip[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>(initialOrderId);
  const [draftBody, setDraftBody] = useState('');

  const [loadingContacts, setLoadingContacts] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobileShowChat, setMobileShowChat] = useState(Boolean(initialPeerId));

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const appliedUrlOrderRef = useRef(false);

  const loadContacts = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoadingContacts(true);
      const res = await apiClient.get('/messages/contacts');
      const list: ContactItem[] = res.data?.contacts || [];
      setContacts(list);
      setTotalUnread(Number(res.data?.totalUnread || 0));

      setSelectedPeerId((current) => {
        if (current && list.some((c) => c.id === current)) return current;
        if (initialPeerId && list.some((c) => c.id === initialPeerId)) return initialPeerId;
        if (list.length > 0) return list[0].id;
        return '';
      });
    } catch (err: any) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoadingContacts(false);
    }
  }, [initialPeerId]);

  const loadThread = useCallback(
    async (peerId: string, silent = false) => {
      if (!peerId) return;
      try {
        if (!silent) setLoadingThread(true);
        const [threadRes, ordersRes] = await Promise.all([
          apiClient.get(`/messages/thread/${peerId}?limit=100`),
          apiClient.get(`/messages/thread/${peerId}/orders`).catch(() => ({ data: { orders: [] } })),
        ]);
        setMessages(threadRes.data?.messages || []);
        if (threadRes.data?.peer) {
          setActivePeer((prev) => ({
            ...(prev || { unreadCount: 0, lastMessage: null }),
            ...threadRes.data.peer,
            unreadCount: 0,
          }));
        }
        const fetchedOrders: MessageOrderChip[] = ordersRes.data?.orders || [];
        setThreadOrders(fetchedOrders);
        if (!appliedUrlOrderRef.current && initialOrderId) {
          if (fetchedOrders.some((o) => o.id === initialOrderId)) {
            setSelectedOrderId(initialOrderId);
          }
          appliedUrlOrderRef.current = true;
        }
        // Clear sidebar unread count for this contact locally
        setContacts((prev) =>
          prev.map((c) => (c.id === peerId ? { ...c, unreadCount: 0 } : c)),
        );
      } catch (err: any) {
        if (!silent) setError(getErrorMessage(err));
      } finally {
        if (!silent) setLoadingThread(false);
      }
    },
    [initialOrderId],
  );

  // Initial load & clear notification badge for messages route
  useEffect(() => {
    loadContacts(false);
    markPathAsRead(basePath);
  }, [loadContacts, markPathAsRead, basePath]);

  // Sync URL ?with= parameter if user clicks a notification toast while already on /messages
  useEffect(() => {
    if (initialPeerId) {
      setSelectedPeerId(initialPeerId);
      setMobileShowChat(true);
    }
  }, [initialPeerId]);

  // Load selected thread whenever active contact changes
  useEffect(() => {
    if (selectedPeerId) {
      loadThread(selectedPeerId, false);
    } else {
      setMessages([]);
      setActivePeer(null);
      setThreadOrders([]);
    }
  }, [selectedPeerId, loadThread]);

  // Auto-scroll to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedPeerId]);

  // Real-time SSE push listener + 10s silent sync for read receipts
  useEffect(() => {
    const handleLiveMessage = () => {
      loadContacts(true);
      if (selectedPeerId) {
        loadThread(selectedPeerId, true);
      }
      markPathAsRead(basePath);
    };

    window.addEventListener('melayurveda:internal-message', handleLiveMessage);
    const interval = setInterval(() => {
      loadContacts(true);
      if (selectedPeerId) {
        loadThread(selectedPeerId, true);
      }
    }, 10000);

    return () => {
      window.removeEventListener('melayurveda:internal-message', handleLiveMessage);
      clearInterval(interval);
    };
  }, [selectedPeerId, loadContacts, loadThread, markPathAsRead, basePath]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.employeeCode.toLowerCase().includes(q) ||
        getRoleDisplayName(c.role as any).toLowerCase().includes(q),
    );
  }, [contacts, searchQuery]);

  const currentContact = useMemo(
    () => contacts.find((c) => c.id === selectedPeerId) || activePeer,
    [contacts, selectedPeerId, activePeer],
  );

  const attachedOrderPreview = useMemo(
    () => threadOrders.find((o) => o.id === selectedOrderId) || null,
    [threadOrders, selectedOrderId],
  );

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedPeerId || !draftBody.trim() || isSending) return;

    setIsSending(true);
    setError(null);
    try {
      const res = await apiClient.post('/messages', {
        recipientId: selectedPeerId,
        body: draftBody.trim(),
        orderId: selectedOrderId || undefined,
      });
      const created: ChatMessage = res.data;
      setMessages((prev) => [...prev, created]);
      setDraftBody('');
      setSelectedOrderId('');
      loadContacts(true);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSending(false);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const headerSubtitle =
    panelContext === 'APPROVAL'
      ? 'Direct real-time coordination with Sales Consultants, Resell Team & Admin Control'
      : panelContext === 'ADMIN'
      ? 'Direct executive messaging with Sales, Resell & Confirmation (Approval) Teams'
      : 'Direct real-time coordination with Confirmation (Approval) Team & Admin Control';

  return (
    <div className="space-y-4">
      {/* Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-emerald-900/15 bg-gradient-to-r from-[#072015] via-[#0b3321] to-[#071f14] px-5 py-4 text-white shadow-md">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 border border-amber-300/40 text-amber-300">
            <MessageSquare className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-extrabold tracking-tight">
                {panelContext === 'APPROVAL'
                  ? 'Sales ↔ Approval Messages'
                  : panelContext === 'ADMIN'
                  ? 'Team Communication Hub'
                  : 'Approval ↔ Sales Messages'}
              </h2>
              {totalUnread > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-emerald-950">
                  {totalUnread} Unread
                </span>
              )}
            </div>
            <p className="text-[11px] text-emerald-200/90 mt-0.5">{headerSubtitle}</p>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            loadContacts(false);
            if (selectedPeerId) loadThread(selectedPeerId, false);
          }}
          className="bg-white/10 text-white border border-white/20 hover:bg-white/20"
          icon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Sync Messages
        </Button>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-rose-700 hover:text-rose-950">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 2-Pane Messenger Container */}
      <div className="grid grid-cols-1 lg:grid-cols-12 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden h-[calc(100vh-245px)] min-h-[540px]">
        {/* LEFT PANE: Contacts */}
        <div
          className={`lg:col-span-4 border-r border-slate-200 flex flex-col bg-slate-50/70 min-h-0 ${
            mobileShowChat ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-3 border-b border-slate-200 bg-white">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search teammate or code..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loadingContacts ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading team directory...</div>
            ) : filteredContacts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No matching teammates available.
              </div>
            ) : (
              filteredContacts.map((contact) => {
                const isSelected = contact.id === selectedPeerId;
                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => {
                      setSelectedPeerId(contact.id);
                      setMobileShowChat(true);
                      setError(null);
                    }}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-3 transition cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/90 border-l-4 border-l-emerald-700'
                        : 'hover:bg-white border-l-4 border-l-transparent'
                    }`}
                  >
                    <div
                      className={`h-10 w-10 shrink-0 rounded-xl flex items-center justify-center text-xs font-extrabold border ${
                        isSelected
                          ? 'bg-emerald-800 text-amber-300 border-emerald-900'
                          : 'bg-white text-emerald-900 border-slate-200'
                      }`}
                    >
                      {getInitials(contact.fullName)}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {contact.fullName}
                        </span>
                        {contact.lastMessage?.createdAt && (
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {formatIstTime(contact.lastMessage.createdAt)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[10px] font-mono font-semibold text-slate-500">
                          {contact.employeeCode}
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold uppercase tracking-wider bg-slate-200/70 text-slate-700 truncate">
                          {getRoleDisplayName(contact.role as any)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-1">
                        <p className="text-[11px] text-slate-600 truncate">
                          {contact.lastMessage ? (
                            <>
                              {contact.lastMessage.fromMe && (
                                <span className="font-semibold text-emerald-700">You: </span>
                              )}
                              {contact.lastMessage.orderNumber && (
                                <span className="font-mono text-[10px] font-bold text-teal-800 mr-1">
                                  [{contact.lastMessage.orderNumber}]
                                </span>
                              )}
                              {contact.lastMessage.body}
                            </>
                          ) : (
                            <span className="italic text-slate-400">No messages yet — start conversation</span>
                          )}
                        </p>

                        {contact.unreadCount > 0 && (
                          <span className="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">
                            {contact.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT PANE: Active Conversation */}
        <div
          className={`lg:col-span-8 flex flex-col min-h-0 bg-[#f6f9f7] ${
            mobileShowChat ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!currentContact ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400">
              <UserCircle2 className="h-12 w-12 text-slate-300 mb-2" />
              <p className="text-sm font-bold text-slate-600">Select a teammate to start messaging</p>
              <p className="text-xs text-slate-400 mt-1">
                Messages are delivered in real time with optional order reference tagging.
              </p>
            </div>
          ) : (
            <>
              {/* Active Chat Header */}
              <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowChat(false)}
                    className="lg:hidden rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                    title="Back to Contacts"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>

                  <div className="h-9 w-9 shrink-0 rounded-xl bg-emerald-900 text-amber-300 font-extrabold text-xs flex items-center justify-center">
                    {getInitials(currentContact.fullName)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900 truncate">
                        {currentContact.fullName}
                      </h3>
                      <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                        {currentContact.employeeCode}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {getRoleDisplayName(currentContact.role as any)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => loadThread(currentContact.id, false)}
                  className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
                  title="Refresh Thread"
                >
                  <RefreshCw className={`h-4 w-4 ${loadingThread ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Messages Feed */}
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
                {loadingThread && messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    Loading conversation...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center">
                    <div className="inline-flex items-center gap-2 rounded-full bg-white border border-slate-200 px-4 py-2 text-xs text-slate-600 shadow-2xs">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                      <span>
                        Start a direct conversation with <strong>{currentContact.fullName}</strong>.
                      </span>
                    </div>
                  </div>
                ) : (
                  messages.map((msg, idx) => {
                    const isMine = msg.senderId === user?.id;
                    const dayLabel = formatIstDayLabel(msg.createdAt);
                    const prevDayLabel =
                      idx > 0 ? formatIstDayLabel(messages[idx - 1].createdAt) : '';
                    const showDayDivider = dayLabel !== prevDayLabel;

                    return (
                      <React.Fragment key={msg.id}>
                        {showDayDivider && (
                          <div className="flex justify-center my-2">
                            <span className="px-3 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-200/80 text-slate-600">
                              {dayLabel}
                            </span>
                          </div>
                        )}

                        <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`max-w-[82%] sm:max-w-[72%] rounded-2xl px-3.5 py-2.5 shadow-2xs ${
                              isMine
                                ? 'bg-emerald-900 text-white rounded-br-sm'
                                : 'bg-white text-slate-900 border border-slate-200 rounded-bl-sm'
                            }`}
                          >
                            {!isMine && (
                              <div className="text-[10px] font-bold text-emerald-800 mb-1">
                                {msg.sender.firstName} {msg.sender.lastName} ({msg.sender.employeeCode})
                              </div>
                            )}

                            {/* Optional Tagged Order Reference Chip */}
                            {msg.order && (
                              <div
                                className={`mb-2 rounded-xl px-2.5 py-1.5 text-[10.5px] border flex flex-wrap items-center gap-x-2 gap-y-0.5 ${
                                  isMine
                                    ? 'bg-emerald-950/70 border-emerald-700 text-emerald-100'
                                    : 'bg-teal-50/80 border-teal-200 text-teal-950'
                                }`}
                              >
                                <span className="inline-flex items-center gap-1 font-mono font-extrabold">
                                  <Package className="h-3 w-3 shrink-0" />
                                  {msg.order.orderNumber}
                                </span>
                                {msg.order.customer?.fullName && (
                                  <span className="font-semibold">• {msg.order.customer.fullName}</span>
                                )}
                                <span className="font-mono font-bold">
                                  • ₹{Number(msg.order.totalAmount || 0).toLocaleString('en-IN')}
                                </span>
                                <span className="uppercase text-[9.5px] font-bold opacity-85">
                                  ({getPaymentModeShortLabel(msg.order.paymentMode)}
                                  {msg.order.paymentMode === 'ADVANCE_PAYMENT' &&
                                  Number(msg.order.advancePayment || 0) > 0
                                    ? ` • Adv ₹${Number(msg.order.advancePayment).toLocaleString('en-IN')}`
                                    : ''}
                                  )
                                </span>
                              </div>
                            )}

                            {/* Plain-text Message Body (100% XSS Safe) */}
                            <p className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                              {msg.body}
                            </p>

                            <div
                              className={`mt-1 flex items-center justify-end gap-1 text-[9.5px] font-mono ${
                                isMine ? 'text-emerald-200/80' : 'text-slate-400'
                              }`}
                            >
                              <span>{formatIstTime(msg.createdAt)}</span>
                              {isMine &&
                                (msg.isRead ? (
                                  <CheckCheck className="h-3 w-3 text-amber-300" />
                                ) : (
                                  <Check className="h-3 w-3 text-emerald-300/80" />
                                ))}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer Area */}
              <form
                onSubmit={handleSendMessage}
                className="border-t border-slate-200 bg-white p-3 space-y-2 shrink-0"
              >
                {/* Quick-Reply Templates */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {QUICK_REPLIES[panelContext].map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      onClick={() => setDraftBody(tpl)}
                      className="shrink-0 rounded-full border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-900 px-2.5 py-1 text-[10.5px] font-semibold text-slate-600 transition cursor-pointer"
                    >
                      {tpl}
                    </button>
                  ))}
                </div>

                {/* Optional 1-Click Order Tag Selector */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                    <Package className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                    <select
                      value={selectedOrderId}
                      onChange={(e) => setSelectedOrderId(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-800 focus:bg-white focus:border-emerald-700 focus:outline-none"
                    >
                      <option value="">Optional: Tag an Order for quick context...</option>
                      {threadOrders.map((ord) => (
                        <option key={ord.id} value={ord.id}>
                          {ord.orderNumber} — {ord.customer?.fullName || 'Customer'} (₹
                          {Number(ord.totalAmount || 0).toLocaleString('en-IN')} • {ord.status})
                        </option>
                      ))}
                    </select>
                  </div>

                  {attachedOrderPreview && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.5 text-[10.5px] font-bold text-teal-900">
                      <span className="font-mono">{attachedOrderPreview.orderNumber}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId('')}
                        className="text-teal-700 hover:text-teal-950"
                        title="Remove order tag"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </div>

                {/* Message Input + Send */}
                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    maxLength={1500}
                    value={draftBody}
                    onChange={(e) => setDraftBody(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder={`Message ${currentContact.fullName}... (Enter to send, Shift+Enter for new line)`}
                    className="flex-1 resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    isLoading={isSending}
                    disabled={!draftBody.trim() || isSending}
                    className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold px-4 py-2.5 rounded-xl shrink-0"
                    icon={<Send className="h-4 w-4" />}
                  >
                    Send
                  </Button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
