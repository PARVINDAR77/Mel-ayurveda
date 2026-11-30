export type FrontendGstMode = 'EXCLUSIVE' | 'INCLUSIVE' | 'EXEMPT';

export interface GstConfigState {
  id?: string;
  gstMode: FrontendGstMode;
  defaultGstRate: number;
  overrideProductGst: boolean;
  roundOffEnabled: boolean;
  companyState: string;
  companyGstin: string;
}

export interface GstBreakdownPreview {
  gstMode: FrontendGstMode;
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

export function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export function computeGstPreview(params: {
  agreedSubtotal: number;
  discountAmount?: number;
  gstMode: FrontendGstMode;
  gstRate: number;
  isIntraState: boolean;
  manualAdjustment?: number;
  roundOffEnabled?: boolean;
}): GstBreakdownPreview {
  const subtotal = Math.max(0, Number(params.agreedSubtotal || 0));
  const discount = Math.max(0, Number(params.discountAmount || 0));
  const agreedNetAmount = round2(Math.max(0, subtotal - discount));
  const mode: FrontendGstMode = params.gstMode || 'INCLUSIVE';
  const effectiveGstRate =
    mode === 'EXEMPT' ? 0 : round2(Math.max(0, Math.min(50, Number(params.gstRate ?? 12))));
  const manualAdjustment = round2(Number(params.manualAdjustment || 0));
  const roundOffEnabled = params.roundOffEnabled !== false;

  let taxableAmount = agreedNetAmount;
  let baseTax = 0;

  if (mode === 'EXEMPT' || effectiveGstRate === 0) {
    taxableAmount = agreedNetAmount;
    baseTax = 0;
  } else if (mode === 'INCLUSIVE') {
    taxableAmount = round2((agreedNetAmount * 100) / (100 + effectiveGstRate));
    baseTax = round2(agreedNetAmount - taxableAmount);
  } else {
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

  if (params.isIntraState) {
    cgstRate = round2(effectiveGstRate / 2);
    sgstRate = round2(effectiveGstRate - cgstRate);
    cgstAmount = round2(totalTax / 2);
    sgstAmount = round2(totalTax - cgstAmount);
  } else {
    igstRate = effectiveGstRate;
    igstAmount = totalTax;
  }

  const rawGrandTotal = round2(taxableAmount + totalTax);
  const grandTotal = roundOffEnabled ? Math.round(rawGrandTotal) : rawGrandTotal;
  const roundOffAmount = round2(grandTotal - rawGrandTotal);

  return {
    gstMode: mode,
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

export function formatGstModeLabel(mode?: string): string {
  if (mode === 'EXCLUSIVE') return 'GST Plus (+ Extra)';
  if (mode === 'EXEMPT') return 'GST Exempt (0%)';
  return 'GST Minus (- Included)';
}
