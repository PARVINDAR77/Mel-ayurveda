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

export interface LabelItemPriceInput {
  quantity?: number;
  unitPrice?: number;
  totalPrice?: number;
  mrpPrice?: number;
}

export interface LabelItemDisplayLine {
  quantity: number;
  displayUnitPrice: number;
  displayLineTotal: number;
}

/**
 * Computes the exact per-item Price & Total for the bottom Product Table of a Shipping Label.
 * - Uses the decided / negotiated selling price (`unitPrice` / `totalPrice`), never catalog MRP
 *   unless decided pricing is completely missing.
 * - When an Advance Payment cut or order-level discount makes `targetTotal` differ from the raw
 *   item subtotal, distributes `targetTotal` proportionally across items using Largest Remainder
 *   paisa reconciliation so `sum(displayLineTotal) === targetTotal` with zero rounding drift.
 */
export function computeLabelItemPricing(
  items: LabelItemPriceInput[],
  targetTotal?: number | null,
): {
  lines: LabelItemDisplayLine[];
  grandTotal: number;
} {
  if (!Array.isArray(items) || items.length === 0) {
    return { lines: [], grandTotal: 0 };
  }

  const normalized = items.map((it) => {
    const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
    const hasTotal =
      it.totalPrice !== undefined &&
      it.totalPrice !== null &&
      Number.isFinite(Number(it.totalPrice));
    const hasUnit =
      it.unitPrice !== undefined &&
      it.unitPrice !== null &&
      Number.isFinite(Number(it.unitPrice));
    const mrpVal = Number(it.mrpPrice);
    const mrpLine = Number.isFinite(mrpVal) && mrpVal > 0 ? mrpVal * qty : 0;

    let baseLineTotal = 0;
    if (hasTotal && Number(it.totalPrice) > 0) {
      baseLineTotal = Number(it.totalPrice);
    } else if (hasUnit) {
      baseLineTotal = Math.max(0, Number(it.unitPrice) * qty);
    } else {
      baseLineTotal = mrpLine;
    }

    return {
      quantity: qty,
      baseLineTotal: Math.max(0, Number(baseLineTotal.toFixed(2))),
      mrpLine: Math.max(0, Number(mrpLine.toFixed(2))),
    };
  });

  const sumBase = Number(
    normalized.reduce((acc, row) => acc + row.baseLineTotal, 0).toFixed(2),
  );

  const hasExplicitTarget =
    targetTotal !== undefined &&
    targetTotal !== null &&
    Number.isFinite(Number(targetTotal)) &&
    Number(targetTotal) >= 0;

  const effectiveTarget = hasExplicitTarget
    ? Number(Number(targetTotal).toFixed(2))
    : sumBase;

  if (Math.abs(sumBase - effectiveTarget) < 0.01) {
    const lines = normalized.map((row) => ({
      quantity: row.quantity,
      displayUnitPrice: Number((row.baseLineTotal / row.quantity).toFixed(2)),
      displayLineTotal: row.baseLineTotal,
    }));
    return { lines, grandTotal: sumBase };
  }

  if (effectiveTarget <= 0) {
    return {
      lines: normalized.map((row) => ({
        quantity: row.quantity,
        displayUnitPrice: 0,
        displayLineTotal: 0,
      })),
      grandTotal: 0,
    };
  }

  const targetPaise = Math.round(effectiveTarget * 100);
  const sumMrp = normalized.reduce((acc, row) => acc + row.mrpLine, 0);
  const weights =
    sumBase > 0
      ? normalized.map((r) => r.baseLineTotal)
      : sumMrp > 0
      ? normalized.map((r) => r.mrpLine)
      : normalized.map((r) => r.quantity);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || normalized.length;

  const rawShares = weights.map((w, idx) => {
    const exactPaise = (w / totalWeight) * targetPaise;
    const floorPaise = Math.floor(exactPaise);
    return {
      idx,
      floorPaise,
      remainder: exactPaise - floorPaise,
    };
  });

  const allocatedPaise = rawShares.reduce((acc, s) => acc + s.floorPaise, 0);
  const leftover = targetPaise - allocatedPaise;

  const byRemainder = [...rawShares].sort(
    (a, b) => b.remainder - a.remainder || a.idx - b.idx,
  );
  const finalPaise = rawShares.map((s) => s.floorPaise);
  for (let i = 0; i < leftover; i++) {
    finalPaise[byRemainder[i % byRemainder.length].idx] += 1;
  }

  const lines = normalized.map((row, idx) => {
    const lineTotal = Number((finalPaise[idx] / 100).toFixed(2));
    const unitPrice = Number((lineTotal / row.quantity).toFixed(2));
    return {
      quantity: row.quantity,
      displayUnitPrice: unitPrice,
      displayLineTotal: lineTotal,
    };
  });

  const grandTotal = Number(
    lines.reduce((acc, l) => acc + l.displayLineTotal, 0).toFixed(2),
  );

  return { lines, grandTotal };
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
