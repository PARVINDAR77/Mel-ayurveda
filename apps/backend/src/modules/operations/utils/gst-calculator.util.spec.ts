import { calculateGstBreakdown, calculateLineItemsGst } from './gst-calculator.util';

describe('GST Calculator Engine (GST Plus / GST Minus / Exempt)', () => {
  it('calculates GST Plus (EXCLUSIVE) at 12% Intra-State (CGST 6% + SGST 6%) accurately', () => {
    const res = calculateGstBreakdown({
      agreedSubtotal: 1000,
      gstMode: 'EXCLUSIVE',
      gstRate: 12,
      isIntraState: true,
      roundOffEnabled: true,
    });

    expect(res.taxableAmount).toBe(1000);
    expect(res.cgstAmount).toBe(60);
    expect(res.sgstAmount).toBe(60);
    expect(res.igstAmount).toBe(0);
    expect(res.totalTax).toBe(120);
    expect(res.roundOffAmount).toBe(0);
    expect(res.grandTotal).toBe(1120);
  });

  it('calculates GST Minus (INCLUSIVE) at 12% Intra-State keeping customer payable unchanged at ₹1,000', () => {
    const res = calculateGstBreakdown({
      agreedSubtotal: 1000,
      gstMode: 'INCLUSIVE',
      gstRate: 12,
      isIntraState: true,
      roundOffEnabled: true,
    });

    expect(res.taxableAmount).toBe(892.86);
    expect(res.cgstAmount).toBe(53.57);
    expect(res.sgstAmount).toBe(53.57);
    expect(res.totalTax).toBe(107.14);
    expect(res.roundOffAmount).toBe(0);
    expect(res.grandTotal).toBe(1000);
    expect(Number((res.taxableAmount + res.cgstAmount + res.sgstAmount + res.roundOffAmount).toFixed(2))).toBe(
      res.grandTotal,
    );
  });

  it('calculates Inter-State IGST 18% in GST Plus mode with round-off', () => {
    const res = calculateGstBreakdown({
      agreedSubtotal: 1499,
      gstMode: 'EXCLUSIVE',
      gstRate: 18,
      isIntraState: false,
      roundOffEnabled: true,
    });

    // 1499 * 18% = 269.82 -> raw total 1768.82 -> rounded 1769 (+0.18)
    expect(res.taxableAmount).toBe(1499);
    expect(res.igstAmount).toBe(269.82);
    expect(res.cgstAmount).toBe(0);
    expect(res.sgstAmount).toBe(0);
    expect(res.roundOffAmount).toBe(0.18);
    expect(res.grandTotal).toBe(1769);
  });

  it('prevents odd-paisa split drift between CGST and SGST', () => {
    // 999 inclusive at 5%: taxable = 951.43, tax = 47.57 (odd paisa!) -> cgst 23.79 + sgst 23.78 = 47.57
    const res = calculateGstBreakdown({
      agreedSubtotal: 999,
      gstMode: 'INCLUSIVE',
      gstRate: 5,
      isIntraState: true,
      roundOffEnabled: false,
    });

    expect(res.totalTax).toBe(47.57);
    expect(Number((res.cgstAmount + res.sgstAmount).toFixed(2))).toBe(res.totalTax);
    expect(Number((res.taxableAmount + res.totalTax).toFixed(2))).toBe(999);
  });

  it('supports EXEMPT (0% GST) and manual +/- rupee tax adjustment', () => {
    const exemptRes = calculateGstBreakdown({
      agreedSubtotal: 1850,
      gstMode: 'EXEMPT',
      gstRate: 12,
      isIntraState: true,
    });
    expect(exemptRes.totalTax).toBe(0);
    expect(exemptRes.grandTotal).toBe(1850);

    const manualPlus = calculateGstBreakdown({
      agreedSubtotal: 1000,
      gstMode: 'EXCLUSIVE',
      gstRate: 12,
      isIntraState: true,
      manualAdjustment: -20,
      roundOffEnabled: false,
    });
    expect(manualPlus.totalTax).toBe(100);
    expect(manualPlus.grandTotal).toBe(1100);
  });

  it('reconciles line item taxable amounts in GST Minus mode to exact invoice taxable total', () => {
    const summary = calculateGstBreakdown({
      agreedSubtotal: 2000,
      gstMode: 'INCLUSIVE',
      gstRate: 12,
      isIntraState: true,
    });
    const lines = calculateLineItemsGst(
      [
        { quantity: 1, unitPrice: 1000, mrpPrice: 1500 },
        { quantity: 1, unitPrice: 1000, mrpPrice: 1500 },
      ],
      'INCLUSIVE',
      12,
      summary.taxableAmount,
    );

    const sumLines = Number(lines.reduce((s, l) => s + l.taxableAmount, 0).toFixed(2));
    expect(sumLines).toBe(summary.taxableAmount);
  });
});
