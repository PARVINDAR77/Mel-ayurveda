import { PaymentMode } from '@prisma/client';

/**
 * Dispatch/payment modes that NEVER use Delhivery AWB generation.
 * When billed, these orders render their printable Shipping Label + GST Tax Invoice directly.
 */
export const NON_DELHIVERY_PAYMENT_MODES: readonly PaymentMode[] = [
  PaymentMode.FACE_TO_FACE,
  PaymentMode.INDIAN_POST,
  PaymentMode.NANDAN_COURIER,
] as const;

const NON_DELHIVERY_SET = new Set<string>(NON_DELHIVERY_PAYMENT_MODES);

export function isNonDelhiveryPaymentMode(mode?: PaymentMode | string | null): boolean {
  if (!mode) return false;
  return NON_DELHIVERY_SET.has(String(mode).toUpperCase());
}

/**
 * Returns true when the parcel is shipped as COD at the courier.
 * ADVANCE_PAYMENT is informational-only on the GST Bill and deducts advance from Shipping Label COD.
 */
export function isCodPaymentMode(mode?: PaymentMode | string | null): boolean {
  const normalized = String(mode || '').toUpperCase();
  return (
    normalized === PaymentMode.CASH_ON_DELIVERY ||
    normalized === PaymentMode.ADVANCE_PAYMENT
  );
}

/**
 * Computes the exact Shipping Label & Delhivery COD collectible amount.
 * - ADVANCE_PAYMENT: automatically deducts advancePayment from grandTotal so the courier
 *   collects only the remaining balance (or switches to Prepaid ₹0 if full advance was paid).
 *   The GST Tax Invoice / total_amount remains the full grandTotal.
 * - CASH_ON_DELIVERY: full grandTotal COD.
 * - Non-Delhivery (India Post / Nandan / F2F): full grandTotal on direct carrier label.
 * - PREPAID / UPI / CARD / NET_BANKING: ₹0 Prepaid.
 */
export function computeLabelCollectibleAmount(
  mode?: PaymentMode | string | null,
  grandTotal = 0,
  advancePayment = 0,
): {
  isCod: boolean;
  collectibleAmount: number;
  delhiveryPaymentMode: 'COD' | 'Prepaid';
} {
  const safeTotal = Math.max(0, Number(grandTotal) || 0);
  const normalized = String(mode || PaymentMode.CASH_ON_DELIVERY).toUpperCase();

  if (normalized === PaymentMode.ADVANCE_PAYMENT) {
    const safeAdvance = Math.max(0, Number(advancePayment) || 0);
    const remaining = Math.max(0, Number((safeTotal - safeAdvance).toFixed(2)));
    return {
      isCod: remaining > 0,
      collectibleAmount: remaining,
      delhiveryPaymentMode: remaining > 0 ? 'COD' : 'Prepaid',
    };
  }

  if (normalized === PaymentMode.CASH_ON_DELIVERY) {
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

export function getPaymentModeDisplayName(mode?: PaymentMode | string | null): string {
  switch (String(mode || '').toUpperCase()) {
    case PaymentMode.CASH_ON_DELIVERY:
      return 'COD';
    case PaymentMode.FACE_TO_FACE:
      return 'Face to Face';
    case PaymentMode.INDIAN_POST:
      return 'Indian Post';
    case PaymentMode.NANDAN_COURIER:
      return 'Nandan Courier';
    case PaymentMode.PREPAID:
      return 'Prepaid';
    case PaymentMode.HOLD:
      return 'Hold';
    case PaymentMode.ADVANCE_PAYMENT:
      return 'Advance Payment';
    case PaymentMode.UPI:
      return 'UPI';
    case PaymentMode.NET_BANKING:
      return 'Net Banking';
    case PaymentMode.CARD:
      return 'Card';
    default:
      return String(mode || 'COD').replace(/_/g, ' ');
  }
}

export function getNonDelhiveryCarrierTitle(mode?: PaymentMode | string | null): string | null {
  switch (String(mode || '').toUpperCase()) {
    case PaymentMode.INDIAN_POST:
      return 'INDIA POST';
    case PaymentMode.NANDAN_COURIER:
      return 'NANDAN COURIER';
    case PaymentMode.FACE_TO_FACE:
      return 'FACE TO FACE';
    default:
      return null;
  }
}
