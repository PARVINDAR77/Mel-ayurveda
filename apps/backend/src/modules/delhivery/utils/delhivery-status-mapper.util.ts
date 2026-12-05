import { ShipmentStatus, OrderStatus } from '@prisma/client';

/**
 * Actionable Forward NDR NSL Codes from Delhivery One B2C Documentation
 */
export const ACTIONABLE_FORWARD_NDR_NSL_CODES = [
  'EOD-74',  // Consignee Refused / Unavailable
  'EOD-15',  // Consignee Not Available /Premises Closed
  'EOD-104', // Customer Requested Future Delivery Date
  'EOD-43',  // Cash Not Ready (COD)
  'EOD-86',  // Door / Premises Locked
  'EOD-11',  // Incomplete / Incorrect Address or Phone
  'EOD-69',  // Customer Unreachable on Phone
  'EOD-6',   // Delivery Rescheduled with Customer
] as const;

/**
 * Actionable Reverse Pickup (RVP) Reschedule NSL Codes
 */
export const ACTIONABLE_RVP_NDR_NSL_CODES = [
  'EOD-777', // RVP Doorstep QC Failed
  'EOD-21',  // Non-OTP Verified Pickup Cancelled
] as const;

export interface MappedDelhiveryTransition {
  shipmentStatus: ShipmentStatus;
  targetOrderStatus?: OrderStatus;
  triggerOfdQueue: boolean;
  isActionableNdr: boolean;
  eligibleNdrAction?: 'RE-ATTEMPT' | 'PICKUP_RESCHEDULE';
  openRtoReturnCase: boolean;
  fulfillReservedInventory: boolean;
  restockReturnedInventory: boolean;
  journeyLabel: 'FORWARD' | 'RTO' | 'REVERSE' | 'CANCELLED';
}

/**
 * Sanitizes text fields before sending to Delhivery's `/api/cmu/create.json` endpoint.
 * Delhivery's legacy parser breaks with `Unterminated string` when raw `&`, `#`, `%`, `;`, or `\` appear.
 */
export function sanitizeDelhiveryText(input?: string | null, maxLength = 250): string {
  if (!input) return '';
  return String(input)
    .replace(/&/g, ' and ')
    .replace(/[#%;\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Normalizes Indian phone numbers to clean 10-digit format required by Delhivery
 */
export function sanitizeDelhiveryPhone(phone?: string | null): string {
  if (!phone) return '9999999999';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits.padEnd(10, '0');
}

/**
 * Checks whether current wall-clock time in IST (Asia/Kolkata) is past 9:00 PM (21:00),
 * which Delhivery recommends for submitting `/api/p/update` NDR actions after hub dispatches close.
 */
export function isAfterNinePmIst(date: Date = new Date()): boolean {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60000;
  const istDate = new Date(utcMs + 5.5 * 3600 * 1000);
  return istDate.getHours() >= 21 || istDate.getHours() < 5;
}

/**
 * Delhivery status / NSL codes that definitively indicate a pre-pickup seller/portal cancellation.
 * - DTUP-210: "Seller cancelled the order"
 * - X-PNP: "Shipment not received from client" (Delhivery One pre-pickup/bulk cancel -> public tracker shows "Cancelled / Order cancelled by the seller")
 */
export const DELHIVERY_SELLER_CANCEL_CODES = ['DTUP-210', 'X-PNP'] as const;

export function isDelhiverySellerCancelCode(code?: string | null): boolean {
  const norm = (code || '').trim().toUpperCase();
  return (DELHIVERY_SELLER_CANCEL_CODES as readonly string[]).includes(norm);
}

/**
 * Formats Delhivery raw cancellation remarks into a clean, business-readable cancellation reason for ERP logs & UI.
 */
export function formatDelhiveryCancellationReason(params: {
  statusCode?: string | null;
  nslCode?: string | null;
  instructions?: string | null;
  status?: string | null;
}): string {
  const stCode = (params.statusCode || '').trim().toUpperCase();
  const nsl = (params.nslCode || '').trim().toUpperCase();
  const rawInstr = (params.instructions || '').trim();
  const normInstr = rawInstr.toLowerCase();

  if (
    stCode === 'X-PNP' ||
    nsl === 'X-PNP' ||
    normInstr.includes('shipment not received from client')
  ) {
    return 'Seller cancelled the order on Delhivery (X-PNP)';
  }

  if (rawInstr) {
    return rawInstr;
  }

  if (stCode === 'DTUP-210' || nsl === 'DTUP-210') {
    return 'Seller cancelled the order';
  }

  return params.status?.trim() || 'Cancelled on Delhivery portal';
}

/**
 * Translates Delhivery's composite `(StatusType, Status, NSLCode, attemptCount)` tuple
 * into deterministic Melayurveda ERP state transitions.
 *
 * CRITICAL RULE: Never map `Status` alone, because `"In Transit"`, `"Pending"`, and `"Dispatched"`
 * occur across Forward (`UD`), RTO (`RT`), and Reverse (`PP`/`PU`) lifecycles.
 */
export function mapDelhiveryCompositeStatus(params: {
  statusType?: string | null;
  status?: string | null;
  statusCode?: string | null;
  nslCode?: string | null;
  instructions?: string | null;
  attemptCount?: number;
  shipmentDirection?: string;
}): MappedDelhiveryTransition {
  const stType = (params.statusType || 'UD').trim().toUpperCase();
  const rawStatus = (params.status || '').trim();
  const normStatus = rawStatus.toLowerCase();
  const stCode = (params.statusCode || '').trim().toUpperCase();
  const nsl = (params.nslCode || '').trim().toUpperCase();
  const normInstructions = (params.instructions || '').trim().toLowerCase();
  const attempts = params.attemptCount ?? 1;
  const isReverse = params.shipmentDirection === 'REVERSE_PICKUP';

  // 0. SELLER / PRE-PICKUP CANCELLATION ON ONE.DELHIVERY.COM
  // Delhivery marks portal-cancelled pre-pickup AWBs as:
  //   - StatusType: "UD", Status: "Not Picked", StatusCode: "DTUP-210", Instructions: "Seller cancelled the order"
  //   - StatusType: "UD", Status: "Not Picked", StatusCode: "X-PNP", Instructions: "Shipment not received from client"
  //     (Delhivery's public tracker displays X-PNP as "Cancelled" / "Order cancelled by the seller")
  //   - StatusType: "CN", Status: "Cancelled" / "Canceled"
  const isCancelCode = isDelhiverySellerCancelCode(stCode) || isDelhiverySellerCancelCode(nsl);

  const isCancelInstruction =
    normInstructions.includes('seller cancelled') ||
    normInstructions.includes('seller canceled') ||
    normInstructions.includes('order cancelled') ||
    normInstructions.includes('order canceled') ||
    normInstructions.includes('cancelled by seller') ||
    normInstructions.includes('canceled by seller') ||
    normInstructions.includes('cancelled by the seller') ||
    normInstructions.includes('canceled by the seller') ||
    normInstructions.includes('cancelled by client') ||
    normInstructions.includes('canceled by client') ||
    normInstructions.includes('shipment cancelled') ||
    normInstructions.includes('shipment canceled') ||
    normInstructions.includes('pickup cancelled') ||
    normInstructions.includes('pickup canceled') ||
    (normStatus === 'not picked' &&
      normInstructions.includes('shipment not received from client'));

  const isSellerOrPortalCancelled =
    isCancelCode ||
    ((normStatus === 'not picked' || normStatus === 'manifested' || normStatus === 'pending') &&
      isCancelInstruction) ||
    (stType !== 'PP' &&
      stType !== 'PU' &&
      stType !== 'CN' &&
      (normStatus === 'cancelled' || normStatus === 'canceled'));

  if (isSellerOrPortalCancelled && !isReverse) {
    return {
      shipmentStatus: ShipmentStatus.CANCELLED,
      targetOrderStatus: OrderStatus.CANCELLED,
      triggerOfdQueue: false,
      isActionableNdr: false,
      openRtoReturnCase: false,
      fulfillReservedInventory: false,
      restockReturnedInventory: true,
      journeyLabel: 'CANCELLED',
    };
  }

  // 1. FORWARD JOURNEY (StatusType = UD)
  if (stType === 'UD') {
    if (normStatus === 'manifested') {
      return {
        shipmentStatus: ShipmentStatus.MANIFESTED,
        triggerOfdQueue: false,
        isActionableNdr: false,
        openRtoReturnCase: false,
        fulfillReservedInventory: false,
        restockReturnedInventory: false,
        journeyLabel: 'FORWARD',
      };
    }

    if (normStatus === 'not picked') {
      return {
        shipmentStatus: ShipmentStatus.NOT_PICKED,
        triggerOfdQueue: false,
        isActionableNdr: false,
        openRtoReturnCase: false,
        fulfillReservedInventory: false,
        restockReturnedInventory: false,
        journeyLabel: 'FORWARD',
      };
    }

    if (normStatus === 'dispatched') {
      return {
        shipmentStatus: ShipmentStatus.OUT_FOR_DELIVERY,
        triggerOfdQueue: true,
        isActionableNdr: false,
        openRtoReturnCase: false,
        fulfillReservedInventory: false,
        restockReturnedInventory: false,
        journeyLabel: 'FORWARD',
      };
    }

    if (normStatus === 'pending') {
      const isNdrCode = (ACTIONABLE_FORWARD_NDR_NSL_CODES as readonly string[]).includes(nsl);
      const canReattempt = attempts <= 2 && isNdrCode;

      return {
        shipmentStatus: isNdrCode ? ShipmentStatus.PENDING_NDR : ShipmentStatus.IN_TRANSIT,
        triggerOfdQueue: isNdrCode,
        isActionableNdr: canReattempt,
        eligibleNdrAction: canReattempt ? 'RE-ATTEMPT' : undefined,
        openRtoReturnCase: false,
        fulfillReservedInventory: false,
        restockReturnedInventory: false,
        journeyLabel: 'FORWARD',
      };
    }

    // Default UD (e.g., "In Transit")
    return {
      shipmentStatus: ShipmentStatus.IN_TRANSIT,
      triggerOfdQueue: false,
      isActionableNdr: false,
      openRtoReturnCase: false,
      fulfillReservedInventory: false,
      restockReturnedInventory: false,
      journeyLabel: 'FORWARD',
    };
  }

  // 2. TERMINAL DELIVERY / RTO / DTO (StatusType = DL)
  if (stType === 'DL') {
    if (normStatus === 'delivered') {
      return {
        shipmentStatus: ShipmentStatus.DELIVERED,
        targetOrderStatus: OrderStatus.DELIVERED,
        triggerOfdQueue: false,
        isActionableNdr: false,
        openRtoReturnCase: false,
        fulfillReservedInventory: !isReverse,
        restockReturnedInventory: false,
        journeyLabel: 'FORWARD',
      };
    }

    if (normStatus === 'rto') {
      return {
        shipmentStatus: ShipmentStatus.RTO,
        targetOrderStatus: OrderStatus.RETURNED,
        triggerOfdQueue: false,
        isActionableNdr: false,
        openRtoReturnCase: true,
        fulfillReservedInventory: false,
        // Physical RTO parcel has reached origin warehouse -> safe to restock!
        restockReturnedInventory: true,
        journeyLabel: 'RTO',
      };
    }

    if (normStatus === 'dto') {
      return {
        shipmentStatus: ShipmentStatus.DELIVERED,
        targetOrderStatus: OrderStatus.RETURNED,
        triggerOfdQueue: false,
        isActionableNdr: false,
        openRtoReturnCase: false,
        fulfillReservedInventory: false,
        // Reverse pickup Delivered To Origin warehouse -> restock!
        restockReturnedInventory: true,
        journeyLabel: 'REVERSE',
      };
    }
  }

  // 3. RETURN TO ORIGIN IN-TRANSIT JOURNEY (StatusType = RT)
  if (stType === 'RT') {
    return {
      shipmentStatus: ShipmentStatus.RTO_IN_TRANSIT,
      targetOrderStatus: OrderStatus.RETURNED,
      triggerOfdQueue: false,
      isActionableNdr: false,
      // Open Return/RTO desk ticket immediately for customer calling,
      // while deferring physical warehouse restock until DL:RTO arrives!
      openRtoReturnCase: true,
      fulfillReservedInventory: false,
      restockReturnedInventory: false,
      journeyLabel: 'RTO',
    };
  }

  // 4. REVERSE PICKUP (RVP) JOURNEY (StatusType = PP or PU)
  if (stType === 'PP') {
    const isOutForPickup = normStatus === 'dispatched';
    return {
      shipmentStatus: isOutForPickup ? ShipmentStatus.OUT_FOR_DELIVERY : ShipmentStatus.MANIFESTED,
      triggerOfdQueue: false,
      isActionableNdr: false,
      openRtoReturnCase: false,
      fulfillReservedInventory: false,
      restockReturnedInventory: false,
      journeyLabel: 'REVERSE',
    };
  }

  if (stType === 'PU') {
    return {
      shipmentStatus: ShipmentStatus.IN_TRANSIT,
      triggerOfdQueue: false,
      isActionableNdr: false,
      openRtoReturnCase: false,
      fulfillReservedInventory: false,
      restockReturnedInventory: false,
      journeyLabel: 'REVERSE',
    };
  }

  // 5. CANCELLED / CLOSED (StatusType = CN)
  if (stType === 'CN') {
    const canRescheduleRvp =
      (normStatus === 'canceled' || normStatus === 'cancelled') &&
      attempts <= 2 &&
      (ACTIONABLE_RVP_NDR_NSL_CODES as readonly string[]).includes(nsl);

    return {
      shipmentStatus: ShipmentStatus.CANCELLED,
      targetOrderStatus: canRescheduleRvp || isReverse ? undefined : OrderStatus.CANCELLED,
      triggerOfdQueue: false,
      isActionableNdr: canRescheduleRvp,
      eligibleNdrAction: canRescheduleRvp ? 'PICKUP_RESCHEDULE' : undefined,
      openRtoReturnCase: false,
      fulfillReservedInventory: false,
      restockReturnedInventory: !canRescheduleRvp && !isReverse,
      journeyLabel: 'CANCELLED',
    };
  }

  // Fallback
  return {
    shipmentStatus: ShipmentStatus.IN_TRANSIT,
    triggerOfdQueue: false,
    isActionableNdr: false,
    openRtoReturnCase: false,
    fulfillReservedInventory: false,
    restockReturnedInventory: false,
    journeyLabel: 'FORWARD',
  };
}
