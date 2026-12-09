export interface ResubmissionReasonOption {
  code:
    | 'PRICE_ADJUSTED'
    | 'CUSTOMER_CONFIRMED'
    | 'ADDRESS_UPDATED'
    | 'PRODUCT_CHANGED'
    | 'PAYMENT_MODE_CHANGED'
    | 'CALLBACK_RESOLVED'
    | 'OTHER_REASON';
  label: string;
  icon: string;
}

export const RESUBMISSION_REASON_OPTIONS: ResubmissionReasonOption[] = [
  { code: 'PRICE_ADJUSTED', label: 'Price / Discount Adjusted', icon: '💰' },
  { code: 'CUSTOMER_CONFIRMED', label: 'Customer Re-Confirmed Order', icon: '✅' },
  { code: 'ADDRESS_UPDATED', label: 'Address / Pincode Corrected', icon: '📍' },
  { code: 'PRODUCT_CHANGED', label: 'Product / Course Updated', icon: '🌿' },
  { code: 'PAYMENT_MODE_CHANGED', label: 'Payment Mode Changed', icon: '💳' },
  { code: 'CALLBACK_RESOLVED', label: 'Customer Answered / Issue Resolved', icon: '📞' },
  { code: 'OTHER_REASON', label: 'Other Reason', icon: '✍️' },
];

const REASON_LABEL_MAP: Record<string, string> = RESUBMISSION_REASON_OPTIONS.reduce(
  (acc, item) => {
    acc[item.code] = item.label;
    return acc;
  },
  {} as Record<string, string>,
);

export function getResubmissionReasonLabel(code?: string | null): string {
  if (!code) return 'Updated & Re-Submitted';
  const upper = String(code).trim().toUpperCase();
  if (REASON_LABEL_MAP[upper]) return REASON_LABEL_MAP[upper];
  return upper.replace(/_/g, ' ');
}

export interface ParsedResubmissionBanner {
  reasonCode: string;
  reasonLabel: string;
  remarks: string;
  remainingNotes: string;
}

/**
 * Extracts `[RESUBMITTED FOR APPROVAL: <CODE>] <Remarks> | ...` from ApprovalRequest.officerNotes.
 */
export function parseResubmissionBanner(
  officerNotes?: string | null,
): ParsedResubmissionBanner | null {
  if (!officerNotes || !officerNotes.includes('[RESUBMITTED FOR APPROVAL:')) return null;
  const parts = officerNotes.split('|').map((p) => p.trim());
  const first = parts[0] || '';
  const match = first.match(/^\[RESUBMITTED FOR APPROVAL:\s*([^\]]+)\]\s*(.*)$/i);
  if (!match) return null;
  const reasonCode = match[1].trim();
  const remarks = match[2].trim();
  return {
    reasonCode,
    reasonLabel: getResubmissionReasonLabel(reasonCode),
    remarks,
    remainingNotes: parts.slice(1).join(' | '),
  };
}

/**
 * Extracts `[RE-SUBMITTED TO APPROVAL: <CODE>] <Remarks>` appended to completed FollowUp.reminderNotes.
 */
export function parseFollowUpResubmissionSummary(
  reminderNotes?: string | null,
): { reasonCode: string; reasonLabel: string; remarks: string } | null {
  if (!reminderNotes || !reminderNotes.includes('[RE-SUBMITTED TO APPROVAL:')) return null;
  const lines = reminderNotes.split('\n');
  const resubLine = lines.find((l) => l.includes('[RE-SUBMITTED TO APPROVAL:'));
  if (!resubLine) return null;
  const match = resubLine.match(/\[RE-SUBMITTED TO APPROVAL:\s*([^\]]+)\]\s*(.*)$/i);
  if (!match) return null;
  const reasonCode = match[1].trim();
  return {
    reasonCode,
    reasonLabel: getResubmissionReasonLabel(reasonCode),
    remarks: match[2].trim(),
  };
}

/**
 * Strips internal CRM / cancellation / resubmission metadata tags from Order.notes so only
 * human-readable customer dosage or delivery instructions remain.
 */
export function cleanOrderHumanNotes(rawNotes?: string | null): string {
  if (!rawNotes) return '';
  return rawNotes
    .split(/\n|\|/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s &&
        !s.startsWith('[LEAD:') &&
        !s.startsWith('[MEL-') &&
        !s.startsWith('[PENDING_SHEET:') &&
        !s.startsWith('[LEAD_CUSTOMER:') &&
        !s.startsWith('[CANCELLED IN VERIFICATION:') &&
        !s.startsWith('[DOCTOR REJECTED:') &&
        !s.startsWith('[RESUBMITTED:') &&
        !s.startsWith('[APPROVAL PENDING:') &&
        !s.startsWith('[APPROVED FROM CONFIRM SHEET') &&
        !s.startsWith('[REFILL_ORDER]') &&
        !s.startsWith('[EXECUTIVE:') &&
        !s.startsWith('[FOLLOWUP:') &&
        !s.startsWith('[CARE_NOTES:') &&
        !s.startsWith('Booking Date:') &&
        !s.startsWith('Booking Agent:') &&
        !s.startsWith('Verified By:'),
    )
    .join(' | ');
}
