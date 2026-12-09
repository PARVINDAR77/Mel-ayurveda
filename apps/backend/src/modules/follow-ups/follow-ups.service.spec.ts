import { Test, TestingModule } from '@nestjs/testing';
import { FollowUpsService } from './follow-ups.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FollowUpStatus, LeadStatus, RoleType } from '@prisma/client';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

describe('FollowUpsService Unit Tests', () => {
  let service: FollowUpsService;
  let prisma: any;

  const mockUserSales = {
    id: 'user-sales-1',
    employeeCode: 'MEL-SAL-001',
    email: 'ramesh@melayurveda.com',
    firstName: 'Ramesh',
    lastName: 'Patel',
    role: RoleType.SALESPERSON,
    isActive: true,
  };

  const mockLead = {
    id: 'lead-1',
    leadCode: 'MEL-LEAD-000101',
    customerName: 'Aarav Patel',
    assignedToId: 'user-sales-1',
    status: LeadStatus.ASSIGNED,
  };

  beforeEach(async () => {
    prisma = {
      lead: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      followUp: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
      },
      customerFollowUp: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      leadStatusHistory: {
        create: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FollowUpsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<FollowUpsService>(FollowUpsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should throw NotFoundException if lead not found', async () => {
    prisma.lead.findUnique.mockResolvedValue(null);

    await expect(
      service.createFollowUp(
        {
          leadId: 'non-existent',
          scheduledTime: new Date().toISOString(),
        },
        mockUserSales,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('should throw ForbiddenException if salesperson attempts to schedule follow-up for unassigned lead (Anti-IDOR)', async () => {
    prisma.lead.findUnique.mockResolvedValue({
      ...mockLead,
      assignedToId: 'other-user',
    });

    await expect(
      service.createFollowUp(
        {
          leadId: 'lead-1',
          scheduledTime: new Date().toISOString(),
        },
        mockUserSales,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should create scheduled follow-up and advance lead status to FOLLOW_UP_REQUIRED', async () => {
    prisma.lead.findUnique.mockResolvedValue(mockLead);
    const scheduledTime = new Date(Date.now() + 86400000).toISOString();
    prisma.followUp.create.mockResolvedValue({
      id: 'fu-1',
      leadId: mockLead.id,
      assignedToId: mockUserSales.id,
      scheduledTime: new Date(scheduledTime),
      status: FollowUpStatus.SCHEDULED,
    });

    const result = await service.createFollowUp(
      {
        leadId: mockLead.id,
        scheduledTime,
        reminderNotes: 'Check back regarding herbal decoction',
      },
      mockUserSales,
    );

    expect(result.status).toBe(FollowUpStatus.SCHEDULED);
    expect(prisma.followUp.create).toHaveBeenCalled();
    expect(prisma.lead.update).toHaveBeenCalledWith({
      where: { id: mockLead.id },
      data: { status: LeadStatus.FOLLOW_UP_REQUIRED },
    });
  });

  it('should throw ForbiddenException when salesperson attempts to complete another user follow-up', async () => {
    prisma.followUp.findUnique.mockResolvedValue({
      id: 'fu-2',
      assignedToId: 'other-user',
      status: FollowUpStatus.SCHEDULED,
    });

    await expect(
      service.completeFollowUp('fu-2', mockUserSales),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should successfully complete follow-up owned by salesperson', async () => {
    prisma.followUp.findUnique.mockResolvedValue({
      id: 'fu-1',
      assignedToId: mockUserSales.id,
      status: FollowUpStatus.SCHEDULED,
    });
    prisma.followUp.update.mockResolvedValue({
      id: 'fu-1',
      status: FollowUpStatus.COMPLETED,
      completedAt: new Date(),
    });

    const completed = await service.completeFollowUp('fu-1', mockUserSales);
    expect(completed.status).toBe(FollowUpStatus.COMPLETED);
    expect(prisma.followUp.update).toHaveBeenCalled();
  });

  it('getDueFollowUps strictly isolates SALES vs RESELL scopes and filters by assignedToId even for SUPER_ADMIN', async () => {
    const mockAdmin = {
      ...mockUserSales,
      id: 'admin-1',
      role: RoleType.SUPER_ADMIN,
    };

    prisma.followUp.findMany.mockResolvedValue([
      {
        id: 'fu-admin-1',
        leadId: 'lead-1',
        scheduledTime: new Date(Date.now() - 60000),
        status: FollowUpStatus.SCHEDULED,
        reminderNotes: 'Admin test callback',
        lead: { customerName: 'Test Client', phoneNumber: '9999999999', leadCode: 'MEL-L-1' },
      },
    ]);
    prisma.customerFollowUp.findMany.mockResolvedValue([
      {
        id: 'cfu-admin-1',
        customerId: 'cust-1',
        scheduledTime: new Date(Date.now() - 60000),
        status: 'PENDING',
        campaignObjective: 'Refill check',
        customer: { fullName: 'Resell Patient', phoneNumber: '8888888888', customerCode: 'MEL-C-1' },
      },
    ]);

    // SALES scope: must query ONLY FollowUp with assignedToId = admin-1 and NEVER CustomerFollowUp
    const salesDue = await service.getDueFollowUps(mockAdmin, 'SALES');
    expect(prisma.followUp.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ assignedToId: 'admin-1' }),
      }),
    );
    expect(prisma.customerFollowUp.findMany).not.toHaveBeenCalled();
    expect(salesDue).toHaveLength(1);
    expect(salesDue[0].kind).toBe('SALES_FOLLOWUP');

    // RESELL scope: must query ONLY CustomerFollowUp with assignedToId = admin-1 and NEVER FollowUp
    prisma.followUp.findMany.mockClear();
    prisma.customerFollowUp.findMany.mockClear();
    const resellDue = await service.getDueFollowUps(mockAdmin, 'RESELL');
    expect(prisma.customerFollowUp.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ assignedToId: 'admin-1' }),
      }),
    );
    expect(prisma.followUp.findMany).not.toHaveBeenCalled();
    expect(resellDue).toHaveLength(1);
    expect(resellDue[0].kind).toBe('CUSTOMER_FOLLOWUP');
  });

  it('getMyFollowUps attaches previousOrder and cancellationContext while sanitizing salesperson lead fields', async () => {
    const leadUuid = '11111111-1111-4111-8111-111111111111';
    prisma.followUp.count.mockResolvedValue(1);
    prisma.followUp.findMany.mockResolvedValue([
      {
        id: 'fu-cancel-1',
        leadId: leadUuid,
        assignedToId: mockUserSales.id,
        scheduledTime: new Date('2026-12-09T05:00:00.000Z'),
        status: FollowUpStatus.SCHEDULED,
        reminderNotes: '[Approval Officer Cancellation Feedback: PRICE_TOO_HIGH] Ringinng',
        lead: {
          id: leadUuid,
          leadCode: 'MEL-LEAD-000184',
          customerName: 'Fuleshbhai Desai',
          phoneNumber: '6352740926',
          alternatePhone: '9825011223',
          address: '12 Shivalik Society, Satellite',
          city: 'Ahmedabad',
          state: 'Gujarat',
          productInterest: 'Skin Care',
          priority: 'NORMAL',
          status: LeadStatus.FOLLOW_UP_REQUIRED,
          assignedToId: mockUserSales.id,
          sourceType: 'FACEBOOK_ADS',
          customSourceName: 'Secret Ad',
        },
      },
    ]);
    prisma.order.findMany.mockResolvedValue([
      {
        id: 'ord-cancelled-1',
        orderNumber: 'MEL-ORD-2026-00184',
        status: 'CANCELLED',
        paymentMode: 'CASH_ON_DELIVERY',
        totalAmount: 1850,
        notes: `[LEAD:${leadUuid}] | Deliver evening\n[CANCELLED IN VERIFICATION: PRICE_TOO_HIGH] Ringinng`,
        customer: {
          id: 'cust-184',
          fullName: 'Fuleshbhai Desai',
          phoneNumber: '6352740926',
          alternatePhone: '9825011223',
          address: '12 Shivalik Society, Satellite',
          pincode: '380015',
          city: 'Ahmedabad',
          state: 'Gujarat',
          convertedFromId: leadUuid,
        },
        items: [
          {
            productId: 'prod-skn-05',
            quantity: 2,
            unitPrice: 925,
            gstRate: 12,
            product: {
              id: 'prod-skn-05',
              sku: 'MEL-SKN-DARMA-05',
              name: 'Darmacare Syrup',
              mrpPrice: 1200,
              sellingPrice: 950,
              targetDisease: 'Skin Care',
              gstRate: 12,
            },
          },
        ],
      },
    ]);

    const res = await service.getMyFollowUps(
      { tab: 'VERIFICATION_CANCELLED' } as any,
      mockUserSales,
    );

    expect(res.data).toHaveLength(1);
    const row = res.data[0] as any;
    expect(row.previousOrder?.orderNumber).toBe('MEL-ORD-2026-00184');
    expect(row.previousOrder?.customer?.pincode).toBe('380015');
    expect(row.previousOrder?.items).toHaveLength(1);
    expect(row.cancellationContext).toEqual({
      reasonCode: 'PRICE_TOO_HIGH',
      feedback: 'Ringinng',
    });
    // Lead marketing fields must remain strictly sanitized for Salesperson
    expect(row.lead.sourceType).toBeUndefined();
    expect(row.lead.customSourceName).toBeUndefined();
    expect(row.lead.alternatePhone).toBe('9825011223');
    expect(row.lead.address).toBe('12 Shivalik Society, Satellite');
  });

  it('getDueFollowUps strictly isolates APPROVAL pending callbacks from SALES callbacks', async () => {
    const mockAdmin = {
      ...mockUserSales,
      id: 'admin-1',
      role: RoleType.SUPER_ADMIN,
    };

    const mixedFollowUps = [
      {
        id: 'fu-sales-only',
        leadId: 'lead-sales-1',
        scheduledTime: new Date(Date.now() - 60000),
        status: FollowUpStatus.SCHEDULED,
        reminderNotes: 'Normal sales consultation callback',
        lead: { customerName: 'Sales Client', phoneNumber: '9999999991', leadCode: 'MEL-L-1' },
      },
      {
        id: 'fu-approval-only',
        leadId: 'lead-apr-1',
        scheduledTime: new Date(Date.now() - 30000),
        status: FollowUpStatus.SCHEDULED,
        reminderNotes: '[APPROVAL PENDING CALLBACK: CALL_NOT_ANSWERED] Phone ringing, call at 4 PM',
        lead: { customerName: 'Approval Client', phoneNumber: '9999999992', leadCode: 'MEL-L-2' },
      },
    ];
    prisma.followUp.findMany.mockResolvedValue(mixedFollowUps);

    const salesDue = await service.getDueFollowUps(mockAdmin, 'SALES');
    expect(salesDue).toHaveLength(1);
    expect(salesDue[0].id).toBe('fu-sales-only');
    expect(salesDue[0].kind).toBe('SALES_FOLLOWUP');

    const approvalDue = await service.getDueFollowUps(mockAdmin, 'APPROVAL');
    expect(approvalDue).toHaveLength(1);
    expect(approvalDue[0].id).toBe('fu-approval-only');
    expect(approvalDue[0].kind).toBe('APPROVAL_FOLLOWUP');
    expect(approvalDue[0].targetLink).toBe('/approval?approveLeadId=lead-apr-1');
  });
});
