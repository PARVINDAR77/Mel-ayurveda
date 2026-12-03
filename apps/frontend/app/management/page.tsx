'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { StatCard } from '../../components/ui/stat-card';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { CourierRemarkModal } from '../../components/operations/courier-remark-modal';
import { openCourierClientHistorySearch } from '../../components/operations/courier-client-history-modal';
import {
  Truck,
  CalendarClock,
  RotateCcw,
  BellRing,
  CheckCircle2,
  PhoneCall,
  RefreshCw,
  AlertTriangle,
  ArrowRight,
  Clock,
  MessageSquarePlus,
  DollarSign,
  Search,
} from 'lucide-react';

export default function CourierTrackingDashboardPage() {
  const { user } = useAuth();
  const [ofdStats, setOfdStats] = useState<any>({
    totalOfd: 0,
    confirmedDelivered: 0,
    rescheduled: 0,
    refused: 0,
    totalCodCollected: 0,
    confirmationRate: 0,
  });
  const [rtoStats, setRtoStats] = useState<any>({
    pendingCalls: 0,
    totalReturns: 0,
    recoveredCount: 0,
    restockedCount: 0,
  });
  const [remarkStats, setRemarkStats] = useState<any>({
    totalRemarks: 0,
    dueNowCount: 0,
    scheduledTodayCount: 0,
    upcomingCount: 0,
    openFollowUpsCount: 0,
    completedCount: 0,
  });
  const [upcomingFollowUps, setUpcomingFollowUps] = useState<any[]>([]);
  const [recentShipments, setRecentShipments] = useState<any[]>([]);
  const [remarkTargetShipment, setRemarkTargetShipment] = useState<any | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDashboard = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [ofdRes, rtoRes, remStatsRes, remListRes, queueRes] = await Promise.all([
        apiClient.get('/dispatch/ofd/stats').catch(() => ({ data: null })),
        apiClient.get('/returns/stats').catch(() => ({ data: null })),
        apiClient.get('/dispatch/remarks/stats').catch(() => ({ data: null })),
        apiClient.get('/dispatch/remarks?filter=OPEN_FOLLOWUPS&limit=8').catch(() => ({ data: { data: [] } })),
        apiClient.get('/dispatch/ofd/queue?limit=8').catch(() => ({ data: { data: [] } })),
      ]);

      if (ofdRes.data) setOfdStats(ofdRes.data);
      if (rtoRes.data) setRtoStats(rtoRes.data);
      if (remStatsRes.data) setRemarkStats(remStatsRes.data);
      setUpcomingFollowUps(remListRes.data?.data || []);
      setRecentShipments(queueRes.data?.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  const activeRtoCount =
    rtoStats?.pendingCalls ?? rtoStats?.totalPending ?? rtoStats?.totalReturns ?? ofdStats?.refused ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-forest-800 uppercase tracking-widest">
              {user?.employeeCode || 'MEL-MGT-001'}
            </span>
            <Badge variant="role">Panel 05: Courier Tracking</Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Courier Tracking &amp; Delivery Calling Dashboard
          </h2>
          <p className="text-xs text-slate-500">
            Track Out-for-Delivery parcels, resolve NDR &amp; Re-attempts, manage RTO orders, and follow up with scheduled live client reminders.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="gold"
            size="sm"
            onClick={() => openCourierClientHistorySearch('', 'ALL')}
            icon={<Search className="h-3.5 w-3.5" />}
          >
            Search Client History
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchDashboard}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Link href="/management/ofd">
            <Button
              variant="primary"
              size="sm"
              icon={<PhoneCall className="h-3.5 w-3.5" />}
            >
              Start OFD Calling
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Due Follow-Up Alert Banner */}
      {remarkStats.dueNowCount > 0 && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-amber-500 text-white shrink-0 animate-pulse">
              <BellRing className="h-5 w-5" />
            </div>
            <div>
              <h4 className="text-sm font-black text-amber-950">
                {remarkStats.dueNowCount} Client Follow-Up Reminder(s) Due Now!
              </h4>
              <p className="text-xs text-amber-800 mt-0.5">
                Scheduled callbacks have reached their reminder time. Open Remark &amp; Follow-up to call clients immediately.
              </p>
            </div>
          </div>
          <Link href="/management/follow-ups">
            <Button variant="gold" size="sm" icon={<ArrowRight className="h-3.5 w-3.5" />}>
              Open Due Follow-ups
            </Button>
          </Link>
        </div>
      )}

      {/* Top 4 Courier Tracking KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Out for Delivery"
          value={ofdStats.totalOfd ?? 0}
          subtitle={`${ofdStats.confirmedDelivered ?? 0} confirmed (${ofdStats.confirmationRate ?? 0}%)`}
          icon={Truck}
          colorTheme="blue"
        />

        <StatCard
          title="NDR & Re-attempts"
          value={ofdStats.rescheduled ?? 0}
          subtitle="Rescheduled / failed delivery attempts"
          icon={CalendarClock}
          colorTheme="gold"
        />

        <StatCard
          title="RTO Orders"
          value={activeRtoCount}
          subtitle={`${ofdStats.refused ?? 0} doorstep refusals logged`}
          icon={RotateCcw}
          colorTheme="purple"
        />

        <StatCard
          title="Remark & Follow-ups"
          value={remarkStats.openFollowUpsCount ?? 0}
          subtitle={`${remarkStats.dueNowCount ?? 0} due now • ${remarkStats.scheduledTodayCount ?? 0} today`}
          icon={BellRing}
          colorTheme="emerald"
        />
      </div>

      {/* ONLY 4 Courier Tracking Operational Section Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link href="/management/ofd" className="group">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-emerald-500 hover:shadow-md transition flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700 group-hover:bg-blue-600 group-hover:text-white transition">
                <Truck className="h-5 w-5" />
              </div>
              <div>
                <span className="block text-sm font-extrabold text-slate-900">Out for Delivery</span>
                <span className="text-[11px] text-slate-500">Call clients &amp; verify COD</span>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-emerald-700 group-hover:translate-x-0.5 transition" />
          </div>
        </Link>

        <Link href="/management/ndr" className="group">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-amber-500 hover:shadow-md transition flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-amber-50 text-amber-700 group-hover:bg-amber-600 group-hover:text-white transition">
                <CalendarClock className="h-5 w-5" />
              </div>
              <div>
                <span className="block text-sm font-extrabold text-slate-900">NDR &amp; Re-attempts</span>
                <span className="text-[11px] text-slate-500">Retry failed deliveries</span>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-amber-700 group-hover:translate-x-0.5 transition" />
          </div>
        </Link>

        <Link href="/management/returns" className="group">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-red-500 hover:shadow-md transition flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-red-50 text-red-700 group-hover:bg-red-600 group-hover:text-white transition">
                <RotateCcw className="h-5 w-5" />
              </div>
              <div>
                <span className="block text-sm font-extrabold text-slate-900">RTO Orders</span>
                <span className="text-[11px] text-slate-500">Returns &amp; recovery calls</span>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-red-700 group-hover:translate-x-0.5 transition" />
          </div>
        </Link>

        <Link href="/management/follow-ups" className="group">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-emerald-500 hover:shadow-md transition flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white transition">
                <BellRing className="h-5 w-5" />
              </div>
              <div>
                <span className="block text-sm font-extrabold text-slate-900">Remark &amp; Follow-up</span>
                <span className="text-[11px] text-slate-500">Remarks &amp; live popups</span>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-emerald-700 group-hover:translate-x-0.5 transition" />
          </div>
        </Link>
      </div>

      {/* Live Split Workspace: Scheduled Follow-Ups + Recent Out-for-Delivery Parcels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Scheduled Remarks & Follow-ups */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <BellRing className="h-4 w-4 text-amber-600" />
                  Upcoming &amp; Due Client Follow-ups
                </CardTitle>
                <CardDescription>
                  Live popup alerts fire automatically at each scheduled date &amp; time
                </CardDescription>
              </div>
              <Link href="/management/follow-ups">
                <Button variant="outline" size="sm" icon={<ArrowRight className="h-3 w-3" />}>
                  View All
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="py-8 text-center text-xs text-slate-400">Loading scheduled follow-ups...</div>
            ) : upcomingFollowUps.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto opacity-70" />
                <p className="text-xs font-semibold text-slate-600">No pending follow-up reminders right now.</p>
                <p className="text-[11px] text-slate-400">
                  Add a remark with a follow-up date &amp; time from Out for Delivery, NDR, or RTO Orders.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {upcomingFollowUps.map((item: any) => {
                  const isDue = item.followUpAt && new Date(item.followUpAt).getTime() <= Date.now();
                  const cust = item.shipment?.order?.customer;
                  return (
                    <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-xs text-slate-900">
                            {cust?.fullName || 'Customer'}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {item.shipment?.order?.orderNumber}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isDue
                                ? 'bg-red-100 text-red-800 border border-red-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            <Clock className="w-2.5 h-2.5" />
                            {new Date(item.followUpAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true,
                            })}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 line-clamp-2">{item.remark}</p>
                        {cust?.phoneNumber && (
                          <a
                            href={`tel:${cust.phoneNumber}`}
                            className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-emerald-700 hover:underline"
                          >
                            <PhoneCall className="w-3 h-3" />
                            {cust.phoneNumber}
                          </a>
                        )}
                      </div>
                      <Link href="/management/follow-ups">
                        <Button variant="outline" size="sm" className="text-[11px] shrink-0">
                          Manage
                        </Button>
                      </Link>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Active Shipments Snapshot with 1-Click Remark */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Truck className="h-4 w-4 text-blue-600" />
                  Active Shipments Calling Snapshot
                </CardTitle>
                <CardDescription>
                  Delhivery consignments ready for client call or remark follow-up
                </CardDescription>
              </div>
              <Link href="/management/ofd">
                <Button variant="outline" size="sm" icon={<ArrowRight className="h-3 w-3" />}>
                  Full OFD Desk
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="py-8 text-center text-xs text-slate-400">Loading active shipments...</div>
            ) : recentShipments.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No active shipments found in calling queue.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentShipments.slice(0, 6).map((s: any) => {
                  const cust = s.order?.customer;
                  const latestRemark = s.remarks?.[0];
                  return (
                    <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-xs text-slate-900">
                            {cust?.fullName || 'Customer'}
                          </span>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 bg-slate-100 rounded text-slate-700 border border-slate-200">
                            {s.trackingAwb}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-500">
                            {s.order?.orderNumber}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-2">
                          <span>{cust?.phoneNumber || 'N/A'}</span>
                          <span>•</span>
                          <span>{cust?.city || 'India'}</span>
                          {s.order?.paymentMode === 'CASH_ON_DELIVERY' && (
                            <span className="inline-flex items-center gap-0.5 text-amber-700 font-bold">
                              <DollarSign className="w-3 h-3" />
                              ₹{Number(s.order?.invoice?.grandTotal || s.order?.totalAmount || 0).toLocaleString('en-IN')} COD
                            </span>
                          )}
                        </div>
                        {latestRemark && (
                          <p className="text-[11px] text-emerald-800 truncate max-w-sm">
                            Remark: {latestRemark.remark}
                          </p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setRemarkTargetShipment(s)}
                        className="text-[11px] shrink-0 border-amber-300 text-amber-900 hover:bg-amber-50 flex items-center gap-1 cursor-pointer"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        <span>Remark</span>
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Quick Remark Modal */}
      <CourierRemarkModal
        isOpen={Boolean(remarkTargetShipment)}
        onClose={() => setRemarkTargetShipment(null)}
        shipment={remarkTargetShipment}
        onSuccess={fetchDashboard}
      />
    </div>
  );
}
