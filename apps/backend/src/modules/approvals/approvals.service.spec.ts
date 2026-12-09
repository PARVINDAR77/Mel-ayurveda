import { Test, TestingModule } from '@nestjs/testing';
import { ApprovalsService } from './approvals.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ApprovalDecision, FollowUpStatus, LeadStatus, OrderStatus, RoleType } from '@prisma/client';
import { ApprovalQueueFilter } from './dto/approval-queue-query.dto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

describe('ApprovalsService Unit Tests', () => {
  let service: ApprovalsService;
  let prisma: any;

  const mockOfficer = {
    id: 'user-apr-1',
    employeeCode: 'MEL-APR-001',
    email: 'amit.desai@melayurveda.com',
    firstName: 'Amit',
    lastName: 'Desai',
    role: RoleType.APPROVAL_OFFICER,
    isActive: true,
  };

  const mockLead = {
    id: 'lead-1',
    leadCode: 'MEL-LEAD-000101',
    customerName: 'Aarav Patel',
    status: LeadStatus.APPROVAL_REQUESTED,
  };

  const mockApprovalRequest = {
    id: 'apr-req-1',
    leadId: mockLead.id,
    officerId: null,
    decision: null,
    lead: mockLead,
  };

  beforeEach(async () => {
    prisma = {
      lead: {
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn().mockResolvedValue(5),
      },
      customer: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        count: jest.fn().mockResolvedValue(5),
      },
      product: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
      },
      orderItem: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      followUp: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'fu-pending-1' }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      approvalRequest: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 'apr-new' }),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        count: jest.fn(),
      },
      leadStatusHistory: {
        create: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    };

    const mockNotifications = {
      createNotification: jest.fn().mockResolvedValue({}),
      dispatchToRole: jest.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    service = module.get<ApprovalsService>(ApprovalsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('claimApproval', () => {
    it('should throw NotFoundException if approval request not found', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue(null);

      await expect(
        service.claimApproval('non-existent', mockOfficer),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if already claimed by another officer', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        ...mockApprovalRequest,
        officerId: 'other-officer-id',
        officer: { employeeCode: 'MEL-APR-002', firstName: 'Vikram' },
      });

      await expect(
        service.claimApproval('apr-req-1', mockOfficer),
      ).rejects.toThrow(ConflictException);
    });

    it('should claim approval request successfully', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue(mockApprovalRequest);
      prisma.approvalRequest.update.mockResolvedValue({
        ...mockApprovalRequest,
        officerId: mockOfficer.id,
      });

      const res = await service.claimApproval('apr-req-1', mockOfficer);
      expect(res.officerId).toBe(mockOfficer.id);
      expect(prisma.approvalRequest.update).toHaveBeenCalled();
    });
  });

  describe('decideApproval', () => {
    it('should throw ConflictException if request already decided', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        ...mockApprovalRequest,
        decision: ApprovalDecision.APPROVE,
      });

      await expect(
        service.decideApproval(
          'apr-req-1',
          {
            decision: ApprovalDecision.APPROVE,
            officerNotes: 'Notes',
          },
          mockOfficer,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('should execute APPROVE decision: transition lead to APPROVED', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        ...mockApprovalRequest,
        officerId: mockOfficer.id,
      });
      prisma.approvalRequest.update.mockResolvedValue({
        ...mockApprovalRequest,
        decision: ApprovalDecision.APPROVE,
        officerNotes: 'Medical & pricing certified',
      });

      const res = await service.decideApproval(
        'apr-req-1',
        {
          decision: ApprovalDecision.APPROVE,
          officerNotes: 'Medical & pricing certified',
        },
        mockOfficer,
      );

      expect(res.decision).toBe(ApprovalDecision.APPROVE);
      expect(res.nextLeadStatus).toBe(LeadStatus.APPROVED);
      expect(prisma.lead.update).toHaveBeenCalledWith({
        where: { id: mockLead.id },
        data: { status: LeadStatus.APPROVED },
      });
    });

    it('should execute REJECT decision: transition lead to REJECTED', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        ...mockApprovalRequest,
        officerId: mockOfficer.id,
      });
      prisma.approvalRequest.update.mockResolvedValue({
        ...mockApprovalRequest,
        decision: ApprovalDecision.REJECT,
      });

      const res = await service.decideApproval(
        'apr-req-1',
        {
          decision: ApprovalDecision.REJECT,
          decisionReason: 'MEDICAL_CONTRAINDICATION',
          officerNotes: 'Cardiovascular contraindication for high dosage guggulu',
        },
        mockOfficer,
      );

      expect(res.decision).toBe(ApprovalDecision.REJECT);
      expect(res.nextLeadStatus).toBe(LeadStatus.REJECTED);
      expect(prisma.lead.update).toHaveBeenCalledWith({
        where: { id: mockLead.id },
        data: { status: LeadStatus.REJECTED },
      });
    });
  });

  describe('importPendingSheet & dynamic getQueue headers', () => {
    it('should import Excel sheet preserving exact headers & duplicate columns, skip empty rows, and create DRAFT order + ApprovalRequest', async () => {
      prisma.product.findMany.mockResolvedValue([
        { id: 'prod-1', name: 'Arthex Oil', sku: 'MEL-JNT-01', sellingPrice: 1500 },
      ]);
      prisma.lead.create.mockResolvedValue({ id: 'lead-sht-1', leadCode: 'MEL-SHT-00006' });
      prisma.customer.create.mockResolvedValue({ id: 'cust-sht-1' });

      const headers = ['SR NO', "CUSTOMER'S NAME", 'MOBILE', 'PRODUCT - 1', 'QUANTITY', 'PRODUCT - 2', 'QUANTITY', 'AMOUNT'];
      const res = await service.importPendingSheet(
        {
          fileName: 'Dec_Pending.xlsx',
          headers,
          rows: [
            { cells: ['1', 'Vikramsinh Zala', '9876543210', 'Arthex Oil', '2', 'Sariva Tablet', '1', '1500'] },
            { cells: ['', '', '', '', '', '', '', ''] }, // Blank row should be skipped
          ],
        },
        mockOfficer,
      );

      expect(res.importedCount).toBe(1);
      expect(res.skippedCount).toBe(1);
      expect(res.headers).toEqual(headers);
      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            customerName: 'Vikramsinh Zala',
            phoneNumber: '9876543210',
            status: LeadStatus.APPROVAL_REQUESTED,
            rawPayload: expect.objectContaining({
              pendingSheet: expect.objectContaining({
                fileName: 'Dec_Pending.xlsx',
                headers,
                cells: ['1', 'Vikramsinh Zala', '9876543210', 'Arthex Oil', '2', 'Sariva Tablet', '1', '1500'],
              }),
            }),
          }),
        }),
      );
      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'DRAFT',
            totalAmount: 1500,
          }),
        }),
      );
      expect(prisma.approvalRequest.create).toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'PENDING_SHEET_IMPORTED' }),
        }),
      );
    });

    it('should return meta.activeSheetHeaders and per-row pendingSheet from getQueue', async () => {
      const sheetHeaders = ['SR NO', 'CLIENT', 'MOBILE', 'REMARK'];
      prisma.approvalRequest.count.mockResolvedValue(1);
      prisma.approvalRequest.findMany.mockResolvedValue([
        {
          id: 'apr-sheet-1',
          leadId: 'lead-sht-1',
          decision: null,
          lead: {
            id: 'lead-sht-1',
            leadCode: 'MEL-SHT-00001',
            customerName: 'Vikramsinh Zala',
            phoneNumber: '9876543210',
            rawPayload: {
              pendingSheet: {
                batchId: 'sheet-123',
                fileName: 'Custom_Sheet.xlsx',
                uploadedAt: '2026-12-04T09:00:00.000Z',
                headers: sheetHeaders,
                cells: ['1', 'Vikramsinh Zala', '9876543210', 'Call before dispatch'],
              },
            },
          },
        },
      ]);

      const queueRes = await service.getQueue({ page: 1, limit: 50 });

      expect(queueRes.meta.activeSheetHeaders).toEqual(sheetHeaders);
      expect(queueRes.meta.activeSheetFileName).toBe('Custom_Sheet.xlsx');
      expect(queueRes.data[0].pendingSheet?.cells).toEqual([
        '1',
        'Vikramsinh Zala',
        '9876543210',
        'Call before dispatch',
      ]);
    });

    it('should save all 27 Excel columns (Source, Agent, Order ID, Date, multiple Products+Quantities), archive previous "delevered" rows, and skip ghost rows in SMART_AUTO mode', async () => {
      prisma.product.findMany.mockResolvedValue([
        { id: 'prod-1', name: 'Arthex Oil', sku: 'MEL-JNT-01', sellingPrice: 1000, mrpPrice: 1200 },
        { id: 'prod-2', name: 'Sariva Tablet', sku: 'MEL-SKN-02', sellingPrice: 500, mrpPrice: 650 },
      ]);
      prisma.user = {
        findMany: jest.fn().mockResolvedValue([
          { id: 'sales-ramesh', employeeCode: 'MEL-SAL-001', firstName: 'Ramesh', lastName: 'Patel' },
        ]),
      };
      prisma.leadSource = {
        findMany: jest.fn().mockResolvedValue([
          { id: 'src-wa', name: 'WhatsApp', sourceType: 'WHATSAPP' },
        ]),
      };
      prisma.order.findUnique = jest.fn().mockResolvedValue(null);
      prisma.lead.create
        .mockResolvedValueOnce({ id: 'lead-pending-1', leadCode: 'MEL-SHT-00001' })
        .mockResolvedValueOnce({ id: 'lead-hist-2', leadCode: 'MEL-SHT-00002' });
      prisma.customer.create
        .mockResolvedValueOnce({ id: 'cust-1' })
        .mockResolvedValueOnce({ id: 'cust-2' });

      const headers27 = [
        'Source Of Lead',
        'PAYMENT MODE',
        'DELIVERED / INTRANSIT/RTO/SHIPPED',
        'ORDER ID',
        'DATE',
        'Agent',
        "CUSTOMER'S NAME",
        'MOBILE',
        'AL. MOBILE',
        'ADDRESS',
        'PIN CODE',
        'CITY',
        'STATE',
        'DISEASE',
        'AMOUNT',
        'PRODUCT - 1',
        'QUANITY',
        'PRODUCT - 2',
        'QUANITY',
      ];

      const res = await service.importPendingSheet(
        {
          fileName: 'Confirm Sheet Excle (2).xlsx',
          importMode: 'SMART_AUTO',
          headers: headers27,
          rows: [
            // Row 1: Genuine pending order with 2 products + quantities + Ramesh Patel + WhatsApp
            {
              cells: [
                'whatsapp',
                'COD',
                '',
                'ORD-EXCEL-901',
                '02-12-2026',
                'Ramesh Patel',
                'Aman Patel',
                '9898112233',
                '9898000000',
                'SG Highway',
                '380054',
                'Ahmedabad',
                'Gujarat',
                'Skin Care',
                '2500',
                'Arthex Oil',
                '2',
                'Sariva Tablet',
                '1',
              ],
            },
            // Row 2: Previous / historical delivered order (with common "delevered" typo)
            {
              cells: [
                'whatsapp',
                'cod',
                'delevered',
                'ORD-OLD-100',
                '01-12-2026',
                'Ramesh Patel',
                'Old Client',
                '9999000011',
                '',
                'Navrangpura',
                '380009',
                'Ahmedabad',
                'Gujarat',
                'Joint Pain',
                '1500',
                'Arthex Oil',
                '1',
                '',
                '',
              ],
            },
            // Row 3: Ghost incomplete row (no Name, no Mobile, no Order ID)
            {
              cells: ['whatsapp', 'cod', 'delevered', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
            },
          ],
        },
        mockOfficer,
      );

      expect(res.importedPendingCount).toBe(1);
      expect(res.archivedHistoricalCount).toBe(1);
      expect(res.skippedCount).toBe(1);
      expect(res.importedCount).toBe(2);

      // Row 1 saved with exact Source (WHATSAPP), Agent (sales-ramesh), Order ID, and BOTH Product items + quantities!
      expect(prisma.lead.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          data: expect.objectContaining({
            customerName: 'Aman Patel',
            sourceType: 'WHATSAPP',
            sourceId: 'src-wa',
            assignedToId: 'sales-ramesh',
            status: LeadStatus.APPROVAL_REQUESTED,
          }),
        }),
      );
      expect(prisma.order.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          data: expect.objectContaining({
            orderNumber: 'ORD-EXCEL-901',
            status: 'DRAFT',
            totalAmount: 2500,
            createdById: 'sales-ramesh',
            items: {
              create: expect.arrayContaining([
                expect.objectContaining({ productId: 'prod-1', quantity: 2 }),
                expect.objectContaining({ productId: 'prod-2', quantity: 1 }),
              ]),
            },
          }),
        }),
      );

      // Row 2 ("delevered") archived directly as DELIVERED / CONVERTED without entering Approval Queue
      expect(prisma.lead.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          data: expect.objectContaining({
            customerName: 'Old Client',
            status: LeadStatus.CONVERTED,
          }),
        }),
      );
      expect(prisma.order.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          data: expect.objectContaining({
            orderNumber: 'ORD-OLD-100',
            status: 'DELIVERED',
            paymentStatus: 'PAID',
          }),
        }),
      );

      // Only 1 ApprovalRequest created (for Row 1 — NOT for historical Row 2 or ghost Row 3!)
      expect(prisma.approvalRequest.create).toHaveBeenCalledTimes(1);
    });

    it('should persist Excel headers in TEMPLATE_ONLY mode and return them in getQueue even when queue has only native Sales rows', async () => {
      const headers = ['Source Of Lead', 'PAYMENT MODE', 'ORDER ID', "CUSTOMER'S NAME", 'MOBILE'];
      const importRes = await service.importPendingSheet(
        {
          fileName: 'Confirm Sheet Excle (2).xlsx',
          importMode: 'TEMPLATE_ONLY',
          headers,
          rows: [],
        },
        mockOfficer,
      );

      expect(importRes.importedCount).toBe(0);
      expect(importRes.headers).toEqual(headers);
      expect(prisma.lead.create).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'PENDING_SHEET_TEMPLATE_SAVED',
            entityType: 'PendingSheetTemplate',
          }),
        }),
      );

      prisma.auditLog.findFirst = jest.fn().mockResolvedValue({
        createdAt: new Date('2026-12-04T11:30:00.000Z'),
        newState: {
          fileName: 'Confirm Sheet Excle (2).xlsx',
          uploadedAt: '2026-12-04T11:30:00.000Z',
          headers,
        },
      });
      prisma.approvalRequest.count.mockResolvedValue(1);
      prisma.approvalRequest.findMany.mockResolvedValue([
        {
          id: 'apr-native-1',
          leadId: 'lead-native-1',
          decision: null,
          lead: {
            id: 'lead-native-1',
            leadCode: 'MEL-LEAD-000109',
            customerName: 'aman',
            phoneNumber: '9876543210',
            sourceType: 'WHATSAPP',
            rawPayload: null,
          },
        },
      ]);

      const queueRes = await service.getQueue({ page: 1, limit: 50 });
      expect(queueRes.meta.activeSheetHeaders).toEqual(headers);
      expect(queueRes.meta.activeSheetFileName).toBe('Confirm Sheet Excle (2).xlsx');
    });

    it('should mark legacy previous/historical rows (e.g. "delevered") as isPendingApproval=false while keeping genuine DRAFT pending rows as isPendingApproval=true', async () => {
      const sheetHeaders = [
        'SOURCE OF LEAD',
        'PAYMENT MODE',
        'DELIVERED / INTRANSIT/RTO/SHIPPED',
        'ORDER ID',
        'DATE',
        'AGENT',
        "CUSTOMER'S NAME",
        'MOBILE',
      ];
      prisma.approvalRequest.count.mockResolvedValue(2);
      prisma.approvalRequest.findMany.mockResolvedValue([
        {
          id: 'apr-pending-real',
          leadId: 'lead-pending-real',
          decision: null,
          lead: {
            id: 'lead-pending-real',
            leadCode: 'MEL-LEAD-000109',
            customerName: 'aman',
            phoneNumber: '9876543210',
            status: LeadStatus.APPROVAL_REQUESTED,
            rawPayload: null,
          },
        },
        {
          id: 'apr-legacy-delivered',
          leadId: 'lead-legacy-delivered',
          decision: null,
          lead: {
            id: 'lead-legacy-delivered',
            leadCode: 'MEL-SHT-00001',
            customerName: 'Imported Sheet Row 1',
            phoneNumber: 'N/A',
            status: LeadStatus.APPROVAL_REQUESTED,
            rawPayload: {
              pendingSheet: {
                batchId: 'sheet-old',
                fileName: 'Confirm Sheet Excle (2).xlsx',
                uploadedAt: '2026-12-04T09:00:00.000Z',
                headers: sheetHeaders,
                cells: ['whatsapp', 'cod', 'delevered', '', '', '', '', ''],
              },
            },
          },
        },
      ]);
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'ord-draft-109',
          orderNumber: 'MEL-ORD-2026-00109',
          status: 'DRAFT',
          createdAt: new Date('2026-12-04T10:00:00.000Z'),
          customer: { convertedFromId: 'lead-pending-real', phoneNumber: '9876543210' },
          shipment: null,
        },
      ]);

      const queueRes = await service.getQueue({ page: 1, limit: 50 });

      expect(queueRes.meta.pendingApprovalCount).toBe(1);
      expect(queueRes.meta.previousDataCount).toBe(1);

      const realRow = queueRes.data.find((r: any) => r.id === 'apr-pending-real');
      const legacyRow = queueRes.data.find((r: any) => r.id === 'apr-legacy-delivered');

      expect(realRow?.isPendingApproval).toBe(true);
      expect(realRow?.rowCategory).toBe('PENDING_APPROVAL');

      expect(legacyRow?.isPendingApproval).toBe(false);
      expect(legacyRow?.rowCategory).toBe('PREVIOUS_DATA');
      expect(legacyRow?.detectedStatusLabel).toBe('Delivered');
    });

    it('should block APPROVE via decideApproval on a previous/historical ("delevered") row', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: 'apr-legacy-delivered',
        leadId: 'lead-legacy-delivered',
        officerId: mockOfficer.id,
        decision: null,
        lead: {
          id: 'lead-legacy-delivered',
          leadCode: 'MEL-SHT-00001',
          customerName: 'Old Client',
          status: LeadStatus.APPROVAL_REQUESTED,
          rawPayload: {
            pendingSheet: {
              headers: ['DELIVERED / INTRANSIT/RTO/SHIPPED', "CUSTOMER'S NAME", 'MOBILE'],
              cells: ['delevered', 'Old Client', '9999000011'],
            },
          },
        },
      });

      await expect(
        service.decideApproval(
          'apr-legacy-delivered',
          {
            decision: ApprovalDecision.APPROVE,
            officerNotes: 'Attempted approve on previous data',
          },
          mockOfficer,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Approval Client Edit Preservation & Confirm Sheet Re-Approval', () => {
    it('decideApproval(APPROVE) does NOT revert edited Customer.fullName back to stale Lead.customerName', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: 'apr-edit-keep-1',
        leadId: 'lead-149',
        officerId: mockOfficer.id,
        decision: null,
        lead: {
          id: 'lead-149',
          leadCode: 'MEL-LEAD-000149',
          customerName: 'rajabhai',
          phoneNumber: '8780203152',
          status: LeadStatus.APPROVAL_REQUESTED,
        },
      });
      prisma.approvalRequest.update.mockResolvedValue({
        id: 'apr-edit-keep-1',
        decision: ApprovalDecision.APPROVE,
      });
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'ord-draft-149',
          orderNumber: 'MEL-ORD-2026-000149',
          status: OrderStatus.DRAFT,
          customerId: 'cust-149',
          customer: {
            id: 'cust-149',
            fullName: 'Rajabhai Patel', // Edited by Approval Officer right before APPROVE!
            convertedFromId: 'lead-149',
          },
        },
      ]);

      await service.decideApproval(
        'apr-edit-keep-1',
        {
          decision: ApprovalDecision.APPROVE,
          officerNotes: 'Verified edited details',
        },
        mockOfficer,
      );

      // Must NOT revert customer.fullName back to 'rajabhai'!
      expect(prisma.customer.update).not.toHaveBeenCalled();
      // Should instead sync Lead.customerName forward to 'Rajabhai Patel'
      expect(prisma.lead.update).toHaveBeenCalledWith({
        where: { id: 'lead-149' },
        data: { customerName: 'Rajabhai Patel' },
      });
    });

    it('reapproveFromFollowUp saves edits to Customer + Lead, creates CONFIRMED order credited to Salesperson, and completes FollowUp', async () => {
      const reqUuid = '44444444-4444-4444-8444-444444444444';
      const leadUuid = '55555555-5555-4555-8555-555555555555';
      const fuUuid = '66666666-6666-4666-8666-666666666666';

      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: reqUuid,
        leadId: leadUuid,
        followUpId: fuUuid,
        decision: ApprovalDecision.CANCELLED_FOLLOWUP,
        lead: {
          id: leadUuid,
          leadCode: 'MEL-LEAD-000149',
          customerName: 'rajabhai',
          phoneNumber: '8780203152',
          assignedToId: 'sales-vaishali',
          status: LeadStatus.FOLLOW_UP_REQUIRED,
        },
        followUp: {
          id: fuUuid,
          assignedToId: 'sales-vaishali',
          reminderNotes: '[Approval Officer Cancellation Feedback: OTHER] busy2',
        },
      });
      prisma.order.findMany
        .mockResolvedValueOnce([
          {
            id: 'ord-old-cancel',
            orderNumber: 'MEL-ORD-2026-000149',
            status: OrderStatus.CANCELLED,
            createdById: 'sales-vaishali',
            customerId: 'cust-149',
            customer: {
              id: 'cust-149',
              fullName: 'rajabhai',
              phoneNumber: '8780203152',
              convertedFromId: leadUuid,
            },
          },
        ])
        .mockResolvedValueOnce([{ orderNumber: 'MEL-ORD-2026-000150' }]);
      prisma.customer.findFirst.mockResolvedValue(null);
      prisma.customer.update.mockResolvedValue({
        id: 'cust-149',
        fullName: 'Rajabhai Patel',
        phoneNumber: '8780203152',
      });
      prisma.product.findFirst.mockResolvedValue({
        id: 'prod-sor-1',
        sku: 'MEL-SKN-SORCR-03',
        name: 'Sorsiz Cream',
        mrpPrice: 750,
        sellingPrice: 580,
        gstRate: 12,
      });
      prisma.order.create.mockResolvedValue({
        id: 'ord-confirmed-151',
        orderNumber: 'MEL-ORD-2026-000151',
        status: OrderStatus.CONFIRMED,
        totalAmount: 1400,
      });
      prisma.approvalRequest.findMany.mockResolvedValue([]);

      const res = await service.reapproveFromFollowUp(
        reqUuid,
        {
          customerName: 'Rajabhai Patel',
          phoneNumber: '8780203152',
          shippingAddress: 'Derdi Janbai, Lathi',
          city: 'Dhasa',
          state: 'Gujarat',
          pincode: '365435',
          items: [{ productId: 'MEL-SKN-SORCR-03', quantity: 2, unitPrice: 700 }],
        },
        mockOfficer,
      );

      expect(res.success).toBe(true);
      expect(res.order.status).toBe(OrderStatus.CONFIRMED);
      expect(prisma.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cust-149' },
          data: expect.objectContaining({ fullName: 'Rajabhai Patel', pincode: '365435' }),
        }),
      );
      expect(prisma.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: leadUuid },
          data: expect.objectContaining({
            customerName: 'Rajabhai Patel',
            status: LeadStatus.APPROVED,
          }),
        }),
      );
      // Booking Salesperson preserved as createdById (NOT mockOfficer!)
      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            createdById: 'sales-vaishali',
            status: OrderStatus.CONFIRMED,
          }),
        }),
      );
      expect(prisma.followUp.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: fuUuid },
          data: expect.objectContaining({ status: FollowUpStatus.COMPLETED }),
        }),
      );
    });

    it('reapproveFromFollowUp blocks double-approval when lead already has a CONFIRMED order', async () => {
      const reqUuid = '44444444-4444-4444-8444-444444444445';
      const leadUuid = '55555555-5555-4555-8555-555555555556';

      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: reqUuid,
        leadId: leadUuid,
        decision: ApprovalDecision.CANCELLED_FOLLOWUP,
        lead: {
          id: leadUuid,
          leadCode: 'MEL-LEAD-000149',
          customerName: 'Rajabhai Patel',
          phoneNumber: '8780203152',
          status: LeadStatus.APPROVED,
        },
      });
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'ord-already-confirmed',
          orderNumber: 'MEL-ORD-2026-000151',
          status: OrderStatus.CONFIRMED,
          notes: `[LEAD:${leadUuid}]`,
          customer: { convertedFromId: leadUuid },
        },
      ]);

      await expect(
        service.reapproveFromFollowUp(
          reqUuid,
          {
            customerName: 'Rajabhai Patel',
            phoneNumber: '8780203152',
            shippingAddress: 'Derdi Janbai',
            city: 'Dhasa',
            items: [{ productId: 'MEL-SKN-SORCR-03', quantity: 1, unitPrice: 700 }],
          },
          mockOfficer,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('markPendingFollowup keeps ApprovalRequest open & Order DRAFT, creates Approval Officer callback, and notifies particular Salesperson', async () => {
      const reqUuid = '77777777-7777-4777-8777-777777777777';
      const leadUuid = '88888888-8888-4888-8888-888888888888';
      const callbackIso = '2026-12-09T10:30:00.000Z';

      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: reqUuid,
        leadId: leadUuid,
        decision: null,
        officerNotes: 'Formulations: Darmacare Syrup (×1) | Order MEL-ORD-2026-00116 (₹1500)',
        lead: {
          id: leadUuid,
          leadCode: 'MEL-LEAD-000184',
          customerName: 'Fuleshbhai Desai',
          phoneNumber: '6352740926',
          assignedToId: 'sales-vaishali',
          status: LeadStatus.APPROVAL_REQUESTED,
        },
      });
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'ord-draft-116',
          orderNumber: 'MEL-ORD-2026-00116',
          status: OrderStatus.DRAFT,
          createdById: 'sales-vaishali',
          notes: `[LEAD:${leadUuid}] | Deliver after 5pm`,
        },
      ]);
      prisma.followUp.findFirst.mockResolvedValue(null);
      prisma.followUp.create.mockResolvedValue({
        id: 'fu-apr-pending-1',
        leadId: leadUuid,
        assignedToId: mockOfficer.id,
        status: FollowUpStatus.SCHEDULED,
      });
      prisma.approvalRequest.update.mockResolvedValue({
        id: reqUuid,
        decision: null,
        officerId: mockOfficer.id,
      });

      const res = await service.markPendingFollowup(
        reqUuid,
        {
          pendingReason: 'CALL_NOT_ANSWERED',
          scheduledTime: callbackIso,
          pendingNotes: 'Phone ringing, customer asked to call back at 4 PM.',
        },
        mockOfficer,
      );

      expect(res.success).toBe(true);
      expect(res.bookingSalespersonId).toBe('sales-vaishali');
      // FollowUp owned strictly by Approval Officer with [APPROVAL PENDING CALLBACK] marker
      expect(prisma.followUp.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            leadId: leadUuid,
            assignedToId: mockOfficer.id,
            status: FollowUpStatus.SCHEDULED,
            reminderNotes: expect.stringContaining('[APPROVAL PENDING CALLBACK: CALL_NOT_ANSWERED]'),
          }),
        }),
      );
      // ApprovalRequest remains OPEN (no decision set!) with pending banner preserved
      expect(prisma.approvalRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: reqUuid },
          data: expect.objectContaining({
            officerId: mockOfficer.id,
            followUpId: 'fu-apr-pending-1',
            officerNotes: expect.stringContaining('[APPROVAL PENDING: CALL_NOT_ANSWERED'),
          }),
        }),
      );
      // DRAFT Order stays DRAFT and notes tagged for particular Salesperson visibility
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-draft-116' },
          data: expect.objectContaining({
            notes: expect.stringContaining('[APPROVAL PENDING: CALL_NOT_ANSWERED'),
          }),
        }),
      );
      // Real-time notification sent strictly to particular Salesperson
      const notifSvc = (service as any).notificationsService;
      expect(notifSvc.createNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'sales-vaishali',
          link: '/sales/leads',
          title: expect.stringContaining('Approval Pending'),
        }),
      );
    });

    it('decideApproval(APPROVE) auto-completes any open Approval Pending Callback FollowUp', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: 'apr-auto-clear-1',
        leadId: 'lead-auto-clear-1',
        officerId: mockOfficer.id,
        decision: null,
        lead: {
          id: 'lead-auto-clear-1',
          leadCode: 'MEL-LEAD-000190',
          customerName: 'Kalyanbhai',
          phoneNumber: '9876543211',
          status: LeadStatus.APPROVAL_REQUESTED,
        },
      });
      prisma.approvalRequest.update.mockResolvedValue({
        id: 'apr-auto-clear-1',
        decision: ApprovalDecision.APPROVE,
      });
      prisma.order.findMany.mockResolvedValue([]);

      await service.decideApproval(
        'apr-auto-clear-1',
        { decision: ApprovalDecision.APPROVE, officerNotes: 'Confirmed on callback' },
        mockOfficer,
      );

      expect(prisma.followUp.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            leadId: 'lead-auto-clear-1',
            reminderNotes: { contains: '[APPROVAL PENDING CALLBACK' },
          }),
          data: expect.objectContaining({
            status: FollowUpStatus.COMPLETED,
          }),
        }),
      );
    });

    it('getQueue with filter=APPROVED returns ONLY APPROVE decisions sorted newest-decided first and prioritizes CONFIRMED orders', async () => {
      prisma.approvalRequest.count.mockResolvedValue(1);
      prisma.approvalRequest.findMany.mockResolvedValue([
        {
          id: 'apr-approved-1',
          leadId: 'lead-approved-1',
          decision: ApprovalDecision.APPROVE,
          decidedAt: new Date('2026-12-09T07:00:00.000Z'),
          createdAt: new Date('2026-12-09T06:00:00.000Z'),
          lead: {
            id: 'lead-approved-1',
            leadCode: 'MEL-LEAD-000201',
            customerName: 'Approved Patient',
            phoneNumber: '9876500111',
            status: LeadStatus.APPROVED,
            rawPayload: null,
          },
        },
      ]);
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'ord-old-cancel',
          orderNumber: 'MEL-ORD-2026-00010',
          status: OrderStatus.CANCELLED,
          createdAt: new Date('2026-12-08T10:00:00.000Z'),
          customer: { convertedFromId: 'lead-approved-1', phoneNumber: '9876500111' },
          shipment: null,
          invoice: null,
        },
        {
          id: 'ord-confirmed-201',
          orderNumber: 'MEL-ORD-2026-00201',
          status: OrderStatus.CONFIRMED,
          createdAt: new Date('2026-12-09T06:00:00.000Z'),
          customer: { convertedFromId: 'lead-approved-1', phoneNumber: '9876500111' },
          shipment: null,
          invoice: { id: 'inv-1', invoiceNumber: 'MEL-INV-201', grandTotal: 1500 },
        },
      ]);

      const res = await service.getQueue({ filter: ApprovalQueueFilter.APPROVED, page: 1, limit: 100 });

      expect(prisma.approvalRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ decision: ApprovalDecision.APPROVE }),
          orderBy: [{ decidedAt: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }],
        }),
      );
      expect(res.data).toHaveLength(1);
      expect(res.data[0].order?.orderNumber).toBe('MEL-ORD-2026-00201');
    });

    it('getQueue with ALL_ACTIVE exposes accurate markedPendingCount and newArrivalsCount', async () => {
      prisma.approvalRequest.count.mockResolvedValue(2);
      prisma.approvalRequest.findMany.mockResolvedValue([
        {
          id: 'apr-new-1',
          leadId: 'lead-new-1',
          decision: null,
          officerNotes: 'Formulations: Arthex Oil (×1)',
          createdAt: new Date('2026-12-09T07:00:00.000Z'),
          lead: {
            id: 'lead-new-1',
            leadCode: 'MEL-LEAD-000301',
            customerName: 'New Arrival',
            phoneNumber: '9876500301',
            status: LeadStatus.APPROVAL_REQUESTED,
            rawPayload: null,
          },
        },
        {
          id: 'apr-pend-2',
          leadId: 'lead-pend-2',
          decision: null,
          officerNotes: '[APPROVAL PENDING: CALL_NOT_ANSWERED | Callback: 2026-12-09T11:00:00.000Z | By: MEL-APR-001] Ringing',
          createdAt: new Date('2026-12-09T06:00:00.000Z'),
          lead: {
            id: 'lead-pend-2',
            leadCode: 'MEL-LEAD-000302',
            customerName: 'Marked Pending',
            phoneNumber: '9876500302',
            status: LeadStatus.APPROVAL_REQUESTED,
            rawPayload: null,
          },
        },
      ]);
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'ord-301',
          status: OrderStatus.DRAFT,
          createdAt: new Date('2026-12-09T07:00:00.000Z'),
          customer: { convertedFromId: 'lead-new-1', phoneNumber: '9876500301' },
          shipment: null,
        },
        {
          id: 'ord-302',
          status: OrderStatus.DRAFT,
          createdAt: new Date('2026-12-09T06:00:00.000Z'),
          customer: { convertedFromId: 'lead-pend-2', phoneNumber: '9876500302' },
          shipment: null,
        },
      ]);

      const res = await service.getQueue({ filter: ApprovalQueueFilter.ALL_ACTIVE, page: 1, limit: 100 });

      expect(res.meta.pendingApprovalCount).toBe(2);
      expect(res.meta.markedPendingCount).toBe(1);
      expect(res.meta.newArrivalsCount).toBe(1);
    });

    it('reconciles orphaned DRAFT orders (preserving [APPROVAL PENDING] banner & createdAt) into open ApprovalRequests on getQueue(ALL_ACTIVE)', async () => {
      const origDate = new Date('2026-12-09T04:00:00.000Z');
      prisma.lead.findMany = jest.fn().mockResolvedValue([]);
      prisma.lead.findUnique = jest.fn().mockResolvedValue({
        id: 'lead-orphan-1',
        status: LeadStatus.FOLLOW_UP_REQUIRED,
      });
      prisma.approvalRequest.findFirst = jest.fn().mockResolvedValue(null);
      prisma.approvalRequest.findMany
        .mockResolvedValueOnce([]) // existing open requests inside reconcileOrphanedPendingItems
        .mockResolvedValueOnce([
          {
            id: 'apr-reconciled-1',
            leadId: 'lead-orphan-1',
            decision: null,
            officerNotes:
              '[APPROVAL PENDING: BUSY_CALL_LATER | Callback: 2026-12-09T11:00:00.000Z | By: MEL-APR-001] Call at 4pm | Formulations: Arthex Oil (×1) | Order MEL-ORD-2026-00901 (₹999)',
            createdAt: origDate,
            lead: {
              id: 'lead-orphan-1',
              leadCode: 'MEL-LEAD-000901',
              customerName: 'Orphaned Draft Patient',
              phoneNumber: '9876500901',
              status: LeadStatus.APPROVAL_REQUESTED,
              rawPayload: null,
            },
          },
        ]);
      prisma.approvalRequest.count.mockResolvedValue(1);
      prisma.order.findMany
        .mockResolvedValueOnce([
          {
            id: 'ord-draft-901',
            orderNumber: 'MEL-ORD-2026-00901',
            status: OrderStatus.DRAFT,
            totalAmount: 999,
            notes:
              '[LEAD:lead-orphan-1]\n[APPROVAL PENDING: BUSY_CALL_LATER | Callback: 2026-12-09T11:00:00.000Z | By: MEL-APR-001] Call at 4pm',
            createdAt: origDate,
            customer: {
              id: 'cust-901',
              fullName: 'Orphaned Draft Patient',
              phoneNumber: '9876500901',
              convertedFromId: 'lead-orphan-1',
            },
            items: [{ quantity: 1, product: { name: 'Arthex Oil' } }],
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'ord-draft-901',
            orderNumber: 'MEL-ORD-2026-00901',
            status: OrderStatus.DRAFT,
            totalAmount: 999,
            createdAt: origDate,
            customer: { convertedFromId: 'lead-orphan-1', phoneNumber: '9876500901' },
            shipment: null,
          },
        ]);

      const res = await service.getQueue({ filter: ApprovalQueueFilter.ALL_ACTIVE, page: 1, limit: 100 });

      expect(prisma.approvalRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            leadId: 'lead-orphan-1',
            createdAt: origDate,
            officerNotes: expect.stringContaining('[APPROVAL PENDING: BUSY_CALL_LATER'),
          }),
        }),
      );
      expect(res.data).toHaveLength(1);
      expect(res.meta.pendingApprovalCount).toBe(1);
      expect(res.meta.markedPendingCount).toBe(1);
    });

    it('does not misclassify a brand-new Pending Sheet request as Previous Data due to a repeat customer older DELIVERED order', async () => {
      prisma.approvalRequest.count.mockResolvedValue(1);
      prisma.approvalRequest.findMany.mockResolvedValue([
        {
          id: 'apr-repeat-new',
          leadId: 'lead-repeat-new',
          decision: null,
          officerNotes: 'New repeat inquiry',
          createdAt: new Date('2026-12-09T07:00:00.000Z'),
          lead: {
            id: 'lead-repeat-new',
            leadCode: 'MEL-LEAD-000950',
            customerName: 'Repeat Patient',
            phoneNumber: '9876500950',
            status: LeadStatus.APPROVAL_REQUESTED,
            rawPayload: null,
          },
        },
      ]);
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'ord-old-delivered',
          orderNumber: 'MEL-ORD-2026-00001',
          status: OrderStatus.DELIVERED,
          createdAt: new Date('2026-11-01T10:00:00.000Z'),
          customer: { convertedFromId: 'lead-old-other', phoneNumber: '9876500950' },
          shipment: { status: 'DELIVERED' },
        },
      ]);

      const res = await service.getQueue({ filter: ApprovalQueueFilter.ALL_ACTIVE, page: 1, limit: 100 });

      expect(res.data).toHaveLength(1);
      expect(res.data[0].isPendingApproval).toBe(true);
      expect(res.data[0].order).toBeNull();
    });
  });
});
