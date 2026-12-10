'use client';

import React from 'react';
import Image from 'next/image';
import { Printer, X } from 'lucide-react';
import { Button } from '../ui/button';
import {
  computeMultiItemGstPreview,
  formatGstModeLabel,
  FrontendGstMode,
  round2,
} from '../../lib/gst-calculator';
import { getPaymentModeShortLabel } from '../../lib/payment-mode';

export interface TaxInvoiceDocumentProps {
  invoice: any;
  onClose?: () => void;
  showToolbar?: boolean;
}

/**
 * Converts numeric amount to Indian currency text format
 * e.g. 3000 -> "Three Thousand Rupees Only"
 */
export function numberToWordsIndian(num: number): string {
  if (!num || isNaN(num) || num <= 0) return 'Zero Rupees Only';
  const a = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const numToWords = (n: number): string => {
    if (n === 0) return '';
    if (n < 20) return a[n];
    if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : '');
    if (n < 1000)
      return a[Math.floor(n / 100)] + ' Hundred' + (n % 100 !== 0 ? ' ' + numToWords(n % 100) : '');
    if (n < 100000)
      return (
        numToWords(Math.floor(n / 1000)) +
        ' Thousand' +
        (n % 1000 !== 0 ? ' ' + numToWords(n % 1000) : '')
      );
    if (n < 10000000)
      return (
        numToWords(Math.floor(n / 100000)) +
        ' Lakh' +
        (n % 100000 !== 0 ? ' ' + numToWords(n % 100000) : '')
      );
    return (
      numToWords(Math.floor(n / 10000000)) +
      ' Crore' +
      (n % 10000000 !== 0 ? ' ' + numToWords(n % 10000000) : '')
    );
  };

  const whole = Math.floor(Math.abs(num));
  const fraction = Math.round((Math.abs(num) - whole) * 100);

  let result = numToWords(whole) + ' Rupees';
  if (fraction > 0) {
    result += ' and ' + numToWords(fraction) + ' Paise';
  }
  return result.trim() + ' Only';
}

export function TaxInvoiceDocument({ invoice, onClose, showToolbar = true }: TaxInvoiceDocumentProps) {
  if (!invoice) return null;

  const order = invoice.order || invoice;
  const customer = order.customer || {};
  const items = order.items || [];

  // Determine State & GST Type
  const customerState = customer.state || 'Gujarat';
  const isGujarat = customerState.toLowerCase().includes('gujarat');
  const persistedIgst = round2(Number(invoice.igstAmount || 0));
  const persistedCgst = round2(Number(invoice.cgstAmount || 0));
  const persistedSgst = round2(Number(invoice.sgstAmount || 0));
  const persistedTotalTax = round2(Number(invoice.totalTax ?? order.taxAmount ?? 0));
  const isInterState =
    persistedIgst > 0 || (!isGujarat && persistedTotalTax > 0 && persistedCgst === 0);

  const gstMode: FrontendGstMode = invoice.gstMode || order.gstMode || 'INCLUSIVE';

  // Compute exact per-line breakdown respecting each product's defined GST %
  const multiCalc = computeMultiItemGstPreview(
    items.map((item: any) => ({
      quantity: Math.max(1, Number(item.quantity || 1)),
      unitPrice: Math.max(0, Number(item.unitPrice || 0)),
      totalPrice:
        item.totalPrice !== undefined && item.totalPrice !== null
          ? Number(item.totalPrice)
          : Number(item.unitPrice || 0) * Math.max(1, Number(item.quantity || 1)),
      mrpPrice: Number(
        item.product?.mrpPrice || item.product?.mrp || item.product?.sellingPrice || item.unitPrice || 0,
      ),
      gstRate:
        item.gstRate !== undefined && item.gstRate !== null
          ? Number(item.gstRate)
          : item.product?.gstRate !== undefined && item.product?.gstRate !== null
          ? Number(item.product.gstRate)
          : invoice.gstRate !== undefined && invoice.gstRate !== null
          ? Number(invoice.gstRate)
          : 12,
    })),
    {
      discountAmount: Number(order.discountAmount || 0),
      gstMode,
      isIntraState: !isInterState,
      manualAdjustment: Number(invoice.manualAdjustment || 0),
      roundOffEnabled: false,
    },
  );

  // Use persisted invoice header totals when present, otherwise live computed values
  const grandTotal = round2(Number(invoice.grandTotal ?? order.totalAmount ?? multiCalc.grandTotal));
  const totalTax = round2(
    invoice.totalTax !== undefined && invoice.totalTax !== null
      ? Number(invoice.totalTax)
      : multiCalc.totalTax,
  );
  const persistedTaxable = Number(invoice.taxableAmount || 0);
  const taxableAmount =
    persistedTaxable > 0
      ? round2(persistedTaxable)
      : multiCalc.taxableAmount > 0
      ? multiCalc.taxableAmount
      : round2(Math.max(0, grandTotal - totalTax));

  const displayGstRate =
    gstMode === 'EXEMPT'
      ? 0
      : invoice.gstRate !== undefined && invoice.gstRate !== null
      ? round2(Number(invoice.gstRate))
      : multiCalc.effectiveGstRate;

  const halfGstRate = round2(displayGstRate / 2).toFixed(2);
  const otherHalfGstRate = round2(displayGstRate - round2(displayGstRate / 2)).toFixed(2);

  // CGST / SGST / IGST display amounts
  const displayCgst = isInterState
    ? 0
    : persistedCgst > 0 || totalTax === 0
    ? persistedCgst
    : round2(totalTax / 2);
  const displaySgst = isInterState
    ? 0
    : persistedSgst > 0 || totalTax === 0
    ? persistedSgst
    : round2(totalTax - displayCgst);
  const displayIgst = isInterState ? (persistedIgst > 0 ? persistedIgst : totalTax) : 0;

  // MRP & Customer Discount (strictly inclusive-to-inclusive so MRP - Discount === Inclusive Total!)
  const totalMrp =
    multiCalc.totalMrp > 0 ? multiCalc.totalMrp : round2(Math.max(grandTotal, taxableAmount));
  const totalCustomerDiscount =
    items.length > 0
      ? multiCalc.totalCustomerDiscount
      : round2(Math.max(0, totalMrp - grandTotal));

  // Round off calculation
  const rawSum = round2(taxableAmount + (isInterState ? displayIgst : displayCgst + displaySgst));
  const roundOff =
    invoice.roundOffAmount !== undefined &&
    invoice.roundOffAmount !== null &&
    Number(invoice.roundOffAmount) !== 0
      ? round2(Number(invoice.roundOffAmount))
      : round2(grandTotal - rawSum);

  // Slabs for multi-rate GST breakup table
  const slabs =
    multiCalc.slabs.length > 1
      ? multiCalc.slabs
      : [
          {
            gstRate: displayGstRate,
            taxableAmount,
            cgstRate: Number(halfGstRate),
            sgstRate: Number(otherHalfGstRate),
            igstRate: displayGstRate,
            cgstAmount: displayCgst,
            sgstAmount: displaySgst,
            igstAmount: displayIgst,
            totalTax,
          },
        ];

  // Formatted date
  const invoiceDateStr = invoice.issuedAt
    ? new Date(invoice.issuedAt)
        .toLocaleDateString('en-GB', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
        .replace(/\//g, '-')
    : new Date()
        .toLocaleDateString('en-GB', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
        .replace(/\//g, '-');

  // Customer full address
  const fullAddress = [
    customer.address || customer.deliveryAddress,
    customer.city,
    customer.state,
    customer.pincode,
  ]
    .filter(Boolean)
    .join(', ');

  const handlePrint = () => {
    window.print();
  };

  const minRows = 8;
  const emptyRowsCount = Math.max(0, minRows - items.length);

  return (
    <div className="w-full">
      {/* Non-printing Action Toolbar */}
      {showToolbar && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-slate-100 p-3 rounded-2xl border border-slate-200 mb-4 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold text-slate-800 bg-white border border-slate-300 px-2.5 py-1 rounded-lg">
              {invoice.invoiceNumber || 'TAX INVOICE'}
            </span>
            <span
              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border uppercase ${
                gstMode === 'INCLUSIVE'
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                  : gstMode === 'EXEMPT'
                  ? 'bg-amber-50 text-amber-900 border-amber-300'
                  : 'bg-blue-50 text-blue-900 border-blue-300'
              }`}
            >
              {formatGstModeLabel(gstMode)} • {displayGstRate.toFixed(2)}%
            </span>
            <span className="text-xs text-slate-500 font-medium hidden sm:inline">
              Official B2C Pharmaceutical GST Tax Bill
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handlePrint}
              className="bg-emerald-800 hover:bg-emerald-900 text-white font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print Official Tax Invoice</span>
            </Button>

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200 transition cursor-pointer"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* PRINT STYLES */}
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #melayurveda-tax-invoice-printable,
          #melayurveda-tax-invoice-printable * {
            visibility: visible;
          }
          #melayurveda-tax-invoice-printable {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            margin: 0;
            padding: 0;
            background: white !important;
            color: black !important;
          }
          .no-print {
            display: none !important;
          }
          @page {
            size: A4 portrait;
            margin: 8mm;
          }
        }
      `}</style>

      {/* DOCUMENT WRAPPER */}
      <div
        id="melayurveda-tax-invoice-printable"
        className="bg-white text-black font-sans mx-auto shadow-md print:shadow-none border border-black p-4 text-[11px] leading-tight max-w-[820px]"
      >
        {/* Top Centered Header & Recipient Tag */}
        <div className="relative flex items-center justify-center mb-2 pb-1">
          <h1 className="text-xl font-black uppercase tracking-wider text-black">
            TAX INVOICE
          </h1>
          <div className="absolute right-0 top-0 border border-black px-2 py-0.5 rounded text-[10px] font-semibold text-black bg-white">
            Original for Recipient
          </div>
        </div>

        {/* Company Header Box */}
        <div className="border border-black p-2.5 flex items-center gap-4 mb-0">
          <div className="w-28 shrink-0 flex flex-col items-center justify-center">
            <Image
              src="/images/melayurveda-logo.png"
              alt="Mel Ayurveda Logo"
              width={100}
              height={55}
              className="object-contain"
              priority
            />
            <span className="text-[7.5px] text-emerald-800 font-bold italic mt-0.5 text-center leading-none">
              Nature Se Nirog, Ayurveda Se Swasth
            </span>
          </div>

          <div className="flex-1 text-center pr-4">
            <h2 className="text-sm font-black tracking-wide uppercase text-black">
              MELAYURVEDA (INDIA) PRIVATE LIMITED
            </h2>
            <p className="text-[10px] text-black font-medium mt-0.5 leading-snug">
              Shop 441, Maruti Plaza, Krishna Nagar, Opp. Vijay Park BRTS Stand, Krishna Nagar, Ahmedabad, Gujarat, 382345
            </p>
            <p className="text-[10px] text-black font-medium mt-0.5">
              9974918282 , melayurvedaofficial@gmail.com
            </p>
            <p className="text-[10.5px] font-black text-black mt-0.5">
              GSTIN : 24AAUCM4880D1Z6
            </p>
          </div>
        </div>

        {/* 3-Column Buyer, Consignee & Invoice Details Grid */}
        <div className="border-x border-b border-black grid grid-cols-3 divide-x divide-black text-[10px]">
          <div>
            <div className="bg-[#cfe2f3] border-b border-black py-1 px-2 text-center font-bold text-black text-[11px]">
              Buyer Details
            </div>
            <div className="p-2 space-y-1 min-h-[95px]">
              <div className="font-black text-[12px] text-black">
                {customer.fullName || 'Customer Name'}
              </div>
              <p className="text-black leading-snug">
                {fullAddress || 'Address Not Provided'}
              </p>
              <div className="font-bold text-black pt-1">
                {customer.phoneNumber || '—'}
              </div>
            </div>
          </div>

          <div>
            <div className="bg-[#cfe2f3] border-b border-black py-1 px-2 text-center font-bold text-black text-[11px]">
              Consignee Details
            </div>
            <div className="p-2 space-y-1 min-h-[95px]">
              <div className="font-black text-[12px] text-black">
                {customer.fullName || 'Customer Name'}
              </div>
              <p className="text-black leading-snug">
                {fullAddress || 'Address Not Provided'}
              </p>
              <div className="font-bold text-black pt-1">
                {customer.phoneNumber || '—'}
              </div>
            </div>
          </div>

          <div>
            <div className="bg-[#cfe2f3] border-b border-black py-1 px-2 text-center font-bold text-black text-[11px]">
              Invoice Details
            </div>
            <div className="p-2 space-y-1 text-black min-h-[95px]">
              <div>
                <span className="font-medium">Invoice No. : </span>
                <span className="font-black">{invoice.invoiceNumber || 'MEL-INV'}</span>
              </div>
              <div>
                <span className="font-medium">Date : </span>
                <span className="font-bold">{invoiceDateStr}</span>
              </div>
              <div>
                <span className="font-medium">Order Ref : </span>
                <span className="font-bold">{order.orderNumber || '—'}</span>
              </div>
              <div>
                <span className="font-medium">Pricing Basis : </span>
                <span className="font-bold">
                  {gstMode === 'INCLUSIVE'
                    ? 'GST Inclusive'
                    : gstMode === 'EXEMPT'
                    ? 'GST Exempt (0%)'
                    : 'GST Exclusive'}
                </span>
              </div>
              {order.paymentMode && (
                <div>
                  <span className="font-medium">Payment / Dispatch : </span>
                  <span className="font-bold">{getPaymentModeShortLabel(order.paymentMode)}</span>
                </div>
              )}
              {order.paymentMode === 'ADVANCE_PAYMENT' && Number(order.advancePayment || 0) > 0 && (
                <div>
                  <span className="font-medium">Advance Paid (Info) : </span>
                  <span className="font-black font-mono">
                    ₹{Number(order.advancePayment).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Product Line Items Table (9-Column GST-Inclusive Reconciled Layout) */}
        <div className="border-x border-b border-black">
          <table className="w-full border-collapse text-[9.5px]">
            <thead>
              <tr className="bg-[#cfe2f3] border-b border-black text-black font-black text-center divide-x divide-black">
                <th className="py-1 px-1 w-[5%] font-black">Sr.</th>
                <th className="py-1 px-1 w-[10%] font-black">HSN</th>
                <th className="py-1 px-1.5 w-[28%] font-black text-left">PARTICULARS</th>
                <th className="py-1 px-1 w-[6%] font-black">QTY</th>
                <th className="py-1 px-1 w-[9%] font-black">MRP</th>
                <th className="py-1 px-1 w-[9%] font-black">DISC.</th>
                <th className="py-1 px-1 w-[11%] font-black">TAXABLE</th>
                <th className="py-1 px-1 w-[10%] font-black">GST (%)</th>
                <th className="py-1 px-1.5 w-[12%] font-black text-right">TOTAL (Incl.)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-transparent">
              {items.map((item: any, idx: number) => {
                const line = multiCalc.items[idx];
                const hsn = item.product?.hsnCode || item.product?.hsn || '30049011';
                return (
                  <tr key={idx} className="divide-x divide-black text-black">
                    <td className="py-1 px-1 text-center font-medium">{idx + 1}</td>
                    <td className="py-1 px-1 text-center font-mono">{hsn}</td>
                    <td className="py-1 px-1.5 text-left font-medium">
                      <div className="font-bold text-black">
                        {item.product?.name || 'Ayurvedic Medicine'}
                      </div>
                      {item.product?.sku && (
                        <div className="text-[8.5px] text-slate-600 font-mono">
                          {item.product.sku}
                        </div>
                      )}
                    </td>
                    <td className="py-1 px-1 text-center font-bold">{line?.quantity ?? item.quantity}</td>
                    <td className="py-1 px-1 text-center font-mono">
                      {(line?.catalogRate ?? Number(item.unitPrice || 0)).toFixed(2)}
                    </td>
                    <td className="py-1 px-1 text-center font-mono">
                      {(line?.discountAmount ?? 0).toFixed(2)}
                    </td>
                    <td className="py-1 px-1 text-center font-mono">
                      {(line?.taxableAmount ?? Number(item.totalPrice || 0)).toFixed(2)}
                    </td>
                    <td className="py-1 px-1 text-center font-mono">
                      <div>{(line?.gstRate ?? displayGstRate).toFixed(2)}%</div>
                      <div className="text-[8.5px] text-slate-700">
                        (₹{(line?.lineTaxAmount ?? 0).toFixed(2)})
                      </div>
                    </td>
                    <td className="py-1 px-1.5 text-right font-black font-mono">
                      {(line?.lineTotalInclGst ?? Number(item.totalPrice || 0)).toFixed(2)}
                    </td>
                  </tr>
                );
              })}

              {Array.from({ length: emptyRowsCount }).map((_, idx) => (
                <tr key={`empty-${idx}`} className="divide-x divide-black h-6">
                  <td className="py-1 px-1 text-center">&nbsp;</td>
                  <td className="py-1 px-1 text-center">&nbsp;</td>
                  <td className="py-1 px-1.5 text-left">&nbsp;</td>
                  <td className="py-1 px-1 text-center">&nbsp;</td>
                  <td className="py-1 px-1 text-center">&nbsp;</td>
                  <td className="py-1 px-1 text-center">&nbsp;</td>
                  <td className="py-1 px-1 text-center">&nbsp;</td>
                  <td className="py-1 px-1 text-center">&nbsp;</td>
                  <td className="py-1 px-1.5 text-right">&nbsp;</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Multi-Compartment Summary & Slab-Wise GST Breakdown Grid */}
        <div className="border-x border-b border-black grid grid-cols-12 divide-x divide-black text-[10px]">
          {/* Col 1 (Items count box) */}
          <div className="col-span-2 bg-[#cfe2f3] p-2 flex flex-col items-center justify-center text-center">
            <span className="font-bold text-[11px] text-black">Items :</span>
            <span className="font-black text-lg text-black mt-0.5">{items.length}</span>
          </div>

          {/* Col 2 (Slab-Wise GST Breakup Table) */}
          <div className="col-span-5 p-0 flex flex-col justify-between">
            <table className="w-full text-center border-collapse">
              <thead>
                <tr className="border-b border-black text-black font-bold divide-x divide-black text-[9.5px]">
                  <th className="py-1 px-1 font-bold">GST Slab</th>
                  {isInterState ? (
                    <th className="py-1 px-1 font-bold">IGST</th>
                  ) : (
                    <>
                      <th className="py-1 px-1 font-bold">CGST</th>
                      <th className="py-1 px-1 font-bold">SGST</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {slabs.map((slab, sIdx) => (
                  <tr key={sIdx} className="text-black divide-x divide-black text-[9px]">
                    <td className="py-1 px-1">
                      <div className="font-bold">{slab.gstRate.toFixed(2)}%</div>
                      <div className="text-[8.5px] text-slate-600">
                        Taxable ₹{slab.taxableAmount.toFixed(2)}
                      </div>
                    </td>
                    {isInterState ? (
                      <td className="py-1 px-1">
                        <div className="font-semibold">{slab.igstRate.toFixed(2)}%</div>
                        <div className="font-black">₹{slab.igstAmount.toFixed(2)}</div>
                      </td>
                    ) : (
                      <>
                        <td className="py-1 px-1">
                          <div className="font-semibold">{slab.cgstRate.toFixed(2)}%</div>
                          <div className="font-black">₹{slab.cgstAmount.toFixed(2)}</div>
                        </td>
                        <td className="py-1 px-1">
                          <div className="font-semibold">{slab.sgstRate.toFixed(2)}%</div>
                          <div className="font-black">₹{slab.sgstAmount.toFixed(2)}</div>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-black p-1 text-[8.5px] text-slate-600 italic text-center">
              {gstMode === 'INCLUSIVE'
                ? 'Product prices are inclusive of statutory GST shown above'
                : gstMode === 'EXEMPT'
                ? 'Zero-rated / GST Exempt Supply'
                : isInterState
                ? 'Statutory IGST calculated under IGST Act'
                : 'Statutory GST calculated under CGST/SGST Acts'}
            </div>
          </div>

          {/* Col 3 (Financial Calculation Box) */}
          <div className="col-span-3 p-1.5 text-black space-y-1 divide-y divide-slate-200">
            <div className="flex justify-between items-center text-[10px]">
              <span className="font-medium">Total MRP</span>
              <span className="font-mono">
                ₹{totalMrp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex justify-between items-center text-[10px] pt-1">
              <span className="font-medium">Less Discount</span>
              <span className="font-mono">
                -₹{totalCustomerDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex justify-between items-center text-[10px] pt-1">
              <span className="font-bold">Taxable Value</span>
              <span className="font-mono font-bold">
                ₹{taxableAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            {isInterState ? (
              <div className="flex justify-between items-center text-[10px] pt-1">
                <span className="font-medium">IGST ({displayGstRate.toFixed(2)}%)</span>
                <span className="font-mono">₹{displayIgst.toFixed(2)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between items-center text-[10px] pt-1">
                  <span className="font-medium">CGST ({halfGstRate}%)</span>
                  <span className="font-mono">₹{displayCgst.toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center text-[10px] pt-1">
                  <span className="font-medium">SGST ({otherHalfGstRate}%)</span>
                  <span className="font-mono">₹{displaySgst.toFixed(2)}</span>
                </div>
              </>
            )}

            <div className="flex justify-between items-center text-[10px] pt-1">
              <span className="font-medium">Round Off Value:</span>
              <span className="font-mono">
                ₹{roundOff >= 0 ? roundOff.toFixed(2) : `-${Math.abs(roundOff).toFixed(2)}`}
              </span>
            </div>

            <div className="flex justify-between items-center text-[11px] font-black pt-1 border-t border-black">
              <span className="font-black">Net Payable</span>
              <span className="font-mono font-black">
                ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            {order.paymentMode === 'ADVANCE_PAYMENT' && Number(order.advancePayment || 0) > 0 && (
              <div className="flex justify-between items-center text-[9.5px] pt-1 text-slate-800 bg-slate-100 px-1 rounded">
                <span className="font-bold">Advance Paid (Info Only)</span>
                <span className="font-mono font-black">
                  ₹{Number(order.advancePayment).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            )}
          </div>

          {/* Col 4 (Net Amount R/o Box) */}
          <div className="col-span-2 p-2 flex flex-col justify-end text-right">
            <span className="font-bold text-[10px] text-black block">Net Amount R/o</span>
            <span className="font-black text-sm text-black font-mono block mt-0.5">
              ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        {/* Total in Words Row */}
        <div className="border-x border-b border-black bg-[#cfe2f3] p-1.5 font-bold text-black text-[11px]">
          <span>Total - : </span>
          <span className="font-black">{numberToWordsIndian(grandTotal)}</span>
        </div>

        {/* Footer: Legal Notice & Signature */}
        <div className="border-x border-b border-black grid grid-cols-2 divide-x divide-black text-[10px]">
          <div className="p-2.5 text-black space-y-1">
            <p>1. This is an electronically generated document.</p>
            <p>2. All disputes are subject to Ahmedabad jurisdiction.</p>
          </div>

          <div className="p-2.5 flex flex-col items-center justify-between min-h-[96px] text-center">
            <div className="font-black text-black text-[10.5px] uppercase tracking-wide">
              For, MELAYURVEDA (INDIA) PRIVATE LIMITED
            </div>
            <div className="my-1 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/authorized-signature.png"
                alt="Authorised Signatory - Jigarsinh"
                className="h-12 w-auto max-w-[175px] object-contain select-none"
              />
            </div>
            <div className="font-bold text-black text-[10px] tracking-wide border-t border-black/40 pt-0.5 px-6">
              Authorised Signatory
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
