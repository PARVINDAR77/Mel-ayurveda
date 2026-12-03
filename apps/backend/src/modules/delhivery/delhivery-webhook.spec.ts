import { UnauthorizedException } from '@nestjs/common';
import { DelhiveryService } from './delhivery.service';

describe('DelhiveryService — Live Scan Push Webhook & Diagnostics', () => {
  let service: DelhiveryService;
  let mockPrisma: any;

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

    service = new DelhiveryService(
      mockPrisma as any,
      {} as any,
      { createNotification: jest.fn(), dispatchToRole: jest.fn() } as any,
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
});
