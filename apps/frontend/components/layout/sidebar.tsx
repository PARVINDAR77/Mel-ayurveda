'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '../../context/auth-context';
import { useNotifications } from '../../context/notification-context';
import { PERMISSION_BY_KEY } from '../../lib/permissions';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  PhoneCall,
  CalendarClock,
  Send,
  FileCheck2,
  CheckCircle2,
  Package,
  Layers,
  FileText,
  Boxes,
  Truck,
  TrendingUp,
  History,
  Radio,
  Leaf,
  ShieldCheck,
  UserPlus,
  HeartHandshake,
  ArchiveRestore,
  Clock,
  RotateCcw,
  Award,
  PhoneForwarded,
  BellRing,
  Sparkles,
  BarChart3,
  MapPin,
  MessageSquare,
} from 'lucide-react';
import { CreateLeadModal } from '../sales/create-lead-modal';

interface SidebarProps {
  onClose?: () => void;
}

interface NavItem {
  href: string;
  label: string;
  icon: any;
}

interface NavSection {
  title?: string;
  items: NavItem[];
}

export function Sidebar(props: SidebarProps) {
  return (
    <React.Suspense fallback={<aside className="flex h-full w-64 flex-col border-r border-slate-800 bg-[#071912]" />}>
      <SidebarContent {...props} />
    </React.Suspense>
  );
}

function SidebarContent({ onClose }: SidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { unreadCountByPath, hasUnreadForPath, markPathAsRead } = useNotifications();

  // Sidebar Quick Action Modals
  const [isCreateLeadOpen, setIsCreateLeadOpen] = React.useState(false);

  const getNavSections = (): NavSection[] => {
    if (!user) return [];

    switch (user.role) {
      case 'SUPER_ADMIN':
        return [
          {
            title: 'Overview & Analytics',
            items: [
              { href: '/admin', label: 'Master Dashboard', icon: LayoutDashboard },
              { href: '/admin/analytics', label: 'Executive Analytics', icon: TrendingUp },
              { href: '/admin/staff-activity', label: 'Staff Work & Daily Activity', icon: Award },
            ],
          },
          {
            title: 'Lead & Sales Ops',
            items: [
              { href: '/sales/leads', label: 'Sales Leads', icon: PhoneCall },
              { href: '/admin/assignments', label: 'Lead Distribution', icon: UserCheck },
              { href: '/admin/sources', label: 'Lead Sources & Ads', icon: Radio },
              { href: '/management/customers', label: 'Customer CRM', icon: Users },
              { href: '/admin/customer-followups', label: 'Reselling Allocation', icon: HeartHandshake },
              { href: '/sales/customer-care/history', label: 'Patient History', icon: History },
            ],
          },
          {
            title: 'Confirmation Team',
            items: [
              { href: '/approval/queue', label: 'Confirmation Queue', icon: CheckCircle2 },
              { href: '/approval/follow-ups', label: 'Confirm Sheet', icon: HeartHandshake },
              { href: '/admin/messages', label: 'Team Messages', icon: MessageSquare },
            ],
          },
          {
            title: 'Orders, Billing & Dispatch',
            items: [
              { href: '/admin/orders', label: 'Order Management', icon: Package },
              { href: '/billing', label: 'Billing & Stock Desk', icon: FileText },
              { href: '/management/invoices?tab=gst-settings', label: 'GST Tax Invoicing (+/-)', icon: ShieldCheck },
              { href: '/billing?tab=history', label: 'Billing History', icon: History },
              { href: '/admin/products', label: 'Products & Formulations', icon: Leaf },
              { href: '/management/dispatch', label: 'Courier Dispatch', icon: Truck },
              { href: '/management/delhivery', label: 'Delhivery API Automation', icon: Radio },
              { href: '/management/ofd', label: 'Out for Delivery (OFD)', icon: PhoneForwarded },
              { href: '/management/ndr', label: 'NDR & Re-attempts', icon: CalendarClock },
              { href: '/management/returns', label: 'RTO Orders', icon: RotateCcw },
              { href: '/management/follow-ups', label: 'Remark & Follow-up', icon: BellRing },
            ],
          },
          {
            title: 'Enterprise Administration',
            items: [
              { href: '/admin/employees', label: 'Employees & Roles', icon: Users },
              { href: '/admin/location-access', label: 'Location-Based Login', icon: MapPin },
              { href: '/admin/audit', label: 'Enterprise Audit Logs', icon: History },
              { href: '/admin/recycle-bin', label: 'Recycle Bin & Vault', icon: ArchiveRestore },
            ],
          },
        ];

      case 'SALESPERSON':
        // STRICT INVARIANT: ZERO LEAD SOURCE NAVIGATION
        return [
          {
            title: 'Sales Calling Desk',
            items: [
              { href: '/sales', label: 'Sales Dashboard', icon: LayoutDashboard },
              { href: '/sales/leads', label: 'My Assigned Leads', icon: Users },
              { href: '/sales/leads?status=TODAYS_LEADS', label: "Today's Leads", icon: Sparkles },
              { href: '/sales/leads?status=TODAYS_SALES', label: "Today's Sales", icon: TrendingUp },
              { href: '/sales/leads?status=MONTHLY_SALES', label: 'Monthly Sales', icon: BarChart3 },
              { href: '/sales/calling', label: 'Calling Workspace', icon: PhoneCall },
            ],
          },
          {
            title: 'Orders & Follow-Ups',
            items: [
              { href: '/sales/orders', label: 'My Booked Orders', icon: Package },
              { href: '/sales/customer-care/history', label: 'Patient History', icon: History },
              { href: '/sales/follow-ups', label: 'Follow-up Agenda', icon: CalendarClock },
              { href: '/sales/follow-ups?tab=VERIFICATION_CANCELLED', label: 'Verification Cancelled', icon: RotateCcw },
              { href: '/sales/messages', label: 'Approval Messages', icon: MessageSquare },
            ],
          },
        ];

      case 'PENDING_REVIEWER':
        return [
          {
            title: 'Clinical Review',
            items: [
              { href: '/approval', label: 'Pending Sheet', icon: LayoutDashboard },
              { href: '/approval/queue', label: 'Verification Queue', icon: CheckCircle2 },
              { href: '/approval/messages', label: 'Sales Messages', icon: MessageSquare },
            ],
          },
        ];

      case 'APPROVAL_OFFICER':
        return [
          {
            title: 'Confirmation Team',
            items: [
              { href: '/approval', label: 'Pending Sheet', icon: LayoutDashboard },
              { href: '/approval/follow-ups', label: 'Confirm Sheet', icon: HeartHandshake },
              { href: '/approval/messages', label: 'Sales Messages', icon: MessageSquare },
            ],
          },
        ];

      case 'MANAGEMENT':
        return [
          {
            title: 'Courier Tracking',
            items: [
              { href: '/management', label: 'Dashboard', icon: LayoutDashboard },
              { href: '/management/ofd', label: 'Out for Delivery', icon: Truck },
              { href: '/management/ndr', label: 'NDR & Re-attempts', icon: CalendarClock },
              { href: '/management/returns', label: 'RTO Orders', icon: RotateCcw },
              { href: '/management/follow-ups', label: 'Remark & Follow-up', icon: BellRing },
            ],
          },
        ];

      case 'FOLLOWUP_EXECUTIVE':
        return [
          {
            title: 'Resell Team',
            items: [
              { href: '/sales/customer-care', label: 'Resell Team Desk', icon: HeartHandshake },
              { href: '/sales/customer-care/calling', label: 'Calling Workspace', icon: PhoneCall },
              { href: '/sales/customer-care/history', label: 'Patient History', icon: History },
              { href: '/sales/messages', label: 'Approval Messages', icon: MessageSquare },
            ],
          },
        ];

      case 'BILLING_EXECUTIVE':
        return [
          {
            title: 'Billing & Warehouse Desk',
            items: [
              { href: '/billing?tab=queue', label: 'Billing Queue', icon: Clock },
              { href: '/billing?tab=history', label: 'Billing History', icon: History },
              { href: '/billing?tab=stock', label: 'Warehouse Stock', icon: Boxes },
            ],
          },
        ];

      default:
        return [];
    }
  };

  const baseSections = getNavSections();

  // Append any Additional Custom Rights granted manually by Super Admin (deduplicated)
  // Note: Panel 05 Courier Tracking (MANAGEMENT) is strictly locked to its 5 dedicated sections.
  const navSections: NavSection[] = (() => {
    if (
      !user ||
      user.role === 'SUPER_ADMIN' ||
      user.role === 'MANAGEMENT' ||
      !Array.isArray(user.extraPermissions) ||
      user.extraPermissions.length === 0
    ) {
      return baseSections;
    }

    const existingHrefs = new Set(
      baseSections.flatMap((s) => s.items.map((i) => i.href.split('?')[0])),
    );

    const iconForPermission = (key: string) => {
      switch (key) {
        case 'SALES_LEADS':
          return PhoneCall;
        case 'LEAD_DISTRIBUTION':
          return UserCheck;
        case 'LEAD_SOURCES_ADS':
        case 'DELHIVERY_API':
          return Radio;
        case 'FOLLOWUP_CARE':
        case 'RESELLING_ALLOCATION':
          return HeartHandshake;
        case 'CLIENT_HISTORY':
          return History;
        case 'CUSTOMER_CRM':
          return Users;
        case 'CLINICAL_APPROVAL':
          return CheckCircle2;
        case 'ORDERS_MANAGEMENT':
          return Package;
        case 'PRODUCTS_CATALOG':
          return Layers;
        case 'BILLING_INVOICING':
          return FileText;
        case 'GST_SETTINGS':
          return ShieldCheck;
        case 'WAREHOUSE_INVENTORY':
          return Boxes;
        case 'COURIER_DISPATCH':
        case 'COURIER_OFD':
          return Truck;
        case 'COURIER_NDR':
          return CalendarClock;
        case 'COURIER_RTO':
          return RotateCcw;
        case 'COURIER_REMARKS':
          return BellRing;
        case 'OFD_RETURNS':
          return PhoneForwarded;
        case 'STAFF_PERFORMANCE':
          return Award;
        default:
          return ShieldCheck;
      }
    };

    const extraItems: NavItem[] = [];
    for (const key of user.extraPermissions) {
      const def = PERMISSION_BY_KEY[key];
      if (!def) continue;
      const baseHref = def.href.split('?')[0];
      if (existingHrefs.has(baseHref)) continue;
      existingHrefs.add(baseHref);
      extraItems.push({
        href: def.href,
        label: def.label,
        icon: iconForPermission(key),
      });
    }

    if (extraItems.length === 0) return baseSections;
    return [
      ...baseSections,
      {
        title: 'Additional Assigned Rights',
        items: extraItems,
      },
    ];
  })();
  const initials = user ? `${user.firstName[0]}${user.lastName[0]}` : 'SA';

  const getRoleDisplayName = (role: string) => {
    switch (role) {
      case 'SUPER_ADMIN':
        return 'Admin Control';
      case 'SALESPERSON':
        return 'Sales Consultant';
      case 'PENDING_REVIEWER':
        return 'Confirmation Reviewer';
      case 'APPROVAL_OFFICER':
        return 'Confirmation Team';
      case 'MANAGEMENT':
        return 'Courier Tracking';
      case 'FOLLOWUP_EXECUTIVE':
        return 'Resell Team';
      case 'BILLING_EXECUTIVE':
        return 'Billing Desk';
      default:
        return role.replace('_', ' ');
    }
  };

  return (
    <aside className="flex h-full w-64 flex-col border-r border-slate-800 bg-[#071912] text-slate-100 shadow-xl select-none">
      {/* Melayurveda Official Brand Header Card */}
      <div className="border-b border-slate-800/80 p-3 bg-[#05140e]">
        <div className="bg-white rounded-xl px-3 py-2.5 shadow-sm border border-amber-400/30 flex items-center justify-center overflow-hidden hover:shadow-md transition">
          <img
            src="/images/melayurveda-logo.png"
            alt="Mel Ayurveda - Nature Se Nirog, Ayurveda Se Swasth"
            className="w-full h-auto max-h-14 object-contain"
          />
        </div>
      </div>

      {/* User Persona Profile Card */}
      {user && (
        <div className="border-b border-slate-800/80 bg-white/[0.02] p-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0f3822] to-emerald-950 border border-amber-400/50 text-amber-300 font-bold text-xs shadow-md">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-amber-400 uppercase tracking-wider">
                  {user.employeeCode}
                </span>
                <span className="flex items-center gap-1 text-[9px] text-emerald-400 font-medium">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Live
                </span>
              </div>
              <div className="font-bold text-xs text-white truncate leading-snug">
                {user.firstName} {user.lastName}
              </div>
              <div className="text-[10px] text-slate-400 truncate">
                {getRoleDisplayName(user.role)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Sales Action Buttons in Sidebar (Exclusively for Salesperson role) */}
      {user && user.role === 'SALESPERSON' && (
        <div className="p-3 border-b border-slate-800/80 bg-white/[0.015]">
          <button
            type="button"
            onClick={() => setIsCreateLeadOpen(true)}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-[#0a4e2b] hover:bg-[#083d22] text-white font-bold text-xs shadow-md border border-emerald-600/40 transition-all active:scale-[0.98]"
          >
            <UserPlus className="h-4 w-4 text-emerald-200" />
            <span>+ Register New Lead</span>
          </button>
        </div>
      )}

      {/* Nav List (Scrollbar Completely Hidden) */}
      <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-3 no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        {navSections.map((section, sIdx) => (
          <div key={section.title || sIdx} className="space-y-1">
            {section.title && (
              <div className="pt-2.5 pb-1 px-2.5 flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-400/80">
                  {section.title}
                </span>
                <span className="h-px bg-slate-800/80 flex-1 ml-2" />
              </div>
            )}
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const itemPath = item.href.split('?')[0];
                const itemQuery = item.href.includes('?') ? new URLSearchParams(item.href.split('?')[1]) : null;
                const itemTab = itemQuery?.get('tab') || null;
                const itemStatus = itemQuery?.get('status')?.toUpperCase() || null;
                const currentTab = searchParams?.get('tab');
                const currentStatus = searchParams?.get('status')?.toUpperCase() || null;

                let isActive = false;
                if (itemTab) {
                  if (pathname === itemPath) {
                    if (user?.role === 'SUPER_ADMIN' && itemPath === '/management/invoices') {
                      isActive = true;
                    } else if (currentTab) {
                      isActive = currentTab === itemTab;
                    } else {
                      if (itemPath === '/management/invoices' && itemTab === 'history') {
                        isActive = true;
                      } else if (itemPath === '/billing' && itemTab === 'queue') {
                        isActive = true;
                      }
                    }
                  }
                } else if (itemStatus) {
                  isActive = pathname === itemPath && currentStatus === itemStatus;
                } else if (item.href.includes('?')) {
                  isActive = pathname === itemPath;
                } else {
                  if (pathname === item.href) {
                    if (item.href === '/billing') {
                      isActive = !currentTab;
                    } else if (item.href === '/management/invoices') {
                      isActive = !currentTab;
                    } else if (item.href === '/sales/follow-ups') {
                      isActive = !currentTab || currentTab !== 'VERIFICATION_CANCELLED';
                    } else if (item.href === '/sales/leads') {
                      isActive =
                        !currentStatus ||
                        !['TODAYS_LEADS', 'TODAYS_SALES', 'MONTHLY_SALES'].includes(currentStatus);
                    } else {
                      isActive = true;
                    }
                  } else if (
                    item.href !== '/admin' &&
                    item.href !== '/management' &&
                    item.href !== '/approval' &&
                    item.href !== '/sales' &&
                    item.href !== '/sales/customer-care' &&
                    item.href !== '/billing' &&
                    pathname?.startsWith(`${item.href}/`)
                  ) {
                    isActive = true;
                  }
                }
                const Icon = item.icon;
                const hasUnread = hasUnreadForPath(item.href);
                const unreadCount = unreadCountByPath[item.href] || 0;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => {
                      if (hasUnread) {
                        markPathAsRead(item.href);
                      }
                      if (onClose) onClose();
                    }}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-semibold transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-[#0f3822] to-emerald-900 text-white shadow-md shadow-emerald-950/70 border border-emerald-500/40 ring-1 ring-amber-400/30'
                        : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>

                    {/* Blinking Red Radar Dot & Count for Unread Section Alerts */}
                    {hasUnread ? (
                      <div className="ml-auto flex items-center gap-1.5 shrink-0" title="New unread alert in this section">
                        <span className="relative flex h-2.5 w-2.5">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-80" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500 shadow-sm shadow-red-500/90" />
                        </span>
                        {unreadCount > 0 && (
                          <span className="rounded-full bg-red-600 px-1.5 py-0.2 text-[9px] font-bold text-white shadow-xs">
                            {unreadCount > 9 ? '9+' : unreadCount}
                          </span>
                        )}
                      </div>
                    ) : (
                      isActive && (
                        <span className="ml-auto h-1.5 w-1.5 rounded-full bg-amber-400 shadow-xs shadow-amber-400/80" />
                      )
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer Info */}
      <div className="border-t border-slate-800/80 p-3 text-[10px] text-slate-400 bg-[#05140e] flex-shrink-0">
        <div className="flex items-center gap-1.5 text-slate-300 font-semibold mb-0.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">MELAYURVEDA INDIA PVT. LTD.</span>
        </div>
        <p className="text-slate-500 text-[9px] leading-tight pl-5">Ayurvedic Formulations & Tele-Sales</p>
      </div>

      {/* 6-Field Lead Ingestion Modal */}
      <CreateLeadModal
        isOpen={isCreateLeadOpen}
        onClose={() => setIsCreateLeadOpen(false)}
        onLeadCreated={(newLead) => {
          setIsCreateLeadOpen(false);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('lead-created', { detail: newLead }));
          }
          router.refresh();
        }}
      />
    </aside>
  );
}
