import { Test, TestingModule } from '@nestjs/testing';
import { ApprovalsService } from './approvals.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ApprovalDecision, LeadStatus, RoleType } from '@prisma/client';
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
      },
      order: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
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
});
