import { Test, TestingModule } from '@nestjs/testing';
import { InvoicesService } from './invoices.service';
import { InventoryService } from './inventory.service';
import { DispatchService } from './dispatch.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderStatus, RoleType, ShipmentStatus } from '@prisma/client';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

describe('OperationsModule Unit Tests (Bundle 13)', () => {
  let invoicesService: InvoicesService;
  let inventoryService: InventoryService;
  let dispatchService: DispatchService;
  let prisma: any;
  const mockNotifications = {
    createNotification: jest.fn().mockResolvedValue({}),
    dispatchToRole: jest.fn().mockResolvedValue([]),
    dispatchToUsers: jest.fn().mockResolvedValue([]),
  };

  const mockUserMgmt = {
    id: 'user-mgt-1',
    employeeCode: 'MEL-MGT-001',
    email: 'neha.mehta@melayurveda.com',
    firstName: 'Neha',
    lastName: 'Mehta',
    role: RoleType.MANAGEMENT,
    isActive: true,
  };

  const mockOrderGujarat = {
    id: 'ord-1',
    orderNumber: 'MEL-ORD-2026-000101',
    status: OrderStatus.CONFIRMED,
    subtotal: 1000,
    taxAmount: 120,
    totalAmount: 1120,
    customer: { state: 'Gujarat' },
    invoice: null,
    shipment: null,
    items: [],
  };

  const mockOrderOutstate = {
    id: 'ord-2',
    orderNumber: 'MEL-ORD-2026-000102',
    status: OrderStatus.CONFIRMED,
    subtotal: 1000,
    taxAmount: 120,
    totalAmount: 1120,
    customer: { state: 'Rajasthan' },
    invoice: null,
    shipment: null,
    items: [],
  };

  beforeEach(async () => {
    prisma = {
      order: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      invoice: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        count: jest.fn(),
      },
      inventory: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      inventoryTransaction: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      shipment: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      customer: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      lead: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      shipmentRemark: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      auditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InvoicesService,
        InventoryService,
        DispatchService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    invoicesService = module.get<InvoicesService>(InvoicesService);
    inventoryService = module.get<InventoryService>(InventoryService);
    dispatchService = module.get<DispatchService>(DispatchService);
  });

  describe('InvoicesService', () => {
    it('should calculate CGST + SGST (50% each) for intra-state order (Gujarat)', async () => {
      prisma.order.findUnique.mockResolvedValue(mockOrderGujarat);
      prisma.invoice.findMany.mockResolvedValue([]);
      prisma.invoice.create.mockImplementation(({ data }: any) => Promise.resolve({ ...data, id: 'inv-1' }));

      const inv = await invoicesService.generateInvoice('ord-1', mockUserMgmt);
      expect(inv.cgstAmount).toBe(60);
      expect(inv.sgstAmount).toBe(60);
      expect(inv.igstAmount).toBe(0);
      expect(prisma.invoice.create).toHaveBeenCalled();
    });

    it('should calculate IGST (100%) for inter-state order (Rajasthan)', async () => {
      prisma.order.findUnique.mockResolvedValue(mockOrderOutstate);
      prisma.invoice.findMany.mockResolvedValue([]);
      prisma.invoice.create.mockImplementation(({ data }: any) => Promise.resolve({ ...data, id: 'inv-2' }));

      const inv = await invoicesService.generateInvoice('ord-2', mockUserMgmt);
      expect(inv.cgstAmount).toBe(0);
      expect(inv.sgstAmount).toBe(0);
      expect(inv.igstAmount).toBe(120);
    });

    it('should throw BadRequestException if order is in DRAFT status', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrderGujarat,
        status: OrderStatus.DRAFT,
      });

      await expect(
        invoicesService.generateInvoice('ord-1', mockUserMgmt),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('InventoryService', () => {
    it('should restock inventory and log restock transaction', async () => {
      prisma.inventory.findUnique.mockResolvedValue({
        id: 'inv-1',
        productId: 'prod-1',
        availableQuantity: 50,
        product: { sku: 'MEL-AYUR-001' },
      });
      prisma.inventory.update.mockResolvedValue({
        id: 'inv-1',
        availableQuantity: 100,
      });

      const res = await inventoryService.restock(
        { productId: 'prod-1', quantity: 50, batchNumber: 'BATCH-01' },
        mockUserMgmt,
      );

      expect(prisma.inventory.update).toHaveBeenCalledWith({
        where: { id: 'inv-1' },
        data: { availableQuantity: 100 },
      });
      expect(prisma.inventoryTransaction.create).toHaveBeenCalled();
    });
  });

  describe('DispatchService', () => {
    it('should create shipment and transition order status to SHIPPED', async () => {
      prisma.order.findUnique.mockResolvedValue(mockOrderGujarat);
      prisma.invoice.findUnique.mockResolvedValue({ id: 'inv-1', invoiceNumber: 'MEL-INV-2026-00001' });
      prisma.shipment.findUnique.mockResolvedValue(null);
      prisma.shipment.create.mockResolvedValue({
        id: 'ship-1',
        orderId: 'ord-1',
        courierPartner: 'Delhivery',
        trackingAwb: 'DLV123',
        status: ShipmentStatus.MANIFESTED,
      });

      const res = await dispatchService.createShipment(
        'ord-1',
        { courierPartner: 'Delhivery', trackingAwb: 'DLV123' },
        mockUserMgmt,
      );

      expect(res.trackingAwb).toBe('DLV123');
      expect(prisma.order.update).toHaveBeenCalledWith({
        where: { id: 'ord-1' },
        data: { status: OrderStatus.SHIPPED },
      });
    });

    it('should search client history by AWB, Order ID, or Mobile and prioritize the matched order', async () => {
      prisma.customer.findMany.mockResolvedValue([
        {
          id: 'cust-1',
          customerCode: 'MEL-CUST-0001',
          fullName: 'Hareshbhai',
          phoneNumber: '8000004445',
          alternatePhone: null,
          email: null,
          address: 'Near Bus Stand',
          city: 'Patan',
          state: 'Gujarat',
          pincode: '384265',
          createdAt: new Date('2026-11-01T10:00:00Z'),
          convertedFrom: null,
          followUps: [],
          orders: [
            {
              id: 'ord-old',
              orderNumber: 'MEL-ORD-2026-00050',
              status: OrderStatus.DELIVERED,
              totalAmount: 1200,
              subtotal: 1071,
              taxAmount: 129,
              discountAmount: 0,
              createdAt: new Date('2026-12-03T12:00:00Z'),
              invoice: { invoiceNumber: 'MEL-INV-2026-00050' },
              shipment: {
                id: 'shp-old',
                trackingAwb: '36636310200001',
                status: ShipmentStatus.DELIVERED,
                remarks: [],
                scanEvents: [],
              },
              returns: [],
            },
            {
              id: 'ord-target',
              orderNumber: 'MEL-ORD-2026-00109',
              status: OrderStatus.SHIPPED,
              totalAmount: 1500,
              subtotal: 1339,
              taxAmount: 161,
              discountAmount: 0,
              createdAt: new Date('2026-12-01T10:00:00Z'),
              invoice: { invoiceNumber: 'MEL-INV-2026-00106' },
              shipment: {
                id: 'shp-target',
                trackingAwb: '36636310283710',
                status: ShipmentStatus.OUT_FOR_DELIVERY,
                remarks: [{ id: 'rem-1', status: 'OPEN', followUpAt: new Date() }],
                scanEvents: [],
              },
              returns: [],
            },
          ],
        },
      ]);

      const res = await dispatchService.searchClientHistory('36636310283710', 'AWB');

      expect(res.totalMatches).toBe(1);
      expect(res.clients[0].matchContext.matchedBy).toBe('AWB');
      expect(res.clients[0].matchContext.matchedAwb).toBe('36636310283710');
      // Matched order should be sorted to the top even if another order is newer
      expect(res.clients[0].orders[0].id).toBe('ord-target');
      expect(res.clients[0].orders[0].isSearchMatch).toBe(true);
      expect(res.clients[0].summary.totalOrders).toBe(2);
      expect(res.clients[0].summary.deliveredOrders).toBe(1);
      expect(res.clients[0].summary.openFollowUps).toBe(1);
    });

    it('should return empty matches cleanly when query is shorter than 2 characters', async () => {
      const res = await dispatchService.searchClientHistory('a', 'ALL');
      expect(res.totalMatches).toBe(0);
      expect(res.clients).toEqual([]);
      expect(prisma.customer.findMany).not.toHaveBeenCalled();
    });

    it('getDueCourierRemarks strictly scopes reminders to current user (preventing cross-panel/admin leakage)', async () => {
      const mockAdmin = {
        ...mockUserMgmt,
        id: 'admin-1',
        role: RoleType.SUPER_ADMIN,
      };

      await dispatchService.getDueCourierRemarks(mockAdmin);
      expect(prisma.shipmentRemark.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdById: 'admin-1',
          }),
        }),
      );

      prisma.shipmentRemark.findMany.mockClear();
      await dispatchService.getDueCourierRemarks(mockUserMgmt);
      expect(prisma.shipmentRemark.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: [{ createdById: mockUserMgmt.id }, { createdBy: { isActive: false } }],
          }),
        }),
      );
    });

    it('processDueCourierReminders dispatches SSE only to the creator and never broadcasts to SUPER_ADMIN', async () => {
      mockNotifications.dispatchToUsers.mockClear();
      prisma.shipmentRemark.findMany.mockResolvedValue([
        {
          id: 'rem-99',
          createdById: 'user-mgt-1',
          createdBy: { id: 'user-mgt-1', isActive: true },
          remark: 'Call client at 4 PM for COD parcel',
          shipment: {
            trackingAwb: '36636310283710',
            order: {
              orderNumber: 'MEL-ORD-2026-00109',
              customer: { fullName: 'Hareshbhai', phoneNumber: '8000004445' },
            },
          },
        },
      ]);

      const fired = await dispatchService.processDueCourierReminders();
      expect(fired).toBe(1);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
      expect(mockNotifications.dispatchToUsers).toHaveBeenCalledWith(
        ['user-mgt-1'],
        expect.objectContaining({
          link: '/management/follow-ups',
        }),
      );
    });
  });
});
