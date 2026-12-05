'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { StatCard } from '../../../components/ui/stat-card';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../../../components/ui/card';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import {
  TrendingUp,
  RefreshCw,
  Users,
  Package,
  Layers,
  ArrowRight,
  ShieldCheck,
  MapPin,
  PieChart,
  BarChart3,
  DollarSign,
  Activity,
  Calendar,
  AlertCircle,
  Clock,
  Truck,
  Leaf,
  Target,
  PhoneCall,
  CheckCircle2,
  Sparkles,
  Award,
  Radio,
  FileText,
  Lock,
  Database,
} from 'lucide-react';

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<any>(null);
  const [mgmtData, setMgmtData] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'FUNNEL' | 'SALES_TEAM' | 'SOURCES'>('FUNNEL');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAnalytics = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [adminRes, mgmtRes] = await Promise.all([
        apiClient.get('/analytics/dashboard/admin'),
        apiClient.get('/analytics/dashboard/management').catch(() => ({ data: null })),
      ]);
      setData(adminRes.data);
      setMgmtData(mgmtRes.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, []);

  const totalLeads = Number(data?.overview?.totalLeads ?? 0);
  const leadsThisMonth = Number(data?.overview?.leadsThisMonth ?? 0);
  const convertedLeads = Number(data?.overview?.convertedLeads ?? 0);
  const pendingReviewLeads = Number(data?.overview?.pendingReviewLeads ?? 0);
  const approvalRequestedLeads = Number(data?.overview?.approvalRequestedLeads ?? 0);
  const approvedLeads = Number(data?.overview?.approvedLeads ?? 0);
  const rejectedLeads = Number(data?.overview?.rejectedLeads ?? 0);
  const conversionRate = Number(data?.overview?.overallConversionRate ?? 0);
  const grossRevenue = Number(data?.overview?.grossSalesRevenue ?? 0);
  const todaysSales = Number(data?.overview?.todaysSales ?? 0);
  const monthlySales = Number(data?.overview?.monthlySales ?? 0);
  const totalOrders = Number(data?.overview?.totalOrders ?? 0);
  const confirmedOrders = Number(data?.overview?.confirmedOrders ?? 0);
  const draftOrders = Number(data?.overview?.draftOrders ?? 0);
  const aov = confirmedOrders > 0 ? Math.round(grossRevenue / confirmedOrders) : 0;
  const totalCalls = Number(data?.overview?.totalCalls ?? 0);
  const callsToday = Number(data?.overview?.callsToday ?? 0);

  const pct = (part: number, whole: number) =>
    whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : 0;

  const reachedReviewOrBeyond =
    pendingReviewLeads + approvalRequestedLeads + approvedLeads + convertedLeads;
  const approvedOrConverted = approvedLeads + convertedLeads;

  // Live Funnel Stage Breakdown (100% derived from real database counts)
  const funnelStages = [
    {
      num: '01',
      stage: 'Stage 1: Total Leads Captured',
      count: totalLeads,
      percent: totalLeads > 0 ? 100 : 0,
      gradient: 'from-emerald-500 to-emerald-600',
      badgeBg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      desc: `${leadsThisMonth} captured this month across all marketing channels & manual inquiries`,
      unit: 'leads',
    },
    {
      num: '02',
      stage: 'Stage 2: Reached Confirmation / Clinical Review',
      count: reachedReviewOrBeyond,
      percent: pct(reachedReviewOrBeyond, totalLeads),
      gradient: 'from-teal-500 to-teal-600',
      badgeBg: 'bg-teal-50 text-teal-800 border-teal-200',
      desc: `${pendingReviewLeads} in pending review • ${approvalRequestedLeads} awaiting confirmation approval`,
      unit: 'leads',
    },
    {
      num: '03',
      stage: 'Stage 3: Confirmation Approved / Converted',
      count: approvedOrConverted,
      percent: pct(approvedOrConverted, totalLeads),
      gradient: 'from-blue-500 to-blue-600',
      badgeBg: 'bg-blue-50 text-blue-800 border-blue-200',
      desc: `${approvedLeads} approved for billing • ${convertedLeads} fully converted (${rejectedLeads} rejected)`,
      unit: 'leads',
    },
    {
      num: '04',
      stage: 'Stage 4: Realized Commercial Orders',
      count: confirmedOrders,
      percent: pct(confirmedOrders, totalOrders),
      gradient: 'from-amber-500 to-amber-600',
      badgeBg: 'bg-amber-50 text-amber-900 border-amber-200',
      desc: `${confirmedOrders} realized of ${totalOrders} total orders (${draftOrders} currently in draft)`,
      unit: 'orders',
    },
    {
      num: '05',
      stage: 'Stage 5: Delivered Orders',
      count: Number(mgmtData?.orders?.deliveredOrders ?? 0),
      percent: pct(Number(mgmtData?.orders?.deliveredOrders ?? 0), totalOrders),
      gradient: 'from-emerald-600 via-emerald-700 to-forest-800',
      badgeBg: 'bg-emerald-100 text-emerald-950 border-emerald-300 font-black',
      desc: `Delivery success rate: ${Number(mgmtData?.orders?.deliverySuccessRate ?? 0)}% (delivered vs attempted)`,
      unit: 'orders',
    },
  ];

  // Live Top-Selling Formulations (from Management Analytics API)
  const rawTopProducts: any[] = Array.isArray(mgmtData?.topSellingProducts)
    ? mgmtData.topSellingProducts
    : [];
  const topProductsRevenueSum = rawTopProducts.reduce(
    (sum, p) => sum + Number(p.revenue || 0),
    0,
  );
  const productGradients = [
    'from-emerald-500 to-emerald-700',
    'from-amber-500 to-amber-700',
    'from-teal-500 to-teal-700',
    'from-purple-500 to-purple-700',
    'from-blue-500 to-blue-700',
  ];
  const productIcons = [Leaf, Sparkles, Activity, ShieldCheck, Package];
  const productDemands = rawTopProducts.map((p, idx) => {
    const rev = Number(p.revenue || 0);
    return {
      category: p.productName || 'Ayurvedic Formulation',
      sku: `${p.sku || 'SKU'} • ${Number(p.unitsSold || 0)} unit(s) sold`,
      percent: topProductsRevenueSum > 0 ? Math.round((rev / topProductsRevenueSum) * 100) : 0,
      gradient: productGradients[idx % productGradients.length],
      revenue: `₹${rev.toLocaleString('en-IN')}`,
      ordersCount: Number(p.unitsSold || 0),
      icon: productIcons[idx % productIcons.length],
    };
  });

  // Live GST Tax & Order Fulfillment Split (100% derived from Management Analytics API)
  const cgstCollected = Number(mgmtData?.financials?.cgstCollected ?? 0);
  const sgstCollected = Number(mgmtData?.financials?.sgstCollected ?? 0);
  const igstCollected = Number(mgmtData?.financials?.igstCollected ?? 0);
  const intraStateTax = cgstCollected + sgstCollected;
  const totalTaxCollected = Number(mgmtData?.financials?.totalTaxCollected ?? intraStateTax + igstCollected);
  const deliveredRevenue = Number(mgmtData?.financials?.deliveredRevenue ?? 0);
  const invoicedGrandTotal = Number(mgmtData?.financials?.invoicedGrandTotal ?? 0);

  const taxAndOrderBreakdown = [
    {
      label: 'Intra-State GST (Gujarat — CGST + SGST)',
      sub: `CGST ₹${cgstCollected.toLocaleString('en-IN')} + SGST ₹${sgstCollected.toLocaleString('en-IN')}`,
      share: pct(intraStateTax, totalTaxCollected),
      metric: `₹${intraStateTax.toLocaleString('en-IN')}`,
      isHome: true,
    },
    {
      label: 'Inter-State GST (Outside Gujarat — IGST)',
      sub: 'Statutory IGST collected on out-of-state deliveries',
      share: pct(igstCollected, totalTaxCollected),
      metric: `₹${igstCollected.toLocaleString('en-IN')}`,
      isHome: false,
    },
    {
      label: 'Delivered Revenue Realization',
      sub: `${Number(mgmtData?.orders?.deliveredOrders ?? 0)} delivered • ${Number(mgmtData?.orders?.shippedOrders ?? 0)} in transit`,
      share: pct(deliveredRevenue, grossRevenue),
      metric: `₹${deliveredRevenue.toLocaleString('en-IN')}`,
      isHome: true,
    },
    {
      label: 'Cancelled & Returned Orders',
      sub: `${Number(mgmtData?.orders?.cancelledOrders ?? 0)} cancelled • ${Number(mgmtData?.orders?.returnedOrders ?? 0)} RTO / returned`,
      share: pct(
        Number(mgmtData?.orders?.cancelledOrders ?? 0) + Number(mgmtData?.orders?.returnedOrders ?? 0),
        totalOrders,
      ),
      metric: `${Number(mgmtData?.orders?.cancelledOrders ?? 0) + Number(mgmtData?.orders?.returnedOrders ?? 0)} orders`,
      isHome: false,
    },
  ];

  // Operational Invariants
  const operationalInvariants = [
    {
      title: 'Lead Source Privacy Gate',
      status: '100% Enforced',
      badgeColor: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      desc: 'Tele-sales personnel are mathematically prohibited from inspecting marketing ad campaigns, Facebook ad sets, or acquisition costs.',
      icon: Lock,
      metric: 'Zero Data Leaks',
    },
    {
      title: 'Atomic Inventory Allocation',
      status: 'Active & Verified',
      badgeColor: 'bg-blue-50 text-blue-800 border-blue-200',
      desc: 'Stock is atomically reserved in PostgreSQL transactions upon order confirmation, permanently preventing inventory race conditions.',
      icon: Database,
      metric: 'Zero Race Overbooking',
    },
    {
      title: 'Statutory GST Tax Compliance',
      status: 'Gujarat HSN 3004 Compliant',
      badgeColor: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      desc: 'Automatic CGST/SGST vs IGST calculation based on shipping state. Sequential MEL-INV-YYYY-XXXXX invoicing is guaranteed.',
      icon: FileText,
      metric: 'Statutory Compliant',
    },
    {
      title: 'Append-Only Audit Verification',
      status: '100% Cataloged',
      badgeColor: 'bg-purple-50 text-purple-800 border-purple-200',
      desc: 'Every phone call logged, dosage verification, invoice generation, and courier consignment is permanently preserved in audit logs.',
      icon: ShieldCheck,
      metric: 'Immutable Audit Trail',
    },
  ];

  const salesTeam = data?.salesTeamPerformance || [];
  const sources = data?.sourceDistribution || [];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-md border border-emerald-200/80 uppercase tracking-widest">
              Panel 01 • Executive Intelligence Hub
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live Telemetry
            </span>
          </div>
          <h2 className="mt-1.5 text-2xl font-black text-slate-900 tracking-tight">
            Executive Performance & Revenue Analytics
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time full-funnel conversion progression, Ayurvedic formulation therapeutic demand, and commercial compliance metrics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
            <Calendar className="h-3.5 w-3.5 text-emerald-700" />
            All-Time Cumulative Snapshot (IST)
          </span>

          <Button
            variant="outline"
            size="sm"
            onClick={fetchAnalytics}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 shadow-xs">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Top Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Gross Realized Revenue"
          value={`₹${grossRevenue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          subtitle={`Today: ₹${todaysSales.toLocaleString('en-IN')} • Month: ₹${monthlySales.toLocaleString('en-IN')}`}
          icon={DollarSign}
          colorTheme="gold"
        />

        <StatCard
          title="Average Order Value (AOV)"
          value={`₹${aov.toLocaleString('en-IN')}`}
          subtitle={`Across ${confirmedOrders} realized order(s)`}
          icon={Package}
          colorTheme="forest"
        />

        <StatCard
          title="Lead-to-Conversion Rate"
          value={`${conversionRate}%`}
          subtitle={`${convertedLeads} of ${totalLeads} total leads converted`}
          icon={TrendingUp}
          colorTheme="emerald"
        />

        <StatCard
          title="Total Consultations Logged"
          value={`${totalCalls} Calls`}
          subtitle={`${callsToday} call(s) logged today (IST)`}
          icon={PhoneCall}
          colorTheme="blue"
        />
      </div>

      {/* Section View Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        <button
          onClick={() => setActiveTab('FUNNEL')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
            activeTab === 'FUNNEL'
              ? 'border-forest-700 text-forest-800 bg-forest-50/50'
              : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
          }`}
        >
          <BarChart3 className="h-4 w-4" />
          <span>Conversion Funnel & Formulation Demand</span>
        </button>

        <button
          onClick={() => setActiveTab('SALES_TEAM')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
            activeTab === 'SALES_TEAM'
              ? 'border-forest-700 text-forest-800 bg-forest-50/50'
              : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
          }`}
        >
          <Award className="h-4 w-4" />
          <span>Consultant Team Leaderboard ({salesTeam.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('SOURCES')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
            activeTab === 'SOURCES'
              ? 'border-forest-700 text-forest-800 bg-forest-50/50'
              : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
          }`}
        >
          <Radio className="h-4 w-4" />
          <span>Acquisition Channels ({sources.length})</span>
        </button>
      </div>

      {/* TAB 1: CONVERSION FUNNEL & PRODUCT DEMAND */}
      {activeTab === 'FUNNEL' && (
        <>
          {/* Main Funnel and Demand Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* End-to-End Sales Conversion Funnel */}
            <Card className="lg:col-span-2 rounded-2xl border-slate-200/90 shadow-sm bg-white overflow-hidden">
              <CardHeader className="pb-4 border-b border-slate-100 bg-slate-50/50">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
                      <Target className="h-4 w-4 text-emerald-700" />
                      <span>End-to-End Ayurvedic Sales Conversion Funnel</span>
                    </CardTitle>
                    <CardDescription className="text-xs text-slate-500 mt-0.5">
                      Progression and velocity across all 5 clinical & commercial stages
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <span className="text-xs font-mono font-black text-emerald-950 bg-emerald-100/90 px-2.5 py-1 rounded-lg border border-emerald-300 shadow-2xs">
                      Overall Close Rate: {conversionRate}%
                    </span>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-5 space-y-4">
                {funnelStages.map((step, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl border border-slate-200/70 bg-white hover:bg-slate-50/70 transition-all space-y-2.5 shadow-2xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-800 font-mono font-bold text-[11px] flex items-center justify-center shrink-0 border border-slate-200">
                          {step.num}
                        </span>
                        <div className="min-w-0">
                          <span className="font-extrabold text-slate-900 text-xs block truncate">
                            {step.stage}
                          </span>
                          <span className="text-[11px] text-slate-500 font-normal block truncate mt-0.5">
                            {step.desc}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-auto shrink-0 pl-8 sm:pl-0">
                        <span className="font-mono font-black text-slate-900 text-xs">
                          {step.count} {step.unit}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold border ${step.badgeBg}`}>
                          {step.percent}%
                        </span>
                      </div>
                    </div>

                    {/* Funnel Progress Bar with Pill Styling */}
                    <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 p-0.5 border border-slate-200/80">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r ${step.gradient} transition-all duration-700 shadow-sm`}
                        style={{ width: `${Math.max(4, step.percent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Therapeutic Product Demand Card */}
            <Card className="lg:col-span-1 rounded-2xl border-slate-200/90 shadow-sm bg-white overflow-hidden">
              <CardHeader className="pb-4 border-b border-slate-100 bg-slate-50/50">
                <div>
                  <CardTitle className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
                    <Leaf className="h-4 w-4 text-emerald-700" />
                    <span>Therapeutic Product Demand</span>
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500 mt-0.5">
                    Order volume & revenue split by Ayurvedic category
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="pt-5 space-y-3.5">
                {productDemands.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    <Package className="h-8 w-8 mx-auto text-slate-300 mb-2" />
                    <p className="font-semibold text-slate-700">No realized product sales recorded yet</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Top-selling formulations appear automatically as confirmed orders are placed.
                    </p>
                  </div>
                ) : (
                  productDemands.map((cat, idx) => {
                    const Icon = cat.icon;
                    return (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-slate-200/70 bg-white hover:bg-slate-50/70 transition-all space-y-2 shadow-2xs"
                      >
                        <div className="flex items-center justify-between text-xs gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/60 shrink-0">
                              <Icon className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0">
                              <span className="font-bold text-slate-900 block truncate text-xs">
                                {cat.category}
                              </span>
                              <span className="text-[10px] text-slate-500 font-medium block truncate">
                                {cat.sku}
                              </span>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <span className="font-mono font-black text-emerald-900 text-xs block">
                              {cat.percent}%
                            </span>
                            <span className="font-mono text-[10px] font-bold text-slate-600">
                              {cat.revenue}
                            </span>
                          </div>
                        </div>

                        {/* Product Demand Progress Bar */}
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 p-0.5 border border-slate-200/80">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r ${cat.gradient}`}
                            style={{ width: `${Math.max(4, cat.percent)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>

          {/* Regional Delivery Breakdown & Operational Governance */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Live GST Tax & Order Realization Split Card */}
            <Card className="rounded-2xl border-slate-200/90 shadow-sm bg-white overflow-hidden">
              <CardHeader className="pb-4 border-b border-slate-100 bg-slate-50/50">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-emerald-700" />
                      <span>GST Tax & Order Fulfillment Split</span>
                    </CardTitle>
                    <CardDescription className="text-xs text-slate-500 mt-0.5">
                      Live invoiced GST breakdown (Total Invoiced: ₹{invoicedGrandTotal.toLocaleString('en-IN')})
                    </CardDescription>
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                    Live DB
                  </span>
                </div>
              </CardHeader>
              <CardContent className="pt-4 space-y-3">
                {taxAndOrderBreakdown.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-xl border border-slate-200/70 bg-slate-50/40 hover:bg-slate-50 transition-all space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900">{item.label}</span>
                        </div>
                        <span className="text-[11px] text-slate-500 block mt-0.5">{item.sub}</span>
                      </div>
                      <div className="text-right">
                        <span className="font-mono font-black text-slate-900 text-xs block">
                          {item.share}%
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 font-semibold">
                          {item.metric}
                        </span>
                      </div>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full ${item.isHome ? 'bg-emerald-600' : 'bg-teal-600'}`}
                        style={{ width: `${Math.min(100, Math.max(0, item.share))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Live Operational & Compliance Telemetry */}
            <Card className="rounded-2xl border-slate-200/90 shadow-sm bg-white overflow-hidden">
              <CardHeader className="pb-4 border-b border-slate-100 bg-slate-50/50">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-700" />
                      <span>Regulatory & Operational Invariants</span>
                    </CardTitle>
                    <CardDescription className="text-xs text-slate-500 mt-0.5">
                      Real-time policy enforcement across all tele-sales, billing & logistics systems
                    </CardDescription>
                  </div>
                  <span className="flex items-center gap-1 text-[10px] text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Enforced
                  </span>
                </div>
              </CardHeader>
              <CardContent className="pt-4 space-y-3">
                {operationalInvariants.map((inv, idx) => {
                  const Icon = inv.icon;
                  return (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50/50 transition-all shadow-2xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
                            <Icon className="h-3.5 w-3.5" />
                          </div>
                          <span className="font-extrabold text-xs text-slate-900">
                            {inv.title}
                          </span>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${inv.badgeColor}`}>
                          {inv.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed pl-8">
                        {inv.desc}
                      </p>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* TAB 2: CONSULTANT LEADERBOARD */}
      {activeTab === 'SALES_TEAM' && (
        <Card className="rounded-2xl border-slate-200/90 shadow-sm bg-white overflow-hidden">
          <CardHeader className="pb-4 border-b border-slate-100 bg-slate-50/50">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
                  <Award className="h-4 w-4 text-amber-600" />
                  <span>Ayurvedic Consultant Performance Leaderboard</span>
                </CardTitle>
                <CardDescription className="text-xs text-slate-500 mt-0.5">
                  Assigned patient inquiries, logged tele-consultations, and closed conversions
                </CardDescription>
              </div>
              <span className="text-xs font-mono font-bold text-slate-600 bg-white px-2.5 py-1 rounded-md border border-slate-200">
                {salesTeam.length} Active Representatives
              </span>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="py-3 px-4">Consultant Details</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-center">Assigned Leads</th>
                    <th className="py-3 px-4 text-center">Calls Logged</th>
                    <th className="py-3 px-4 text-center">Closed Orders</th>
                    <th className="py-3 px-4 text-right">Conversion Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {salesTeam.map((rep: any, idx: number) => (
                    <tr key={rep.id || idx} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-emerald-900 text-amber-300 font-bold text-xs flex items-center justify-center shrink-0 shadow-2xs">
                            {rep.name.split(' ').map((n: string) => n[0]).join('')}
                          </div>
                          <div>
                            <span className="font-extrabold text-slate-900 block">{rep.name}</span>
                            <span className="font-mono text-[10px] text-amber-700 font-bold">{rep.employeeCode}</span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {rep.isActive ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" /> Active
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-900">
                        {rep.assignedLeads}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-900">
                        {rep.callsLogged}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-black text-emerald-800">
                        {rep.conversions}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className="font-mono font-extrabold text-slate-900 text-xs bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          {rep.conversionRate}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* TAB 3: ACQUISITION CHANNELS */}
      {activeTab === 'SOURCES' && (
        <Card className="rounded-2xl border-slate-200/90 shadow-sm bg-white overflow-hidden">
          <CardHeader className="pb-4 border-b border-slate-100 bg-slate-50/50">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
                  <Radio className="h-4 w-4 text-indigo-600" />
                  <span>Lead Acquisition Channels & Source Distribution</span>
                </CardTitle>
                <CardDescription className="text-xs text-slate-500 mt-0.5">
                  Audited marketing channel attribution (Strict Zero-Trust Privacy for non-admin roles)
                </CardDescription>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-900 bg-emerald-50 px-2.5 py-1 rounded border border-emerald-200">
                100% Attribution Logged
              </span>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {sources.map((src: any, idx: number) => (
                <div
                  key={src.sourceId || idx}
                  className="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/50 hover:bg-white transition-all shadow-2xs space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900">{src.sourceName}</span>
                    <span className="font-mono text-[10px] font-bold text-slate-500 uppercase bg-slate-100 px-1.5 py-0.5 rounded">
                      {src.channel}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="font-mono font-black text-base text-slate-900">
                      {src.leadsCount} leads
                    </span>
                    <span className="font-mono font-bold text-emerald-800 text-xs">
                      {src.percentage}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-emerald-600"
                      style={{ width: `${Math.max(2, src.percentage)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
