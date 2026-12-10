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

export interface ApiPermissionRule {
  prefix: string;
  methods?: string[];
  excludeSubpaths?: string[];
}

export interface StaffPermissionDef {
  key: StaffPermissionKey;
  label: string;
  category: string;
  description: string;
  sensitive?: boolean;
  /** Backend API path prefixes unlocked by this right (matched after API_PREFIX) */
  apiPrefixes: string[];
  /** Method- and subpath-scoped enforcement rules */
  apiRules?: ApiPermissionRule[];
}

export const STAFF_PERMISSIONS: StaffPermissionDef[] = [
  // 1. Sales & Leads
  {
    key: 'SALES_LEADS',
    label: 'Sales Leads & Calling',
    category: 'Sales & Leads',
    description: 'View leads, log calls, manage follow-up agenda, and create orders',
    apiPrefixes: ['/leads', '/calling', '/follow-ups', '/products', '/orders', '/analytics/dashboard/sales', '/messages'],
    apiRules: [
      { prefix: '/leads' },
      { prefix: '/calling' },
      { prefix: '/follow-ups' },
      { prefix: '/products', methods: ['GET'] },
      { prefix: '/orders', methods: ['GET', 'POST', 'PATCH'], excludeSubpaths: ['/confirm', '/decide', '/cancel', '/bulk-import'] },
      { prefix: '/analytics/dashboard/sales', methods: ['GET'] },
      { prefix: '/messages' },
    ],
  },
  {
    key: 'LEAD_DISTRIBUTION',
    label: 'Lead Distribution & Allocation',
    category: 'Sales & Leads',
    description: 'Assign and distribute leads across sales consultants',
    apiPrefixes: ['/lead-assignments', '/leads', '/customers/salespersons/list'],
    apiRules: [
      { prefix: '/lead-assignments' },
      { prefix: '/leads' },
      { prefix: '/customers/salespersons/list', methods: ['GET'] },
    ],
  },
  {
    key: 'LEAD_SOURCES_ADS',
    label: 'Lead Sources & Ad CPL',
    category: 'Sales & Leads',
    description: 'View/manage marketing sources, ad campaigns, and cost-per-lead',
    sensitive: true,
    apiPrefixes: ['/lead-sources'],
    apiRules: [{ prefix: '/lead-sources' }],
  },

  // 2. Patient Care & CRM
  {
    key: 'FOLLOWUP_CARE',
    label: 'Follow-Up Care Desk',
    category: 'Patient Care & CRM',
    description: 'Manage post-sales patient care calls, relief ratings, and refill orders',
    apiPrefixes: ['/customer-followups', '/products', '/orders'],
    apiRules: [
      { prefix: '/customer-followups', excludeSubpaths: ['/batch', '/all'] },
      { prefix: '/products', methods: ['GET'] },
      { prefix: '/orders', methods: ['GET', 'POST'], excludeSubpaths: ['/confirm', '/decide', '/cancel', '/bulk-import'] },
    ],
  },
  {
    key: 'CLIENT_HISTORY',
    label: 'Client 360° Past History',
    category: 'Patient Care & CRM',
    description: 'Look up any client past orders, order creators, and follow-up timeline',
    apiPrefixes: ['/customer-followups/history'],
    apiRules: [{ prefix: '/customer-followups/history', methods: ['GET'] }],
  },
  {
    key: 'CUSTOMER_CRM',
    label: 'Customer CRM Directory',
    category: 'Patient Care & CRM',
    description: 'Browse and manage full patient/customer CRM profiles',
    apiPrefixes: ['/customers', '/customer-followups/history'],
    apiRules: [
      { prefix: '/customers' },
      { prefix: '/customer-followups/history', methods: ['GET'] },
    ],
  },
  {
    key: 'RESELLING_ALLOCATION',
    label: 'Reselling / Follow-Up Allocation',
    category: 'Patient Care & CRM',
    description: 'Batch-assign repeat customers to Follow-Up Care executives',
    apiPrefixes: ['/customer-followups', '/customers'],
    apiRules: [
      { prefix: '/customer-followups' },
      { prefix: '/customers', methods: ['GET'] },
    ],
  },

  // 3. Clinical & Orders
  {
    key: 'CLINICAL_APPROVAL',
    label: 'Doctor Approval Queue',
    category: 'Clinical & Orders',
    description: 'Approve/reject clinical prescriptions and verification follow-ups',
    apiPrefixes: ['/approvals', '/pending-reviews', '/orders', '/analytics/dashboard/approval', '/messages'],
    apiRules: [
      { prefix: '/approvals' },
      { prefix: '/pending-reviews' },
      { prefix: '/orders' },
      { prefix: '/products', methods: ['GET'] },
      { prefix: '/analytics/dashboard/approval', methods: ['GET'] },
      { prefix: '/messages' },
    ],
  },
  {
    key: 'ORDERS_MANAGEMENT',
    label: 'Formulation Orders Management',
    category: 'Clinical & Orders',
    description: 'View, edit, and manage formulation orders',
    apiPrefixes: ['/orders', '/products', '/customers'],
    apiRules: [
      { prefix: '/orders', methods: ['GET', 'POST', 'PATCH'], excludeSubpaths: ['/confirm', '/decide', '/cancel', '/bulk-import'] },
      { prefix: '/products', methods: ['GET'] },
      { prefix: '/customers', methods: ['GET'] },
    ],
  },
  {
    key: 'PRODUCTS_CATALOG',
    label: 'Ayurvedic Products & Pricing',
    category: 'Clinical & Orders',
    description: 'Create and edit Ayurvedic formulations, HSN codes, and GST rates',
    apiPrefixes: ['/products'],
    apiRules: [{ prefix: '/products' }],
  },

  // 4. Billing & GST
  {
    key: 'BILLING_INVOICING',
    label: 'Billing & GST Tax Invoicing',
    category: 'Billing & GST',
    description: 'Generate GST tax invoices, bulk billing, and Delhivery 4-Up shipping labels',
    apiPrefixes: ['/invoices', '/orders', '/delhivery/labels', '/delhivery/shipment', '/delhivery/serviceability'],
    apiRules: [
      { prefix: '/invoices', excludeSubpaths: ['/gst-config', '/recalculate-gst'] },
      { prefix: '/invoices/gst-config', methods: ['GET'] },
      { prefix: '/orders', methods: ['GET'] },
      { prefix: '/products', methods: ['GET'] },
      { prefix: '/delhivery/labels' },
      { prefix: '/delhivery/shipment', methods: ['GET'] },
      { prefix: '/delhivery/serviceability', methods: ['GET'] },
      { prefix: '/delhivery/config', methods: ['GET'] },
    ],
  },
  {
    key: 'GST_SETTINGS',
    label: 'Manual GST Plus/Minus Settings',
    category: 'Billing & GST',
    description: 'Configure global GST inclusive/exclusive/exempt modes and manual GST %',
    apiPrefixes: ['/invoices/gst-config', '/invoices'],
    apiRules: [
      { prefix: '/invoices/gst-config' },
      { prefix: '/invoices', methods: ['GET', 'PATCH'] },
    ],
  },

  // 5. Logistics & Analytics
  {
    key: 'WAREHOUSE_INVENTORY',
    label: 'Warehouse Stock & Inventory',
    category: 'Logistics & Analytics',
    description: 'View and adjust warehouse inventory levels and stock logs',
    apiPrefixes: ['/inventory', '/products'],
    apiRules: [
      { prefix: '/inventory' },
      { prefix: '/products', methods: ['GET'] },
    ],
  },
  {
    key: 'COURIER_DISPATCH',
    label: 'Courier Dispatch & Shipping',
    category: 'Logistics & Analytics',
    description: 'Dispatch orders, assign AWB numbers, and print courier manifests',
    apiPrefixes: ['/dispatch', '/orders', '/delhivery'],
    apiRules: [
      { prefix: '/dispatch' },
      { prefix: '/orders', methods: ['GET'] },
      { prefix: '/delhivery', excludeSubpaths: ['/config', '/cancel'] },
      { prefix: '/delhivery/config', methods: ['GET'] },
    ],
  },
  {
    key: 'DELHIVERY_API',
    label: 'Delhivery API Automation Hub',
    category: 'Logistics & Analytics',
    description: 'Manage Delhivery API tokens, waybill pools, pickups, and scan webhooks',
    apiPrefixes: ['/delhivery', '/dispatch'],
    apiRules: [
      { prefix: '/delhivery' },
      { prefix: '/dispatch' },
    ],
  },
  {
    key: 'COURIER_OFD',
    label: 'Out for Delivery',
    category: 'Courier Tracking',
    description: 'Call out-for-delivery clients, confirm deliveries, and log remarks',
    apiPrefixes: ['/dispatch/ofd', '/dispatch/remarks', '/delhivery/shipment'],
    apiRules: [
      { prefix: '/dispatch/ofd' },
      { prefix: '/dispatch/remarks' },
      { prefix: '/delhivery/shipment', methods: ['GET'] },
    ],
  },
  {
    key: 'COURIER_NDR',
    label: 'NDR & Re-attempts',
    category: 'Courier Tracking',
    description: 'Manage failed delivery attempts, Delhivery NDR actions, and re-attempts',
    apiPrefixes: ['/dispatch/ofd', '/dispatch/remarks', '/delhivery/shipment'],
    apiRules: [
      { prefix: '/dispatch/ofd' },
      { prefix: '/dispatch/remarks' },
      { prefix: '/delhivery/shipment', methods: ['GET', 'POST'], excludeSubpaths: ['/edit', '/cancel'] },
    ],
  },
  {
    key: 'COURIER_RTO',
    label: 'RTO Orders',
    category: 'Courier Tracking',
    description: 'Investigate return-to-origin parcels, call customers, and process restock',
    apiPrefixes: ['/returns', '/dispatch/ofd', '/dispatch/remarks', '/delhivery/manifest-rvp'],
    apiRules: [
      { prefix: '/returns' },
      { prefix: '/dispatch/ofd' },
      { prefix: '/dispatch/remarks' },
      { prefix: '/delhivery/manifest-rvp' },
    ],
  },
  {
    key: 'COURIER_REMARKS',
    label: 'Remark & Follow-up',
    category: 'Courier Tracking',
    description: 'Record client call remarks and schedule live date/time follow-up popups',
    apiPrefixes: ['/dispatch/remarks', '/dispatch/ofd'],
    apiRules: [
      { prefix: '/dispatch/remarks' },
      { prefix: '/dispatch/ofd', methods: ['GET', 'POST'] },
    ],
  },
  {
    key: 'OFD_RETURNS',
    label: 'OFD Calling & Return/RTO Desk',
    category: 'Logistics & Analytics',
    description: 'Handle Out-for-Delivery calling, NDR re-attempts, RTO orders, and follow-ups',
    apiPrefixes: ['/dispatch/ofd', '/dispatch/remarks', '/dispatch', '/returns', '/delhivery/manifest-rvp'],
    apiRules: [
      { prefix: '/dispatch/ofd' },
      { prefix: '/dispatch/remarks' },
      { prefix: '/dispatch', methods: ['GET', 'PATCH'] },
      { prefix: '/returns' },
      { prefix: '/delhivery/manifest-rvp' },
      { prefix: '/delhivery/shipment', methods: ['GET', 'POST'], excludeSubpaths: ['/edit', '/cancel'] },
    ],
  },
  {
    key: 'STAFF_PERFORMANCE',
    label: 'Sales Monitoring & Staff Activity',
    category: 'Logistics & Analytics',
    description: 'View Daily Sales Monitoring Sheet, calls/orders/revenue totals, and staff logs',
    apiPrefixes: ['/analytics/staff-activity'],
    apiRules: [{ prefix: '/analytics/staff-activity', methods: ['GET'] }],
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
  [RoleType.SALESPERSON]: ['SALES_LEADS', 'CLIENT_HISTORY', 'ORDERS_MANAGEMENT'],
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
 * Checks whether a user's extraPermissions grant access to the requested API URL + HTTP method.
 * Destructive Super Admin governance endpoints (/users, /employees, /audit, /waf, /recycle-bin)
 * are NEVER unlocked by custom rights.
 */
export function hasApiPermission(
  extraPermissions: string[] | undefined | null,
  requestUrl: string,
  httpMethod: string = 'GET',
): boolean {
  if (!Array.isArray(extraPermissions) || extraPermissions.length === 0) {
    return false;
  }

  const configuredPrefix = (process.env.API_PREFIX || '/api/v1').replace(/\/$/, '').toLowerCase();
  const rawPath = (requestUrl || '').split('?')[0].toLowerCase();
  const cleanPath = rawPath.startsWith(configuredPrefix)
    ? rawPath.slice(configuredPrefix.length) || '/'
    : rawPath.replace(/^\/api\/v1/, '') || '/';
  const method = String(httpMethod || 'GET').toUpperCase();

  // Hard security deny-list: sensitive admin governance endpoints remain SUPER_ADMIN only
  if (
    cleanPath.startsWith('/recycle-bin') ||
    cleanPath === '/audit' ||
    cleanPath.startsWith('/audit/') ||
    cleanPath.startsWith('/audit-logs') ||
    cleanPath === '/waf' ||
    cleanPath.startsWith('/waf/') ||
    cleanPath === '/employees' ||
    cleanPath.startsWith('/employees/') ||
    cleanPath === '/roles' ||
    cleanPath.startsWith('/roles/') ||
    cleanPath.startsWith('/auth/geofence-config') ||
    (cleanPath.startsWith('/users') && !cleanPath.startsWith('/users/salespersons'))
  ) {
    return false;
  }

  for (const key of extraPermissions) {
    const def = PERMISSION_BY_KEY[key];
    if (!def) continue;
    const rules: ApiPermissionRule[] =
      def.apiRules && def.apiRules.length > 0
        ? def.apiRules
        : def.apiPrefixes.map((prefix) => ({ prefix }));

    for (const rule of rules) {
      const normPrefix = rule.prefix.toLowerCase();
      const pathMatches = cleanPath === normPrefix || cleanPath.startsWith(`${normPrefix}/`);
      if (!pathMatches) continue;

      if (rule.methods && rule.methods.length > 0 && !rule.methods.includes(method)) {
        continue;
      }

      if (rule.excludeSubpaths && rule.excludeSubpaths.length > 0) {
        const suffix = cleanPath.slice(normPrefix.length);
        const isExcluded = rule.excludeSubpaths.some((sub) => {
          const normSub = sub.toLowerCase();
          return suffix === normSub || suffix.endsWith(normSub) || suffix.includes(`${normSub}/`);
        });
        if (isExcluded) continue;
      }

      return true;
    }
  }

  return false;
}
