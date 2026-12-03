'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { ExportButton } from '../../../components/ui/export-button';
import { ExcelColumnDef } from '../../../lib/export-excel';
import { StaffDayDrawer } from './staff-day-drawer';
import { IncentiveRulesModal } from './incentive-rules-modal';
import {
  Calendar,
  PhoneCall,
  Package,
  TrendingUp,
  Users,
  Award,
  Search,
  RefreshCw,
  Sparkles,
  FileText,
  HeartHandshake,
  ArrowUpRight,
  CheckCircle2,
  X,
  Stethoscope,
  Table2,
  Copy,
  Check,
  ArrowUpDown,
  EyeOff,
  Eye,
  LayoutList,
} from 'lucide-react';

type PeriodPreset = 'today' | 'yesterday' | 'last7' | 'month' | 'custom';
type ActiveView = 'monitoring' | 'ledger';
type TeamScope = 'sales' | 'sales_care' | 'all';
type SortField = 'amountGenerated' | 'ordersCount' | 'callsCount' | 'name';

function getIstTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate(),
  ).padStart(2, '0')}`;
}

export default function StaffActivityPage() {
  const todayStr = useMemo(() => getIstTodayYmd(), []);
  const yesterdayStr = useMemo(() => shiftYmd(todayStr, -1), [todayStr]);
  const last7StartStr = useMemo(() => shiftYmd(todayStr, -6), [todayStr]);
  const currentMonthStr = useMemo(() => todayStr.slice(0, 7), [todayStr]);

  // Primary view toggle: Sales Monitoring Sheet (default) vs Full Staff & Incentive Ledger
  const [activeView, setActiveView] = useState<ActiveView>('monitoring');

  // Timeframe & presets
  const [preset, setPreset] = useState<PeriodPreset>('today');
  const [mode, setMode] = useState<'daily' | 'monthly' | 'range'>('daily');
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [rangeStart, setRangeStart] = useState<string>(last7StartStr);
  const [rangeEnd, setRangeEnd] = useState<string>(todayStr);

  // Filters & sorting
  const [teamScope, setTeamScope] = useState<TeamScope>('sales');
  const [activeOnly, setActiveOnly] = useState<boolean>(false);
  const [sortField, setSortField] = useState<SortField>('amountGenerated');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedRole, setSelectedRole] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // API state
  const [data, setData] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Clipboard & modals
  const [copiedReport, setCopiedReport] = useState<boolean>(false);
  const [drawerStaff, setDrawerStaff] = useState<any | null>(null);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState<boolean>(false);

  const applyPreset = (nextPreset: PeriodPreset) => {
    setPreset(nextPreset);
    if (nextPreset === 'today') {
      setMode('daily');
      setSelectedDate(todayStr);
    } else if (nextPreset === 'yesterday') {
      setMode('daily');
      setSelectedDate(yesterdayStr);
    } else if (nextPreset === 'last7') {
      setMode('range');
      setRangeStart(last7StartStr);
      setRangeEnd(todayStr);
    } else if (nextPreset === 'month') {
      setMode('monthly');
      setSelectedMonth(currentMonthStr);
    } else if (nextPreset === 'custom') {
      setMode('range');
    }
  };

  // Fetch Activity Data
  const fetchData = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const params: Record<string, string> = { mode };

      if (mode === 'daily') {
        params.date = selectedDate;
      } else if (mode === 'monthly') {
        params.month = selectedMonth;
      } else if (mode === 'range') {
        params.startDate = rangeStart;
        params.endDate = rangeEnd;
      }

      if (activeView === 'ledger' && selectedRole !== 'ALL') {
        params.role = selectedRole;
      }

      const res = await apiClient.get('/analytics/staff-activity', { params });
      setData(res.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [mode, selectedDate, selectedMonth, rangeStart, rangeEnd, selectedRole, activeView]);

  // Currency & Duration formatting
  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(amount || 0);
  };

  const formatNumber = (n: number) => new Intl.NumberFormat('en-IN').format(n || 0);

  const formatDuration = (seconds: number) => {
    if (!seconds || seconds <= 0) return '0m';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  };

  // Sales Monitoring Pivot Sheet rows (filtered + sorted)
  const monitoringRows = useMemo(() => {
    const rawRows: any[] = data?.salesMonitoringSheet?.rows || [];
    const q = searchQuery.toLowerCase().trim();

    const filtered = rawRows.filter((row) => {
      if (teamScope === 'sales' && row.role !== 'SALESPERSON') return false;
      if (
        teamScope === 'sales_care' &&
        row.role !== 'SALESPERSON' &&
        row.role !== 'FOLLOWUP_EXECUTIVE'
      ) {
        return false;
      }
      if (activeOnly && row.callsCount === 0 && row.ordersCount === 0 && row.amountGenerated === 0) {
        return false;
      }
      if (
        q &&
        !row.name.toLowerCase().includes(q) &&
        !row.employeeCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else {
        cmp = (a[sortField] || 0) - (b[sortField] || 0);
      }
      return sortDir === 'desc' ? -cmp : cmp;
    });
  }, [data?.salesMonitoringSheet?.rows, teamScope, activeOnly, searchQuery, sortField, sortDir]);

  // Dynamic Grand Total for visible Sales Monitoring Sheet rows
  const monitoringGrandTotal = useMemo(() => {
    const callsCount = monitoringRows.reduce((s, r) => s + (r.callsCount || 0), 0);
    const callDurationSeconds = monitoringRows.reduce((s, r) => s + (r.callDurationSeconds || 0), 0);
    const ordersCount = monitoringRows.reduce((s, r) => s + (r.ordersCount || 0), 0);
    const confirmedOrdersCount = monitoringRows.reduce((s, r) => s + (r.confirmedOrdersCount || 0), 0);
    const pendingOrdersCount = monitoringRows.reduce((s, r) => s + (r.pendingOrdersCount || 0), 0);
    const amountGenerated = monitoringRows.reduce((s, r) => s + (r.amountGenerated || 0), 0);
    const confirmedRevenue = monitoringRows.reduce((s, r) => s + (r.confirmedRevenue || 0), 0);
    const pendingRevenue = monitoringRows.reduce((s, r) => s + (r.pendingRevenue || 0), 0);
    const avgOrderValue = ordersCount > 0 ? Math.round(amountGenerated / ordersCount) : 0;

    return {
      agentCount: monitoringRows.length,
      callsCount,
      callDurationSeconds,
      ordersCount,
      confirmedOrdersCount,
      pendingOrdersCount,
      amountGenerated,
      confirmedRevenue,
      pendingRevenue,
      avgOrderValue,
    };
  }, [monitoringRows]);

  // Full Ledger filtered staff
  const filteredStaff = useMemo(() => {
    if (!data?.staff) return [];
    if (!searchQuery.trim()) return data.staff;
    const q = searchQuery.toLowerCase().trim();
    return data.staff.filter(
      (s: any) =>
        s.name.toLowerCase().includes(q) ||
        s.employeeCode.toLowerCase().includes(q) ||
        (s.phoneNumber && s.phoneNumber.includes(q)),
    );
  }, [data?.staff, searchQuery]);

  // Ledger Grand Total
  const ledgerGrandTotal = useMemo(() => {
    return {
      leadsAssigned: filteredStaff.reduce((s: number, r: any) => s + (r.leadsAssigned || 0), 0),
      callsCount: filteredStaff.reduce((s: number, r: any) => s + (r.callsCount || 0), 0),
      callDurationSeconds: filteredStaff.reduce(
        (s: number, r: any) => s + (r.callDurationSeconds || 0),
        0,
      ),
      ordersCount: filteredStaff.reduce((s: number, r: any) => s + (r.ordersCount || 0), 0),
      revenueRealized: filteredStaff.reduce((s: number, r: any) => s + (r.revenueRealized || 0), 0),
      totalIncentive: filteredStaff.reduce((s: number, r: any) => s + (r.totalIncentive || 0), 0),
    };
  }, [filteredStaff]);

  // Role Counts for Ledger Filter Pills
  const roleCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: 0 };
    if (!data?.staff) return counts;
    counts.ALL = data.staff.length;
    for (const s of data.staff) {
      counts[s.role] = (counts[s.role] || 0) + 1;
    }
    return counts;
  }, [data?.staff]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  // Copy WhatsApp-Formatted Daily Sales Report
  const handleCopyWhatsAppReport = async () => {
    const periodLabel = data?.timeframe?.label || selectedDate;
    const lines: string[] = [
      `📊 *Mel Ayurveda — Sales Performance Sheet*`,
      `📅 Period: ${periodLabel}`,
      `────────────────────────`,
    ];

    if (monitoringRows.length === 0) {
      lines.push(`No agent activity recorded for this period.`);
    } else {
      monitoringRows.forEach((r, idx) => {
        lines.push(
          `${idx + 1}. *${r.name}* — Calls: ${r.callsCount} | Orders: ${r.ordersCount} | Amt: ₹${formatNumber(
            r.amountGenerated,
          )}`,
        );
      });
    }

    lines.push(`────────────────────────`);
    lines.push(
      `🏆 *GRAND TOTAL* (${monitoringGrandTotal.agentCount} Agents)`,
      `📞 Total Calls: *${formatNumber(monitoringGrandTotal.callsCount)}* (${formatDuration(
        monitoringGrandTotal.callDurationSeconds,
      )})`,
      `📦 Total Orders: *${formatNumber(monitoringGrandTotal.ordersCount)}* (Confirmed: ${
        monitoringGrandTotal.confirmedOrdersCount
      }, Pending: ${monitoringGrandTotal.pendingOrdersCount})`,
      `💰 Total Amount: *₹${formatNumber(monitoringGrandTotal.amountGenerated)}*`,
    );

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    } catch {
      // Fallback for non-HTTPS contexts
      const textarea = document.createElement('textarea');
      textarea.value = lines.join('\n');
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    }
  };

  // Excel data + columns (includes GRAND TOTAL row!)
  const monitoringExportData = useMemo(() => {
    if (monitoringRows.length === 0) return [];
    return [
      ...monitoringRows,
      {
        name: 'GRAND TOTAL',
        employeeCode: `${monitoringGrandTotal.agentCount} Agents`,
        role: 'TOTAL',
        callsCount: monitoringGrandTotal.callsCount,
        callDurationSeconds: monitoringGrandTotal.callDurationSeconds,
        ordersCount: monitoringGrandTotal.ordersCount,
        confirmedOrdersCount: monitoringGrandTotal.confirmedOrdersCount,
        pendingOrdersCount: monitoringGrandTotal.pendingOrdersCount,
        amountGenerated: monitoringGrandTotal.amountGenerated,
        avgOrderValue: monitoringGrandTotal.avgOrderValue,
      },
    ];
  }, [monitoringRows, monitoringGrandTotal]);

  const monitoringExportColumns: ExcelColumnDef<any>[] = [
    { header: 'Agent', accessor: 'name' },
    { header: 'Employee Code', accessor: 'employeeCode' },
    { header: 'Role', accessor: (item: any) => String(item.role || '').replace('_', ' ') },
    { header: 'Calls Done', accessor: 'callsCount' },
    { header: 'Talk Time', accessor: (item: any) => formatDuration(item.callDurationSeconds || 0) },
    { header: 'Orders (Count)', accessor: 'ordersCount' },
    { header: 'Confirmed Orders', accessor: 'confirmedOrdersCount' },
    { header: 'Pending (Draft)', accessor: 'pendingOrdersCount' },
    { header: 'Amount Generated (₹)', accessor: (item: any) => Number(item.amountGenerated || 0) },
    { header: 'Avg / Deal (₹)', accessor: (item: any) => Number(item.avgOrderValue || 0) },
  ];

  const ledgerExportData = useMemo(() => {
    if (filteredStaff.length === 0) return [];
    return [
      ...filteredStaff,
      {
        employeeCode: 'TOTAL',
        name: 'GRAND TOTAL',
        role: `${filteredStaff.length} Staff`,
        leadsAssigned: ledgerGrandTotal.leadsAssigned,
        callsCount: ledgerGrandTotal.callsCount,
        callDurationSeconds: ledgerGrandTotal.callDurationSeconds,
        ordersCount: ledgerGrandTotal.ordersCount,
        revenueRealized: ledgerGrandTotal.revenueRealized,
        monthlyAchieved: 0,
        monthlyQuotaPercentage: 0,
        baseIncentive: 0,
        milestoneBonus: 0,
        activityBonus: 0,
        totalIncentive: ledgerGrandTotal.totalIncentive,
      },
    ];
  }, [filteredStaff, ledgerGrandTotal]);

  const ledgerExportColumns: ExcelColumnDef<any>[] = [
    { header: 'Employee Code', accessor: 'employeeCode' },
    { header: 'Staff Name', accessor: 'name' },
    { header: 'Department / Role', accessor: (item: any) => String(item.role || '').replace('_', ' ') },
    { header: 'Assigned Leads', accessor: 'leadsAssigned' },
    { header: 'Calls Logged', accessor: 'callsCount' },
    { header: 'Talk Time (Sec)', accessor: 'callDurationSeconds' },
    { header: 'Orders Booked', accessor: 'ordersCount' },
    { header: 'Realized Revenue (₹)', accessor: (item: any) => Number(item.revenueRealized || 0).toFixed(2) },
    { header: 'MTD Achieved (₹)', accessor: (item: any) => Number(item.monthlyAchieved || 0).toFixed(2) },
    { header: 'Quota Achieved %', accessor: (item: any) => `${item.monthlyQuotaPercentage || 0}%` },
    { header: 'Base Incentive (₹)', accessor: (item: any) => Number(item.baseIncentive || 0).toFixed(2) },
    { header: 'Milestone Bonus (₹)', accessor: (item: any) => Number(item.milestoneBonus || 0).toFixed(2) },
    { header: 'Volume Bonus (₹)', accessor: (item: any) => Number(item.activityBonus || 0).toFixed(2) },
    { header: 'Total Payable Incentive (₹)', accessor: (item: any) => Number(item.totalIncentive || 0).toFixed(2) },
  ];

  const getRoleBadge = (role: string) => {
    switch (role) {
      case 'SALESPERSON':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 shadow-2xs whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
            Ayurvedic Consultant
          </span>
        );
      case 'APPROVAL_OFFICER':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg bg-blue-50 text-blue-800 border border-blue-200 shadow-2xs whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
            Confirmation Team
          </span>
        );
      case 'PENDING_REVIEWER':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg bg-purple-50 text-purple-800 border border-purple-200 shadow-2xs whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-purple-600" />
            Confirmation Reviewer
          </span>
        );
      case 'BILLING_EXECUTIVE':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg bg-cyan-50 text-cyan-800 border border-cyan-200 shadow-2xs whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-600" />
            Billing &amp; GST Desk
          </span>
        );
      case 'FOLLOWUP_EXECUTIVE':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg bg-amber-50 text-amber-800 border border-amber-200 shadow-2xs whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
            Resell Team
          </span>
        );
      case 'MANAGEMENT':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg bg-teal-50 text-teal-800 border border-teal-200 shadow-2xs whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-teal-600" />
            Courier Tracking
          </span>
        );
      case 'SUPER_ADMIN':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg bg-slate-900 text-amber-300 border border-amber-400/50 shadow-2xs whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
            Admin Control
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded bg-slate-100 text-slate-700 whitespace-nowrap">
            {role.replace('_', ' ')}
          </span>
        );
    }
  };

  const summary = data?.summaryKpis || {};
  const timeframe = data?.timeframe || {};
  const exportDateTag =
    mode === 'daily'
      ? selectedDate
      : mode === 'monthly'
      ? selectedMonth
      : `${rangeStart}_to_${rangeEnd}`;

  return (
    <div className="space-y-5 pb-12">
      {/* 1. Header Banner & Operations Control Bar */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                Admin Control Sales Monitoring
              </span>
              <span className="text-slate-300">•</span>
              <span className="text-xs font-semibold text-slate-600">
                {timeframe.label || 'Live Sync (IST)'}
              </span>
            </div>
            <h1 className="text-xl font-black text-slate-900 tracking-tight mt-1 flex items-center gap-2.5 flex-wrap">
              Sales Monitoring &amp; Daily Agent Performance Sheet
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                IST Live Sync
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              Instant agent-wise calls done, orders closed, and revenue generated with Grand Total — plus full departmental incentive ledger.
            </p>
          </div>

          {/* Primary View Switcher + Export / Copy Tools */}
          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Toggle: Sales Monitoring Sheet vs Full Ledger */}
            <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200 shadow-2xs">
              <button
                type="button"
                onClick={() => setActiveView('monitoring')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer select-none ${
                  activeView === 'monitoring'
                    ? 'bg-[#0f3822] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Sales Monitoring Sheet
              </button>
              <button
                type="button"
                onClick={() => setActiveView('ledger')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer select-none ${
                  activeView === 'ledger'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                Full Staff &amp; Incentive Ledger
              </button>
            </div>

            {/* Copy WhatsApp Report Button */}
            <button
              type="button"
              onClick={handleCopyWhatsAppReport}
              disabled={isLoading}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer border ${
                copiedReport
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
              }`}
              title="Copy WhatsApp-ready daily sales summary with Grand Total"
            >
              {copiedReport ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Copied for WhatsApp!
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy WhatsApp Report
                </>
              )}
            </button>

            {/* Incentive Rules Button */}
            <button
              type="button"
              onClick={() => setIsRulesModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
            >
              <Award className="w-3.5 h-3.5 text-amber-600" />
              Incentive Rules
            </button>

            {/* Excel Export Button */}
            <ExportButton
              data={activeView === 'monitoring' ? monitoringExportData : ledgerExportData}
              columns={activeView === 'monitoring' ? monitoringExportColumns : ledgerExportColumns}
              fileName={
                activeView === 'monitoring'
                  ? `Melayurveda_Sales_Monitoring_Sheet_${exportDateTag}`
                  : `Melayurveda_Staff_Activity_${exportDateTag}`
              }
              sheetName={activeView === 'monitoring' ? 'Sales Monitoring Sheet' : 'Staff Activity'}
              label="Export Excel"
            />

            {/* Refresh Button */}
            <button
              type="button"
              onClick={fetchData}
              disabled={isLoading}
              className="p-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-600 rounded-xl transition shadow-2xs cursor-pointer disabled:opacity-50"
              title="Refresh Data"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-emerald-700' : ''}`} />
            </button>
          </div>
        </div>

        {/* Period Presets & Date/Range Picker Row */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'last7', label: 'Last 7 Days' },
                { id: 'month', label: 'This Month' },
                { id: 'custom', label: 'Custom Range' },
              ] as { id: PeriodPreset; label: string }[]
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer select-none ${
                  preset === p.id
                    ? 'bg-emerald-800 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Active Date / Month / Range Inputs */}
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'daily' && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSelectedDate(v);
                    setPreset(v === todayStr ? 'today' : v === yesterdayStr ? 'yesterday' : 'today');
                  }}
                  className="text-xs font-bold text-slate-800 bg-transparent outline-none cursor-pointer"
                />
              </div>
            )}

            {mode === 'monthly' && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-600" />
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="text-xs font-bold text-slate-800 bg-transparent outline-none cursor-pointer"
                />
              </div>
            )}

            {mode === 'range' && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
                <span className="text-[11px] font-bold text-slate-500">From</span>
                <input
                  type="date"
                  value={rangeStart}
                  onChange={(e) => {
                    setRangeStart(e.target.value);
                    setPreset('custom');
                  }}
                  className="text-xs font-bold text-slate-800 bg-transparent outline-none cursor-pointer"
                />
                <span className="text-[11px] font-bold text-slate-400">→</span>
                <span className="text-[11px] font-bold text-slate-500">To</span>
                <input
                  type="date"
                  value={rangeEnd}
                  onChange={(e) => {
                    setRangeEnd(e.target.value);
                    setPreset('custom');
                  }}
                  className="text-xs font-bold text-slate-800 bg-transparent outline-none cursor-pointer"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. Executive KPI Cards Banner */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {/* Card 1: Active Agents / Staff */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {activeView === 'monitoring' ? 'Agents Tracked' : 'Staff On Duty'}
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-2xl font-black text-slate-900">
              {activeView === 'monitoring'
                ? monitoringGrandTotal.agentCount
                : summary.totalActiveStaff || 0}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1 truncate">
            {timeframe.label || 'Selected Period'}
          </p>
        </div>

        {/* Card 2: Calls Done */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Calls Done
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
              <PhoneCall className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-2xl font-black text-slate-900">
              {formatNumber(
                activeView === 'monitoring'
                  ? monitoringGrandTotal.callsCount
                  : summary.totalCalls || 0,
              )}
            </span>
            <span className="text-xs font-mono font-bold text-emerald-700">
              {formatDuration(
                activeView === 'monitoring'
                  ? monitoringGrandTotal.callDurationSeconds
                  : summary.totalCallDurationSeconds || 0,
              )}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">Lead + follow-up talk time</p>
        </div>

        {/* Card 3: Orders Closed */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Orders Closed
            </span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center">
              <Package className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-2xl font-black text-slate-900">
              {formatNumber(
                activeView === 'monitoring'
                  ? monitoringGrandTotal.ordersCount
                  : summary.totalOrdersCreated || 0,
              )}
            </span>
            <span className="text-[11px] text-slate-500">orders</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {activeView === 'monitoring'
              ? `${monitoringGrandTotal.confirmedOrdersCount} confirmed • ${monitoringGrandTotal.pendingOrdersCount} pending`
              : 'Booked clinical kits'}
          </p>
        </div>

        {/* Card 4: Amount Generated */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Amount Generated
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <span className="text-xl font-black text-emerald-800 font-mono tracking-tight block truncate">
              {formatCurrency(
                activeView === 'monitoring'
                  ? monitoringGrandTotal.amountGenerated
                  : summary.totalRevenueRealized || 0,
              )}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            Avg deal: {formatCurrency(monitoringGrandTotal.avgOrderValue)}
          </p>
        </div>

        {/* Card 5: Top Performer */}
        <div className="bg-gradient-to-br from-[#071912] to-[#123828] text-white rounded-2xl p-4 shadow-sm border border-emerald-900/40">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1">
              <Award className="w-3.5 h-3.5 text-amber-400" />
              Top Performer
            </span>
          </div>
          <div className="mt-2">
            <span className="text-sm font-bold text-white block truncate">
              {summary.topPerformer?.name || 'In Progress'}
            </span>
            <span className="text-xs font-mono font-bold text-amber-300">
              {formatCurrency(summary.topPerformer?.revenue || 0)}
            </span>
          </div>
          <p className="text-[10px] text-emerald-200/70 mt-1">
            {summary.topPerformer ? `${summary.topPerformer.orders} orders closed` : 'Awaiting sales'}
          </p>
        </div>

        {/* Card 6: Incentive Pool */}
        <div className="bg-gradient-to-br from-amber-500/10 via-amber-50/60 to-emerald-50/40 rounded-2xl border border-amber-300/80 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              Incentive Pool
            </span>
          </div>
          <div className="mt-2">
            <span className="text-xl font-black text-amber-900 font-mono tracking-tight block">
              {formatCurrency(summary.totalIncentivePool || 0)}
            </span>
          </div>
          <p className="text-[11px] text-amber-700/80 mt-1">Accrued staff commissions</p>
        </div>
      </div>

      {/* 3. VIEW A: SALES MONITORING PIVOT SHEET */}
      {activeView === 'monitoring' && (
        <>
          {/* Scope Pills, Active-Only Toggle & Search */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-3 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'sales', label: 'Sales Team Only' },
                  { id: 'sales_care', label: 'Sales + Refill Care' },
                  { id: 'all', label: 'All Staff' },
                ] as { id: TeamScope; label: string }[]
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setTeamScope(s.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer select-none ${
                    teamScope === s.id
                      ? 'bg-[#0f3822] text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setActiveOnly((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer select-none border ${
                  activeOnly
                    ? 'bg-amber-50 text-amber-900 border-amber-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {activeOnly ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {activeOnly ? 'Showing Active Only' : 'Hide Zero-Activity Agents'}
              </button>
            </div>

            <div className="relative min-w-[260px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search agent by name or code..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-8 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:outline-emerald-600 transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Excel-Style Daily Sales Monitoring Pivot Sheet */}
          <div className="rounded-2xl border border-slate-200/90 bg-white shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[#071912] to-[#0f3822] text-white">
              <div>
                <h2 className="text-sm font-black tracking-tight flex items-center gap-2">
                  <Table2 className="w-4 h-4 text-amber-300" />
                  Daily Sales Performance Summary Sheet
                </h2>
                <p className="text-[11px] text-emerald-100/80 mt-0.5">
                  {timeframe.label || 'Today'} • {monitoringRows.length} agents • Click any column header to sort or &ldquo;Inspect&rdquo; for full call &amp; order log
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-amber-200 font-bold">
                  Orders: {formatNumber(monitoringGrandTotal.ordersCount)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-400 text-[#071912] font-black">
                  Total: {formatCurrency(monitoringGrandTotal.amountGenerated)}
                </span>
              </div>
            </div>

            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-20 text-slate-400">
                <div className="w-8 h-8 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mb-2" />
                <p className="text-xs font-medium">Calculating agent calls, orders, and revenue...</p>
              </div>
            ) : error ? (
              <div className="p-8 text-center text-rose-600 text-xs font-semibold">
                Failed to load sales monitoring sheet: {error}
              </div>
            ) : monitoringRows.length === 0 ? (
              <div className="p-16 text-center text-slate-400 text-xs">
                No agent activity recorded for the selected filters. Try switching off &ldquo;Active Only&rdquo; or changing the date range.
              </div>
            ) : (
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b-2 border-slate-200 bg-slate-100/90 text-[11px] font-black uppercase tracking-wider text-slate-700">
                      <th className="py-3 px-4 w-12 text-center">#</th>
                      <th className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('name')}
                          className="inline-flex items-center gap-1 hover:text-emerald-800 cursor-pointer uppercase"
                        >
                          Agent
                          <ArrowUpDown className="w-3 h-3 opacity-60" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('callsCount')}
                          className="inline-flex items-center gap-1 hover:text-emerald-800 cursor-pointer uppercase"
                        >
                          Calls Done
                          <ArrowUpDown className="w-3 h-3 opacity-60" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('ordersCount')}
                          className="inline-flex items-center gap-1 hover:text-emerald-800 cursor-pointer uppercase"
                        >
                          Orders (Count)
                          <ArrowUpDown className="w-3 h-3 opacity-60" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('amountGenerated')}
                          className="inline-flex items-center gap-1 hover:text-emerald-800 cursor-pointer uppercase"
                        >
                          Amount Generated (₹)
                          <ArrowUpDown className="w-3 h-3 opacity-60" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Avg / Deal</th>
                      <th className="py-3 px-4 text-center whitespace-nowrap">Confirmed / Pending</th>
                      <th className="py-3 px-4 text-center whitespace-nowrap">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80">
                    {monitoringRows.map((row: any, idx: number) => {
                      const matchedStaff = data?.staff?.find((s: any) => s.id === row.id) || row;
                      const isTop3 = idx < 3 && row.amountGenerated > 0 && sortField === 'amountGenerated' && sortDir === 'desc';

                      return (
                        <tr
                          key={row.id}
                          className={`hover:bg-emerald-50/40 transition-colors ${
                            idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'
                          }`}
                        >
                          <td className="py-3 px-4 text-center font-mono font-bold text-slate-400">
                            {isTop3 ? (
                              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-black">
                                {idx + 1}
                              </span>
                            ) : (
                              idx + 1
                            )}
                          </td>

                          {/* Agent Name & Code */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center justify-center font-black text-[11px] shrink-0">
                                {row.name
                                  ?.split(' ')
                                  .map((n: string) => n[0])
                                  .join('')
                                  .toUpperCase() || 'AG'}
                              </div>
                              <div>
                                <div className="font-bold text-slate-900 text-xs">{row.name}</div>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <span className="font-mono text-[10px] font-semibold text-slate-500">
                                    {row.employeeCode}
                                  </span>
                                  {teamScope !== 'sales' && (
                                    <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded">
                                      {String(row.role || '').replace('_', ' ')}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Calls Done + Talk Time */}
                          <td className="py-3 px-4 text-right whitespace-nowrap font-mono">
                            <div className="inline-flex items-center justify-end gap-2">
                              <span
                                className={`text-sm font-black ${
                                  row.callsCount > 0 ? 'text-slate-900' : 'text-slate-300'
                                }`}
                              >
                                {formatNumber(row.callsCount)}
                              </span>
                              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                {formatDuration(row.callDurationSeconds)}
                              </span>
                            </div>
                          </td>

                          {/* Orders Count */}
                          <td className="py-3 px-4 text-right whitespace-nowrap font-mono">
                            <span
                              className={`inline-flex items-center justify-center min-w-[36px] px-2.5 py-1 rounded-lg text-sm font-black ${
                                row.ordersCount > 0
                                  ? 'bg-amber-50 text-amber-900 border border-amber-300'
                                  : 'text-slate-300'
                              }`}
                            >
                              {formatNumber(row.ordersCount)}
                            </span>
                          </td>

                          {/* Amount Generated (₹) */}
                          <td className="py-3 px-4 text-right whitespace-nowrap font-mono">
                            <span
                              className={`text-sm font-black ${
                                row.amountGenerated > 0 ? 'text-emerald-800' : 'text-slate-300'
                              }`}
                            >
                              {row.amountGenerated > 0
                                ? formatCurrency(row.amountGenerated)
                                : '₹0'}
                            </span>
                          </td>

                          {/* Avg / Deal */}
                          <td className="py-3 px-4 text-right whitespace-nowrap font-mono text-slate-600 font-semibold">
                            {row.avgOrderValue > 0 ? formatCurrency(row.avgOrderValue) : '—'}
                          </td>

                          {/* Confirmed vs Pending split */}
                          <td className="py-3 px-4 text-center whitespace-nowrap font-mono">
                            {row.ordersCount > 0 ? (
                              <div className="inline-flex items-center gap-1.5 text-[10px] font-bold">
                                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  {row.confirmedOrdersCount} Conf
                                </span>
                                {row.pendingOrdersCount > 0 && (
                                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                    {row.pendingOrdersCount} Pend
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>

                          {/* Inspect Day Log */}
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setDrawerStaff(matchedStaff)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-[#0f3822] text-slate-700 hover:text-white border border-slate-200 hover:border-[#0f3822] text-[11px] font-bold transition cursor-pointer"
                              title="Open agent day log"
                            >
                              <span>Inspect</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  {/* Sticky Bold GRAND TOTAL Footer Row (matching Excel Pivot Sheet) */}
                  <tfoot>
                    <tr className="bg-[#071912] text-white border-t-2 border-amber-400 font-mono">
                      <td className="py-3.5 px-4 text-center text-amber-300 font-black">Σ</td>
                      <td className="py-3.5 px-4 font-sans font-black text-sm tracking-wide uppercase">
                        Grand Total
                        <span className="ml-2 text-[11px] font-mono font-semibold text-emerald-300 normal-case">
                          ({monitoringGrandTotal.agentCount} Agents)
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span className="text-sm font-black text-white">
                          {formatNumber(monitoringGrandTotal.callsCount)}
                        </span>
                        <span className="ml-1.5 text-[11px] font-bold text-emerald-300">
                          ({formatDuration(monitoringGrandTotal.callDurationSeconds)})
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span className="text-base font-black text-amber-300">
                          {formatNumber(monitoringGrandTotal.ordersCount)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span className="text-base font-black text-amber-300">
                          {formatCurrency(monitoringGrandTotal.amountGenerated)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap text-xs font-bold text-emerald-200">
                        {monitoringGrandTotal.avgOrderValue > 0
                          ? formatCurrency(monitoringGrandTotal.avgOrderValue)
                          : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap text-[11px] font-bold">
                        <span className="text-emerald-300">
                          {monitoringGrandTotal.confirmedOrdersCount} Conf
                        </span>
                        <span className="mx-1 text-white/30">/</span>
                        <span className="text-amber-300">
                          {monitoringGrandTotal.pendingOrdersCount} Pend
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center text-[10px] text-emerald-300/80 uppercase font-sans font-bold">
                        IST Verified
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* 4. VIEW B: FULL STAFF & INCENTIVE LEDGER */}
      {activeView === 'ledger' && (
        <>
          {/* Filter Bar & Search Box */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-3 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'ALL', label: 'All Roles', count: roleCounts.ALL || 0 },
                { id: 'SALESPERSON', label: 'Ayurvedic Consultants', count: roleCounts.SALESPERSON || 0 },
                { id: 'APPROVAL_OFFICER', label: 'Confirmation Team', count: roleCounts.APPROVAL_OFFICER || 0 },
                { id: 'PENDING_REVIEWER', label: 'Reviewers', count: roleCounts.PENDING_REVIEWER || 0 },
                { id: 'BILLING_EXECUTIVE', label: 'Billing & Stock', count: roleCounts.BILLING_EXECUTIVE || 0 },
                { id: 'MANAGEMENT', label: 'Courier Tracking', count: roleCounts.MANAGEMENT || 0 },
                { id: 'FOLLOWUP_EXECUTIVE', label: 'Resell Team', count: roleCounts.FOLLOWUP_EXECUTIVE || 0 },
              ].map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRole(r.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer select-none ${
                    selectedRole === r.id
                      ? 'bg-emerald-800 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  <span>{r.label}</span>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full ${
                      selectedRole === r.id
                        ? 'bg-emerald-950 text-emerald-200'
                        : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {r.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="relative min-w-[280px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search staff by name or code..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-8 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:outline-emerald-600 transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Master Staff Performance Table Card */}
          <div className="rounded-2xl border border-slate-200/90 bg-white shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Staff Daily Work Output &amp; Incentive Ledger
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Showing {filteredStaff.length} personnel records for {timeframe.label || 'current period'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 shadow-2xs">
                  {timeframe.label || 'Live IST'}
                </span>
              </div>
            </div>

            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-20 text-slate-400">
                <div className="w-8 h-8 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mb-2" />
                <p className="text-xs font-medium">Aggregating live tele-consultation and sales metrics...</p>
              </div>
            ) : error ? (
              <div className="p-8 text-center text-rose-600 text-xs font-semibold">
                Failed to load activity metrics: {error}
              </div>
            ) : filteredStaff.length === 0 ? (
              <div className="p-16 text-center text-slate-400 text-xs">
                No staff members found matching the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      <th className="py-3 px-5 whitespace-nowrap">Staff Member</th>
                      <th className="py-3 px-4 whitespace-nowrap">Department / Role</th>
                      <th className="py-3 px-4 text-center whitespace-nowrap">Leads Assigned</th>
                      <th className="py-3 px-4 whitespace-nowrap">Calls &amp; Talk Time</th>
                      <th className="py-3 px-4 text-center whitespace-nowrap">Orders</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Realized Sales (₹)</th>
                      <th className="py-3 px-5 whitespace-nowrap">Monthly Quota / Output</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Earned Incentive</th>
                      <th className="py-3 px-4 text-center whitespace-nowrap">Dossier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStaff.map((staff: any) => {
                      const quotaPct = Math.min(staff.monthlyQuotaPercentage || 0, 100);
                      const isSales = staff.role === 'SALESPERSON';

                      return (
                        <tr
                          key={staff.id}
                          className="hover:bg-slate-50/80 transition-colors group"
                        >
                          <td className="py-3 px-5 whitespace-nowrap">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-900 flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs group-hover:bg-[#0f3822] group-hover:text-amber-300 group-hover:border-emerald-800 transition-all">
                                {staff.name
                                  ?.split(' ')
                                  .map((n: string) => n[0])
                                  .join('')
                                  .toUpperCase() || 'EMP'}
                              </div>
                              <div>
                                <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5 whitespace-nowrap">
                                  <span>{staff.name}</span>
                                  {!staff.isActive && (
                                    <span className="text-[10px] text-rose-600 bg-rose-50 px-1.5 py-0.2 rounded border border-rose-200">
                                      Inactive
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono text-[11px] font-semibold text-slate-500 whitespace-nowrap block mt-0.5">
                                  {staff.employeeCode}
                                </span>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">{getRoleBadge(staff.role)}</td>

                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {staff.leadsAssigned > 0 ? (
                              <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200/90 font-mono font-bold text-emerald-900 text-xs shadow-2xs">
                                {staff.leadsAssigned}
                              </span>
                            ) : (
                              <span className="text-xs font-mono text-slate-300 font-medium">—</span>
                            )}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            {staff.callsCount > 0 ? (
                              <div className="flex flex-col">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-slate-900 text-xs">
                                    {staff.callsCount} calls
                                  </span>
                                  <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 shadow-2xs">
                                    {formatDuration(staff.callDurationSeconds || 0)}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 mt-1 text-[10px] font-mono">
                                  <span className="text-emerald-700 bg-emerald-50/80 px-1.5 py-0.5 rounded border border-emerald-200 font-semibold">
                                    {staff.callOutcomes?.INTERESTED || 0} Interested
                                  </span>
                                  <span className="text-amber-800 bg-amber-50/80 px-1.5 py-0.5 rounded border border-amber-200 font-semibold">
                                    {staff.callOutcomes?.FOLLOW_UP_REQUIRED || 0} Follow-up
                                  </span>
                                  {staff.callOutcomes?.NOT_INTERESTED > 0 && (
                                    <span className="text-rose-600 bg-rose-50/80 px-1.5 py-0.5 rounded border border-rose-200 font-semibold">
                                      {staff.callOutcomes?.NOT_INTERESTED} Rejected
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 text-slate-400">
                                <span className="font-mono text-xs text-slate-400">0 calls</span>
                                <span className="text-[10px] font-mono text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                  0m
                                </span>
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {staff.ordersCount > 0 ? (
                              <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300/80 font-mono font-black text-amber-900 text-xs shadow-2xs">
                                {staff.ordersCount}
                              </span>
                            ) : (
                              <span className="text-xs font-mono text-slate-300 font-medium">—</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {staff.revenueRealized > 0 ? (
                              <div className="flex flex-col items-end">
                                <span className="font-mono font-black text-emerald-800 text-xs block">
                                  {formatCurrency(staff.revenueRealized)}
                                </span>
                                {staff.conversionRate > 0 && (
                                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 inline-block mt-0.5 font-mono shadow-2xs">
                                    {staff.conversionRate}% close
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs font-mono text-slate-300 font-medium block text-right">—</span>
                            )}
                          </td>

                          <td className="py-3 px-5 whitespace-nowrap">
                            {isSales ? (
                              <div className="min-w-[160px]">
                                <div className="flex items-center justify-between text-[11px] mb-1 font-mono">
                                  <span className="text-slate-600 font-semibold text-[11px]">
                                    Target: {formatCurrency(staff.monthlyTarget || 100000)}
                                  </span>
                                  <span
                                    className={`font-bold px-1.5 py-0.5 rounded text-[10px] ${
                                      staff.monthlyQuotaPercentage >= 100
                                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                        : staff.monthlyQuotaPercentage >= 50
                                        ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}
                                  >
                                    {staff.monthlyQuotaPercentage || 0}%
                                  </span>
                                </div>
                                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200/80">
                                  <div
                                    className={`h-full transition-all duration-300 ${
                                      staff.monthlyQuotaPercentage >= 100
                                        ? 'bg-gradient-to-r from-emerald-500 to-emerald-600'
                                        : staff.monthlyQuotaPercentage >= 50
                                        ? 'bg-gradient-to-r from-amber-400 to-amber-500'
                                        : 'bg-slate-300'
                                    }`}
                                    style={{ width: `${quotaPct}%` }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="text-slate-500 text-xs">
                                {staff.role === 'APPROVAL_OFFICER' && (
                                  <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-1 rounded-lg border border-blue-200 text-[11px] inline-flex items-center gap-1 shadow-2xs">
                                    <Stethoscope className="w-3 h-3 text-blue-600" />
                                    {staff.approvalsCount || 0} Approvals Done
                                  </span>
                                )}
                                {staff.role === 'PENDING_REVIEWER' && (
                                  <span className="font-mono font-bold text-purple-700 bg-purple-50 px-2 py-1 rounded-lg border border-purple-200 text-[11px] inline-flex items-center gap-1 shadow-2xs">
                                    <CheckCircle2 className="w-3 h-3 text-purple-600" />
                                    {staff.reviewsCount || 0} Reviews Handled
                                  </span>
                                )}
                                {staff.role === 'BILLING_EXECUTIVE' && (
                                  <span className="font-mono font-bold text-cyan-700 bg-cyan-50 px-2 py-1 rounded-lg border border-cyan-200 text-[11px] inline-flex items-center gap-1 shadow-2xs">
                                    <FileText className="w-3 h-3 text-cyan-600" />
                                    {staff.invoicesCount || 0} Invoices Issued
                                  </span>
                                )}
                                {staff.role === 'FOLLOWUP_EXECUTIVE' && (
                                  <span className="font-mono font-bold text-amber-700 bg-amber-50 px-2 py-1 rounded-lg border border-amber-200 text-[11px] inline-flex items-center gap-1 shadow-2xs">
                                    <HeartHandshake className="w-3 h-3 text-amber-600" />
                                    {staff.followupsCount || 0} Client Follow-ups
                                  </span>
                                )}
                                {staff.role === 'SUPER_ADMIN' && (
                                  <span className="text-slate-400 font-mono text-[11px] font-bold">
                                    Executive Oversight
                                  </span>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {staff.totalIncentive > 0 ? (
                              <div className="inline-flex flex-col items-end">
                                <span className="font-mono font-black text-xs px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-50 to-amber-100/90 text-amber-950 border border-amber-300/90 shadow-2xs whitespace-nowrap">
                                  {formatCurrency(staff.totalIncentive)}
                                </span>
                                <span className="text-[10px] text-slate-500 font-mono mt-0.5 whitespace-nowrap">
                                  Base {formatCurrency(staff.baseIncentive || 0)}
                                  {(staff.milestoneBonus || 0) + (staff.activityBonus || 0) > 0 &&
                                    ` + Bonus ${formatCurrency((staff.milestoneBonus || 0) + (staff.activityBonus || 0))}`}
                                </span>
                              </div>
                            ) : (
                              <span className="text-xs font-mono font-medium text-slate-300 block text-right">—</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setDrawerStaff(staff)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#0f3822] text-slate-700 hover:text-white border border-slate-200 hover:border-[#0f3822] text-xs font-bold transition-all shadow-2xs cursor-pointer group/btn select-none"
                              title="Open detailed day log dossier"
                            >
                              <span>Inspect</span>
                              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover/btn:text-white transition" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#071912] text-white border-t-2 border-amber-400 font-mono">
                      <td className="py-3.5 px-5 font-sans font-black text-xs uppercase tracking-wider" colSpan={2}>
                        Grand Total ({filteredStaff.length} Staff)
                      </td>
                      <td className="py-3.5 px-4 text-center font-black">
                        {formatNumber(ledgerGrandTotal.leadsAssigned)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap font-black">
                        {formatNumber(ledgerGrandTotal.callsCount)} calls
                        <span className="ml-1.5 text-[11px] text-emerald-300">
                          ({formatDuration(ledgerGrandTotal.callDurationSeconds)})
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center font-black text-amber-300">
                        {formatNumber(ledgerGrandTotal.ordersCount)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-black text-amber-300">
                        {formatCurrency(ledgerGrandTotal.revenueRealized)}
                      </td>
                      <td className="py-3.5 px-5 text-emerald-300/80 text-[11px] font-sans font-bold">
                        All Departments
                      </td>
                      <td className="py-3.5 px-4 text-right font-black text-amber-300">
                        {formatCurrency(ledgerGrandTotal.totalIncentive)}
                      </td>
                      <td className="py-3.5 px-4 text-center text-[10px] text-emerald-300/80 font-sans font-bold uppercase">
                        IST Sync
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Slide-Over Staff Day Dossier Drawer */}
      <StaffDayDrawer
        isOpen={Boolean(drawerStaff)}
        onClose={() => setDrawerStaff(null)}
        staff={drawerStaff}
        dateStr={mode === 'daily' ? selectedDate : todayStr}
      />

      {/* Incentive Rules Formula Modal */}
      <IncentiveRulesModal
        isOpen={isRulesModalOpen}
        onClose={() => setIsRulesModalOpen(false)}
      />
    </div>
  );
}
