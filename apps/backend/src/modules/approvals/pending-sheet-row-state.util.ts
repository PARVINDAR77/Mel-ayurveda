import { LeadStatus, OrderStatus } from '@prisma/client';

export type PendingSheetRowCategory =
  | 'PENDING_APPROVAL'
  | 'PREVIOUS_DATA'
  | 'INCOMPLETE';

export interface PendingSheetRowActionState {
  isPendingApproval: boolean;
  rowCategory: PendingSheetRowCategory;
  detectedStatusLabel: string;
}

export interface HistoricalStatusParseResult {
  orderStatus: OrderStatus;
  isHistorical: boolean;
  label: string;
}

/**
 * Recognizes historical/completed Excel statuses (including common spelling variants
 * like "delevered", "cancle", "intransit", "dlvd", "rto", "ofd", "billed", etc.).
 */
export function parsePendingSheetStatus(raw: string): HistoricalStatusParseResult {
  const s = String(raw || '').trim().toLowerCase();
  if (
    !s ||
    s === '-' ||
    s === '—' ||
    s === 'na' ||
    s === 'n/a' ||
    s.includes('draft') ||
    s.includes('pending') ||
    s.includes('await') ||
    s.includes('not approved') ||
    s.includes('unapproved') ||
    s.includes('unconfirmed') ||
    s.includes('not confirmed') ||
    s.includes('incomplete') ||
    s.includes('not invoiced') ||
    s.includes('not billed') ||
    s.includes('not shipped') ||
    s.includes('not dispatched') ||
    s.includes('not delivered') ||
    s === 'new' ||
    s === 'open'
  ) {
    return {
      orderStatus: OrderStatus.DRAFT,
      isHistorical: false,
      label: 'Pending Approval',
    };
  }

  if (s.includes('rto') || s.includes('return') || s.includes('undeliver')) {
    return {
      orderStatus: OrderStatus.RETURNED,
      isHistorical: true,
      label: s.includes('rto') ? 'RTO' : 'Returned',
    };
  }
  if (s.includes('cancel') || s.includes('cancle') || s.includes('void')) {
    return {
      orderStatus: OrderStatus.CANCELLED,
      isHistorical: true,
      label: 'Cancelled',
    };
  }
  if (s.includes('disapprov') || s.includes('reject') || s.includes('declin')) {
    return {
      orderStatus: OrderStatus.CANCELLED,
      isHistorical: true,
      label: 'Rejected',
    };
  }
  if (s.includes('deliv') || s.includes('delev') || s.includes('dlvd')) {
    return {
      orderStatus: OrderStatus.DELIVERED,
      isHistorical: true,
      label: 'Delivered',
    };
  }
  if (s.includes('ofd') || s.includes('out for delivery') || s.includes('outfordelivery')) {
    return {
      orderStatus: OrderStatus.SHIPPED,
      isHistorical: true,
      label: 'Out for Delivery',
    };
  }
  if (s.includes('transit') || s.includes('intransit')) {
    return {
      orderStatus: OrderStatus.SHIPPED,
      isHistorical: true,
      label: 'In Transit',
    };
  }
  if (
    s.includes('ship') ||
    s.includes('dispatch') ||
    s.includes('manifest') ||
    s.includes('picked')
  ) {
    return {
      orderStatus: OrderStatus.SHIPPED,
      isHistorical: true,
      label: 'Shipped',
    };
  }
  if (s.includes('billed') || s.includes('invoic')) {
    return {
      orderStatus: OrderStatus.PROCESSING,
      isHistorical: true,
      label: 'Billed',
    };
  }
  if (s.includes('process') || s.includes('pack')) {
    return {
      orderStatus: OrderStatus.PROCESSING,
      isHistorical: true,
      label: 'Processing',
    };
  }
  if (s.includes('approv')) {
    return {
      orderStatus: OrderStatus.CONFIRMED,
      isHistorical: true,
      label: 'Approved',
    };
  }
  if (s.includes('confirm')) {
    return {
      orderStatus: OrderStatus.CONFIRMED,
      isHistorical: true,
      label: 'Confirmed',
    };
  }
  if (s.includes('complet') || s.includes('done') || s.includes('closed')) {
    return {
      orderStatus: OrderStatus.DELIVERED,
      isHistorical: true,
      label: 'Completed',
    };
  }

  return {
    orderStatus: OrderStatus.DRAFT,
    isHistorical: false,
    label: 'Pending Approval',
  };
}

function formatEnumLabel(val: string): string {
  const upper = String(val || '').toUpperCase();
  if (upper === 'APPROVE' || upper === 'APPROVED') return 'Approved';
  if (upper === 'REJECT' || upper === 'REJECTED') return 'Rejected';
  if (upper === 'CANCELLED_FOLLOWUP' || upper === 'CANCELLED') return 'Cancelled';
  if (upper === 'SEND_BACK') return 'Sent Back';
  if (upper === 'DELIVERED') return 'Delivered';
  if (upper === 'SHIPPED' || upper === 'IN_TRANSIT') return 'In Transit';
  if (upper === 'OUT_FOR_DELIVERY') return 'Out for Delivery';
  if (upper === 'DISPATCHED') return 'Dispatched';
  if (upper === 'MANIFESTED') return 'Manifested';
  if (upper === 'RTO_INITIATED' || upper === 'RTO_DELIVERED' || upper === 'RETURNED') return 'RTO';
  if (upper === 'CONFIRMED') return 'Confirmed';
  if (upper === 'PROCESSING') return 'Processing';
  if (upper === 'CONVERTED') return 'Converted';
  return String(val || '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Strictly determines whether a Pending Sheet row is genuinely awaiting approval
 * (and therefore allowed to show Approve / Cancel Deal buttons) vs Previous/Historical
 * or Incomplete data (read-only, NO Approve / Cancel Deal buttons).
 */
export function evaluatePendingSheetRowState(
  request: any,
  order?: any,
): PendingSheetRowActionState {
  // 1. Already decided approval request
  if (request?.decision !== null && request?.decision !== undefined) {
    return {
      isPendingApproval: false,
      rowCategory: 'PREVIOUS_DATA',
      detectedStatusLabel: formatEnumLabel(request.decision),
    };
  }

  const effectiveOrder = order ?? request?.order ?? null;

  // 2. Order already has a shipment status (Manifested / In Transit / Delivered / RTO / Cancelled)
  if (effectiveOrder?.shipment?.status) {
    return {
      isPendingApproval: false,
      rowCategory: 'PREVIOUS_DATA',
      detectedStatusLabel: formatEnumLabel(effectiveOrder.shipment.status),
    };
  }

  // 3. Linked Order is already past DRAFT (Confirmed / Processing / Shipped / Delivered / Cancelled / Returned)
  if (
    effectiveOrder?.status &&
    String(effectiveOrder.status).toUpperCase() !== OrderStatus.DRAFT
  ) {
    return {
      isPendingApproval: false,
      rowCategory: 'PREVIOUS_DATA',
      detectedStatusLabel: formatEnumLabel(effectiveOrder.status),
    };
  }

  // 4. Linked Lead is already Approved / Converted / Rejected
  const leadStatus = String(request?.lead?.status || '').toUpperCase();
  if (
    leadStatus === LeadStatus.APPROVED ||
    leadStatus === LeadStatus.CONVERTED ||
    leadStatus === LeadStatus.REJECTED
  ) {
    return {
      isPendingApproval: false,
      rowCategory: 'PREVIOUS_DATA',
      detectedStatusLabel: formatEnumLabel(leadStatus),
    };
  }

  // 5. Excel Pending Sheet metadata inspection (handles previously uploaded sheets!)
  const ps = request?.pendingSheet || request?.lead?.rawPayload?.pendingSheet;
  if (ps && Array.isArray(ps.headers) && Array.isArray(ps.cells)) {
    const normKeys = ps.headers.map((h: string) =>
      String(h || '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, ''),
    );
    const pick = (aliases: string[]): string => {
      for (const alias of aliases) {
        const exactIdx = normKeys.findIndex((k: string) => k === alias);
        if (exactIdx >= 0 && String(ps.cells[exactIdx] ?? '').trim()) {
          return String(ps.cells[exactIdx]).trim();
        }
      }
      for (const alias of aliases) {
        const partialIdx = normKeys.findIndex((k: string) => k.includes(alias));
        if (partialIdx >= 0 && String(ps.cells[partialIdx] ?? '').trim()) {
          return String(ps.cells[partialIdx]).trim();
        }
      }
      return '';
    };

    const rawExcelStatus = pick([
      'deliveredintransitrtoshipped',
      'deliverystatus',
      'orderstatus',
      'delivered',
      'status',
    ]);
    const parsedStatus = parsePendingSheetStatus(rawExcelStatus);
    if (parsedStatus.isHistorical) {
      return {
        isPendingApproval: false,
        rowCategory: 'PREVIOUS_DATA',
        detectedStatusLabel: parsedStatus.label,
      };
    }

    const name = pick([
      'customersname',
      'customername',
      'patientname',
      'clientname',
      'fullname',
      'name',
      'customer',
      'patient',
    ]);
    const phoneDigits = pick([
      'mobile',
      'mobilenumber',
      'phonenumber',
      'phone',
      'contact',
      'contactnumber',
    ]).replace(/\D/g, '');
    const orderId = pick(['orderid', 'orderno', 'ordernumber', 'ordercode']);

    if (!name && phoneDigits.length < 7 && !orderId) {
      return {
        isPendingApproval: false,
        rowCategory: 'INCOMPLETE',
        detectedStatusLabel: 'Incomplete Row',
      };
    }
  }

  // 6. Genuine Pending Approval row (native Sales order or valid pending Excel row)
  return {
    isPendingApproval: true,
    rowCategory: 'PENDING_APPROVAL',
    detectedStatusLabel: 'Pending Approval',
  };
}
