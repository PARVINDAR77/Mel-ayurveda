'use client';

import React from 'react';
import Image from 'next/image';
import { Printer, X } from 'lucide-react';
import { Button } from '../ui/button';
import { formatGstModeLabel, round2 } from '../../lib/gst-calculator';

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

  // Persisted GST Mode & Financial Figures (with backward-compatible fallback for historical bills)
  const gstMode: 'EXCLUSIVE' | 'INCLUSIVE' | 'EXEMPT' =
    invoice.gstMode || order.gstMode || 'EXCLUSIVE';
  const grandTotal = round2(Number(invoice.grandTotal ?? order.totalAmount ?? 0));
  const totalTax = round2(Number(invoice.totalTax ?? order.taxAmount ?? 0));
  const persistedTaxable = Number(invoice.taxableAmount || 0);
  const taxableAmount =
    persistedTaxable > 0
      ? round2(persistedTaxable)
      : grandTotal >= totalTax
      ? round2(grandTotal - totalTax - Number(invoice.roundOffAmount || 0))
      : round2(Number(order.subtotal || grandTotal));

  const cgstAmount = round2(Number(invoice.cgstAmount || 0));
  const sgstAmount = round2(Number(invoice.sgstAmount || 0));
  const igstAmount = round2(Number(invoice.igstAmount || 0));

  // Determine State & GST Type
  const customerState = customer.state || 'Gujarat';
  const isGujarat = customerState.toLowerCase().includes('gujarat');
  const isInterState = igstAmount > 0 || (!isGujarat && totalTax > 0 && cgstAmount === 0);

  // Exact GST Rate (%) — uses Super Admin configured rate if present, otherwise derived from taxable & tax
  const displayGstRate =
    gstMode === 'EXEMPT'
      ? 0
      : invoice.gstRate !== undefined && invoice.gstRate !== null
      ? round2(Number(invoice.gstRate))
      : order.appliedGstRate !== undefined && order.appliedGstRate !== null
      ? round2(Number(order.appliedGstRate))
      : taxableAmount > 0
      ? round2((totalTax / taxableAmount) * 100)
      : 12;

  const halfGstRate = round2(displayGstRate / 2).toFixed(2);
  const otherHalfGstRate = round2(displayGstRate - round2(displayGstRate / 2)).toFixed(2);

  // Reconciled per-line-item calculations so line AMOUNT sum === taxableAmount to the exact paisa
  const computedLines = items.map((item: any) => {
    const qty = Math.max(1, Number(item.quantity || 1));
    const unitPrice = Math.max(0, Number(item.unitPrice || 0));
    const agreedLineTotal = round2(
      item.totalPrice !== undefined && item.totalPrice !== null
        ? Number(item.totalPrice)
        : unitPrice * qty,
    );
    const catalogMrp = round2(
      Math.max(
        unitPrice,
        Number(item.product?.mrpPrice || item.product?.mrp || item.product?.sellingPrice || unitPrice || 1499),
      ),
    );
    const grossLine = round2(catalogMrp * qty);

    const lineTaxable =
      gstMode === 'INCLUSIVE' && displayGstRate > 0
        ? round2((agreedLineTotal * 100) / (100 + displayGstRate))
        : agreedLineTotal;

    const lineDiscount = round2(Math.max(0, grossLine - lineTaxable));

    return {
      item,
      qty,
      rate: catalogMrp,
      grossLine,
      lineTaxable,
      lineDiscount,
    };
  });

  // Reconcile any 1-paisa rounding difference on the final line item against invoice.taxableAmount
  if (computedLines.length > 0 && taxableAmount > 0) {
    const sumLineTaxable = round2(
      computedLines.reduce((acc: number, l: any) => acc + l.lineTaxable, 0),
    );
    const diff = round2(taxableAmount - sumLineTaxable);
    if (Math.abs(diff) > 0 && Math.abs(diff) <= 2) {
      const last = computedLines[computedLines.length - 1];
      last.lineTaxable = round2(Math.max(0, last.lineTaxable + diff));
      if (last.grossLine < last.lineTaxable) {
        last.grossLine = last.lineTaxable;
        last.rate = round2(last.grossLine / last.qty);
      }
      last.lineDiscount = round2(Math.max(0, last.grossLine - last.lineTaxable));
    }
  }

  const calculatedGross =
    computedLines.length > 0
      ? round2(computedLines.reduce((acc: number, l: any) => acc + l.grossLine, 0))
      : round2(Math.max(taxableAmount, grandTotal));

  const calculatedDiscount = round2(Math.max(0, calculatedGross - taxableAmount));

  // CGST / SGST / IGST display amounts
  const displayCgst = isInterState
    ? 0
    : cgstAmount > 0 || totalTax === 0
    ? cgstAmount
    : round2(totalTax / 2);
  const displaySgst = isInterState
    ? 0
    : sgstAmount > 0 || totalTax === 0
    ? sgstAmount
    : round2(totalTax - displayCgst);
  const displayIgst = isInterState ? (igstAmount > 0 ? igstAmount : totalTax) : 0;

  // Round off calculation
  const rawSum = round2(taxableAmount + (isInterState ? displayIgst : displayCgst + displaySgst));
  const roundOff =
    invoice.roundOffAmount !== undefined && invoice.roundOffAmount !== null && Number(invoice.roundOffAmount) !== 0
      ? round2(Number(invoice.roundOffAmount))
      : round2(grandTotal - rawSum);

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

  // Minimum row count to ensure authentic accounting table layout with blank vertical lines
  const minRows = 8;
  const emptyRowsCount = Math.max(0, minRows - computedLines.length);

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
        className="bg-white text-black font-sans mx-auto shadow-md print:shadow-none border border-black p-4 text-[11px] leading-tight max-w-[800px]"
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
          {/* Logo on Left */}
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

          {/* Company Details Center/Right */}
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
          {/* 1. Buyer Details */}
          <div>
            <div className="bg-[#cfe2f3] border-b border-black py-1 px-2 text-center font-bold text-black text-[11px]">
              Buyer Details
            </div>
            <div className="p-2 space-y-1 min-h-[95px]">
              <div className="font-black text-[12px] text-black">
                {customer.fullName || 'Customer Name'}
              </div>
              <p className="text-black leading-snug">
                {fullAddress || 'Ahmedabad, Gujarat - 380058'}
              </p>
              <div className="font-bold text-black pt-1">
                {customer.phoneNumber || '9999999999'}
              </div>
            </div>
          </div>

          {/* 2. Consignee Details */}
          <div>
            <div className="bg-[#cfe2f3] border-b border-black py-1 px-2 text-center font-bold text-black text-[11px]">
              Consignee Details
            </div>
            <div className="p-2 space-y-1 min-h-[95px]">
              <div className="font-black text-[12px] text-black">
                {customer.fullName || 'Customer Name'}
              </div>
              <p className="text-black leading-snug">
                {fullAddress || 'Ahmedabad, Gujarat - 380058'}
              </p>
              <div className="font-bold text-black pt-1">
                {customer.phoneNumber || '9999999999'}
              </div>
            </div>
          </div>

          {/* 3. Invoice Details */}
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
                <span className="font-medium">GST Basis : </span>
                <span className="font-bold">
                  {gstMode === 'INCLUSIVE'
                    ? `GST Included (${displayGstRate.toFixed(2)}%)`
                    : gstMode === 'EXEMPT'
                    ? 'GST Exempt (0%)'
                    : `GST Extra (+${displayGstRate.toFixed(2)}%)`}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Product Line Items Table */}
        <div className="border-x border-b border-black">
          <table className="w-full border-collapse text-[10px]">
            <thead>
              <tr className="bg-[#cfe2f3] border-b border-black text-black font-black text-center divide-x divide-black text-[10px]">
                <th className="py-1 px-1.5 w-[6%] font-black">Sr.no</th>
                <th className="py-1 px-1.5 w-[12%] font-black">HSN</th>
                <th className="py-1 px-2 w-[34%] font-black text-left">PARTICULARS</th>
                <th className="py-1 px-1.5 w-[7%] font-black">QTY</th>
                <th className="py-1 px-1.5 w-[10%] font-black">RATE</th>
                <th className="py-1 px-1.5 w-[10%] font-black">DISCOUNT</th>
                <th className="py-1 px-1.5 w-[9%] font-black">GST (%)</th>
                <th className="py-1 px-2 w-[12%] font-black text-right">AMOUNT</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-transparent">
              {computedLines.map((line: any, idx: number) => (
                <tr key={idx} className="divide-x divide-black text-black">
                  <td className="py-1 px-1.5 text-center font-medium">{idx + 1}</td>
                  <td className="py-1 px-1.5 text-center font-mono">
                    {line.item.product?.hsn || '30049011'}
                  </td>
                  <td className="py-1 px-2 text-left font-medium">
                    <div className="font-bold text-black">
                      {line.item.product?.name || 'Ayurvedic Medicine'}
                    </div>
                    {line.item.product?.sku && (
                      <div className="text-[9px] text-slate-600 font-mono">
                        {line.item.product.sku}
                      </div>
                    )}
                  </td>
                  <td className="py-1 px-1.5 text-center font-bold">{line.qty}</td>
                  <td className="py-1 px-1.5 text-center font-mono">{line.rate.toFixed(2)}</td>
                  <td className="py-1 px-1.5 text-center font-mono">
                    {line.lineDiscount > 0 ? line.lineDiscount.toFixed(2) : '0.00'}
                  </td>
                  <td className="py-1 px-1.5 text-center font-mono">
                    {displayGstRate.toFixed(2)}
                  </td>
                  <td className="py-1 px-2 text-right font-black font-mono">
                    {line.lineTaxable.toFixed(2)}
                  </td>
                </tr>
              ))}

              {/* Blank rows to give authentic tall invoice height with continuous vertical grid lines */}
              {Array.from({ length: emptyRowsCount }).map((_, idx) => (
                <tr key={`empty-${idx}`} className="divide-x divide-black h-6">
                  <td className="py-1 px-1.5 text-center">&nbsp;</td>
                  <td className="py-1 px-1.5 text-center">&nbsp;</td>
                  <td className="py-1 px-2 text-left">&nbsp;</td>
                  <td className="py-1 px-1.5 text-center">&nbsp;</td>
                  <td className="py-1 px-1.5 text-center">&nbsp;</td>
                  <td className="py-1 px-1.5 text-center">&nbsp;</td>
                  <td className="py-1 px-1.5 text-center">&nbsp;</td>
                  <td className="py-1 px-2 text-right">&nbsp;</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Multi-Compartment Summary & Tax Breakdown Grid */}
        <div className="border-x border-b border-black grid grid-cols-12 divide-x divide-black text-[10px]">
          {/* Col 1 (Items count box): 15% */}
          <div className="col-span-2 bg-[#cfe2f3] p-2 flex flex-col items-center justify-center text-center">
            <span className="font-bold text-[11px] text-black">Items :</span>
            <span className="font-black text-lg text-black mt-0.5">{computedLines.length}</span>
          </div>

          {/* Col 2 (GST Breakup Table): 42% */}
          <div className="col-span-5 p-0 flex flex-col justify-between">
            <table className="w-full text-center border-collapse">
              <thead>
                <tr className="border-b border-black text-black font-bold divide-x divide-black">
                  {isInterState ? (
                    <th className="py-1 px-2 font-bold">IGST</th>
                  ) : (
                    <>
                      <th className="py-1 px-2 font-bold w-1/3">GST</th>
                      <th className="py-1 px-2 font-bold w-1/3">CGST</th>
                      <th className="py-1 px-2 font-bold w-1/3">SGST</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                <tr className="text-black divide-x divide-black text-[9.5px]">
                  {isInterState ? (
                    <td className="py-1.5 px-2">
                      <div className="font-semibold">{displayGstRate.toFixed(2)}(%)</div>
                      <div className="font-black mt-0.5">{displayIgst.toFixed(2)}</div>
                    </td>
                  ) : (
                    <>
                      <td className="py-1.5 px-1">
                        <div className="font-semibold">{displayGstRate.toFixed(2)}(%)</div>
                        <div className="font-black mt-0.5">{totalTax.toFixed(2)}</div>
                      </td>
                      <td className="py-1.5 px-1">
                        <div className="font-semibold">{halfGstRate}(%)</div>
                        <div className="font-black mt-0.5">{displayCgst.toFixed(2)}</div>
                      </td>
                      <td className="py-1.5 px-1">
                        <div className="font-semibold">{otherHalfGstRate}(%)</div>
                        <div className="font-black mt-0.5">{displaySgst.toFixed(2)}</div>
                      </td>
                    </>
                  )}
                </tr>
              </tbody>
            </table>
            <div className="border-t border-black p-1 text-[9px] text-slate-600 italic text-center">
              {gstMode === 'EXEMPT'
                ? 'Zero-rated / GST Exempt Supply'
                : isInterState
                ? 'Statutory IGST calculated under IGST Act'
                : 'Statutory GST calculated under CGST/SGST Acts'}
            </div>
          </div>

          {/* Col 3 (Financial Calculation Box): 30% */}
          <div className="col-span-3 p-1.5 text-black space-y-1 divide-y divide-slate-200">
            <div className="flex justify-between items-center text-[10px]">
              <span className="font-medium">Amount</span>
              <span className="font-mono">
                ₹{calculatedGross.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex justify-between items-center text-[10px] pt-1">
              <span className="font-medium">(Discount)</span>
              <span className="font-mono">
                ₹{calculatedDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex justify-between items-center text-[10px] pt-1">
              <span className="font-bold">Taxable</span>
              <span className="font-mono font-bold">
                ₹{taxableAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            {isInterState ? (
              <div className="flex justify-between items-center text-[10px] pt-1">
                <span className="font-medium">Add IGST ({displayGstRate.toFixed(2)}%)</span>
                <span className="font-mono">₹{displayIgst.toFixed(2)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between items-center text-[10px] pt-1">
                  <span className="font-medium">Add CGST ({halfGstRate}%)</span>
                  <span className="font-mono">₹{displayCgst.toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center text-[10px] pt-1">
                  <span className="font-medium">Add SGST ({otherHalfGstRate}%)</span>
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
              <span className="font-black">Total</span>
              <span className="font-mono font-black">
                ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* Col 4 (Net Amount R/o Box): 13% */}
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
          {/* Left: Terms */}
          <div className="p-2.5 text-black space-y-1">
            <p>1. This is an electronically generated document.</p>
            <p>2. All disputes are subject to Ahmedabad jurisdiction.</p>
          </div>

          {/* Right: Signature */}
          <div className="p-2.5 flex flex-col items-center justify-between min-h-[85px] text-center">
            <div className="h-10 flex items-center justify-center">
              <svg width="120" height="40" viewBox="0 0 120 40" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-slate-900">
                <path
                  d="M10 28 C20 12, 25 5, 32 18 C38 30, 42 35, 48 20 C52 10, 60 8, 68 22 C74 32, 85 36, 95 15 C100 5, 108 12, 115 18 M20 22 L85 22"
                  stroke="#1e293b"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="font-black text-black text-[11px] uppercase tracking-wide">
              For, MELAYURVEDA (INDIA) PRIVATE LIMITED
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
