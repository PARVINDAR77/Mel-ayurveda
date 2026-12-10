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
 * Returns true when the parcel is shipped as COD at the courier (full order total collectible).
 * ADVANCE_PAYMENT is informational-only on the GST Bill and ships as full COD on Shipping Labels.
 */
export function isCodPaymentMode(mode?: PaymentMode | string | null): boolean {
  const normalized = String(mode || '').toUpperCase();
  return (
    normalized === PaymentMode.CASH_ON_DELIVERY ||
    normalized === PaymentMode.ADVANCE_PAYMENT
  );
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
