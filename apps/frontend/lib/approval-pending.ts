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

export interface ParsedApprovalPendingMeta {
  reasonCode: string;
  reasonLabel: string;
  callbackIso: string;
  callbackDisplay: string;
  officerCode: string;
  remarks: string;
}

/**
 * Extracts `[APPROVAL PENDING: <REASON> | Callback: <ISO> | By: <CODE>] <Remarks>`
 * from either `ApprovalRequest.officerNotes` or `Order.notes`.
 */
export function parseApprovalPendingMeta(
  text?: string | null,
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
  // Trim any appended `| Formulations: ...` suffix from ApprovalRequest.officerNotes
  const remarks = afterBracket.split(/\s*\|\s*Formulations:/i)[0].trim();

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

  return {
    reasonCode,
    reasonLabel: getApprovalPendingReasonLabel(reasonCode),
    callbackIso,
    callbackDisplay,
    officerCode,
    remarks,
  };
}
