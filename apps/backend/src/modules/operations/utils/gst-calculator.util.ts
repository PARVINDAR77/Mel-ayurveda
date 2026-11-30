export type GstModeType = 'EXCLUSIVE' | 'INCLUSIVE' | 'EXEMPT';

export interface GstCalculationInput {
  agreedSubtotal: number;
  discountAmount?: number;
  gstMode: GstModeType;
  gstRate: number;
  isIntraState: boolean;
  manualAdjustment?: number;
  roundOffEnabled?: boolean;
}

export interface GstCalculationResult {
  gstMode: GstModeType;
  effectiveGstRate: number;
  agreedNetAmount: number;
  taxableAmount: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  manualAdjustment: number;
  totalTax: number;
  roundOffAmount: number;
  grandTotal: number;
}

export interface LineItemGstInput {
  quantity: number;
  unitPrice: number;
  totalPrice?: number;
  mrpPrice?: number;
}

export interface LineItemGstBreakdown {
  quantity: number;
  catalogRate: number;
  agreedTotal: number;
  taxableAmount: number;
  discountAmount: number;
  gstRate: number;
  lineTaxAmount: number;
}

export function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Pure statutory GST calculation engine supporting:
 * - EXCLUSIVE ("GST Plus" / +GST): Tax added on top of agreed item value
 * - INCLUSIVE ("GST Minus" / -GST): Tax extracted from within agreed item value
 * - EXEMPT ("0% GST"): Zero tax
 */
export function calculateGstBreakdown(input: GstCalculationInput): GstCalculationResult {
  const subtotal = Math.max(0, Number(input.agreedSubtotal || 0));
  const discount = Math.max(0, Number(input.discountAmount || 0));
  const agreedNetAmount = round2(Math.max(0, subtotal - discount));
  const mode: GstModeType = input.gstMode || 'INCLUSIVE';
  const rawRate = mode === 'EXEMPT' ? 0 : Math.max(0, Math.min(50, Number(input.gstRate ?? 12)));
  const effectiveGstRate = round2(rawRate);
  const manualAdjustment = round2(Number(input.manualAdjustment || 0));
  const roundOffEnabled = input.roundOffEnabled !== false;

  let taxableAmount = agreedNetAmount;
  let baseTax = 0;

  if (mode === 'EXEMPT' || effectiveGstRate === 0) {
    taxableAmount = agreedNetAmount;
    baseTax = 0;
  } else if (mode === 'INCLUSIVE') {
    // GST Minus (-): Extract GST from within the agreed selling amount
    taxableAmount = round2((agreedNetAmount * 100) / (100 + effectiveGstRate));
    baseTax = round2(agreedNetAmount - taxableAmount);
  } else {
    // GST Plus (+ / EXCLUSIVE): Add GST on top of the agreed selling amount
    taxableAmount = agreedNetAmount;
    baseTax = round2((taxableAmount * effectiveGstRate) / 100);
  }

  const totalTax = round2(Math.max(0, baseTax + manualAdjustment));

  let cgstRate = 0;
  let sgstRate = 0;
  let igstRate = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (input.isIntraState) {
    cgstRate = round2(effectiveGstRate / 2);
    sgstRate = round2(effectiveGstRate - cgstRate);
    cgstAmount = round2(totalTax / 2);
    // Odd-paisa protection: ensure cgst + sgst === totalTax to the exact paisa
    sgstAmount = round2(totalTax - cgstAmount);
  } else {
    igstRate = effectiveGstRate;
    igstAmount = totalTax;
  }

  const rawGrandTotal = round2(taxableAmount + totalTax);
  const grandTotal = roundOffEnabled ? Math.round(rawGrandTotal) : rawGrandTotal;
  const roundOffAmount = round2(grandTotal - rawGrandTotal);

  return {
    gstMode: effectiveGstRate === 0 && mode !== 'EXEMPT' ? mode : mode,
    effectiveGstRate,
    agreedNetAmount,
    taxableAmount,
    cgstRate,
    sgstRate,
    igstRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    manualAdjustment,
    totalTax,
    roundOffAmount,
    grandTotal: round2(grandTotal),
  };
}

/**
 * Computes exact per-line-item taxable amounts & discounts reconciled to invoice.taxableAmount
 */
export function calculateLineItemsGst(
  items: LineItemGstInput[],
  mode: GstModeType,
  effectiveGstRate: number,
  targetTaxableTotal?: number,
): LineItemGstBreakdown[] {
  if (!items || items.length === 0) return [];

  const rate = mode === 'EXEMPT' ? 0 : Math.max(0, Number(effectiveGstRate || 0));

  const breakdowns: LineItemGstBreakdown[] = items.map((it) => {
    const qty = Math.max(1, Number(it.quantity || 1));
    const unitPrice = Math.max(0, Number(it.unitPrice || 0));
    const agreedTotal = round2(
      it.totalPrice !== undefined && it.totalPrice !== null ? Number(it.totalPrice) : unitPrice * qty,
    );
    const catalogRate = round2(Math.max(unitPrice, Number(it.mrpPrice || unitPrice)));
    const grossMrp = round2(catalogRate * qty);

    const taxableAmount =
      mode === 'INCLUSIVE' && rate > 0
        ? round2((agreedTotal * 100) / (100 + rate))
        : agreedTotal;

    const lineTaxAmount =
      mode === 'INCLUSIVE' && rate > 0
        ? round2(agreedTotal - taxableAmount)
        : mode === 'EXCLUSIVE' && rate > 0
        ? round2((taxableAmount * rate) / 100)
        : 0;

    const discountAmount = round2(Math.max(0, grossMrp - taxableAmount));

    return {
      quantity: qty,
      catalogRate,
      agreedTotal,
      taxableAmount,
      discountAmount,
      gstRate: rate,
      lineTaxAmount,
    };
  });

  if (targetTaxableTotal !== undefined && targetTaxableTotal >= 0 && breakdowns.length > 0) {
    const sumTaxable = round2(breakdowns.reduce((s, b) => s + b.taxableAmount, 0));
    const diff = round2(targetTaxableTotal - sumTaxable);
    if (Math.abs(diff) > 0 && Math.abs(diff) <= 1) {
      const last = breakdowns[breakdowns.length - 1];
      last.taxableAmount = round2(Math.max(0, last.taxableAmount + diff));
      const grossMrp = round2(last.catalogRate * last.quantity);
      last.discountAmount = round2(Math.max(0, grossMrp - last.taxableAmount));
    }
  }

  return breakdowns;
}
