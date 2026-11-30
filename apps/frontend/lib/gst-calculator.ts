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

export interface FrontendLineItemInput {
  quantity: number;
  unitPrice: number;
  totalPrice?: number;
  mrpPrice?: number;
  gstRate?: number;
}

export interface FrontendLineItemBreakdown {
  quantity: number;
  catalogRate: number;
  mrpLineTotal: number;
  agreedTotal: number;
  taxableAmount: number;
  discountAmount: number;
  gstRate: number;
  lineTaxAmount: number;
  lineTotalInclGst: number;
}

export interface FrontendGstSlab {
  gstRate: number;
  taxableAmount: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTax: number;
}

export interface FrontendMultiItemGstPreview extends GstBreakdownPreview {
  items: FrontendLineItemBreakdown[];
  slabs: FrontendGstSlab[];
  totalMrp: number;
  totalCustomerDiscount: number;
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

export function computeMultiItemGstPreview(
  items: FrontendLineItemInput[],
  options: {
    discountAmount?: number;
    gstMode: FrontendGstMode;
    overrideGstRate?: number;
    isIntraState: boolean;
    manualAdjustment?: number;
    roundOffEnabled?: boolean;
  },
): FrontendMultiItemGstPreview {
  const mode: FrontendGstMode = options.gstMode || 'INCLUSIVE';
  const orderDiscount = Math.max(0, Number(options.discountAmount || 0));
  const manualAdjustment = round2(Number(options.manualAdjustment || 0));
  const roundOffEnabled = options.roundOffEnabled !== false;

  const rawLines = (items || []).map((it) => {
    const qty = Math.max(1, Number(it.quantity || 1));
    const unitPrice = Math.max(0, Number(it.unitPrice || 0));
    const agreedTotal = round2(
      it.totalPrice !== undefined && it.totalPrice !== null ? Number(it.totalPrice) : unitPrice * qty,
    );
    const catalogRate = round2(Math.max(unitPrice, Number(it.mrpPrice || unitPrice)));
    const mrpLineTotal = round2(catalogRate * qty);
    const rate =
      mode === 'EXEMPT'
        ? 0
        : round2(
            Math.max(
              0,
              Math.min(
                50,
                options.overrideGstRate !== undefined && options.overrideGstRate !== null
                  ? Number(options.overrideGstRate)
                  : Number(it.gstRate ?? 12),
              ),
            ),
          );
    return { qty, unitPrice, agreedTotal, catalogRate, mrpLineTotal, rate };
  });

  const grossAgreedSubtotal = round2(rawLines.reduce((sum, l) => sum + l.agreedTotal, 0));
  const agreedNetAmount = round2(Math.max(0, grossAgreedSubtotal - orderDiscount));

  let remainingDiscount = Math.min(orderDiscount, grossAgreedSubtotal);
  const breakdowns: FrontendLineItemBreakdown[] = rawLines.map((line, idx) => {
    let lineDiscountShare = 0;
    if (orderDiscount > 0 && grossAgreedSubtotal > 0) {
      if (idx === rawLines.length - 1) {
        lineDiscountShare = round2(remainingDiscount);
      } else {
        lineDiscountShare = round2((line.agreedTotal / grossAgreedSubtotal) * orderDiscount);
        remainingDiscount = round2(Math.max(0, remainingDiscount - lineDiscountShare));
      }
    }

    const netLineAgreed = round2(Math.max(0, line.agreedTotal - lineDiscountShare));
    let taxableAmount = netLineAgreed;
    let lineTaxAmount = 0;
    let lineTotalInclGst = netLineAgreed;

    if (mode === 'EXEMPT' || line.rate === 0) {
      taxableAmount = netLineAgreed;
      lineTaxAmount = 0;
      lineTotalInclGst = netLineAgreed;
    } else if (mode === 'INCLUSIVE') {
      taxableAmount = round2((netLineAgreed * 100) / (100 + line.rate));
      lineTaxAmount = round2(netLineAgreed - taxableAmount);
      lineTotalInclGst = netLineAgreed;
    } else {
      taxableAmount = netLineAgreed;
      lineTaxAmount = round2((taxableAmount * line.rate) / 100);
      lineTotalInclGst = round2(taxableAmount + lineTaxAmount);
    }

    const customerDiscount = round2(Math.max(0, line.mrpLineTotal - lineTotalInclGst));

    return {
      quantity: line.qty,
      catalogRate: line.catalogRate,
      mrpLineTotal: line.mrpLineTotal,
      agreedTotal: netLineAgreed,
      taxableAmount,
      discountAmount: customerDiscount,
      gstRate: line.rate,
      lineTaxAmount,
      lineTotalInclGst,
    };
  });

  const slabMap = new Map<number, { taxable: number; tax: number }>();
  for (const b of breakdowns) {
    const existing = slabMap.get(b.gstRate) || { taxable: 0, tax: 0 };
    existing.taxable = round2(existing.taxable + b.taxableAmount);
    existing.tax = round2(existing.tax + b.lineTaxAmount);
    slabMap.set(b.gstRate, existing);
  }

  const slabs: FrontendGstSlab[] = Array.from(slabMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rate, agg]) => {
      if (options.isIntraState) {
        const cgstRate = round2(rate / 2);
        const sgstRate = round2(rate - cgstRate);
        const cgstAmount = round2(agg.tax / 2);
        const sgstAmount = round2(agg.tax - cgstAmount);
        return {
          gstRate: rate,
          taxableAmount: agg.taxable,
          cgstRate,
          sgstRate,
          igstRate: 0,
          cgstAmount,
          sgstAmount,
          igstAmount: 0,
          totalTax: agg.tax,
        };
      }
      return {
        gstRate: rate,
        taxableAmount: agg.taxable,
        cgstRate: 0,
        sgstRate: 0,
        igstRate: rate,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: agg.tax,
        totalTax: agg.tax,
      };
    });

  const taxableAmount = round2(breakdowns.reduce((s, b) => s + b.taxableAmount, 0));
  const baseTax = round2(breakdowns.reduce((s, b) => s + b.lineTaxAmount, 0));
  const totalTax = round2(Math.max(0, baseTax + manualAdjustment));
  const totalMrp = round2(breakdowns.reduce((s, b) => s + b.mrpLineTotal, 0));
  const totalCustomerDiscount = round2(breakdowns.reduce((s, b) => s + b.discountAmount, 0));

  const uniqueRates = Array.from(slabMap.keys());
  const effectiveGstRate =
    mode === 'EXEMPT'
      ? 0
      : uniqueRates.length === 1
      ? uniqueRates[0]
      : taxableAmount > 0
      ? round2((baseTax / taxableAmount) * 100)
      : Number(options.overrideGstRate ?? 12);

  let cgstRate = 0;
  let sgstRate = 0;
  let igstRate = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (options.isIntraState) {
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
    items: breakdowns,
    slabs,
    totalMrp,
    totalCustomerDiscount,
  };
}

export function formatGstModeLabel(mode?: string): string {
  if (mode === 'EXCLUSIVE') return 'GST Plus (+ Extra)';
  if (mode === 'EXEMPT') return 'GST Exempt (0%)';
  return 'GST Included (Inclusive)';
}
