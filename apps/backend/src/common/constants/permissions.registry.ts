import { RoleType } from '@prisma/client';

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

export interface StaffPermissionDef {
  key: StaffPermissionKey;
  label: string;
  category: string;
  description: string;
  sensitive?: boolean;
  /** Backend API path prefixes unlocked by this right (matched after /api/v1) */
  apiPrefixes: string[];
}

export const STAFF_PERMISSIONS: StaffPermissionDef[] = [
  // 1. Sales & Leads
  {
    key: 'SALES_LEADS',
    label: 'Sales Leads & Calling',
    category: 'Sales & Leads',
    description: 'View leads, log calls, manage follow-up agenda, and create orders',
    apiPrefixes: ['/leads', '/call-logs', '/follow-ups', '/products', '/orders', '/analytics/sales'],
  },
  {
    key: 'LEAD_DISTRIBUTION',
    label: 'Lead Distribution & Allocation',
    category: 'Sales & Leads',
    description: 'Assign and distribute leads across sales consultants',
    apiPrefixes: ['/assignments', '/leads', '/users/salespersons'],
  },
  {
    key: 'LEAD_SOURCES_ADS',
    label: 'Lead Sources & Ad CPL',
    category: 'Sales & Leads',
    description: 'View/manage marketing sources, ad campaigns, and cost-per-lead',
    sensitive: true,
    apiPrefixes: ['/lead-sources'],
  },

  // 2. Patient Care & CRM
  {
    key: 'FOLLOWUP_CARE',
    label: 'Follow-Up Care Desk',
    category: 'Patient Care & CRM',
    description: 'Manage post-sales patient care calls, relief ratings, and refill orders',
    apiPrefixes: ['/customer-followups', '/products', '/orders'],
  },
  {
    key: 'CLIENT_HISTORY',
    label: 'Client 360° Past History',
    category: 'Patient Care & CRM',
    description: 'Look up any client past orders, order creators, and follow-up timeline',
    apiPrefixes: ['/customer-followups/history'],
  },
  {
    key: 'CUSTOMER_CRM',
    label: 'Customer CRM Directory',
    category: 'Patient Care & CRM',
    description: 'Browse and manage full patient/customer CRM profiles',
    apiPrefixes: ['/customers', '/customer-followups/history'],
  },
  {
    key: 'RESELLING_ALLOCATION',
    label: 'Reselling / Follow-Up Allocation',
    category: 'Patient Care & CRM',
    description: 'Batch-assign repeat customers to Follow-Up Care executives',
    apiPrefixes: ['/customer-followups', '/customers'],
  },

  // 3. Clinical & Orders
  {
    key: 'CLINICAL_APPROVAL',
    label: 'Doctor Approval Queue',
    category: 'Clinical & Orders',
    description: 'Approve/reject clinical prescriptions and verification follow-ups',
    apiPrefixes: ['/approvals', '/pending-reviews', '/orders', '/analytics/approval'],
  },
  {
    key: 'ORDERS_MANAGEMENT',
    label: 'Formulation Orders Management',
    category: 'Clinical & Orders',
    description: 'View, edit, and manage formulation orders',
    apiPrefixes: ['/orders', '/products', '/customers'],
  },
  {
    key: 'PRODUCTS_CATALOG',
    label: 'Ayurvedic Products & Pricing',
    category: 'Clinical & Orders',
    description: 'Create and edit Ayurvedic formulations, HSN codes, and GST rates',
    apiPrefixes: ['/products', '/categories'],
  },

  // 4. Billing & GST
  {
    key: 'BILLING_INVOICING',
    label: 'Billing & GST Tax Invoicing',
    category: 'Billing & GST',
    description: 'Generate GST tax invoices, bulk billing, and Delhivery 4-Up shipping labels',
    apiPrefixes: ['/invoices', '/orders', '/delhivery/labels', '/delhivery/shipments', '/delhivery/pincode'],
  },
  {
    key: 'GST_SETTINGS',
    label: 'Manual GST Plus/Minus Settings',
    category: 'Billing & GST',
    description: 'Configure global GST inclusive/exclusive/exempt modes and manual GST %',
    apiPrefixes: ['/invoices/gst-config', '/invoices'],
  },

  // 5. Logistics & Analytics
  {
    key: 'WAREHOUSE_INVENTORY',
    label: 'Warehouse Stock & Inventory',
    category: 'Logistics & Analytics',
    description: 'View and adjust warehouse inventory levels and stock logs',
    apiPrefixes: ['/inventory', '/products'],
  },
  {
    key: 'COURIER_DISPATCH',
    label: 'Courier Dispatch & Shipping',
    category: 'Logistics & Analytics',
    description: 'Dispatch orders, assign AWB numbers, and print courier manifests',
    apiPrefixes: ['/shipments', '/orders', '/delhivery'],
  },
  {
    key: 'DELHIVERY_API',
    label: 'Delhivery API Automation Hub',
    category: 'Logistics & Analytics',
    description: 'Manage Delhivery API tokens, waybill pools, pickups, and scan webhooks',
    apiPrefixes: ['/delhivery', '/shipments'],
  },
  {
    key: 'COURIER_OFD',
    label: 'Out for Delivery',
    category: 'Courier Tracking',
    description: 'Call out-for-delivery clients, confirm deliveries, and log remarks',
    apiPrefixes: ['/dispatch/ofd', '/dispatch/remarks', '/delhivery/shipment'],
  },
  {
    key: 'COURIER_NDR',
    label: 'NDR & Re-attempts',
    category: 'Courier Tracking',
    description: 'Manage failed delivery attempts, Delhivery NDR actions, and re-attempts',
    apiPrefixes: ['/dispatch/ofd', '/dispatch/remarks', '/delhivery/ndr', '/delhivery/shipment'],
  },
  {
    key: 'COURIER_RTO',
    label: 'RTO Orders',
    category: 'Courier Tracking',
    description: 'Investigate return-to-origin parcels, call customers, and process restock',
    apiPrefixes: ['/returns', '/dispatch/ofd', '/dispatch/remarks', '/delhivery/rvp', '/delhivery/manifest-rvp'],
  },
  {
    key: 'COURIER_REMARKS',
    label: 'Remark & Follow-up',
    category: 'Courier Tracking',
    description: 'Record client call remarks and schedule live date/time follow-up popups',
    apiPrefixes: ['/dispatch/remarks', '/dispatch/ofd'],
  },
  {
    key: 'OFD_RETURNS',
    label: 'OFD Calling & Return/RTO Desk',
    category: 'Logistics & Analytics',
    description: 'Handle Out-for-Delivery calling, NDR re-attempts, RTO orders, and follow-ups',
    apiPrefixes: ['/dispatch/ofd', '/dispatch/remarks', '/shipments', '/returns', '/delhivery/ndr', '/delhivery/rvp'],
  },
  {
    key: 'STAFF_PERFORMANCE',
    label: 'Sales Monitoring & Staff Activity',
    category: 'Logistics & Analytics',
    description: 'View Daily Sales Monitoring Sheet, calls/orders/revenue totals, and staff logs',
    apiPrefixes: ['/analytics/staff-activity', '/analytics/staff-day-log'],
  },
];

export const VALID_PERMISSION_KEYS = new Set<string>(STAFF_PERMISSIONS.map((p) => p.key));

export const PERMISSION_BY_KEY: Record<string, StaffPermissionDef> = Object.fromEntries(
  STAFF_PERMISSIONS.map((p) => [p.key, p]),
);

/**
 * Default main rights already included with each primary organizational role
 */
export const ROLE_DEFAULT_PERMISSIONS: Record<RoleType, StaffPermissionKey[]> = {
  [RoleType.SUPER_ADMIN]: STAFF_PERMISSIONS.map((p) => p.key),
  [RoleType.SALESPERSON]: ['SALES_LEADS', 'FOLLOWUP_CARE', 'CLIENT_HISTORY', 'ORDERS_MANAGEMENT'],
  [RoleType.FOLLOWUP_EXECUTIVE]: ['FOLLOWUP_CARE', 'CLIENT_HISTORY'],
  [RoleType.PENDING_REVIEWER]: ['CLINICAL_APPROVAL'],
  [RoleType.APPROVAL_OFFICER]: ['CLINICAL_APPROVAL', 'ORDERS_MANAGEMENT'],
  [RoleType.BILLING_EXECUTIVE]: ['BILLING_INVOICING', 'WAREHOUSE_INVENTORY'],
  [RoleType.MANAGEMENT]: [
    'COURIER_OFD',
    'COURIER_NDR',
    'COURIER_RTO',
    'COURIER_REMARKS',
  ],
};

/**
 * Normalizes and validates an incoming array of custom permission keys.
 */
export function sanitizeExtraPermissions(keys?: string[] | null): StaffPermissionKey[] {
  if (!Array.isArray(keys)) return [];
  const unique = new Set<StaffPermissionKey>();
  for (const raw of keys) {
    const k = String(raw || '').trim().toUpperCase();
    if (VALID_PERMISSION_KEYS.has(k)) {
      unique.add(k as StaffPermissionKey);
    }
  }
  return Array.from(unique);
}

/**
 * Checks whether a user's extraPermissions grant access to the requested API URL.
 * Destructive Super Admin endpoints (/users, /audit-logs, /recycle-bin) are NEVER unlocked by custom rights.
 */
export function hasApiPermission(
  extraPermissions: string[] | undefined | null,
  requestUrl: string,
): boolean {
  if (!Array.isArray(extraPermissions) || extraPermissions.length === 0) {
    return false;
  }

  // Strip query string and /api/v1 prefix
  const cleanPath = (requestUrl || '')
    .split('?')[0]
    .replace(/^\/api\/v1/, '')
    .toLowerCase();

  // Hard security deny-list: sensitive admin governance endpoints remain SUPER_ADMIN only
  if (
    cleanPath.startsWith('/recycle-bin') ||
    cleanPath.startsWith('/audit-logs') ||
    cleanPath.startsWith('/employees') ||
    (cleanPath.startsWith('/users') && !cleanPath.startsWith('/users/salespersons'))
  ) {
    return false;
  }

  for (const key of extraPermissions) {
    const def = PERMISSION_BY_KEY[key];
    if (!def) continue;
    for (const prefix of def.apiPrefixes) {
      const normPrefix = prefix.toLowerCase();
      if (cleanPath === normPrefix || cleanPath.startsWith(`${normPrefix}/`)) {
        return true;
      }
    }
  }

  return false;
}
