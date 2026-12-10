import { RoleType } from '@prisma/client';
import { StaffPermissionKey } from '../constants/permissions.registry';

export interface RbacUserLike {
  id?: string;
  role?: RoleType | string;
  extraPermissions?: string[] | null;
}

function resolveRole(userOrRole?: RbacUserLike | RoleType | string | null): string | undefined {
  if (!userOrRole) return undefined;
  if (typeof userOrRole === 'string') return userOrRole;
  return userOrRole.role;
}

function resolveExtraPermissions(
  userOrRole?: RbacUserLike | RoleType | string | null,
  extraPermissions?: string[] | null,
): string[] {
  if (Array.isArray(extraPermissions)) return extraPermissions;
  if (userOrRole && typeof userOrRole === 'object' && Array.isArray(userOrRole.extraPermissions)) {
    return userOrRole.extraPermissions;
  }
  return [];
}

export function hasExtraPermission(
  userOrRole: RbacUserLike | RoleType | string | null | undefined,
  key: StaffPermissionKey,
  extraPermissions?: string[] | null,
): boolean {
  return resolveExtraPermissions(userOrRole, extraPermissions).includes(key);
}

/**
 * Positive allowlist: ONLY SUPER_ADMIN and MANAGEMENT have global administrative oversight.
 */
export function isPrivilegedAdminOrManagement(
  userOrRole?: RbacUserLike | RoleType | string | null,
): boolean {
  const role = resolveRole(userOrRole);
  return role === RoleType.SUPER_ADMIN || role === RoleType.MANAGEMENT;
}

/**
 * Positive allowlist: Who may view marketing source, campaign, ad-set, and CPL intelligence.
 * Never defaults to open for non-sales roles (e.g. PENDING_REVIEWER, APPROVAL_OFFICER, BILLING_EXECUTIVE).
 */
export function canViewLeadSources(
  userOrRole?: RbacUserLike | RoleType | string | null,
  extraPermissions?: string[] | null,
): boolean {
  return (
    isPrivilegedAdminOrManagement(userOrRole) ||
    hasExtraPermission(userOrRole, 'LEAD_SOURCES_ADS', extraPermissions)
  );
}

/**
 * Positive allowlist: Who may view/edit/assign all leads across the company.
 */
export function canAccessAllLeads(
  userOrRole?: RbacUserLike | RoleType | string | null,
  extraPermissions?: string[] | null,
): boolean {
  return (
    isPrivilegedAdminOrManagement(userOrRole) ||
    hasExtraPermission(userOrRole, 'LEAD_DISTRIBUTION', extraPermissions)
  );
}

/**
 * Positive allowlist: Who may read a lead dossier for clinical/approval triage (without necessarily seeing CPL/sources).
 */
export function canInspectClinicalLead(
  userOrRole?: RbacUserLike | RoleType | string | null,
  extraPermissions?: string[] | null,
): boolean {
  const role = resolveRole(userOrRole);
  return (
    canAccessAllLeads(userOrRole, extraPermissions) ||
    role === RoleType.PENDING_REVIEWER ||
    role === RoleType.APPROVAL_OFFICER ||
    hasExtraPermission(userOrRole, 'CLINICAL_APPROVAL', extraPermissions)
  );
}

/**
 * Positive allowlist: Who may approve orders, transition order status/paymentStatus, or edit other reps' orders.
 */
export function canApproveOrTransitionOrders(user?: RbacUserLike | null): boolean {
  const role = resolveRole(user);
  return (
    isPrivilegedAdminOrManagement(user) ||
    role === RoleType.APPROVAL_OFFICER ||
    hasExtraPermission(user, 'CLINICAL_APPROVAL')
  );
}

/**
 * Positive allowlist: Who may list/read all company orders across consultants.
 */
export function canManageAllOrders(user?: RbacUserLike | null): boolean {
  return (
    canApproveOrTransitionOrders(user) ||
    hasExtraPermission(user, 'ORDERS_MANAGEMENT')
  );
}

/**
 * Positive allowlist: Who may view the full company-wide Client 360° directory & dossier.
 */
export function canViewAllClientHistory(user?: RbacUserLike | null): boolean {
  return (
    isPrivilegedAdminOrManagement(user) ||
    hasExtraPermission(user, 'CUSTOMER_CRM')
  );
}

/**
 * Positive allowlist: Who may view/manage all post-sales customer follow-ups across executives.
 */
export function canViewAllCustomerFollowUps(user?: RbacUserLike | null): boolean {
  return (
    isPrivilegedAdminOrManagement(user) ||
    hasExtraPermission(user, 'RESELLING_ALLOCATION')
  );
}

/**
 * Positive allowlist: Who may view/manage all sales lead follow-ups across sales consultants.
 */
export function canManageAllLeadFollowUps(user?: RbacUserLike | null): boolean {
  return (
    isPrivilegedAdminOrManagement(user) ||
    hasExtraPermission(user, 'LEAD_DISTRIBUTION')
  );
}

/**
 * Positive allowlist: Who may inspect other salespersons' performance dashboards.
 */
export function canViewAllSalesDashboards(user?: RbacUserLike | null): boolean {
  return (
    isPrivilegedAdminOrManagement(user) ||
    hasExtraPermission(user, 'STAFF_PERFORMANCE')
  );
}

/**
 * Positive allowlist: Who may view all company invoices and billing queue records.
 */
export function canViewAllInvoices(user?: RbacUserLike | null): boolean {
  const role = resolveRole(user);
  return (
    isPrivilegedAdminOrManagement(user) ||
    role === RoleType.BILLING_EXECUTIVE ||
    hasExtraPermission(user, 'BILLING_INVOICING')
  );
}

/**
 * Strips reserved system protocol tags from user-supplied order notes to prevent
 * cross-lead hijacking ([LEAD:<uuid>]) or fake approval/refill tag spoofing.
 */
export function stripInternalOrderTags(notes?: string | null): string {
  if (!notes) return '';
  return notes
    .replace(
      /\[(?:LEAD|LEAD_CUSTOMER|REFILL_ORDER|EXECUTIVE|FOLLOWUP|RESUBMITTED|CARE_NOTES|APPROVAL\s+PENDING|CONFIRMED|AMENDMENT|RECTIFICATION\s+REQUESTED|ORDER\s+REJECTED)(?::[^\]]*|\s+[^\]]*)?\]/gi,
      '',
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
}
