import { InventoryTxType } from '@prisma/client';
import {
  aggregateOrderItemsByProduct,
  fulfillOrderInventoryIdempotent,
  reserveOrderInventoryIdempotent,
  restockOrderInventoryIdempotent,
} from './inventory-guard.util';

describe('inventory-guard.util — Idempotent Stock Accounting', () => {
  it('aggregates duplicate SKU line items on the same order into a single combined quantity', () => {
    const result = aggregateOrderItemsByProduct([
      { productId: 'prod-1', quantity: 2, product: { name: 'Arthex Oil' } },
      { productId: 'prod-2', quantity: 1, product: { name: 'Sariva Tablet' } },
      { productId: 'prod-1', quantity: 3, product: { name: 'Arthex Oil' } },
    ]);

    expect(result).toEqual([
      { productId: 'prod-1', quantity: 5, productName: 'Arthex Oil' },
      { productId: 'prod-2', quantity: 1, productName: 'Sariva Tablet' },
    ]);
  });

  it('refuses phantom stock inflation when cancelling an unbilled order with requirePriorReservation=true and no ORDER_RESERVATION', async () => {
    const tx = {
      inventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'inv-1',
          productId: 'prod-1',
          availableQuantity: 40,
          reservedQuantity: 0,
        }),
        update: jest.fn(),
      },
      inventoryTransaction: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };

    const restocked = await restockOrderInventoryIdempotent(tx, {
      orderNumber: 'MEL-ORD-2026-00999',
      items: [{ productId: 'prod-1', quantity: 2 }],
      notes: 'Cancelled unbilled approval order',
      requirePriorReservation: true,
    });

    expect(restocked).toEqual([]);
    expect(tx.inventory.update).not.toHaveBeenCalled();
    expect(tx.inventoryTransaction.create).not.toHaveBeenCalled();
  });

  it('does NOT steal reservedQuantity from other orders when restocking a post-delivery RETURN (ORDER_FULFILLED exists)', async () => {
    const tx = {
      inventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'inv-1',
          productId: 'prod-1',
          availableQuantity: 20,
          reservedQuantity: 5, // reserved by OTHER active orders!
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      inventoryTransaction: {
        findFirst: jest.fn().mockImplementation(({ where }: any) => {
          if (where.type === InventoryTxType.ORDER_RESERVATION) return Promise.resolve({ id: 'res-1' });
          if (where.type === InventoryTxType.ORDER_FULFILLED) return Promise.resolve({ id: 'ful-1' });
          return Promise.resolve(null);
        }),
        create: jest.fn().mockResolvedValue({}),
      },
    };

    const restocked = await restockOrderInventoryIdempotent(tx, {
      orderNumber: 'MEL-ORD-2026-00555',
      items: [{ productId: 'prod-1', quantity: 3 }],
      notes: 'Post-delivery customer return restocked '.repeat(20), // tests 255-char truncation too!
      txType: InventoryTxType.RESTOCK,
      requirePriorReservation: false,
    });

    expect(restocked).toHaveLength(1);
    expect(tx.inventory.update).toHaveBeenCalledWith({
      where: { id: 'inv-1' },
      data: {
        availableQuantity: 23,
        reservedQuantity: 5, // UNCHANGED — other orders' reserved stock protected!
      },
    });
    const createdNotes = tx.inventoryTransaction.create.mock.calls[0][0].data.notes;
    expect(createdNotes.length).toBeLessThanOrEqual(255);
  });

  it('prevents double-reservation and double-fulfillment for duplicate calls on the same orderNumber', async () => {
    const txAlreadyReserved = {
      inventory: {
        findUnique: jest.fn().mockResolvedValue({ id: 'inv-1', availableQuantity: 10, reservedQuantity: 2 }),
        update: jest.fn(),
      },
      inventoryTransaction: {
        findFirst: jest.fn().mockResolvedValue({ id: 'tx-existing' }),
        create: jest.fn(),
      },
    };

    const reserved = await reserveOrderInventoryIdempotent(txAlreadyReserved, {
      orderNumber: 'MEL-ORD-2026-00101',
      items: [{ productId: 'prod-1', quantity: 2 }],
      notes: 'Duplicate reserve attempt',
    });
    expect(reserved).toEqual([]);
    expect(txAlreadyReserved.inventory.update).not.toHaveBeenCalled();

    const fulfilled = await fulfillOrderInventoryIdempotent(txAlreadyReserved, {
      orderNumber: 'MEL-ORD-2026-00101',
      items: [{ productId: 'prod-1', quantity: 2 }],
      notes: 'Duplicate fulfill attempt',
    });
    expect(fulfilled).toBe(0);
    expect(txAlreadyReserved.inventory.update).not.toHaveBeenCalled();
  });
});
