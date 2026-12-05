import type { RoleType } from '../context/auth-context';

export type StaffPermissionKey =
  | 'SALES_LEADS'
  | 'LEAD_DISTRIBUTION'
  | 'LEAD_SOURCES_ADS'
  | 'FOLLOWUP_CARE'
  | 'CLIENT_HISTORY'
  | 'CUSTOMER_CRM'
  | 'RESELLING_ALLOCATION'
  | 'CLINICAL_APPROVAL'
  | 'ORDERS_MANAGEMENT'
  | 'PRODUCTS_CATALOG'
  | 'BILLING_INVOICING'
  | 'GST_SETTINGS'
  | 'WAREHOUSE_INVENTORY'
  | 'COURIER_DISPATCH'
  | 'DELHIVERY_API'
  | 'OFD_RETURNS'
  | 'COURIER_OFD'
  | 'COURIER_NDR'
  | 'COURIER_RTO'
  | 'COURIER_REMARKS'
  | 'STAFF_PERFORMANCE';

export const COURIER_TRACKING_ALLOWED_ROUTES = [
  '/management',
  '/management/ofd',
  '/management/ndr',
  '/management/returns',
  '/management/follow-ups',
] as const;

export interface StaffPermissionMeta {
  key: StaffPermissionKey;
  label: string;
  category: string;
  description: string;
  sensitive?: boolean;
  /** Primary sidebar destination when granted as an extra right */
  href: string;
  /** Route prefixes unlocked by this right */
  routes: string[];
}

export const STAFF_PERMISSIONS: StaffPermissionMeta[] = [
  // Sales & Leads
  {
    key: 'SALES_LEADS',
    label: 'Sales Leads & Calling',
    category: 'Sales & Leads',
    description: 'View leads, dial patients, log calls, and manage follow-up agenda',
    href: '/sales/leads',
    routes: ['/sales', '/sales/leads', '/sales/calling', '/sales/follow-ups'],
  },
  {
    key: 'LEAD_DISTRIBUTION',
    label: 'Lead Distribution & Allocation',
    category: 'Sales & Leads',
    description: 'Distribute and reassign leads across sales consultants',
    href: '/admin/assignments',
    routes: ['/admin/assignments'],
  },
  {
    key: 'LEAD_SOURCES_ADS',
    label: 'Lead Sources & Ad CPL',
    category: 'Sales & Leads',
    description: 'View marketing ad sources, campaigns, and cost-per-lead',
    sensitive: true,
    href: '/admin/sources',
    routes: ['/admin/sources'],
  },

  // Patient Care & CRM
  {
    key: 'FOLLOWUP_CARE',
    label: 'Resell Team Desk',
    category: 'Patient Care & CRM',
    description: 'Post-sales patient care calls, calling workspace, relief ratings, and refill orders',
    href: '/sales/customer-care',
    routes: ['/sales/customer-care', '/sales/customer-care/calling'],
  },
  {
    key: 'CLIENT_HISTORY',
    label: 'Client 360° Past History',
    category: 'Patient Care & CRM',
    description: 'Look up any client past orders, creators, and follow-up timeline',
    href: '/sales/customer-care/history',
    routes: ['/sales/customer-care/history'],
  },
  {
    key: 'CUSTOMER_CRM',
    label: 'Customer CRM Directory',
    category: 'Patient Care & CRM',
    description: 'Browse and manage full patient/customer CRM profiles',
    href: '/management/customers',
    routes: ['/management/customers'],
  },
  {
    key: 'RESELLING_ALLOCATION',
    label: 'Reselling / Follow-Up Allocation',
    category: 'Patient Care & CRM',
    description: 'Batch-assign repeat customers to Resell Team executives',
    href: '/admin/customer-followups',
    routes: ['/admin/customer-followups'],
  },

  // Clinical & Orders
  {
    key: 'CLINICAL_APPROVAL',
    label: 'Confirmation Team Queue',
    category: 'Clinical & Orders',
    description: 'Approve/reject clinical prescriptions and verification follow-ups',
    href: '/approval/queue',
    routes: ['/approval', '/approval/queue', '/approval/follow-ups', '/approval/orders', '/approval/history'],
  },
  {
    key: 'ORDERS_MANAGEMENT',
    label: 'Formulation Orders Management',
    category: 'Clinical & Orders',
    description: 'View, edit, and manage formulation orders across customers',
    href: '/management/orders',
    routes: ['/management/orders', '/sales/orders'],
  },
  {
    key: 'PRODUCTS_CATALOG',
    label: 'Ayurvedic Products & Pricing',
    category: 'Clinical & Orders',
    description: 'Create and edit Ayurvedic formulations, HSN codes, and GST rates',
    href: '/management/products',
    routes: ['/management/products'],
  },

  // Billing & GST
  {
    key: 'BILLING_INVOICING',
    label: 'Billing & GST Tax Invoicing',
    category: 'Billing & GST',
    description: 'Generate GST tax bills, bulk billing, and Delhivery 4-Up shipping labels',
    href: '/billing',
    routes: ['/billing', '/management/invoices'],
  },
  {
    key: 'GST_SETTINGS',
    label: 'Manual GST Plus/Minus Settings',
    category: 'Billing & GST',
    description: 'Configure global GST inclusive/exclusive/exempt modes and manual GST %',
    href: '/management/invoices?tab=gst-settings',
    routes: ['/management/invoices'],
  },

  // Logistics & Analytics
  {
    key: 'WAREHOUSE_INVENTORY',
    label: 'Warehouse Stock & Inventory',
    category: 'Logistics & Analytics',
    description: 'View and adjust warehouse stock levels and low-stock alerts',
    href: '/management/inventory',
    routes: ['/management/inventory'],
  },
  {
    key: 'COURIER_DISPATCH',
    label: 'Courier Dispatch & Shipping',
    category: 'Logistics & Analytics',
    description: 'Dispatch orders, assign AWB numbers, and print courier labels',
    href: '/management/dispatch',
    routes: ['/management/dispatch'],
  },
  {
    key: 'DELHIVERY_API',
    label: 'Delhivery API Automation Hub',
    category: 'Logistics & Analytics',
    description: 'Configure Delhivery API tokens, waybill pool, pickups, and webhooks',
    href: '/management/delhivery',
    routes: ['/management/delhivery'],
  },
  {
    key: 'COURIER_OFD',
    label: 'Out for Delivery',
    category: 'Courier Tracking',
    description: 'Call out-for-delivery clients, confirm deliveries, and log remarks',
    href: '/management/ofd',
    routes: ['/management/ofd'],
  },
  {
    key: 'COURIER_NDR',
    label: 'NDR & Re-attempts',
    category: 'Courier Tracking',
    description: 'Manage failed delivery attempts, Delhivery NDR actions, and re-attempts',
    href: '/management/ndr',
    routes: ['/management/ndr'],
  },
  {
    key: 'COURIER_RTO',
    label: 'RTO Orders',
    category: 'Courier Tracking',
    description: 'Investigate return-to-origin parcels, call customers, and process restock',
    href: '/management/returns',
    routes: ['/management/returns'],
  },
  {
    key: 'COURIER_REMARKS',
    label: 'Remark & Follow-up',
    category: 'Courier Tracking',
    description: 'Record client call remarks and schedule live date/time follow-up popups',
    href: '/management/follow-ups',
    routes: ['/management/follow-ups'],
  },
  {
    key: 'OFD_RETURNS',
    label: 'OFD Calling & Return/RTO Desk',
    category: 'Logistics & Analytics',
    description: 'Manage Out-for-Delivery calling, NDR re-attempts, RTO orders, and remarks',
    href: '/management/ofd',
    routes: ['/management/ofd', '/management/ndr', '/management/returns', '/management/follow-ups'],
  },
  {
    key: 'STAFF_PERFORMANCE',
    label: 'Sales Monitoring & Staff Activity',
    category: 'Logistics & Analytics',
    description: 'View Daily Sales Monitoring Sheet, calls/orders/amount totals, and staff logs',
    href: '/admin/staff-activity',
    routes: ['/admin/staff-activity'],
  },
];

export const PERMISSION_CATEGORIES = Array.from(
  new Set(STAFF_PERMISSIONS.map((p) => p.category)),
);

export const PERMISSION_BY_KEY: Record<string, StaffPermissionMeta> = Object.fromEntries(
  STAFF_PERMISSIONS.map((p) => [p.key, p]),
);

export const ROLE_DEFAULT_PERMISSIONS: Record<RoleType, StaffPermissionKey[]> = {
  SUPER_ADMIN: STAFF_PERMISSIONS.map((p) => p.key),
  SALESPERSON: ['SALES_LEADS', 'CLIENT_HISTORY', 'ORDERS_MANAGEMENT'],
  FOLLOWUP_EXECUTIVE: ['FOLLOWUP_CARE', 'CLIENT_HISTORY'],
  PENDING_REVIEWER: ['CLINICAL_APPROVAL'],
  APPROVAL_OFFICER: ['CLINICAL_APPROVAL', 'ORDERS_MANAGEMENT'],
  BILLING_EXECUTIVE: ['BILLING_INVOICING', 'WAREHOUSE_INVENTORY'],
  MANAGEMENT: [
    'COURIER_OFD',
    'COURIER_NDR',
    'COURIER_RTO',
    'COURIER_REMARKS',
  ],
};

/**
 * Panel root paths that must be matched strictly (exact equality only) so granting
 * e.g. SALES_LEADS ('/sales') never implicitly unlocks '/sales/customer-care'.
 */
const EXACT_MATCH_ONLY_ROUTES = new Set(['/sales', '/management', '/approval', '/admin']);

/**
 * Returns true if the user's extraPermissions grant access to the given Next.js pathname
 */
export function hasExtraRouteAccess(
  extraPermissions: string[] | undefined | null,
  pathname: string,
): boolean {
  if (!Array.isArray(extraPermissions) || extraPermissions.length === 0) return false;
  const clean = (pathname || '').split('?')[0].replace(/\/+$/, '') || '/';

  for (const key of extraPermissions) {
    const def = PERMISSION_BY_KEY[key];
    if (!def) continue;
    for (const r of def.routes) {
      if (EXACT_MATCH_ONLY_ROUTES.has(r)) {
        if (clean === r) return true;
      } else if (clean === r || clean.startsWith(`${r}/`)) {
        return true;
      }
    }
  }
  return false;
}
