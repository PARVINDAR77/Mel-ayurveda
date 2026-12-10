export type OrderPaymentMode =
  | 'CASH_ON_DELIVERY'
  | 'FACE_TO_FACE'
  | 'INDIAN_POST'
  | 'NANDAN_COURIER'
  | 'PREPAID'
  | 'HOLD'
  | 'ADVANCE_PAYMENT'
  | 'UPI'
  | 'NET_BANKING'
  | 'CARD';

export const NON_DELHIVERY_PAYMENT_MODES: readonly OrderPaymentMode[] = [
  'FACE_TO_FACE',
  'INDIAN_POST',
  'NANDAN_COURIER',
] as const;

const NON_DELHIVERY_SET = new Set<string>(NON_DELHIVERY_PAYMENT_MODES);

/**
 * Returns true when an order uses Face to Face, Indian Post, or Nandan Courier
 * (label + GST bill only; zero Delhivery AWB generation).
 */
export function isNonDelhiveryPaymentMode(mode?: string | null): boolean {
  if (!mode) return false;
  return NON_DELHIVERY_SET.has(String(mode).toUpperCase());
}

/**
 * Returns true when parcel courier collects COD at delivery.
 * ADVANCE_PAYMENT automatically deducts advancePayment from Shipping Label COD balance.
 */
export function isCodPaymentMode(mode?: string | null): boolean {
  const m = String(mode || 'CASH_ON_DELIVERY').toUpperCase();
  return m === 'CASH_ON_DELIVERY' || m === 'ADVANCE_PAYMENT';
}

/**
 * Computes the exact Shipping Label & courier COD collectible amount.
 * - ADVANCE_PAYMENT: automatically deducts advancePayment from grandTotal so the courier
 *   collects only the remaining balance (or ₹0 Prepaid when full advance was paid).
 *   Order Total & GST Bill remain 100% full grandTotal.
 */
export function computeLabelCollectibleAmount(
  mode?: string | null,
  grandTotal = 0,
  advancePayment = 0,
): {
  isCod: boolean;
  collectibleAmount: number;
  delhiveryPaymentMode: 'COD' | 'Prepaid';
} {
  const safeTotal = Math.max(0, Number(grandTotal) || 0);
  const normalized = String(mode || 'CASH_ON_DELIVERY').toUpperCase();

  if (normalized === 'ADVANCE_PAYMENT') {
    const safeAdvance = Math.max(0, Number(advancePayment) || 0);
    const remaining = Math.max(0, Number((safeTotal - safeAdvance).toFixed(2)));
    return {
      isCod: remaining > 0,
      collectibleAmount: remaining,
      delhiveryPaymentMode: remaining > 0 ? 'COD' : 'Prepaid',
    };
  }

  if (normalized === 'CASH_ON_DELIVERY') {
    return {
      isCod: true,
      collectibleAmount: Number(safeTotal.toFixed(2)),
      delhiveryPaymentMode: 'COD',
    };
  }

  if (isNonDelhiveryPaymentMode(normalized)) {
    return {
      isCod: false,
      collectibleAmount: Number(safeTotal.toFixed(2)),
      delhiveryPaymentMode: 'Prepaid',
    };
  }

  return {
    isCod: false,
    collectibleAmount: 0,
    delhiveryPaymentMode: 'Prepaid',
  };
}

export function getPaymentModeLabel(mode?: string | null): string {
  switch (String(mode || '').toUpperCase()) {
    case 'CASH_ON_DELIVERY':
      return 'Cash on Delivery (COD)';
    case 'FACE_TO_FACE':
      return 'Face to Face';
    case 'INDIAN_POST':
      return 'Indian Post';
    case 'NANDAN_COURIER':
      return 'Nandan Courier';
    case 'PREPAID':
      return 'Prepaid';
    case 'HOLD':
      return 'Hold Order';
    case 'ADVANCE_PAYMENT':
      return 'Advance Payment';
    case 'UPI':
      return 'UPI';
    case 'NET_BANKING':
      return 'Net Banking';
    case 'CARD':
      return 'Card';
    default:
      return String(mode || 'COD').replace(/_/g, ' ');
  }
}

export function getPaymentModeShortLabel(mode?: string | null): string {
  switch (String(mode || '').toUpperCase()) {
    case 'CASH_ON_DELIVERY':
      return 'COD';
    case 'FACE_TO_FACE':
      return 'Face to Face';
    case 'INDIAN_POST':
      return 'Indian Post';
    case 'NANDAN_COURIER':
      return 'Nandan Courier';
    case 'PREPAID':
      return 'Prepaid';
    case 'HOLD':
      return 'Hold';
    case 'ADVANCE_PAYMENT':
      return 'Advance Payment';
    case 'UPI':
      return 'UPI';
    case 'NET_BANKING':
      return 'Net Banking';
    case 'CARD':
      return 'Card';
    default:
      return String(mode || 'COD').replace(/_/g, ' ');
  }
}

export function getNonDelhiveryCarrierTitle(mode?: string | null): string | null {
  switch (String(mode || '').toUpperCase()) {
    case 'INDIAN_POST':
      return 'INDIA POST';
    case 'NANDAN_COURIER':
      return 'NANDAN COURIER';
    case 'FACE_TO_FACE':
      return 'FACE TO FACE';
    default:
      return null;
  }
}

export function getNonDelhiveryCarrierEmoji(mode?: string | null): string {
  switch (String(mode || '').toUpperCase()) {
    case 'INDIAN_POST':
      return '📮';
    case 'NANDAN_COURIER':
      return '📦';
    case 'FACE_TO_FACE':
      return '🤝';
    default:
      return '🚚';
  }
}

export function getDefaultManualCourierPartner(mode?: string | null): string {
  switch (String(mode || '').toUpperCase()) {
    case 'INDIAN_POST':
      return 'India Post';
    case 'NANDAN_COURIER':
      return 'Nandan Courier';
    case 'FACE_TO_FACE':
      return 'Face to Face Handover';
    default:
      return 'India Post';
  }
}
