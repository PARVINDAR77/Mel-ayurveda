'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { CREATE_LEAD_SOURCE_OPTIONS } from '../../lib/lead-source';
import { StatCard } from '../../components/ui/stat-card';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Modal } from '../../components/ui/modal';
import {
  Users,
  UserCheck,
  TrendingUp,
  Package,
  Layers,
  Sparkles,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  Radio,
  History,
  Plus,
  Phone,
  CheckCircle2,
  Award,
  Globe,
  Share2,
  MessageCircle,
  Clock,
  Activity,
  FileCheck2,
  Send,
  Boxes,
  Leaf,
} from 'lucide-react';

export default function AdminDashboardPage() {
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Add Manual Lead Modal
  const [isAddLeadModalOpen, setIsAddLeadModalOpen] = useState(false);
  const [isSubmittingLead, setIsSubmittingLead] = useState(false);
  const [leadForm, setLeadForm] = useState({
    customerName: '',
    phoneNumber: '',
    city: '',
    state: 'Gujarat',
    productInterest: 'Artho-Care Ayurvedic Joint Therapy',
    priority: 'NORMAL',
    sourceType: 'FACEBOOK_ADS',
    customSourceName: '',
    notes: '',
  });
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const fetchDashboard = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await apiClient.get('/analytics/dashboard/admin');
      setData(res.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  const handleConfirmOrder = async (orderId: string) => {
    try {
      setActionLoadingId(orderId);
      setError(null);
      await apiClient.post(`/orders/${orderId}/confirm`, {});
      setSuccessMsg('Order confirmed! Warehouse inventory atomically reserved.');
      fetchDashboard();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleCreateManualLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (leadForm.sourceType === 'OTHER' && !leadForm.customSourceName.trim()) {
      setError('Please specify a custom lead source name when selecting Other.');
      return;
    }
    try {
      setIsSubmittingLead(true);
      setError(null);
      const res = await apiClient.post('/leads/manual', {
        ...leadForm,
        customSourceName:
          leadForm.sourceType === 'OTHER' ? leadForm.customSourceName.trim() : undefined,
      });
      setSuccessMsg(`Customer Lead ${res.data.leadCode} (${res.data.customerName}) created successfully!`);
      setIsAddLeadModalOpen(false);
      setLeadForm({
        customerName: '',
        phoneNumber: '',
        city: '',
        state: 'Gujarat',
        productInterest: 'Artho-Care Ayurvedic Joint Therapy',
        priority: 'NORMAL',
        sourceType: 'FACEBOOK_ADS',
        customSourceName: '',
        notes: '',
      });
      fetchDashboard();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmittingLead(false);
    }
  };

  const getSourceIcon = (type: string) => {
    switch (type) {
      case 'FACEBOOK_ADS':
      case 'INSTAGRAM_ADS':
        return <Share2 className="h-4 w-4 text-blue-600" />;
      case 'GOOGLE_ADS':
        return <Globe className="h-4 w-4 text-amber-600" />;
      case 'WHATSAPP':
      case 'WHATSAPP_BUSINESS':
        return <MessageCircle className="h-4 w-4 text-emerald-600" />;
      case 'RTO':
        return <RefreshCw className="h-4 w-4 text-rose-600" />;
      case 'REFERENCE':
        return <Users className="h-4 w-4 text-amber-600" />;
      case 'RESELL':
        return <TrendingUp className="h-4 w-4 text-teal-600" />;
      case 'INCOMING':
        return <Phone className="h-4 w-4 text-purple-600" />;
      case 'OTHER':
        return <Layers className="h-4 w-4 text-slate-600" />;
      case 'MANUAL':
        return <Plus className="h-4 w-4 text-purple-600" />;
      default:
        return <Radio className="h-4 w-4 text-slate-500" />;
    }
  };

  const getActionBadgeColor = (action: string) => {
    if (action.includes('CONVERT') || action.includes('APPROVED')) {
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    }
    if (action.includes('ASSIGN') || action.includes('CREATED')) {
      return 'bg-blue-50 text-blue-800 border-blue-200';
    }
    if (action.includes('ORDER') || action.includes('INVOICE')) {
      return 'bg-purple-50 text-purple-800 border-purple-200';
    }
    if (action.includes('CALL') || action.includes('FOLLOWUP')) {
      return 'bg-amber-50 text-amber-800 border-amber-200';
    }
    return 'bg-slate-50 text-slate-700 border-slate-200';
  };

  return (
    <div className="space-y-6">
      {/* Top Banner / Actions Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <span className="font-semibold text-emerald-900 tracking-wide uppercase text-[11px]">Operations & Commercial</span>
            <span className="text-slate-300">/</span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-900 border border-emerald-300/80">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live Tele-Sales Deck
            </span>
          </div>
          <h2 className="mt-1 text-2xl sm:text-3xl font-extrabold text-[#0f3822] tracking-tight">
            Master Executive Overview
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Real-time commercial revenue, Ayurvedic formulation orders, and multi-channel tele-sales performance.
          </p>
        </div>

        {/* Sleek Action Dock: Icon-only by default, expanding to full name on hover */}
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-slate-50/80 border border-slate-200/80 shadow-2xs self-start sm:self-auto">
          {/* 1. Sync Live Data */}
          <button
            onClick={fetchDashboard}
            disabled={isLoading}
            className="group relative flex items-center h-9 px-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 shadow-2xs hover:border-slate-300 hover:bg-slate-100/80 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 disabled:opacity-50"
            title="Sync Live Data"
            aria-label="Sync Live Data"
          >
            <RefreshCw className={`h-4 w-4 shrink-0 text-slate-600 group-hover:text-slate-900 transition-colors ${isLoading ? 'animate-spin' : ''}`} />
            <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-xs group-hover:opacity-100 group-hover:ml-2 text-xs font-semibold text-slate-800 transition-all duration-300 ease-in-out">
              Sync Live Data
            </span>
          </button>

          {/* 2. Add Manual Lead (Primary Action) */}
          <button
            onClick={() => setIsAddLeadModalOpen(true)}
            className="group relative flex items-center h-9 px-2.5 rounded-xl border border-emerald-900/40 bg-[#0f3822] text-white shadow-xs hover:bg-[#154d2f] transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-emerald-700/40"
            title="Add Manual Lead"
            aria-label="Add Manual Lead"
          >
            <Plus className="h-4 w-4 shrink-0 text-amber-300 group-hover:rotate-90 transition-transform duration-200" />
            <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-xs group-hover:opacity-100 group-hover:ml-2 text-xs font-semibold text-white transition-all duration-300 ease-in-out">
              Add Manual Lead
            </span>
          </button>

          {/* 3. Formulations & Products */}
          <Link href="/admin/products" title="Formulations & Products">
            <button
              className="group relative flex items-center h-9 px-2.5 rounded-xl border border-amber-200/80 bg-amber-50/70 text-amber-950 shadow-2xs hover:border-amber-300 hover:bg-amber-100/80 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
              aria-label="Formulations & Products"
            >
              <Leaf className="h-4 w-4 shrink-0 text-amber-600 group-hover:text-amber-800 transition-colors" />
              <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-xs group-hover:opacity-100 group-hover:ml-2 text-xs font-semibold text-amber-950 transition-all duration-300 ease-in-out">
                Formulations & Products
              </span>
            </button>
          </Link>

          {/* 4. Manage Orders */}
          <Link href="/admin/orders" title="Manage Orders">
            <button
              className="group relative flex items-center h-9 px-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 text-emerald-950 shadow-2xs hover:border-emerald-300 hover:bg-emerald-100/80 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              aria-label="Manage Orders"
            >
              <Package className="h-4 w-4 shrink-0 text-emerald-700 group-hover:text-emerald-900 transition-colors" />
              <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-xs group-hover:opacity-100 group-hover:ml-2 text-xs font-semibold text-emerald-950 transition-all duration-300 ease-in-out">
                Manage Orders
              </span>
            </button>
          </Link>

          {/* 5. Distribute Leads */}
          <Link href="/admin/assignments" title="Distribute Leads">
            <button
              className="group relative flex items-center h-9 px-2.5 rounded-xl border border-blue-200/80 bg-blue-50/70 text-blue-950 shadow-2xs hover:border-blue-300 hover:bg-blue-100/80 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              aria-label="Distribute Leads"
            >
              <UserCheck className="h-4 w-4 shrink-0 text-blue-600 group-hover:text-blue-800 transition-colors" />
              <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-xs group-hover:opacity-100 group-hover:ml-2 text-xs font-semibold text-blue-950 transition-all duration-300 ease-in-out">
                Distribute Leads
              </span>
            </button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="font-bold text-emerald-700 hover:text-emerald-900">
            ✕
          </button>
        </div>
      )}

      {/* Executive Commercial & Sales Operations Row */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> Commercial Orders & Revenue Velocity
          </h3>
          <Link href="/admin/orders" className="text-xs font-semibold text-emerald-800 hover:underline">
            Manage All Orders →
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="Today's Sales"
            value={`₹${Math.round(data?.overview?.todaysSales ?? 0).toLocaleString('en-IN')}`}
            subtitle="Gross revenue booked today"
            icon={TrendingUp}
            colorTheme="emerald"
          />

          <StatCard
            title="Monthly Sales"
            value={`₹${Math.round(data?.overview?.monthlySales ?? 0).toLocaleString('en-IN')}`}
            subtitle="Current month booked billing"
            icon={Package}
            colorTheme="gold"
          />

          <StatCard
            title="Confirmed Orders"
            value={data?.overview?.confirmedOrders ?? (isLoading ? '...' : 0)}
            subtitle={`${data?.overview?.draftOrders ?? 0} draft • ${data?.overview?.totalOrders ?? 0} total registered`}
            icon={Boxes}
            colorTheme="blue"
          />

          <StatCard
            title="Consultation Calls"
            value={data?.overview?.totalCalls ?? (isLoading ? '...' : 0)}
            subtitle={`${data?.overview?.callsToday ?? 0} calls completed today by reps`}
            icon={Phone}
            colorTheme="forest"
          />
        </div>
      </div>

      {/* Patient Inquiries & Clinical Pipeline Row (All Original Leads Data Show Boxes Restored!) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-blue-500" /> Customer Leads & Clinical Verification Pipeline
          </h3>
          <Link href="/admin/assignments" className="text-xs font-semibold text-blue-800 hover:underline">
            Distribute Leads →
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="Total Ingested Leads"
            value={data?.overview?.totalLeads ?? (isLoading ? '...' : 0)}
            subtitle={`${data?.overview?.leadsThisMonth ?? 0} leads received this month`}
            icon={Users}
            colorTheme="forest"
          />

          <StatCard
            title="Converted Customers"
            value={data?.overview?.convertedLeads ?? (isLoading ? '...' : 0)}
            subtitle={`${data?.overview?.overallConversionRate ?? 0}% overall conversion rate`}
            icon={TrendingUp}
            colorTheme="emerald"
            trend={{
              value: `${data?.overview?.overallConversionRate ?? 0}%`,
              isPositive: true,
              label: 'Conversion',
            }}
          />

          <StatCard
            title="In Product Verification"
            value={
              (data?.overview?.pendingReviewLeads ?? 0) +
              (data?.overview?.approvalRequestedLeads ?? 0)
            }
            subtitle={`${data?.overview?.pendingReviewLeads ?? 0} Pending • ${data?.overview?.approvalRequestedLeads ?? 0} Approvals`}
            icon={Layers}
            colorTheme="amber"
          />

          <StatCard
            title="Pending Approvals"
            value={data?.overview?.pendingApprovals ?? (isLoading ? '...' : 0)}
            subtitle="Awaiting final clearance in Panel 04"
            icon={CheckCircle2}
            colorTheme="gold"
          />
        </div>
      </div>

      {/* Main Grid: Source Distribution & Sales Team Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Lead Sources Breakdown */}
        <Card className="lg:col-span-1 rounded-2xl border-slate-200/90 shadow-sm">
          <CardHeader className="pb-3 border-b border-slate-100">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  Lead Source Distribution
                </CardTitle>
                <CardDescription className="text-xs">
                  Marketing channels & attribution ROI
                </CardDescription>
              </div>
              <Link href="/admin/sources" className="text-xs text-emerald-700 font-semibold hover:underline">
                Manage Sources
              </Link>
            </div>
          </CardHeader>
          <CardContent className="space-y-3.5 pt-4">
            {isLoading ? (
              <div className="py-8 text-center text-xs text-slate-400">Loading sources...</div>
            ) : !data?.sourceDistribution || data.sourceDistribution.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">No lead sources registered</div>
            ) : (
              data.sourceDistribution.map((src: any) => (
                <div key={src.sourceId} className="space-y-1.5 p-2 rounded-xl hover:bg-slate-50 transition border border-transparent hover:border-slate-100">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-100 border border-slate-200/80">
                        {getSourceIcon(src.channel || src.sourceType)}
                      </div>
                      <span className="font-semibold text-slate-800">{src.sourceName}</span>
                    </div>
                    <span className="font-mono text-slate-600 font-bold bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                      {src.leadsCount} leads ({src.percentage}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-600 to-teal-500 transition-all duration-500"
                      style={{ width: `${Math.min(100, Math.max(4, src.percentage))}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Right Column: Tele-sales Team Performance & Today's Monitoring Leaderboard */}
        <Card className="lg:col-span-2 rounded-2xl border-slate-200/90 shadow-sm">
          <CardHeader className="pb-3 border-b border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  Today&apos;s Tele-Sales Performance &amp; Leaderboard
                </CardTitle>
                <CardDescription className="text-xs">
                  Live IST calls done today, orders closed, and revenue generated per consultant
                </CardDescription>
              </div>
              <div className="flex items-center gap-3">
                <Link
                  href="/admin/staff-activity"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold hover:bg-emerald-100 transition"
                >
                  Open Full Sales Sheet
                  <ArrowRight className="h-3 w-3" />
                </Link>
                <Link href="/admin/employees" className="text-xs text-slate-500 font-semibold hover:text-emerald-700 hover:underline">
                  Staff Directory
                </Link>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3 py-3">Consultant</th>
                    <th className="px-3 py-3 text-right">Calls Today</th>
                    <th className="px-3 py-3 text-right">Orders Today</th>
                    <th className="px-3 py-3 text-right">Amount Today (₹)</th>
                    <th className="px-3 py-3 text-right">Total Leads</th>
                    <th className="px-3 py-3 text-right">Close Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {isLoading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        Loading team performance...
                      </td>
                    </tr>
                  ) : !data?.salesTeamPerformance || data.salesTeamPerformance.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No sales consultants registered
                      </td>
                    </tr>
                  ) : (
                    data.salesTeamPerformance.map((rep: any, idx: number) => {
                      const isTopPerformer = idx === 0 && (rep.salesAmountToday > 0 || rep.conversions > 0);
                      const callsToday = Number(rep.callsToday ?? rep.callsLogged ?? 0);
                      const ordersToday = Number(rep.ordersToday ?? 0);
                      const amountToday = Number(rep.salesAmountToday ?? 0);
                      return (
                        <tr key={rep.id} className="hover:bg-slate-50/80 transition">
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800 font-bold text-[10px] border border-emerald-200">
                                {rep.name ? rep.name.split(' ').map((n: string) => n[0]).join('') : 'SC'}
                              </div>
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-slate-900">{rep.name}</span>
                                  {isTopPerformer && (
                                    <span className="flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                      <Award className="h-2.5 w-2.5" /> Top
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono text-[10px] text-slate-500">{rep.employeeCode}</span>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-800">
                            {callsToday}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono">
                            <span
                              className={`inline-flex items-center justify-center px-2 py-0.5 rounded-md font-bold ${
                                ordersToday > 0
                                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                  : 'text-slate-400'
                              }`}
                            >
                              {ordersToday}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-black text-emerald-800">
                            ₹{new Intl.NumberFormat('en-IN').format(Math.round(amountToday))}
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium text-slate-600">{rep.assignedLeads}</td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-bold text-slate-900 font-mono">{rep.conversionRate}%</span>
                              <div className="w-10 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full bg-emerald-600 rounded-full"
                                  style={{ width: `${Math.min(100, rep.conversionRate * 2.5)}%` }}
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {!isLoading && data?.salesTeamPerformance && data.salesTeamPerformance.length > 0 && (
                  <tfoot>
                    <tr className="bg-[#071912] text-white border-t-2 border-amber-400 font-mono text-xs">
                      <td className="px-3 py-2.5 font-sans font-black uppercase tracking-wide">
                        Grand Total ({data.salesTeamPerformance.length})
                      </td>
                      <td className="px-3 py-2.5 text-right font-black">
                        {data.salesTeamPerformance.reduce(
                          (sum: number, r: any) => sum + Number(r.callsToday ?? r.callsLogged ?? 0),
                          0,
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-black text-amber-300">
                        {data.salesTeamPerformance.reduce(
                          (sum: number, r: any) => sum + Number(r.ordersToday ?? 0),
                          0,
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-black text-amber-300">
                        ₹
                        {new Intl.NumberFormat('en-IN').format(
                          Math.round(
                            data.salesTeamPerformance.reduce(
                              (sum: number, r: any) => sum + Number(r.salesAmountToday ?? 0),
                              0,
                            ),
                          ),
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-emerald-200">
                        {data.salesTeamPerformance.reduce(
                          (sum: number, r: any) => sum + Number(r.assignedLeads ?? 0),
                          0,
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[10px] font-sans font-bold text-emerald-300 uppercase">
                        Today IST
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Live Customer Formulation Orders Stream */}
      <Card className="rounded-2xl border-slate-200/90 shadow-sm">
        <CardHeader className="pb-3 border-b border-slate-100">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Package className="h-4 w-4 text-emerald-700" /> Recent Customer Formulation Orders
              </CardTitle>
              <CardDescription className="text-xs">
                Real-time stream of customer medicine orders, pricing viability, and fulfillment readiness
              </CardDescription>
            </div>
            <Link href="/admin/orders">
              <Button variant="outline" size="sm" icon={<ArrowRight className="h-3.5 w-3.5" />}>
                View All Orders
              </Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent className="pt-2">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-3 py-3">Order Code</th>
                  <th className="px-3 py-3">Customer Details</th>
                  <th className="px-3 py-3">Prescribed Formulation</th>
                  <th className="px-3 py-3 text-right">Order Value</th>
                  <th className="px-3 py-3">Payment</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {isLoading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">Loading orders...</td>
                  </tr>
                ) : !data?.recentOrders || data.recentOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">No formulation orders recorded yet.</td>
                  </tr>
                ) : (
                  data.recentOrders.map((ord: any) => (
                    <tr key={ord.id} className="hover:bg-slate-50/70 transition">
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-900">
                        {ord.orderNumber}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">
                        <div>
                          <span>{ord.customerName}</span>
                          <span className="block font-mono text-[10px] text-slate-500">{ord.customerPhone}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        <span className="font-medium text-slate-800">{ord.primaryItem}</span>
                        {ord.itemCount > 1 && (
                          <span className="text-[10px] text-slate-400 block font-mono">+{ord.itemCount - 1} more items</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900">
                        ₹{Number(ord.totalAmount).toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-2.5 font-medium uppercase text-[10px] text-slate-600">
                        {ord.paymentMode?.replace(/_/g, ' ') || 'COD'}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge variant="leadStatus" status={ord.status}>{ord.status}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {ord.status === 'DRAFT' && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => handleConfirmOrder(ord.id)}
                              isLoading={actionLoadingId === ord.id}
                              className="bg-emerald-700 hover:bg-emerald-800 text-white font-medium text-[11px] px-2 py-1 h-7"
                              icon={<CheckCircle2 className="h-3 w-3" />}
                            >
                              Confirm
                            </Button>
                          )}
                          <Link href="/admin/orders">
                            <Button variant="outline" size="sm" className="text-[11px] px-2 py-1 h-7">
                              Details
                            </Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Recent System Activity Feed */}
      <Card className="rounded-2xl border-slate-200/90 shadow-sm">
        <CardHeader className="pb-3 border-b border-slate-100">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-bold text-slate-900">
                Recent System Activity Stream
              </CardTitle>
              <CardDescription className="text-xs">
                Real-time chronological immutable audit actions across all 5 operational panels
              </CardDescription>
            </div>
            <Link href="/admin/audit" className="text-xs text-emerald-700 font-semibold hover:underline">
              Full Audit Trail ({data?.recentActivityFeed?.length || 0})
            </Link>
          </div>
        </CardHeader>
        <CardContent className="pt-3">
          {isLoading ? (
            <div className="py-8 text-center text-xs text-slate-400">Loading audit feed...</div>
          ) : !data?.recentActivityFeed || data.recentActivityFeed.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">No recent activity recorded</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.recentActivityFeed.map((act: any) => (
                <div key={act.id} className="flex flex-col sm:flex-row sm:items-center justify-between py-2.5 gap-2 text-xs hover:bg-slate-50/60 px-2 rounded-lg transition">
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono font-bold text-[10px] px-2 py-0.5 rounded border uppercase tracking-wider ${getActionBadgeColor(
                        act.action,
                      )}`}
                    >
                      {act.action}
                    </span>
                    <span className="text-slate-700">
                      Entity: <span className="font-semibold text-slate-900">{act.entityType}</span>{' '}
                      <span className="font-mono text-slate-500">({act.entityId.slice(0, 8)}...)</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-500">
                    <span className="font-medium text-slate-700 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                      {act.actor}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {new Date(act.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Manual Lead Modal */}
      <Modal
        isOpen={isAddLeadModalOpen}
        onClose={() => setIsAddLeadModalOpen(false)}
        title="Create New Customer Product Lead"
        description="Manually ingest a new prospective buyer inquiry for Ayurvedic medicine products."
      >
        <form onSubmit={handleCreateManualLead} className="space-y-3.5">
          <Input
            label="Customer Full Name"
            value={leadForm.customerName}
            onChange={(e) => setLeadForm({ ...leadForm, customerName: e.target.value })}
            placeholder="e.g. Rameshchandra Dave"
            required
          />

          <Input
            label="Primary 10-Digit Mobile Number"
            value={leadForm.phoneNumber}
            onChange={(e) => setLeadForm({ ...leadForm, phoneNumber: e.target.value })}
            placeholder="98XXXXXXXX"
            leftIcon={<Phone className="h-4 w-4" />}
            required
          />

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="City"
              value={leadForm.city}
              onChange={(e) => setLeadForm({ ...leadForm, city: e.target.value })}
              placeholder="e.g. Ahmedabad"
            />
            <Input
              label="State"
              value={leadForm.state}
              onChange={(e) => setLeadForm({ ...leadForm, state: e.target.value })}
              placeholder="e.g. Gujarat"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
              Interested Ayurvedic Product / Concern
            </label>
            <select
              value={leadForm.productInterest}
              onChange={(e) => setLeadForm({ ...leadForm, productInterest: e.target.value })}
              className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
            >
              <option value="Artho-Care Ayurvedic Joint Therapy">Artho-Care Ayurvedic Joint Therapy</option>
              <option value="Pure Himalayan Shilajit & Ashwagandha Kit">Pure Himalayan Shilajit & Ashwagandha Kit</option>
              <option value="Digestive Churna & Liv-Shuddhi Kwath">Digestive Churna & Liv-Shuddhi Kwath</option>
              <option value="Skin Glow Elixir & Triphala Course">Skin Glow Elixir & Triphala Course</option>
              <option value="General Ayurvedic Health Consultation">General Ayurvedic Health Consultation</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
              Priority Level
            </label>
            <select
              value={leadForm.priority}
              onChange={(e) => setLeadForm({ ...leadForm, priority: e.target.value })}
              className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
            >
              <option value="NORMAL">Normal Priority</option>
              <option value="HIGH">High Priority (Requested Callback)</option>
              <option value="URGENT">Urgent (Immediate Purchase Intent)</option>
              <option value="LOW">Low Priority</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
              Source of Lead <span className="text-red-500">*</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {CREATE_LEAD_SOURCE_OPTIONS.map((src) => {
                const isSelected = leadForm.sourceType === src.id;
                const isOther = src.id === 'OTHER';
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() =>
                      setLeadForm({
                        ...leadForm,
                        sourceType: src.id,
                        customSourceName: src.id === 'OTHER' ? leadForm.customSourceName : '',
                      })
                    }
                    className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-all text-left ${
                      isOther ? 'col-span-2 sm:col-span-3' : ''
                    } ${
                      isSelected
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-950 ring-1 ring-emerald-600'
                        : isOther
                          ? 'border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span>{src.icon}</span>
                    <span className="truncate">
                      {isOther ? 'Other (Add Custom Source Manually)' : src.label}
                    </span>
                  </button>
                );
              })}
            </div>
            {leadForm.sourceType === 'OTHER' && (
              <div className="mt-2 p-2.5 rounded-lg border border-emerald-200 bg-emerald-50/60 space-y-1">
                <label className="block text-[11px] font-bold text-emerald-950 uppercase tracking-wider">
                  Specify Custom Lead Source <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={leadForm.customSourceName}
                  onChange={(e) => setLeadForm({ ...leadForm, customSourceName: e.target.value })}
                  placeholder="e.g. YouTube, Walk-in Clinic, Newspaper..."
                  className="block w-full rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
              Customer Inquiry Notes
            </label>
            <textarea
              value={leadForm.notes}
              onChange={(e) => setLeadForm({ ...leadForm, notes: e.target.value })}
              placeholder="e.g. Inquiring for 60-day joint pain churna course for elderly parent."
              rows={2}
              className="block w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsAddLeadModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isSubmittingLead}
              className="bg-emerald-800 hover:bg-emerald-900 text-white"
            >
              Create Lead
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
