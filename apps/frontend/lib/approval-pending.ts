export interface ApprovalPendingReasonOption {
  code:
    | 'CALL_NOT_ANSWERED'
    | 'BUSY_CALL_LATER'
    | 'CONFIRMING_WITH_FAMILY'
    | 'ADDRESS_OR_PRICE_PENDING'
    | 'OTHER';
  label: string;
  icon: string;
}

export const APPROVAL_PENDING_REASONS: ApprovalPendingReasonOption[] = [
  { code: 'CALL_NOT_ANSWERED', label: 'Phone Ringing / Not Answered', icon: '📵' },
  { code: 'BUSY_CALL_LATER', label: 'Customer Busy — Call Later', icon: '⏳' },
  { code: 'CONFIRMING_WITH_FAMILY', label: 'Discussing with Family', icon: '👨‍👩‍👧' },
  { code: 'ADDRESS_OR_PRICE_PENDING', label: 'Address / Price Check Pending', icon: '📍' },
  { code: 'OTHER', label: 'Other Reason', icon: '✍️' },
];

const PENDING_LABEL_MAP: Record<string, string> = APPROVAL_PENDING_REASONS.reduce(
  (acc, item) => {
    acc[item.code] = item.label;
    return acc;
  },
  {} as Record<string, string>,
);

export function getApprovalPendingReasonLabel(code?: string | null): string {
  if (!code) return 'Verification Pending';
  const upper = String(code).trim().toUpperCase();
  if (PENDING_LABEL_MAP[upper]) return PENDING_LABEL_MAP[upper];
  return upper.replace(/_/g, ' ');
}

function formatOfficerName(officer?: {
  firstName?: string | null;
  lastName?: string | null;
  employeeCode?: string | null;
} | null): string {
  if (!officer) return '';
  const first = String(officer.firstName || '').trim();
  const last = String(officer.lastName || '').trim();
  if (first && last && first.toLowerCase().endsWith(last.toLowerCase())) {
    return first;
  }
  return [first, last].filter(Boolean).join(' ').trim();
}

export interface ParsedApprovalPendingMeta {
  reasonCode: string;
  reasonLabel: string;
  callbackIso: string;
  callbackDisplay: string;
  officerCode: string;
  officerName: string;
  remarks: string;
}

/**
 * Extracts `[APPROVAL PENDING: <REASON> | Callback: <ISO> | By: <CODE>] <Remarks>`
 * from either `ApprovalRequest.officerNotes` or `Order.notes`.
 */
export function parseApprovalPendingMeta(
  text?: string | null,
  officer?: {
    firstName?: string | null;
    lastName?: string | null;
    employeeCode?: string | null;
  } | null,
): ParsedApprovalPendingMeta | null {
  if (!text || !text.includes('[APPROVAL PENDING:')) return null;

  // Locate the latest `[APPROVAL PENDING: ...]` segment (supports both \n and | delimiters)
  const lines = text.split('\n');
  const matchingLine = [...lines].reverse().find((l) => l.includes('[APPROVAL PENDING:'));
  if (!matchingLine) return null;

  const idx = matchingLine.indexOf('[APPROVAL PENDING:');
  const segment = matchingLine.slice(idx);
  const closeBracketIdx = segment.indexOf(']');
  if (closeBracketIdx < 0) return null;

  const headerInner = segment.slice('[APPROVAL PENDING:'.length, closeBracketIdx).trim();
  const afterBracket = segment.slice(closeBracketIdx + 1).trim();
  // Trim any appended internal pipe tails from ApprovalRequest.officerNotes or Order.notes
  const remarks = afterBracket
    .split(
      /\s*\|\s*(?:Formulations:|\[RESUBMITTED FOR APPROVAL:|\[LEAD:|\[LEAD_CUSTOMER:|Order\s+MEL-)/i,
    )[0]
    .trim();

  const metaParts = headerInner.split('|').map((p) => p.trim());
  const reasonCode = (metaParts[0] || 'OTHER').trim();
  let callbackIso = '';
  let officerCode = '';

  for (const part of metaParts.slice(1)) {
    if (/^Callback:/i.test(part)) {
      callbackIso = part.replace(/^Callback:/i, '').trim();
    } else if (/^By:/i.test(part)) {
      officerCode = part.replace(/^By:/i, '').trim();
    }
  }

  let callbackDisplay = callbackIso;
  if (callbackIso) {
    const parsedDate = new Date(callbackIso);
    if (!isNaN(parsedDate.getTime())) {
      callbackDisplay = parsedDate.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    }
  }

  const resolvedOfficerCode = officerCode || String(officer?.employeeCode || '').trim();
  const resolvedOfficerName = formatOfficerName(officer);

  return {
    reasonCode,
    reasonLabel: getApprovalPendingReasonLabel(reasonCode),
    callbackIso,
    callbackDisplay,
    officerCode: resolvedOfficerCode,
    officerName: resolvedOfficerName,
    remarks,
  };
}

/**
 * Extracts Approval Pending metadata cleanly from a DRAFT order (checks both `order.notes`
 * and any linked open `customer.convertedFrom.approvalRequests[0].officerNotes`).
 */
export function extractApprovalPendingFromOrder(order: any): ParsedApprovalPendingMeta | null {
  if (!order || order.status !== 'DRAFT') return null;
  const openApproval = order?.customer?.convertedFrom?.approvalRequests?.[0] || null;
  const fromNotes = parseApprovalPendingMeta(order.notes, openApproval?.officer);
  if (fromNotes) return fromNotes;
  if (openApproval?.officerNotes) {
    return parseApprovalPendingMeta(openApproval.officerNotes, openApproval.officer);
  }
  return null;
}

/**
 * Extracts Approval Pending metadata cleanly from a Lead + optional loaded orders list.
 * Checks open `latestApprovalRequest` first, then `approvalRequests[0]`, then `latestOrder`,
 * then any matching `DRAFT` order in `ordersList`.
 */
export function extractApprovalPendingFromLead(
  lead: any,
  ordersList?: any[],
): ParsedApprovalPendingMeta | null {
  if (!lead) return null;
  if (['APPROVED', 'CONVERTED', 'CANCELLED', 'REJECTED'].includes(lead.status)) {
    return null;
  }

  const openApproval =
    lead.latestApprovalRequest ||
    (Array.isArray(lead.approvalRequests) ? lead.approvalRequests[0] : null);
  if (openApproval?.officerNotes) {
    const parsed = parseApprovalPendingMeta(openApproval.officerNotes, openApproval.officer);
    if (parsed) return parsed;
  }

  if (lead.latestOrder?.status === 'DRAFT') {
    const parsed = parseApprovalPendingMeta(lead.latestOrder.notes, openApproval?.officer);
    if (parsed) return parsed;
  }

  if (lead.status !== 'APPROVAL_REQUESTED' && lead.status !== 'PENDING_REVIEW') {
    return null;
  }

  const leadPhoneDigits = String(lead?.phoneNumber || '').replace(/\D/g, '').slice(-10);
  const draftOrder = (ordersList || []).find((o) => {
    if (!o || o.status !== 'DRAFT') return false;
    if (o.notes && String(o.notes).includes(`[LEAD:${lead.id}]`)) return true;
    if (o.customer?.convertedFromId && o.customer.convertedFromId === lead.id) return true;
    if (leadPhoneDigits.length === 10) {
      const custDigits = String(o.customer?.phoneNumber || '').replace(/\D/g, '').slice(-10);
      if (custDigits === leadPhoneDigits) return true;
    }
    return false;
  });

  return draftOrder ? extractApprovalPendingFromOrder(draftOrder) : null;
}
