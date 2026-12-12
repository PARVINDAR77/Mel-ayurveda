import { BadRequestException } from '@nestjs/common';
import { OrderStatus, PaymentMode, RoleType } from '@prisma/client';
import { OrdersService } from './orders.service';
import {
  computeLabelCollectibleAmount,
  computeLabelItemPricing,
  getPaymentModeDisplayName,
  isCodPaymentMode,
  isNonDelhiveryPaymentMode,
} from '../../common/utils/payment-mode.util';

describe('Dedicated Advance Payment Button (Informational on Bill, Auto-Cut on Label COD)', () => {
  it('auto-deducts advancePayment ONLY for Shipping Label / Delhivery COD and switches to Prepaid when fully paid', () => {
    expect(isCodPaymentMode(PaymentMode.ADVANCE_PAYMENT)).toBe(true);
    expect(isCodPaymentMode(PaymentMode.CASH_ON_DELIVERY)).toBe(true);
    expect(isCodPaymentMode(PaymentMode.PREPAID)).toBe(false);
    expect(isNonDelhiveryPaymentMode(PaymentMode.ADVANCE_PAYMENT)).toBe(false);
    expect(getPaymentModeDisplayName(PaymentMode.ADVANCE_PAYMENT)).toBe('Advance Payment');

    // Partial advance: ₹2000 order with ₹500 advance -> Label & Delhivery COD collects ₹1500
    expect(computeLabelCollectibleAmount(PaymentMode.ADVANCE_PAYMENT, 2000, 500)).toEqual({
      isCod: true,
      collectibleAmount: 1500,
      delhiveryPaymentMode: 'COD',
    });

    // Full advance: ₹2000 order with ₹2000 advance -> Label & Delhivery switches cleanly to Prepaid ₹0
    expect(computeLabelCollectibleAmount(PaymentMode.ADVANCE_PAYMENT, 2000, 2000)).toEqual({
      isCod: false,
      collectibleAmount: 0,
      delhiveryPaymentMode: 'Prepaid',
    });

    // Standard COD: full ₹2000 collectible
    expect(computeLabelCollectibleAmount(PaymentMode.CASH_ON_DELIVERY, 2000, 0)).toEqual({
      isCod: true,
      collectibleAmount: 2000,
      delhiveryPaymentMode: 'COD',
    });

    // Standard Prepaid: ₹0 collectible
    expect(computeLabelCollectibleAmount(PaymentMode.PREPAID, 2000, 0)).toEqual({
      isCod: false,
      collectibleAmount: 0,
      delhiveryPaymentMode: 'Prepaid',
    });
  });

  function buildOrdersServiceWithMock() {
    const product = {
      id: 'prod-uuid-1',
      sku: 'MEL-SKN-01',
      name: 'Sariva Tablet',
      mrpPrice: 2500,
      sellingPrice: 2000,
      gstRate: 12,
      isActive: true,
    };

    let createdOrderPayload: any = null;
    let updatedOrderPayload: any = null;
    let auditPayload: any = null;

    const prismaMock: any = {
      billingTaxConfig: {
        findFirst: jest.fn().mockResolvedValue({
          gstMode: 'INCLUSIVE',
          defaultGstRate: 12,
          overrideProductGst: false,
          roundOffEnabled: true,
          companyState: 'Gujarat',
        }),
      },
      lead: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'lead-uuid-1',
          leadCode: 'MEL-LD-001',
          customerName: 'Ramesh Patel',
          phoneNumber: '9876543210',
          assignedToId: 'sales-uuid-1',
          address: 'SG Highway',
          city: 'Ahmedabad',
          state: 'Gujarat',
          pincode: '380015',
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      customer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cust-uuid-1',
          customerCode: 'MEL-CUST-001',
          fullName: 'Ramesh Patel',
          phoneNumber: '9876543210',
          address: 'SG Highway',
          city: 'Ahmedabad',
          state: 'Gujarat',
          pincode: '380015',
          convertedFromId: 'lead-uuid-1',
        }),
        update: jest.fn().mockResolvedValue({
          id: 'cust-uuid-1',
          fullName: 'Ramesh Patel',
          phoneNumber: '9876543210',
          state: 'Gujarat',
        }),
      },
      product: {
        findMany: jest.fn().mockResolvedValue([product]),
      },
      order: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-uuid-1',
          orderNumber: 'MEL-ORD-2026-00001',
          customerId: 'cust-uuid-1',
          createdById: 'sales-uuid-1',
          status: OrderStatus.DRAFT,
          subtotal: 2000,
          discountAmount: 0,
          taxAmount: 214.29,
          totalAmount: 2000,
          gstMode: 'INCLUSIVE',
          appliedGstRate: 12,
          paymentMode: PaymentMode.ADVANCE_PAYMENT,
          advancePayment: 500,
          notes: '[LEAD:lead-uuid-1]',
          customer: {
            id: 'cust-uuid-1',
            fullName: 'Ramesh Patel',
            phoneNumber: '9876543210',
            state: 'Gujarat',
            convertedFromId: 'lead-uuid-1',
          },
          items: [
            {
              productId: 'prod-uuid-1',
              quantity: 1,
              unitPrice: 2000,
              totalPrice: 2000,
              product,
            },
          ],
        }),
        create: jest.fn(async ({ data }: any) => {
          createdOrderPayload = data;
          return {
            id: 'ord-uuid-1',
            ...data,
            customer: { id: 'cust-uuid-1', fullName: 'Ramesh Patel' },
            items: [{ product, quantity: 1, unitPrice: 2000, totalPrice: 2000 }],
          };
        }),
        update: jest.fn(async ({ data }: any) => {
          updatedOrderPayload = data;
          return {
            id: 'ord-uuid-1',
            orderNumber: 'MEL-ORD-2026-00001',
            ...data,
            customer: { id: 'cust-uuid-1', fullName: 'Ramesh Patel', state: 'Gujarat' },
            items: [{ product, quantity: 1, unitPrice: 2000, totalPrice: 2000 }],
          };
        }),
      },
      orderItem: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      approvalRequest: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'apr-1' }),
      },
      leadStatusHistory: {
        create: jest.fn().mockResolvedValue({}),
      },
      auditLog: {
        create: jest.fn(async ({ data }: any) => {
          auditPayload = data;
          return data;
        }),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn((cb: any) => cb(prismaMock)),
    };

    const notificationsMock: any = {
      createNotification: jest.fn().mockResolvedValue({}),
    };

    const service = new OrdersService(prismaMock, notificationsMock);
    return {
      service,
      getCreated: () => createdOrderPayload,
      getUpdated: () => updatedOrderPayload,
      getAudit: () => auditPayload,
    };
  }

  it('requires advancePayment > 0 when ADVANCE_PAYMENT is chosen and keeps totalAmount unchanged', async () => {
    const { service, getCreated } = buildOrdersServiceWithMock();
    const salesUser: any = {
      id: 'sales-uuid-1',
      employeeCode: 'MEL-SAL-001',
      role: RoleType.SALESPERSON,
    };

    // Missing/zero advance payment MUST be rejected
    await expect(
      service.createDraftOrder(
        {
          leadId: 'lead-uuid-1',
          paymentMode: PaymentMode.ADVANCE_PAYMENT,
          advancePayment: 0,
          items: [{ productId: 'prod-uuid-1', quantity: 1, unitPrice: 2000 }],
        } as any,
        salesUser,
      ),
    ).rejects.toThrow(BadRequestException);

    // Advance exceeding totalAmount MUST be rejected
    await expect(
      service.createDraftOrder(
        {
          leadId: 'lead-uuid-1',
          paymentMode: PaymentMode.ADVANCE_PAYMENT,
          advancePayment: 2500,
          items: [{ productId: 'prod-uuid-1', quantity: 1, unitPrice: 2000 }],
        } as any,
        salesUser,
      ),
    ).rejects.toThrow(BadRequestException);

    // Valid advance payment (₹500) is saved WITHOUT reducing ₹2,000 totalAmount
    await service.createDraftOrder(
      {
        leadId: 'lead-uuid-1',
        paymentMode: PaymentMode.ADVANCE_PAYMENT,
        advancePayment: 500,
        items: [{ productId: 'prod-uuid-1', quantity: 1, unitPrice: 2000 }],
      } as any,
      salesUser,
    );

    expect(getCreated().paymentMode).toBe(PaymentMode.ADVANCE_PAYMENT);
    expect(getCreated().advancePayment).toBe(500);
    expect(getCreated().totalAmount).toBe(2000); // NOT 1500!
  });

  it('forces advancePayment to 0 for non-ADVANCE_PAYMENT modes', async () => {
    const { service, getCreated } = buildOrdersServiceWithMock();
    const salesUser: any = {
      id: 'sales-uuid-1',
      employeeCode: 'MEL-SAL-001',
      role: RoleType.SALESPERSON,
    };

    await service.createDraftOrder(
      {
        leadId: 'lead-uuid-1',
        paymentMode: PaymentMode.CASH_ON_DELIVERY,
        advancePayment: 500,
        items: [{ productId: 'prod-uuid-1', quantity: 1, unitPrice: 2000 }],
      } as any,
      salesUser,
    );

    expect(getCreated().paymentMode).toBe(PaymentMode.CASH_ON_DELIVERY);
    expect(getCreated().advancePayment).toBe(0);
    expect(getCreated().totalAmount).toBe(2000);
  });

  it('allows Approval Officer to edit advancePayment without altering totalAmount and logs old/new values', async () => {
    const { service, getUpdated, getAudit } = buildOrdersServiceWithMock();
    const approver: any = {
      id: 'apr-uuid-1',
      employeeCode: 'MEL-APR-001',
      role: RoleType.APPROVAL_OFFICER,
    };

    await service.updateOrder(
      'ord-uuid-1',
      {
        paymentMode: PaymentMode.ADVANCE_PAYMENT,
        advancePayment: 750,
        approverRemarks: 'Confirmed customer paid ₹750 advance via UPI',
      } as any,
      approver,
    );

    expect(getUpdated().advancePayment).toBe(750);
    expect(getUpdated().totalAmount).toBe(2000); // Unchanged!
    expect(getAudit().oldState.advancePayment).toBe(500);
    expect(getAudit().newState.advancePayment).toBe(750);
  });

  it('clears advancePayment to 0 when Approval Officer switches mode away from ADVANCE_PAYMENT', async () => {
    const { service, getUpdated } = buildOrdersServiceWithMock();
    const approver: any = {
      id: 'apr-uuid-1',
      employeeCode: 'MEL-APR-001',
      role: RoleType.APPROVAL_OFFICER,
    };

    await service.updateOrder(
      'ord-uuid-1',
      {
        paymentMode: PaymentMode.CASH_ON_DELIVERY,
        approverRemarks: 'Switched to standard COD',
      } as any,
      approver,
    );

    expect(getUpdated().paymentMode).toBe(PaymentMode.CASH_ON_DELIVERY);
    expect(getUpdated().advancePayment).toBe(0);
    expect(getUpdated().totalAmount).toBe(2000);
  });

  it('computes shipping label bottom product prices using decided/cut prices instead of catalog MRP', () => {
    // 1. Negotiated COD: Catalog MRP is ₹600 + ₹650 (₹1250), decided selling price is ₹450 + ₹550 (₹1000)
    const negotiated = computeLabelItemPricing(
      [
        { quantity: 1, mrpPrice: 600, unitPrice: 450, totalPrice: 450 },
        { quantity: 1, mrpPrice: 650, unitPrice: 550, totalPrice: 550 },
      ],
      1000,
    );
    expect(negotiated.grandTotal).toBe(1000);
    expect(negotiated.lines).toEqual([
      { quantity: 1, displayUnitPrice: 450, displayLineTotal: 450 },
      { quantity: 1, displayUnitPrice: 550, displayLineTotal: 550 },
    ]);

    // 2. Advance Payment / Discount cut: Decided ₹600 + ₹650 (₹1250) cut by ₹250 advance -> Label COD ₹1000
    const advanceCut = computeLabelItemPricing(
      [
        { quantity: 1, mrpPrice: 600, unitPrice: 600, totalPrice: 600 },
        { quantity: 1, mrpPrice: 650, unitPrice: 650, totalPrice: 650 },
      ],
      1000,
    );
    expect(advanceCut.grandTotal).toBe(1000);
    expect(advanceCut.lines).toEqual([
      { quantity: 1, displayUnitPrice: 480, displayLineTotal: 480 },
      { quantity: 1, displayUnitPrice: 520, displayLineTotal: 520 },
    ]);

    // 3. Non-divisible 3-item cut (₹1000 across 3 equal items) reconciles to exact ₹1000.00 with zero paisa drift
    const threeWay = computeLabelItemPricing(
      [
        { quantity: 1, mrpPrice: 600, unitPrice: 500, totalPrice: 500 },
        { quantity: 1, mrpPrice: 600, unitPrice: 500, totalPrice: 500 },
        { quantity: 1, mrpPrice: 600, unitPrice: 500, totalPrice: 500 },
      ],
      1000,
    );
    expect(threeWay.grandTotal).toBe(1000);
    expect(threeWay.lines.map((l) => l.displayLineTotal)).toEqual([333.34, 333.33, 333.33]);

    // 4. Multi-qty single item cut by Advance Payment: Qty 2 x ₹750 = ₹1500, Advance ₹500 -> Label COD ₹1000
    const multiQty = computeLabelItemPricing(
      [{ quantity: 2, mrpPrice: 900, unitPrice: 750, totalPrice: 1500 }],
      1000,
    );
    expect(multiQty.grandTotal).toBe(1000);
    expect(multiQty.lines).toEqual([
      { quantity: 2, displayUnitPrice: 500, displayLineTotal: 1000 },
    ]);

    // 5. Free bonus item (unitPrice 0, mrpPrice 200) does NOT leak catalog MRP
    const withFreeItem = computeLabelItemPricing(
      [
        { quantity: 1, mrpPrice: 1200, unitPrice: 1000, totalPrice: 1000 },
        { quantity: 1, mrpPrice: 200, unitPrice: 0, totalPrice: 0 },
      ],
      1000,
    );
    expect(withFreeItem.grandTotal).toBe(1000);
    expect(withFreeItem.lines).toEqual([
      { quantity: 1, displayUnitPrice: 1000, displayLineTotal: 1000 },
      { quantity: 1, displayUnitPrice: 0, displayLineTotal: 0 },
    ]);
  });
});
