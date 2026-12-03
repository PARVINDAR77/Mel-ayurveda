import { UnauthorizedException } from '@nestjs/common';
import { OrderStatus, RoleType, ShipmentStatus } from '@prisma/client';
import { DelhiveryService } from './delhivery.service';
import { mapDelhiveryCompositeStatus } from './utils/delhivery-status-mapper.util';

describe('DelhiveryService — Live Scan Push Webhook & Diagnostics', () => {
  let service: DelhiveryService;
  let mockPrisma: any;
  let mockNotifications: { createNotification: jest.Mock; dispatchToRole: jest.Mock };

  beforeEach(() => {
    mockPrisma = {
      delhiveryConfig: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cfg-1',
          environment: 'production',
          clientName: '5e7e60-AMRITKALASHAYURVEDA-do',
          webhookSecret: 'dlv_wh_test_secret_123',
        }),
      },
      shipment: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    mockNotifications = {
      createNotification: jest.fn().mockResolvedValue({}),
      dispatchToRole: jest.fn().mockResolvedValue({}),
    };

    service = new DelhiveryService(
      mockPrisma as any,
      {} as any,
      mockNotifications as any,
    );
  });

  it('logs and returns HTTP 200 OK (matched: false) for an unmatched live Delhivery AWB', async () => {
    const res = await service.handleIncomingWebhook(
      { 'x-delhivery-webhook-secret': 'dlv_wh_test_secret_123' },
      {
        Shipment: {
          AWB: '1490812345678',
          NSLCode: 'X-PPOM',
          Status: {
            Status: 'In Transit',
            StatusType: 'UD',
            StatusLocation: 'Ahmedabad_Hub (Gujarat)',
            StatusDateTime: '2026-12-02T11:30:00.000Z',
          },
        },
      },
    );

    expect(res.received).toBe(true);
    expect(res.matched).toBe(false);
    expect(res.awb).toBe('1490812345678');
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'DELHIVERY_SCAN_PUSH_RECEIVED',
          entityType: 'DelhiveryWebhook',
          entityId: '1490812345678',
        }),
      }),
    );
  });

  it('responds 200 OK cleanly to health-check ping without AWB', async () => {
    const res = await service.handleIncomingWebhook(
      { 'x-delhivery-webhook-secret': 'dlv_wh_test_secret_123' },
      {},
    );
    expect(res.received).toBe(true);
    expect((res as any).ping).toBe(true);
  });

  it('audit-logs auth warning and throws UnauthorizedException when secret is wrong', async () => {
    await expect(
      service.handleIncomingWebhook(
        { 'x-delhivery-webhook-secret': 'wrong_secret' },
        { Shipment: { AWB: '1490812345678' } },
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'DELHIVERY_WEBHOOK_AUTH_WARNING',
          entityType: 'DelhiveryWebhook',
        }),
      }),
    );
  });

  it('accepts live Delhivery push from official whitelisted PROD IP without custom secret header', async () => {
    const res = await service.handleIncomingWebhook(
      { 'x-real-ip': '13.229.195.68' },
      {
        Shipment: {
          AWB: '36636310281573',
          Status: {
            Status: 'In Transit',
            StatusType: 'UD',
            StatusLocation: 'Ahmedabad_Hub (Gujarat)',
          },
        },
      },
    );

    expect(res.received).toBe(true);
    expect(res.awb).toBe('36636310281573');
    expect((res as any).authMethod).toBe('DELHIVERY_IP_WHITELIST');
  });

  it('accepts live Delhivery push from official whitelisted PROD IP even if Delhivery sends its own Authorization header', async () => {
    const res = await service.handleIncomingWebhook(
      {
        'x-real-ip': '13.127.20.101',
        authorization: 'Token delhivery_internal_header',
      },
      {
        Shipment: {
          AWB: '36636310280372',
          Status: {
            Status: 'Delivered',
            StatusType: 'DL',
            StatusLocation: 'Rahuri_ManmadRoad_D (Maharashtra)',
          },
        },
      },
    );

    expect(res.received).toBe(true);
    expect(res.awb).toBe('36636310280372');
    expect((res as any).authMethod).toBe('DELHIVERY_IP_WHITELIST');
  });

  it('rejects spoofed X-Forwarded-For when Nginx-appended real peer IP is not whitelisted', async () => {
    await expect(
      service.handleIncomingWebhook(
        {
          'x-forwarded-for': '13.229.195.68, 203.0.113.99',
          'x-real-ip': '203.0.113.99',
        },
        { Shipment: { AWB: '36636310281573' } },
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('auto-links an incoming Delhivery webhook AWB when ReferenceNo matches an ERP Order number', async () => {
    mockPrisma.order = {
      findFirst: jest.fn().mockResolvedValue({
        id: 'ord-42',
        orderNumber: 'ORD-2026-0042',
        status: 'CONFIRMED',
        paymentMode: 'CASH_ON_DELIVERY',
        paymentStatus: 'PENDING',
        items: [],
        customer: { fullName: 'Rohan Patel', convertedFrom: null },
      }),
      update: jest.fn().mockResolvedValue({}),
    };
    mockPrisma.shipment.create = jest.fn().mockResolvedValue({
      id: 'shp-auto-1',
      orderId: 'ord-42',
      trackingAwb: '36636310281573',
      status: 'MANIFESTED',
      shipmentDirection: 'FORWARD',
      deliveryAttemptCount: 0,
      ofdCallStatus: 'NOT_APPLICABLE',
      order: {
        id: 'ord-42',
        orderNumber: 'ORD-2026-0042',
        status: 'CONFIRMED',
        paymentMode: 'CASH_ON_DELIVERY',
        paymentStatus: 'PENDING',
        items: [],
        customer: { fullName: 'Rohan Patel', convertedFrom: null },
      },
    });
    mockPrisma.$transaction = jest.fn().mockImplementation(async (cb: any) =>
      cb({
        shipmentScanEvent: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
        },
        shipment: { update: jest.fn().mockResolvedValue({}) },
        order: { update: mockPrisma.order.update },
      }),
    );

    const res = await service.handleIncomingWebhook(
      { 'x-real-ip': '13.229.195.68' },
      {
        Shipment: {
          AWB: '36636310281573',
          ReferenceNo: 'ORD-2026-0042',
          Sortcode: 'AMD/NAR',
          Status: {
            Status: 'In Transit',
            StatusType: 'UD',
            StatusLocation: 'Ahmedabad_Hub (Gujarat)',
          },
        },
      },
    );

    expect(res.received).toBe(true);
    expect(res.matched).toBe(true);
    expect((res as any).autoLinked).toBe(true);
    expect((res as any).orderNumber).toBe('ORD-2026-0042');
    expect(mockPrisma.shipment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: 'ord-42',
          trackingAwb: '36636310281573',
          delhiverySortCode: 'AMD/NAR',
        }),
      }),
    );
  });

  it('simulateTestWebhook exercises the full webhook pipeline and returns 200 OK latency', async () => {
    const res = await service.simulateTestWebhook();
    expect(res.ok).toBe(true);
    expect(res.httpStatus).toBe(200);
    expect(res.received).toBe(true);
    expect(res.clientName).toBe('5e7e60-AMRITKALASHAYURVEDA-do');
  });

  it('maps Delhivery portal pre-pickup cancellation (UD + Not Picked + DTUP-210) and CN:Cancelled to CANCELLED + restock', () => {
    const dtup = mapDelhiveryCompositeStatus({
      statusType: 'UD',
      status: 'Not Picked',
      statusCode: 'DTUP-210',
      instructions: 'Seller cancelled the order',
    });
    expect(dtup.shipmentStatus).toBe(ShipmentStatus.CANCELLED);
    expect(dtup.targetOrderStatus).toBe(OrderStatus.CANCELLED);
    expect(dtup.restockReturnedInventory).toBe(true);
    expect(dtup.triggerOfdQueue).toBe(false);

    const cn = mapDelhiveryCompositeStatus({
      statusType: 'CN',
      status: 'Cancelled',
      instructions: 'Cancelled by seller',
    });
    expect(cn.shipmentStatus).toBe(ShipmentStatus.CANCELLED);
    expect(cn.targetOrderStatus).toBe(OrderStatus.CANCELLED);
    expect(cn.restockReturnedInventory).toBe(true);

    // Ensure regular pre-pickup Not Picked without cancellation code/reason does NOT falsely cancel
    const normalNotPicked = mapDelhiveryCompositeStatus({
      statusType: 'UD',
      status: 'Not Picked',
      statusCode: 'X-UCI',
      instructions: 'Pickup scheduled with rider',
    });
    expect(normalNotPicked.shipmentStatus).toBe(ShipmentStatus.NOT_PICKED);
    expect(normalNotPicked.targetOrderStatus).toBeUndefined();
    expect(normalNotPicked.restockReturnedInventory).toBe(false);
  });

  it('auto-cancels Order & Shipment, restores stock idempotently, and notifies exact Salesperson & Billing on Delhivery DTUP-210 webhook', async () => {
    const shipmentUpdate = jest.fn().mockResolvedValue({});
    const orderUpdate = jest.fn().mockResolvedValue({});
    const inventoryUpdate = jest.fn().mockResolvedValue({});
    const inventoryTxCreate = jest.fn().mockResolvedValue({});
    const inventoryTxFindFirst = jest.fn().mockResolvedValue(null);

    mockPrisma.shipment.findUnique = jest.fn().mockResolvedValue({
      id: 'shp-109',
      orderId: 'ord-109',
      trackingAwb: '36636310283710',
      status: ShipmentStatus.MANIFESTED,
      shipmentDirection: 'FORWARD',
      deliveryAttemptCount: 0,
      ofdCallStatus: 'NOT_APPLICABLE',
      order: {
        id: 'ord-109',
        orderNumber: 'MEL-ORD-2026-00109',
        status: OrderStatus.SHIPPED,
        notes: 'Initial order note',
        createdById: 'sales-user-1',
        items: [{ productId: 'prod-1', quantity: 2 }],
        customer: {
          fullName: 'Hareshbhai',
          convertedFrom: { assignedToId: 'sales-user-2' },
        },
      },
    });

    mockPrisma.$transaction = jest.fn().mockImplementation(async (cb: any) =>
      cb({
        shipmentScanEvent: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
        },
        shipment: { update: shipmentUpdate },
        order: { update: orderUpdate },
        inventory: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv-1',
            productId: 'prod-1',
            availableQuantity: 10,
            reservedQuantity: 5,
          }),
          update: inventoryUpdate,
        },
        inventoryTransaction: {
          findFirst: inventoryTxFindFirst,
          create: inventoryTxCreate,
        },
      }),
    );

    const res = await service.handleIncomingWebhook(
      { 'x-real-ip': '13.229.195.68' },
      {
        Shipment: {
          AWB: '36636310283710',
          Status: {
            Status: 'Not Picked',
            StatusType: 'UD',
            StatusCode: 'DTUP-210',
            StatusLocation: 'Ahmedabad_Hub (Gujarat)',
            Instructions: 'Seller cancelled the order',
            StatusDateTime: '2026-12-03T12:15:00.000Z',
          },
        },
      },
    );

    expect(res.received).toBe(true);
    expect(res.matched).toBe(true);
    expect(shipmentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'shp-109' },
        data: expect.objectContaining({
          status: ShipmentStatus.CANCELLED,
          delhiveryNslCode: 'DTUP-210',
          delhiveryInstructions: 'Seller cancelled the order',
        }),
      }),
    );
    expect(orderUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ord-109' },
        data: expect.objectContaining({
          status: OrderStatus.CANCELLED,
          notes: expect.stringContaining('[DELHIVERY CANCELLED]'),
        }),
      }),
    );
    expect(inventoryUpdate).toHaveBeenCalledWith({
      where: { id: 'inv-1' },
      data: { availableQuantity: 12, reservedQuantity: 3 },
    });
    expect(inventoryTxCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          inventoryId: 'inv-1',
          quantity: 2,
          balanceAfter: 12,
        }),
      }),
    );
    // Exact Salesperson creator + lead owner notified with direct link to Cancelled orders tab
    expect(mockNotifications.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'sales-user-1',
        link: '/sales/orders?status=CANCELLED',
      }),
    );
    expect(mockNotifications.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'sales-user-2',
        link: '/sales/orders?status=CANCELLED',
      }),
    );
    // Billing Desk + Admin Control / Courier Tracking notified
    expect(mockNotifications.dispatchToRole).toHaveBeenCalledWith(
      [RoleType.BILLING_EXECUTIVE],
      expect.objectContaining({ link: '/billing?tab=history' }),
    );
    expect(mockNotifications.dispatchToRole).toHaveBeenCalledWith(
      [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
      expect.objectContaining({ link: '/management/dispatch' }),
    );

    // Repeat webhook delivery must remain idempotent (no double restock, no duplicate notifications)
    mockNotifications.createNotification.mockClear();
    mockNotifications.dispatchToRole.mockClear();
    inventoryUpdate.mockClear();
    inventoryTxFindFirst.mockResolvedValue({ id: 'existing-tx-1' });
    mockPrisma.shipment.findUnique.mockResolvedValue({
      id: 'shp-109',
      orderId: 'ord-109',
      trackingAwb: '36636310283710',
      status: ShipmentStatus.CANCELLED,
      shipmentDirection: 'FORWARD',
      deliveryAttemptCount: 0,
      ofdCallStatus: 'NOT_APPLICABLE',
      order: {
        id: 'ord-109',
        orderNumber: 'MEL-ORD-2026-00109',
        status: OrderStatus.CANCELLED,
        notes: 'Initial order note\n[DELHIVERY CANCELLED] already logged',
        createdById: 'sales-user-1',
        items: [{ productId: 'prod-1', quantity: 2 }],
        customer: { fullName: 'Hareshbhai', convertedFrom: null },
      },
    });

    await service.handleIncomingWebhook(
      { 'x-real-ip': '13.229.195.68' },
      {
        Shipment: {
          AWB: '36636310283710',
          Status: {
            Status: 'Not Picked',
            StatusType: 'UD',
            StatusCode: 'DTUP-210',
            Instructions: 'Seller cancelled the order',
            StatusDateTime: '2026-12-03T12:15:00.000Z',
          },
        },
      },
    );

    expect(inventoryUpdate).not.toHaveBeenCalled();
    expect(mockNotifications.createNotification).not.toHaveBeenCalled();
    expect(mockNotifications.dispatchToRole).not.toHaveBeenCalled();
  });
});
