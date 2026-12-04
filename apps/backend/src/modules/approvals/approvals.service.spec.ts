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
  });
});
