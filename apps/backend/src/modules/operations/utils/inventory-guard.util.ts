import { InventoryTxType } from '@prisma/client';

export interface OrderItemQty {
  productId: string;
  quantity: number;
  product?: { name?: string | null } | null;
}

/**
 * Aggregates duplicate productId line items on the same order so inventory updates
 * never skip the 2nd line item when an order contains two lines for the same SKU.
 */
export function aggregateOrderItemsByProduct(
  items: OrderItemQty[] | null | undefined,
): Array<{ productId: string; quantity: number; productName: string }> {
  const map = new Map<string, { productId: string; quantity: number; productName: string }>();
  if (!Array.isArray(items)) return [];
  for (const item of items) {
    if (!item?.productId) continue;
    const qty = Math.max(0, Number(item.quantity || 0));
    if (qty <= 0) continue;
    const prev = map.get(item.productId);
    if (prev) {
      prev.quantity += qty;
    } else {
      map.set(item.productId, {
        productId: item.productId,
        quantity: qty,
        productName: item.product?.name || item.productId,
      });
    }
  }
  return Array.from(map.values());
}

/**
 * Idempotently reserves & deducts warehouse inventory for an order (e.g., at GST Billing or Order Confirmation).
 */
export async function reserveOrderInventoryIdempotent(
  tx: any,
  params: {
    orderNumber: string;
    items: OrderItemQty[];
    notes: string;
    defaultInitialAvailable?: number;
  },
): Promise<Array<{ productId: string; productName: string; quantity: number }>> {
  const aggregated = aggregateOrderItemsByProduct(params.items);
  const reserved: Array<{ productId: string; productName: string; quantity: number }> = [];
  const safeNotes = String(params.notes || `Reserved for Order ${params.orderNumber}`).slice(0, 255);

  for (const line of aggregated) {
    let inv = await tx.inventory.findUnique({ where: { productId: line.productId } });
    if (!inv && tx.inventory?.create) {
      inv = await tx.inventory.create({
        data: {
          productId: line.productId,
          availableQuantity: params.defaultInitialAvailable ?? 0,
          reservedQuantity: 0,
          lowStockThreshold: 20,
        },
      });
    }
    if (!inv) continue;

    if (tx.inventoryTransaction?.findFirst) {
      const priorReservation = await tx.inventoryTransaction.findFirst({
        where: {
          inventoryId: inv.id,
          type: InventoryTxType.ORDER_RESERVATION,
          notes: { contains: params.orderNumber },
        },
      });
      if (priorReservation) continue;
    }

    const deductable = Math.min(inv.availableQuantity, line.quantity);
    const newAvailable = Math.max(0, inv.availableQuantity - line.quantity);
    const newReserved = inv.reservedQuantity + (deductable > 0 ? deductable : line.quantity);

    await tx.inventory.update({
      where: { id: inv.id },
      data: {
        availableQuantity: newAvailable,
        reservedQuantity: newReserved,
      },
    });

    if (tx.inventoryTransaction?.create) {
      await tx.inventoryTransaction.create({
        data: {
          inventoryId: inv.id,
          type: InventoryTxType.ORDER_RESERVATION,
          quantity: line.quantity,
          balanceAfter: newAvailable,
          notes: safeNotes,
        },
      });
    }

    reserved.push({
      productId: line.productId,
      productName: line.productName,
      quantity: line.quantity,
    });
  }

  return reserved;
}

/**
 * Idempotently restores warehouse inventory on order cancellation or RTO return.
 * CRITICAL INVARIANT:
 * - Only restores stock if stock was ACTUALLY reserved/deducted (`ORDER_RESERVATION` exists, or caller explicitly allows legacy unlogged orders when `requirePriorReservation` is false).
 * - Never double-restocks if an `ORDER_CANCELLED` or return `RESTOCK` transaction already exists for this orderNumber.
 * - Decrements `reservedQuantity` only if the order was NOT already fulfilled (`ORDER_FULFILLED` does not exist).
 */
export async function restockOrderInventoryIdempotent(
  tx: any,
  params: {
    orderNumber: string;
    items: OrderItemQty[];
    notes: string;
    txType?: InventoryTxType;
    requirePriorReservation?: boolean;
  },
): Promise<Array<{ productId: string; productName: string; quantity: number }>> {
  const aggregated = aggregateOrderItemsByProduct(params.items);
  const restocked: Array<{ productId: string; productName: string; quantity: number }> = [];
  const safeNotes = String(params.notes || `Restocked for Order ${params.orderNumber}`).slice(0, 255);
  const txType = params.txType || InventoryTxType.ORDER_CANCELLED;
  const requirePrior = params.requirePriorReservation !== false;

  for (const line of aggregated) {
    const inv = await tx.inventory.findUnique({ where: { productId: line.productId } });
    if (!inv) continue;

    let wasReserved = !requirePrior;
    let alreadyFulfilled = false;

    if (tx.inventoryTransaction?.findFirst) {
      const [priorReservation, alreadyRestocked, priorFulfilled] = await Promise.all([
        tx.inventoryTransaction.findFirst({
          where: {
            inventoryId: inv.id,
            type: InventoryTxType.ORDER_RESERVATION,
            notes: { contains: params.orderNumber },
          },
        }),
        tx.inventoryTransaction.findFirst({
          where: {
            inventoryId: inv.id,
            type: { in: [InventoryTxType.ORDER_CANCELLED, InventoryTxType.RESTOCK] },
            notes: { contains: params.orderNumber },
          },
        }),
        tx.inventoryTransaction.findFirst({
          where: {
            inventoryId: inv.id,
            type: InventoryTxType.ORDER_FULFILLED,
            notes: { contains: params.orderNumber },
          },
        }),
      ]);

      if (alreadyRestocked) continue;
      if (requirePrior && !priorReservation) continue;
      alreadyFulfilled = Boolean(priorFulfilled);
      wasReserved =
        Boolean(priorReservation) ||
        (!requirePrior && txType === InventoryTxType.ORDER_CANCELLED);
    }

    const newAvailable = inv.availableQuantity + line.quantity;
    const newReserved =
      wasReserved && !alreadyFulfilled
        ? Math.max(0, inv.reservedQuantity - line.quantity)
        : inv.reservedQuantity;

    await tx.inventory.update({
      where: { id: inv.id },
      data: {
        availableQuantity: newAvailable,
        reservedQuantity: newReserved,
      },
    });

    if (tx.inventoryTransaction?.create) {
      await tx.inventoryTransaction.create({
        data: {
          inventoryId: inv.id,
          type: txType,
          quantity: line.quantity,
          balanceAfter: newAvailable,
          notes: safeNotes,
        },
      });
    }

    restocked.push({
      productId: line.productId,
      productName: line.productName,
      quantity: line.quantity,
    });
  }

  return restocked;
}

/**
 * Idempotently fulfills reserved inventory upon parcel delivery (`DELIVERED`).
 * Guarantees `reservedQuantity` is never decremented twice for the same order.
 */
export async function fulfillOrderInventoryIdempotent(
  tx: any,
  params: {
    orderNumber: string;
    items: OrderItemQty[];
    notes: string;
  },
): Promise<number> {
  const aggregated = aggregateOrderItemsByProduct(params.items);
  const safeNotes = String(params.notes || `Fulfilled for delivered Order ${params.orderNumber}`).slice(0, 255);
  let fulfilledLines = 0;

  for (const line of aggregated) {
    const inv = await tx.inventory.findUnique({ where: { productId: line.productId } });
    if (!inv) continue;

    if (tx.inventoryTransaction?.findFirst) {
      const alreadyFulfilled = await tx.inventoryTransaction.findFirst({
        where: {
          inventoryId: inv.id,
          type: InventoryTxType.ORDER_FULFILLED,
          notes: { contains: params.orderNumber },
        },
      });
      if (alreadyFulfilled) continue;
    }

    const newReserved = Math.max(0, inv.reservedQuantity - line.quantity);
    await tx.inventory.update({
      where: { id: inv.id },
      data: { reservedQuantity: newReserved },
    });

    if (tx.inventoryTransaction?.create) {
      await tx.inventoryTransaction.create({
        data: {
          inventoryId: inv.id,
          type: InventoryTxType.ORDER_FULFILLED,
          quantity: line.quantity,
          balanceAfter: inv.availableQuantity,
          notes: safeNotes,
        },
      });
    }
    fulfilledLines += 1;
  }

  return fulfilledLines;
}
