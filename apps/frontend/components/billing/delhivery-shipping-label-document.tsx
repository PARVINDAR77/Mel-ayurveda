'use client';

import React, { useState } from 'react';
import { Printer, ExternalLink, X, Grid2X2, Square } from 'lucide-react';
import { Button } from '../ui/button';
import { Code128Barcode } from './code128-barcode';
import {
  computeLabelCollectibleAmount,
  computeLabelItemPricing,
  isCodPaymentMode,
  isNonDelhiveryPaymentMode,
  getNonDelhiveryCarrierTitle,
  getPaymentModeShortLabel,
} from '../../lib/payment-mode';

export interface DelhiveryLabelSellerConfig {
  sellerName: string;
  sellerAddress: string;
  sellerGstin: string;
  sellerBrandLogoUrl?: string;
  returnAddress: string;
  returnCity?: string;
  returnState?: string;
  returnPincode?: string;
}

export interface DelhiveryLabelRecord {
  orderId: string;
  orderNumber: string;
  invoiceNumber?: string | null;
  issuedAt?: string | Date;
  paymentMode?: string;
  isNonDelhivery?: boolean;
  collectibleAmount: number;
  orderTotal?: number;
  customer: {
    fullName: string;
    phoneNumber?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
  };
  shipment?: {
    id?: string;
    trackingAwb?: string;
    shippingMode?: string;
    sortCode?: string | null;
    destinationCenter?: string | null;
    labelPdfUrl?: string | null;
    courierPartner?: string;
  } | null;
  items: Array<{
    name: string;
    sku?: string;
    quantity: number;
    mrpPrice?: number;
    unitPrice?: number;
    totalPrice?: number;
  }>;
}

export interface DelhiveryShippingLabelDocumentProps {
  labels: DelhiveryLabelRecord[];
  sellerConfig?: DelhiveryLabelSellerConfig;
  officialPdfUrl?: string | null;
  initialLayout?: 'A4_4UP' | 'THERMAL_4R';
  onClose?: () => void;
  showToolbar?: boolean;
}

const DEFAULT_SELLER: DelhiveryLabelSellerConfig = {
  sellerName: 'MELAYURVEDA (INDIA) PRIVATE LIMITED',
  sellerAddress: 'Shop 441, Maruti Plaza, Krishna Nagar, Opp. Vijay Park BRTS Stand, Ahmedabad, Gujarat 382345',
  sellerGstin: '24AAUCM4880D1Z6',
  sellerBrandLogoUrl: '/images/melayurveda-logo.png',
  returnAddress: '441, Maruti Plaza, Near Vijay Park BRTS, Sardar Chowk Road, Krishnanagar, Ahmedabad, Gujarat 382345',
};

function formatLabelDate(dateVal?: string | Date): string {
  const d = dateVal ? new Date(dateVal) : new Date();
  if (isNaN(d.getTime())) return '';
  const datePart = d
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    .replace(/ /g, '-');
  const timePart = d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart} | ${timePart}`;
}

function getShortOrderCode(orderNumber?: string, invoiceNumber?: string | null): string {
  const raw = String(orderNumber || invoiceNumber || 'ORDER').trim();
  const match = raw.match(/(\d{4,6})$/);
  if (match) {
    return String(parseInt(match[1], 10));
  }
  return raw.slice(-10);
}

/**
 * Converts a single Invoice API object (with order, customer, items, shipment) into a DelhiveryLabelRecord
 */
export function invoiceToDelhiveryLabelRecord(invoice: any): DelhiveryLabelRecord {
  const order = invoice?.order || invoice || {};
  const customer = order.customer || {};
  const shipment = invoice?.shipment || order.shipment || null;
  const items = Array.isArray(order.items) ? order.items : [];
  const paymentMode = order.paymentMode || 'CASH_ON_DELIVERY';
  const isNonDelhivery = isNonDelhiveryPaymentMode(paymentMode);
  const grandTotal = Number(invoice?.grandTotal ?? order.totalAmount ?? 0);
  const labelCod = computeLabelCollectibleAmount(
    paymentMode,
    grandTotal,
    Number(order.advancePayment || 0),
  );

  return {
    orderId: order.id || invoice?.orderId || '',
    orderNumber: order.orderNumber || invoice?.invoiceNumber || 'MEL-ORD',
    invoiceNumber: invoice?.invoiceNumber || null,
    issuedAt: invoice?.issuedAt || order.createdAt || new Date().toISOString(),
    paymentMode,
    isNonDelhivery,
    collectibleAmount: labelCod.collectibleAmount,
    orderTotal: grandTotal,
    customer: {
      fullName: customer.fullName || 'Patient',
      phoneNumber: customer.phoneNumber || '',
      address: customer.address || '',
      city: customer.city || '',
      state: customer.state || 'Gujarat',
      pincode: customer.pincode || '',
    },
    shipment: shipment
      ? {
          id: shipment.id,
          trackingAwb: shipment.trackingAwb,
          shippingMode: shipment.shippingMode || 'Surface',
          sortCode: shipment.delhiverySortCode || shipment.sortCode || null,
          destinationCenter: shipment.delhiveryDestinationCenter || shipment.destinationCenter || null,
          labelPdfUrl: shipment.labelPdfUrl || null,
          courierPartner: shipment.courierPartner || 'Delhivery',
        }
      : null,
    items: items.map((it: any) => ({
      name: it.product?.name || 'Ayurvedic Formulation',
      sku: it.product?.sku || '',
      quantity: Number(it.quantity || 1),
      mrpPrice: Number(it.product?.mrpPrice || it.product?.mrp || it.unitPrice || 0),
      unitPrice: Number(it.unitPrice || 0),
      totalPrice: Number(it.totalPrice || 0),
    })),
  };
}

function SingleDelhiveryLabelCard({
  label,
  seller,
}: {
  label: DelhiveryLabelRecord;
  seller: DelhiveryLabelSellerConfig;
}) {
  const isNonDelhivery = Boolean(
    label.isNonDelhivery || isNonDelhiveryPaymentMode(label.paymentMode),
  );
  const carrierTitle = getNonDelhiveryCarrierTitle(label.paymentMode);
  const awb = label.shipment?.trackingAwb || `PENDING-${getShortOrderCode(label.orderNumber)}`;
  const isLiveAwb = Boolean(label.shipment?.trackingAwb);
  const pincode = (label.customer.pincode || '').replace(/\D/g, '').slice(0, 6);
  const sortCode = label.shipment?.sortCode || (label.customer.state || 'GUJ').slice(0, 3).toUpperCase();
  const shippingMode = label.shipment?.shippingMode || 'Surface';
  const rawCollectible = Math.max(0, Number(Number(label.collectibleAmount || 0).toFixed(2)));
  const isCod = isNonDelhivery
    ? false
    : label.paymentMode === 'ADVANCE_PAYMENT'
    ? rawCollectible > 0
    : isCodPaymentMode(label.paymentMode || 'CASH_ON_DELIVERY');
  const displayCollectible = isCod || isNonDelhivery ? rawCollectible : 0;
  const displayCollectibleText = Number.isInteger(displayCollectible)
    ? String(displayCollectible)
    : displayCollectible.toFixed(2);
  const labelTableTargetTotal =
    isCod || isNonDelhivery
      ? displayCollectible
      : label.orderTotal !== undefined && Number(label.orderTotal) > 0
      ? Number(label.orderTotal)
      : undefined;
  const itemPricing = computeLabelItemPricing(label.items || [], labelTableTargetTotal);
  const totalQty = (label.items || []).reduce(
    (sum, it) => sum + Math.max(1, Number(it.quantity || 1)),
    0,
  );
  const paymentHeader = isNonDelhivery
    ? getPaymentModeShortLabel(label.paymentMode)
    : `${isCod ? 'COD' : 'Pre-paid'} - ${shippingMode}`;
  const destCenter =
    label.shipment?.destinationCenter ||
    (label.customer.city
      ? `${label.customer.city}_D${label.customer.state ? ` (${label.customer.state})` : ''}`
      : label.customer.state || 'Destination Pending');
  const shortOrderRef = getShortOrderCode(label.orderNumber, label.invoiceNumber);
  const addressStr = [
    label.customer.address,
    label.customer.city,
    label.customer.state,
    pincode,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="bg-white text-black border border-black flex flex-col justify-between text-[9.5px] leading-snug font-sans h-full min-h-[465px]">
      <div>
        {/* 1. Brand Logo + Carrier Header (Delhivery OR India Post / Nandan Courier / Face to Face) */}
        <div className="flex items-center justify-between px-2.5 py-2 border-b border-slate-300">
          <div className="flex items-center gap-1.5">
            <img
              src={seller.sellerBrandLogoUrl || '/images/melayurveda-logo.png'}
              alt="Brand Logo"
              className="h-7 w-auto object-contain max-w-[95px]"
            />
          </div>
          {isNonDelhivery && carrierTitle ? (
            <div className="text-right select-none">
              <div className="font-black text-[15px] tracking-tight leading-none text-black uppercase border-2 border-black px-2 py-0.5">
                {carrierTitle}
              </div>
              <div className="text-[7.5px] font-bold uppercase tracking-wider text-slate-700 mt-0.5">
                Direct Dispatch Label
              </div>
            </div>
          ) : (
            <div className="flex items-center select-none">
              <span className="font-black text-[20px] tracking-tighter leading-none text-black">
                DELHIVE
              </span>
              <span className="relative font-black text-[20px] tracking-tighter leading-none text-black">
                R
                <span className="inline-block w-1.5 h-1.5 bg-red-600 align-top ml-0.5 -mt-0.5" />
              </span>
              <span className="font-black text-[20px] tracking-tighter leading-none text-black">
                Y
              </span>
            </div>
          )}
        </div>

        {/* 2. Primary Barcode Block (Live AWB for Delhivery; Order Ref Barcode for Non-Delhivery modes) */}
        <div className="px-2.5 pt-1.5 pb-1 border-b border-black">
          {isLiveAwb ? (
            <>
              <div className="text-[9.5px] font-semibold text-black mb-1">AWB# {awb}</div>
              <div className="px-4 py-0.5">
                <Code128Barcode value={awb} height={46} className="w-full h-[46px]" />
              </div>
              <div className="flex items-center justify-between text-[9px] mt-0.5">
                <span className="font-mono font-semibold">{pincode || 'PIN N/A'}</span>
                <span className="font-mono font-black">AWB# {awb}</span>
                <span className="font-mono font-bold">{sortCode}</span>
              </div>
            </>
          ) : isNonDelhivery ? (
            <>
              <div className="flex items-center justify-between text-[9px] font-bold text-black mb-1">
                <span>ORDER# {label.orderNumber}</span>
                <span className="uppercase">{carrierTitle} • NO DELHIVERY AWB</span>
              </div>
              <div className="px-4 py-0.5">
                <Code128Barcode value={label.orderNumber || shortOrderRef} height={44} className="w-full h-[44px]" />
              </div>
              <div className="flex items-center justify-between text-[9px] mt-0.5">
                <span className="font-mono font-semibold">{pincode || 'PIN N/A'}</span>
                <span className="font-mono font-black">
                  {label.invoiceNumber ? `BILL# ${label.invoiceNumber}` : `REF# ${shortOrderRef}`}
                </span>
                <span className="font-mono font-bold">{sortCode}</span>
              </div>
            </>
          ) : (
            <div className="my-1.5 rounded-lg border-2 border-dashed border-amber-500 bg-amber-50 px-3 py-3 text-center">
              <div className="text-[10px] font-black uppercase tracking-wider text-amber-900">
                Awaiting Dispatch AWB — Barcode Locked
              </div>
              <p className="text-[8.5px] text-amber-800 mt-0.5">
                Assign AWB in Courier Dispatch or link via Delhivery Webhook so the printed barcode matches 100%.
              </p>
            </div>
          )}
        </div>

        {/* 3. Consignee (Left) + COD/Prepaid/Carrier Value & Date (Right) */}
        <div className="grid grid-cols-12 border-b border-black">
          <div className="col-span-8 p-2 border-r border-black space-y-1">
            <div className="text-[10.5px] font-black text-black">
              Ship to - {label.customer.fullName}
            </div>
            <p className="text-[9px] text-black leading-tight break-words">{addressStr}</p>
            {label.customer.phoneNumber && (
              <div className="text-[9.5px] font-bold font-mono text-black">
                Ph: {label.customer.phoneNumber}
              </div>
            )}
            <div className="text-[11px] font-black text-black pt-0.5 leading-tight">
              {destCenter}
            </div>
            <div className="text-[10px] font-black text-black">PIN - {pincode || 'MISSING'}</div>
          </div>

          <div className="col-span-4 flex flex-col justify-between divide-y divide-slate-300">
            <div className="p-2">
              <div className="text-[9.5px] font-bold text-black">{paymentHeader}</div>
              <div className="text-[12px] font-black text-black mt-0.5">
                {isCod || isNonDelhivery ? `INR ${displayCollectibleText}` : 'INR 0 (PREPAID)'}
              </div>
            </div>
            <div className="p-2">
              <div className="text-[8.5px] font-bold text-black">Date</div>
              <div className="text-[8.5px] text-black mt-0.5">
                {formatLabelDate(label.issuedAt)}
              </div>
            </div>
          </div>
        </div>

        {/* 4. Seller Info (Left) + Order Reference Barcode (Right) */}
        <div className="grid grid-cols-12 border-b border-black">
          <div className="col-span-7 p-2 border-r border-slate-300 text-[8.5px] leading-tight space-y-0.5">
            <div>
              <span className="font-semibold">Seller:</span>{' '}
              <span className="font-black uppercase">{seller.sellerName}</span>
            </div>
            <div className="uppercase text-[8px] line-clamp-3">{seller.sellerAddress}</div>
            <div className="font-bold pt-0.5">GST {seller.sellerGstin}</div>
          </div>

          <div className="col-span-5 p-2 flex flex-col justify-between">
            <div className="text-[10px] font-bold font-mono text-black">{shortOrderRef}</div>
            <div className="mt-1">
              <Code128Barcode value={shortOrderRef} height={30} className="w-full h-[30px]" />
            </div>
          </div>
        </div>

        {/* 5. Itemized Product Table */}
        <div className="px-2 py-1.5">
          <table className="w-full border-collapse text-[8.5px]">
            <thead>
              <tr className="border-b border-slate-300 text-black font-bold">
                <th className="text-left py-0.5 font-bold">Product Name</th>
                <th className="text-right py-0.5 px-1 font-bold w-[12%]">Qty.</th>
                <th className="text-right py-0.5 px-1 font-bold w-[20%]">Price</th>
                <th className="text-right py-0.5 font-bold w-[20%]">Total</th>
              </tr>
            </thead>
            <tbody>
              {label.items.map((it, idx) => {
                const priced = itemPricing.lines[idx];
                const displayPrice = priced ? priced.displayUnitPrice : Number(it.unitPrice || 0);
                const lineTotal = priced ? priced.displayLineTotal : displayPrice * (it.quantity || 1);
                return (
                  <tr key={idx} className="text-black">
                    <td className="py-0.5 pr-1 truncate max-w-[140px]">{it.name}</td>
                    <td className="py-0.5 px-1 text-right font-mono">{it.quantity}</td>
                    <td className="py-0.5 px-1 text-right font-mono">{displayPrice.toFixed(2)}</td>
                    <td className="py-0.5 text-right font-mono">{lineTotal.toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
            {label.items.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-300 text-black font-bold">
                  <td className="pt-1 pr-1 font-bold">Total</td>
                  <td className="pt-1 px-1 text-right font-mono font-bold">{totalQty}</td>
                  <td className="pt-1 px-1 text-right font-mono" />
                  <td className="pt-1 text-right font-mono font-black">
                    {itemPricing.grandTotal.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* 6. Return Address Footer */}
      <div className="border-t border-slate-300 px-2 py-1.5 flex items-end justify-between gap-2 text-[7.5px] leading-tight text-black">
        <div className="flex-1">
          <span className="font-semibold">Return Address:</span> {seller.returnAddress}
        </div>
        <div className="shrink-0 font-semibold whitespace-nowrap">Page 1 of 1</div>
      </div>
    </div>
  );
}

export function DelhiveryShippingLabelDocument({
  labels,
  sellerConfig,
  officialPdfUrl,
  initialLayout,
  onClose,
  showToolbar = true,
}: DelhiveryShippingLabelDocumentProps) {
  const [layout, setLayout] = useState<'A4_4UP' | 'THERMAL_4R'>(
    initialLayout || (labels.length > 1 ? 'A4_4UP' : 'A4_4UP'),
  );

  if (!labels || labels.length === 0) return null;

  const seller: DelhiveryLabelSellerConfig = {
    ...DEFAULT_SELLER,
    ...(sellerConfig || {}),
  };

  // Chunk into groups of 4 for 2x2 A4 portrait sheets (matching user's 8-page PDF!)
  const pages4Up: DelhiveryLabelRecord[][] = [];
  for (let i = 0; i < labels.length; i += 4) {
    pages4Up.push(labels.slice(i, i + 4));
  }

  const singleOfficialPdf =
    officialPdfUrl || (labels.length === 1 ? labels[0].shipment?.labelPdfUrl : null);

  const isLabelPrintable = (l: DelhiveryLabelRecord) =>
    Boolean(l.shipment?.trackingAwb || l.isNonDelhivery || isNonDelhiveryPaymentMode(l.paymentMode));

  const missingAwbCount = labels.filter((l) => !isLabelPrintable(l)).length;
  const hasAnyPrintable = labels.length > missingAwbCount;
  const hasAnyNonDelhivery = labels.some((l) =>
    Boolean(l.isNonDelhivery || isNonDelhiveryPaymentMode(l.paymentMode)),
  );

  return (
    <div className="w-full">
      {/* Non-Printing Action Toolbar */}
      {showToolbar && (
        <div className="no-print space-y-2 mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 p-3 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-black text-slate-900 bg-white border border-slate-300 px-2.5 py-1 rounded-lg">
                {labels.length} {hasAnyNonDelhivery ? 'Shipping' : 'Delhivery'} Label{labels.length > 1 ? 's' : ''}
              </span>
              <div className="flex items-center bg-white rounded-lg border border-slate-300 p-0.5">
                <button
                  type="button"
                  onClick={() => setLayout('A4_4UP')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
                    layout === 'A4_4UP'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Grid2X2 className="h-3.5 w-3.5" />
                  <span>A4 (4-Up / Page)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('THERMAL_4R')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
                    layout === 'THERMAL_4R'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>4R Thermal (4×6)</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {singleOfficialPdf && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open(singleOfficialPdf, '_blank', 'noopener,noreferrer')}
                  className="bg-white hover:bg-slate-50 text-slate-800 font-bold border-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Delhivery Official PDF</span>
                </Button>
              )}

              <Button
                variant="outline"
                size="sm"
                disabled={!hasAnyPrintable}
                onClick={() => window.print()}
                className="bg-emerald-800 hover:bg-emerald-900 disabled:bg-slate-300 disabled:text-slate-500 text-white font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:cursor-not-allowed"
              >
                <Printer className="w-4 h-4" />
                <span>
                  {hasAnyPrintable
                    ? `Print ${layout === 'A4_4UP' ? `A4 Sheet (${pages4Up.length} pg)` : '4R Thermal'}`
                    : 'Awaiting Live AWB to Print'}
                </span>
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

          {missingAwbCount > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 font-medium">
              ⚠️ <strong>{missingAwbCount}</strong> order{missingAwbCount > 1 ? 's are' : ' is'} awaiting a real Dispatch / Delhivery AWB. Placeholder barcodes are locked so printed labels always match <strong>Courier Dispatch (/management/dispatch)</strong> 100%.
            </div>
          )}
        </div>
      )}

      {/* Print Media Rules */}
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #melayurveda-delhivery-labels-printable,
          #melayurveda-delhivery-labels-printable * {
            visibility: visible;
          }
          #melayurveda-delhivery-labels-printable {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            margin: 0;
            padding: 0;
            background: white !important;
          }
          .delhivery-label-page {
            page-break-after: always;
            break-after: page;
            box-shadow: none !important;
            border: none !important;
            margin: 0 !important;
          }
          .delhivery-label-page:last-child {
            page-break-after: auto;
            break-after: auto;
          }
          .no-print {
            display: none !important;
          }
          @page {
            size: ${layout === 'THERMAL_4R' ? '4in 6in' : 'A4 portrait'};
            margin: ${layout === 'THERMAL_4R' ? '2mm' : '6mm'};
          }
        }
      `}</style>

      {/* Printable Pages Container */}
      <div id="melayurveda-delhivery-labels-printable" className="space-y-6">
        {layout === 'A4_4UP'
          ? pages4Up.map((chunk, pageIdx) => (
              <div
                key={pageIdx}
                className="delhivery-label-page bg-white mx-auto max-w-[820px] p-3 shadow-md border border-slate-200 print:p-0 print:max-w-none"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4">
                  {chunk.map((lbl) => (
                    <SingleDelhiveryLabelCard key={lbl.orderId || lbl.orderNumber} label={lbl} seller={seller} />
                  ))}
                </div>
              </div>
            ))
          : labels.map((lbl) => (
              <div
                key={lbl.orderId || lbl.orderNumber}
                className="delhivery-label-page bg-white mx-auto max-w-[400px] p-2 shadow-md border border-slate-200 print:p-0 print:max-w-none"
              >
                <SingleDelhiveryLabelCard label={lbl} seller={seller} />
              </div>
            ))}
      </div>
    </div>
  );
}
