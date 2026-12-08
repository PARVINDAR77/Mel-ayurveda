import { Test, TestingModule } from '@nestjs/testing';
import { OrdersService } from './orders.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FollowUpStatus, LeadStatus, OrderStatus, RoleType } from '@prisma/client';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

describe('OrdersService Unit Tests', () => {
  let service: OrdersService;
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

  const mockUserSales = {
    id: 'user-sal-1',
    employeeCode: 'MEL-SAL-001',
    email: 'ramesh.patel@melayurveda.com',
    firstName: 'Ramesh',
    lastName: 'Patel',
    role: RoleType.SALESPERSON,
    isActive: true,
  };

  const mockCustomer = {
    id: 'cust-1',
    customerCode: 'MEL-CUST-000101',
    fullName: 'Aarav Patel',
  };

  const mockProduct = {
    id: 'prod-1',
    sku: 'MEL-AYUR-001',
    name: 'Artho-Care Oil',
    sellingPrice: 999,
    gstRate: 12.0,
    isActive: true,
  };

  beforeEach(async () => {
    prisma = {
      customer: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn().mockResolvedValue(1),
      },
      lead: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      leadStatusHistory: {
        create: jest.fn(),
      },
      followUp: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      approvalRequest: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
      product: {
        findMany: jest.fn(),
      },
      order: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        aggregate: jest.fn(),
      },
      orderItem: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      inventory: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      inventoryTransaction: {
        create: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    service = module.get<OrdersService>(OrdersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createDraftOrder', () => {
    it('should throw NotFoundException if customer not found', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);

      await expect(
        service.createDraftOrder(
          { customerId: 'non-existent', items: [{ productId: 'prod-1', quantity: 1 }] },
          mockUserMgmt,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if product is invalid or inactive', async () => {
      prisma.customer.findUnique.mockResolvedValue(mockCustomer);
      prisma.product.findMany.mockResolvedValue([]);

      await expect(
        service.createDraftOrder(
          { customerId: 'cust-1', items: [{ productId: 'prod-1', quantity: 1 }] },
          mockUserMgmt,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should calculate subtotal, taxes, and create draft order', async () => {
      prisma.customer.findUnique.mockResolvedValue(mockCustomer);
      prisma.product.findMany.mockResolvedValue([mockProduct]);
      prisma.order.findMany.mockResolvedValue([]);
      prisma.order.create.mockResolvedValue({
        id: 'ord-1',
        orderNumber: 'MEL-ORD-2026-000101',
        status: OrderStatus.DRAFT,
        subtotal: 999,
        totalAmount: 1118.88,
      });

      const res = await service.createDraftOrder(
        { customerId: 'cust-1', items: [{ productId: 'prod-1', quantity: 1 }] },
        mockUserMgmt,
      );

      expect(res.orderNumber).toBe('MEL-ORD-2026-000101');
      expect(res.status).toBe(OrderStatus.DRAFT);
      expect(prisma.order.create).toHaveBeenCalled();
    });

    it('should reject SALESPERSON order creation without a leadId so orders cannot bypass Confirmation Team', async () => {
      await expect(
        service.createDraftOrder(
          {
            customerName: 'Direct Client',
            phoneNumber: '9876543210',
            items: [{ productId: 'prod-1', quantity: 1 }],
          },
          mockUserSales,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('should reject SALESPERSON order creation for a lead assigned to another consultant', async () => {
      prisma.lead.findUnique.mockResolvedValue({
        id: 'lead-other',
        leadCode: 'MEL-LEAD-000999',
        customerName: 'Other Client',
        phoneNumber: '9876543210',
        assignedToId: 'user-sal-OTHER',
        status: LeadStatus.ASSIGNED,
      });

      await expect(
        service.createDraftOrder(
          {
            leadId: 'lead-other',
            customerName: 'Other Client',
            phoneNumber: '9876543210',
            items: [{ productId: 'prod-1', quantity: 1 }],
          },
          mockUserSales,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('should route SALESPERSON lead order to DRAFT + ApprovalRequest (Confirmation Team FIRST, NOT Billing)', async () => {
      const assignedLead = {
        id: 'lead-1',
        leadCode: 'MEL-LEAD-000101',
        customerName: 'Aarav Patel',
        phoneNumber: '9876543210',
        assignedToId: mockUserSales.id,
        status: LeadStatus.INTERESTED,
      };
      prisma.lead.findUnique.mockResolvedValue(assignedLead);
      prisma.customer.findFirst.mockResolvedValue(mockCustomer);
      prisma.customer.update.mockResolvedValue(mockCustomer);
      prisma.product.findMany.mockResolvedValue([mockProduct]);
      prisma.order.findMany.mockResolvedValue([]);
      prisma.order.create.mockResolvedValue({
        id: 'ord-sales-1',
        orderNumber: 'MEL-ORD-2026-000105',
        status: OrderStatus.DRAFT,
        subtotal: 999,
        totalAmount: 1118.88,
      });
      prisma.approvalRequest.findFirst.mockResolvedValue(null);

      const res = await service.createDraftOrder(
        {
          leadId: 'lead-1',
          customerName: 'Aarav Patel',
          phoneNumber: '9876543210',
          items: [{ productId: 'prod-1', quantity: 1 }],
        },
        mockUserSales,
      );

      expect(res.status).toBe(OrderStatus.DRAFT);
      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: OrderStatus.DRAFT }),
        }),
      );
      expect(prisma.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'lead-1' },
          data: expect.objectContaining({ status: LeadStatus.APPROVAL_REQUESTED }),
        }),
      );
      expect(prisma.approvalRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ leadId: 'lead-1' }),
        }),
      );
      expect(mockNotifications.dispatchToRole).toHaveBeenCalledWith(
        [RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN],
        expect.objectContaining({ link: '/approval/queue' }),
      );
    });

    it('should update an existing DRAFT order for the same lead in-place instead of throwing 409 Conflict', async () => {
      const assignedLead = {
        id: 'lead-rectify-1',
        leadCode: 'MEL-LEAD-000202',
        customerName: 'Aarav Patel',
        phoneNumber: '9876543210',
        assignedToId: mockUserSales.id,
        status: LeadStatus.FOLLOW_UP_REQUIRED,
      };
      prisma.lead.findUnique.mockResolvedValue(assignedLead);
      prisma.customer.findFirst.mockResolvedValue({
        ...mockCustomer,
        convertedFromId: 'lead-rectify-1',
      });
      prisma.customer.update.mockResolvedValue({
        ...mockCustomer,
        convertedFromId: 'lead-rectify-1',
      });
      prisma.product.findMany.mockResolvedValue([mockProduct]);
      prisma.order.findMany.mockResolvedValue([]);
      prisma.order.findFirst.mockResolvedValue({
        id: 'ord-existing-draft-1',
        orderNumber: 'MEL-ORD-2026-000202',
      });
      prisma.order.update.mockResolvedValue({
        id: 'ord-existing-draft-1',
        orderNumber: 'MEL-ORD-2026-000202',
        status: OrderStatus.DRAFT,
        subtotal: 999,
        totalAmount: 999,
      });

      const res = await service.createDraftOrder(
        {
          leadId: 'lead-rectify-1',
          customerName: 'Aarav Patel',
          phoneNumber: '9876543210',
          items: [{ productId: 'prod-1', quantity: 1 }],
        },
        mockUserSales,
      );

      expect(res.id).toBe('ord-existing-draft-1');
      expect(res.orderNumber).toBe('MEL-ORD-2026-000202');
      expect(prisma.orderItem.deleteMany).toHaveBeenCalledWith({
        where: { orderId: 'ord-existing-draft-1' },
      });
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'ord-existing-draft-1' } }),
      );
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('should preserve existing customer.convertedFromId on repeat-customer new lead so older lead drafts never conflict', async () => {
      const repeatLead = {
        id: 'lead-repeat-2',
        leadCode: 'MEL-LEAD-000303',
        customerName: 'Aarav Patel',
        phoneNumber: '9876543210',
        assignedToId: mockUserSales.id,
        status: LeadStatus.INTERESTED,
      };
      prisma.lead.findUnique.mockResolvedValue(repeatLead);
      prisma.customer.findFirst.mockResolvedValue({
        ...mockCustomer,
        convertedFromId: 'lead-original-1',
      });
      prisma.customer.update.mockResolvedValue({
        ...mockCustomer,
        convertedFromId: 'lead-original-1',
      });
      prisma.product.findMany.mockResolvedValue([mockProduct]);
      prisma.order.findMany.mockResolvedValue([]);
      prisma.order.findFirst.mockResolvedValue(null);
      prisma.order.create.mockResolvedValue({
        id: 'ord-repeat-2',
        orderNumber: 'MEL-ORD-2026-000303',
        status: OrderStatus.DRAFT,
        subtotal: 999,
        totalAmount: 999,
      });

      const res = await service.createDraftOrder(
        {
          leadId: 'lead-repeat-2',
          customerName: 'Aarav Patel',
          phoneNumber: '9876543210',
          items: [{ productId: 'prod-1', quantity: 1 }],
        },
        mockUserSales,
      );

      expect(res.id).toBe('ord-repeat-2');
      expect(prisma.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            convertedFromId: 'lead-original-1',
          }),
        }),
      );
      expect(prisma.order.create).toHaveBeenCalled();
    });

    it('should re-submit a Verification Cancelled order under the exact existing lead, record particular reason, and auto-complete the FollowUp', async () => {
      const existingLead = {
        id: '11111111-1111-4111-8111-111111111111',
        leadCode: 'MEL-LEAD-000184',
        customerName: 'Fuleshbhai Desai',
        phoneNumber: '6352740926',
        assignedToId: mockUserSales.id,
        status: LeadStatus.FOLLOW_UP_REQUIRED,
      };
      prisma.followUp.findUnique.mockResolvedValue({
        id: '22222222-2222-4222-8222-222222222222',
        leadId: existingLead.id,
        assignedToId: mockUserSales.id,
        status: FollowUpStatus.SCHEDULED,
        reminderNotes: '[Approval Officer Cancellation Feedback: PRICE_TOO_HIGH] Ringinng',
      });
      prisma.lead.findUnique.mockResolvedValue(existingLead);
      prisma.customer.findFirst.mockResolvedValue({
        ...mockCustomer,
        fullName: 'Fuleshbhai Desai',
        phoneNumber: '6352740926',
        convertedFromId: existingLead.id,
      });
      prisma.customer.update.mockResolvedValue({
        ...mockCustomer,
        fullName: 'Fuleshbhai Desai',
        phoneNumber: '6352740926',
        convertedFromId: existingLead.id,
      });
      prisma.product.findMany.mockResolvedValue([mockProduct]);
      prisma.order.findMany.mockResolvedValue([]);
      prisma.order.findFirst.mockResolvedValue(null);
      prisma.order.create.mockResolvedValue({
        id: 'ord-resub-1',
        orderNumber: 'MEL-ORD-2026-000505',
        status: OrderStatus.DRAFT,
        subtotal: 799,
        totalAmount: 799,
      });

      const res = await service.createDraftOrder(
        {
          leadId: existingLead.id,
          customerName: 'Fuleshbhai Desai',
          phoneNumber: '6352740926',
          shippingAddress: '12 Shivalik Society',
          city: 'Ahmedabad',
          state: 'Gujarat',
          pincode: '380015',
          items: [{ productId: 'prod-1', quantity: 1, unitPrice: 799 }],
          resubmitFollowUpId: '22222222-2222-4222-8222-222222222222',
          resubmissionReason: 'PRICE_ADJUSTED',
          resubmissionNotes: 'Offered ₹200 discount and customer confirmed COD delivery.',
        },
        mockUserSales,
      );

      expect(res.orderNumber).toBe('MEL-ORD-2026-000505');
      expect(prisma.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: existingLead.id },
          data: expect.objectContaining({
            status: LeadStatus.APPROVAL_REQUESTED,
            address: '12 Shivalik Society',
            city: 'Ahmedabad',
          }),
        }),
      );
      expect(prisma.approvalRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            leadId: existingLead.id,
            officerNotes: expect.stringContaining('[RESUBMITTED FOR APPROVAL: PRICE_ADJUSTED]'),
          }),
        }),
      );
      expect(prisma.followUp.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: '22222222-2222-4222-8222-222222222222' },
          data: expect.objectContaining({
            status: FollowUpStatus.COMPLETED,
            reminderNotes: expect.stringContaining('[RE-SUBMITTED TO APPROVAL: PRICE_ADJUSTED]'),
          }),
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'ORDER_RESUBMITTED_FOR_APPROVAL',
          }),
        }),
      );
    });

    it('should reject re-submission when particular reason and notes are both blank', async () => {
      await expect(
        service.createDraftOrder(
          {
            leadId: '11111111-1111-4111-8111-111111111111',
            items: [{ productId: 'prod-1', quantity: 1 }],
            resubmitFollowUpId: '22222222-2222-4222-8222-222222222222',
            resubmissionReason: '   ',
            resubmissionNotes: '   ',
          },
          mockUserSales,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should block cross-user re-submission of another salesperson follow-up (Anti-IDOR)', async () => {
      prisma.followUp.findUnique.mockResolvedValue({
        id: '22222222-2222-4222-8222-222222222222',
        leadId: '11111111-1111-4111-8111-111111111111',
        assignedToId: 'other-salesperson-id',
        status: FollowUpStatus.SCHEDULED,
      });

      await expect(
        service.createDraftOrder(
          {
            leadId: '11111111-1111-4111-8111-111111111111',
            items: [{ productId: 'prod-1', quantity: 1 }],
            resubmitFollowUpId: '22222222-2222-4222-8222-222222222222',
            resubmissionReason: 'CUSTOMER_CONFIRMED',
            resubmissionNotes: 'Customer agreed',
          },
          mockUserSales,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('confirmOrder', () => {
    it('should throw BadRequestException if available stock is insufficient', async () => {
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        status: OrderStatus.DRAFT,
        items: [{ productId: 'prod-1', quantity: 5, product: mockProduct }],
      });
      prisma.inventory.findUnique.mockResolvedValue({
        id: 'inv-1',
        productId: 'prod-1',
        availableQuantity: 2, // only 2 available, but requested 5!
        reservedQuantity: 0,
      });

      await expect(
        service.confirmOrder('ord-1', mockUserMgmt),
      ).rejects.toThrow(BadRequestException);
    });

    it('should confirm order and atomically reserve stock', async () => {
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        orderNumber: 'MEL-ORD-2026-000101',
        status: OrderStatus.DRAFT,
        items: [{ productId: 'prod-1', quantity: 2, product: mockProduct }],
      });
      prisma.inventory.findUnique.mockResolvedValue({
        id: 'inv-1',
        productId: 'prod-1',
        availableQuantity: 50,
        reservedQuantity: 5,
      });
      prisma.order.update.mockResolvedValue({
        id: 'ord-1',
        status: OrderStatus.CONFIRMED,
      });

      const res = await service.confirmOrder('ord-1', mockUserMgmt);
      expect(res.status).toBe(OrderStatus.CONFIRMED);
      expect(prisma.inventory.update).toHaveBeenCalledWith({
        where: { id: 'inv-1' },
        data: {
          availableQuantity: 48,
          reservedQuantity: 7,
        },
      });
      expect(prisma.inventoryTransaction.create).toHaveBeenCalled();
    });
  });

  describe('updateOrder — Approval Officer Client Edit Sync to Customer + Lead', () => {
    it('syncs edited customerName, address, city, state, and pincode to BOTH Customer and linked Lead', async () => {
      const leadUuid = '33333333-3333-4333-8333-333333333333';
      const mockApprover = {
        id: 'user-apr-1',
        employeeCode: 'MEL-APR-001',
        email: 'aakash@melayurveda.com',
        firstName: 'Aakash',
        lastName: 'Panchal',
        role: RoleType.APPROVAL_OFFICER,
        isActive: true,
      };
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-edit-1',
        orderNumber: 'MEL-ORD-2026-000149',
        status: OrderStatus.DRAFT,
        customerId: 'cust-149',
        subtotal: 1500,
        discountAmount: 0,
        taxAmount: 160.71,
        totalAmount: 1500,
        notes: `[LEAD:${leadUuid}] [LEAD_CUSTOMER:rajabhai]`,
        customer: {
          id: 'cust-149',
          fullName: 'rajabhai',
          phoneNumber: '8780203152',
          state: 'Gujarat',
          convertedFromId: leadUuid,
        },
        items: [],
      });
      prisma.customer.findFirst.mockResolvedValue(null);
      prisma.lead.update.mockResolvedValue({});
      prisma.order.update.mockResolvedValue({
        id: 'ord-edit-1',
        orderNumber: 'MEL-ORD-2026-000149',
        status: OrderStatus.DRAFT,
        totalAmount: 1500,
        customer: { id: 'cust-149', fullName: 'Rajabhai Patel' },
      });

      await service.updateOrder(
        'ord-edit-1',
        {
          customerName: 'Rajabhai Patel',
          shippingAddress: 'Derdi Janbai, Lathi Main Road',
          city: 'Amreli',
          state: 'Maharashtra',
          pincode: '365435',
          approverRemarks: 'Verified corrected client name and shipping address',
        },
        mockApprover,
      );

      expect(prisma.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cust-149' },
          data: expect.objectContaining({
            fullName: 'Rajabhai Patel',
            address: 'Derdi Janbai, Lathi Main Road',
            city: 'Amreli',
            state: 'Maharashtra',
            pincode: '365435',
          }),
        }),
      );
      expect(prisma.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: leadUuid },
          data: expect.objectContaining({
            customerName: 'Rajabhai Patel',
            address: 'Derdi Janbai, Lathi Main Road',
            city: 'Amreli',
            state: 'Maharashtra',
          }),
        }),
      );
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            notes: expect.stringContaining('[LEAD_CUSTOMER:Rajabhai Patel]'),
          }),
        }),
      );
    });

    it('preserves Lead assigned Salesperson as createdById when Approval Officer creates a draft order', async () => {
      const mockApprover = {
        id: 'user-apr-1',
        employeeCode: 'MEL-APR-001',
        email: 'aakash@melayurveda.com',
        firstName: 'Aakash',
        lastName: 'Panchal',
        role: RoleType.APPROVAL_OFFICER,
        isActive: true,
      };
      prisma.lead.findUnique.mockResolvedValue({
        id: 'lead-149',
        leadCode: 'MEL-LEAD-000149',
        customerName: 'Rajabhai Patel',
        phoneNumber: '8780203152',
        assignedToId: 'sales-vaishali',
        status: LeadStatus.APPROVAL_REQUESTED,
      });
      prisma.customer.findFirst.mockResolvedValue({
        ...mockCustomer,
        id: 'cust-149',
        convertedFromId: 'lead-149',
      });
      prisma.customer.update.mockResolvedValue({
        ...mockCustomer,
        id: 'cust-149',
        convertedFromId: 'lead-149',
      });
      prisma.product.findMany.mockResolvedValue([mockProduct]);
      prisma.order.findMany.mockResolvedValue([]);
      prisma.order.findFirst.mockResolvedValue(null);
      prisma.order.create.mockResolvedValue({
        id: 'ord-owned-by-sales',
        orderNumber: 'MEL-ORD-2026-000900',
        status: OrderStatus.DRAFT,
        subtotal: 999,
        totalAmount: 999,
      });

      await service.createDraftOrder(
        {
          leadId: 'lead-149',
          customerName: 'Rajabhai Patel',
          phoneNumber: '8780203152',
          items: [{ productId: 'prod-1', quantity: 1 }],
        },
        mockApprover,
      );

      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            createdById: 'sales-vaishali',
          }),
        }),
      );
    });
  });
});
