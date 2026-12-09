import { Test, TestingModule } from '@nestjs/testing';
import { LeadsService } from './leads.service';
import { PrismaService } from '../../prisma/prisma.service';
import { sanitizeLeadForSalesperson, formatLeadForAdmin } from './dto/lead-projections';
import { LeadPriority, LeadStatus, LeadSourceType, OrderStatus, RoleType } from '@prisma/client';

describe('LeadsService (Bundle 05 Verification)', () => {
  let service: LeadsService;
  let prisma: PrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeadsService,
        {
          provide: PrismaService,
          useValue: {
            lead: {
              findMany: jest.fn(),
              findUnique: jest.fn(),
              findFirst: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              count: jest.fn(),
            },
            leadSource: {
              findFirst: jest.fn().mockResolvedValue(null),
            },
            leadAssignment: {
              create: jest.fn(),
            },
            leadStatusHistory: {
              create: jest.fn(),
            },
            auditLog: {
              create: jest.fn(),
            },
            user: {
              findUnique: jest.fn(),
            },
            order: {
              findMany: jest.fn(),
            },
            $transaction: jest.fn((cb) => (typeof cb === 'function' ? cb(prisma) : Promise.all(cb))),
          },
        },
      ],
    }).compile();

    service = module.get<LeadsService>(LeadsService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  describe('Phone Normalization', () => {
    it('should normalize 10-digit Indian phone number', () => {
      expect(service.normalizePhoneNumber('9876543210')).toBe('9876543210');
    });

    it('should strip leading 0 from 11-digit number', () => {
      expect(service.normalizePhoneNumber('09876543210')).toBe('9876543210');
    });

    it('should strip leading 91 country code', () => {
      expect(service.normalizePhoneNumber('+919876543210')).toBe('9876543210');
      expect(service.normalizePhoneNumber('919876543210')).toBe('9876543210');
    });
  });

  describe('Lead Code Generator', () => {
    it('should generate MEL-LEAD-000101 as baseline', async () => {
      jest.spyOn(prisma.lead, 'findMany').mockResolvedValue([]);
      const code = await service.generateLeadCode();
      expect(code).toBe('MEL-LEAD-000101');
    });

    it('should sequentially increment from highest existing lead code while ignoring year-prefixed bulk codes', async () => {
      jest.spyOn(prisma.lead, 'findMany').mockResolvedValue([
        { leadCode: 'MEL-LEAD-2026-00001-9999' },
        { leadCode: 'MEL-LEAD-000101' },
        { leadCode: 'MEL-LEAD-000102' },
      ] as any);
      jest.spyOn(prisma.lead, 'findUnique').mockResolvedValue(null);
      const code = await service.generateLeadCode();
      expect(code).toBe('MEL-LEAD-000103');
    });
  });

  describe('Lead Source Privacy Protection (Strict Security Invariant)', () => {
    const rawLead = {
      id: 'lead-1',
      leadCode: 'MEL-LEAD-000101',
      customerName: 'Rajesh Patel',
      phoneNumber: '9876543210',
      alternatePhone: null,
      email: 'rajesh@gmail.com',
      city: 'Ahmedabad',
      state: 'Gujarat',
      address: 'Satellite Road',
      productInterest: 'Joint Care',
      customerRequirements: 'Knee pain',
      notes: 'Notes',
      priority: LeadPriority.HIGH,
      status: LeadStatus.ASSIGNED,
      assignedAt: new Date(),
      lastContactedAt: null,
      createdAt: new Date(),
      // SENSITIVE MARKETING ATTRIBUTES
      sourceId: 'src-meta-1',
      sourceType: LeadSourceType.FACEBOOK_ADS,
      customSourceName: 'YouTube Seminar',
      campaignId: 'fb_cmp_987654321',
      campaignName: 'JointCare_Ahmedabad_Lookalike_25-55',
      adSetId: 'adset_123',
      adId: 'ad_456',
      costPerLead: 245.5,
      externalLeadId: 'ext_fb_lead_123',
      rawPayload: { click_id: 'fbclid_999' },
    };

    it('salesperson projection must NOT expose any lead source or marketing fields', () => {
      const sanitized = sanitizeLeadForSalesperson(rawLead);
      expect(sanitized).toHaveProperty('leadCode', 'MEL-LEAD-000101');
      expect(sanitized).toHaveProperty('customerName', 'Rajesh Patel');
      expect(sanitized).toHaveProperty('phoneNumber', '9876543210');

      // CRITICAL ASSERTIONS: Must be completely omitted!
      expect((sanitized as any).sourceId).toBeUndefined();
      expect((sanitized as any).sourceType).toBeUndefined();
      expect((sanitized as any).customSourceName).toBeUndefined();
      expect((sanitized as any).campaignId).toBeUndefined();
      expect((sanitized as any).campaignName).toBeUndefined();
      expect((sanitized as any).adSetId).toBeUndefined();
      expect((sanitized as any).adId).toBeUndefined();
      expect((sanitized as any).costPerLead).toBeUndefined();
      expect((sanitized as any).externalLeadId).toBeUndefined();
      expect((sanitized as any).rawPayload).toBeUndefined();
    });

    it('admin projection should retain full marketing source intelligence', () => {
      const adminDto = formatLeadForAdmin(rawLead);
      expect(adminDto).toHaveProperty('sourceType', LeadSourceType.FACEBOOK_ADS);
      expect(adminDto).toHaveProperty('customSourceName', 'YouTube Seminar');
      expect(adminDto).toHaveProperty('campaignName', 'JointCare_Ahmedabad_Lookalike_25-55');
      expect(adminDto).toHaveProperty('costPerLead', 245.5);
    });
  });

  describe('Repeat-Customer Order Isolation in findAll()', () => {
    it('does not mark a newer repeat-customer lead REJECTED from an older cancelled order', async () => {
      const olderOrderDate = new Date('2026-10-01T10:00:00.000Z');
      const newerLeadDate = new Date('2026-12-01T10:00:00.000Z');

      jest.spyOn(prisma.lead, 'findMany').mockResolvedValue([
        {
          id: 'lead-repeat-2',
          leadCode: 'MEL-LEAD-000202',
          customerName: 'Repeat Patient',
          phoneNumber: '9876543210',
          status: LeadStatus.APPROVED,
          createdAt: newerLeadDate,
          assignedToId: 'rep-1',
        },
      ] as any);
      jest.spyOn(prisma.lead, 'count').mockResolvedValue(1);
      (prisma as any).order.findMany.mockResolvedValue([
        {
          id: 'ord-old-cancel',
          orderNumber: 'MEL-ORD-2026-00010',
          status: OrderStatus.CANCELLED,
          notes: 'Old cancelled order',
          createdAt: olderOrderDate,
          updatedAt: olderOrderDate,
          customer: {
            phoneNumber: '9876543210',
            convertedFromId: 'lead-old-1',
          },
          shipment: null,
        },
      ]);

      const result = await service.findAll(
        { page: 1, limit: 20 } as any,
        RoleType.SALESPERSON,
        'rep-1',
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].status).toBe(LeadStatus.APPROVED);
      expect(result.data[0].latestOrder).toBeNull();
    });
  });

  describe('Newest-First Ordering & Same-Day Timestamp Preservation', () => {
    it('queries findAll with deterministic newest-first orderBy tie-breakers', async () => {
      jest.spyOn(prisma.lead, 'findMany').mockResolvedValue([]);
      jest.spyOn(prisma.lead, 'count').mockResolvedValue(0);

      await service.findAll({ page: 1, limit: 20 } as any, RoleType.SALESPERSON, 'rep-1');

      expect(prisma.lead.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [
            { createdAt: 'desc' },
            { assignedAt: { sort: 'desc', nulls: 'last' } },
            { leadCode: 'desc' },
          ],
        }),
      );
    });

    it('does not collapse today inquiryDate onto a fixed 12:00:00 createdAt override', async () => {
      const todayIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
      jest.spyOn(prisma.lead, 'findFirst').mockResolvedValue(null);
      jest.spyOn(prisma.lead, 'findMany').mockResolvedValue([]);
      jest.spyOn(prisma.lead, 'findUnique').mockResolvedValue(null);
      jest.spyOn(prisma.lead, 'create').mockResolvedValue({
        id: 'lead-new-1',
        leadCode: 'MEL-LEAD-000101',
        customerName: 'Fresh Patient',
        phoneNumber: '9876500001',
        status: LeadStatus.ASSIGNED,
        createdAt: new Date(),
      } as any);

      await service.createManualLead(
        {
          customerName: 'Fresh Patient',
          phoneNumber: '9876500001',
          inquiryDate: todayIst,
        } as any,
        'rep-1',
        RoleType.SALESPERSON,
      );

      const createCallArg = (prisma.lead.create as jest.Mock).mock.calls[0][0];
      expect(createCallArg.data.createdAt).toBeUndefined();
      expect(createCallArg.data.rawPayload).toEqual({ inquiryDate: todayIst });
    });
  });

  describe('Updated Lead Sources (RTO, Reference, Resell, Incoming) & Manual Other Input', () => {
    beforeEach(() => {
      jest.spyOn(prisma.lead, 'findFirst').mockResolvedValue(null);
      jest.spyOn(prisma.lead, 'findMany').mockResolvedValue([]);
      jest.spyOn(prisma.lead, 'findUnique').mockResolvedValue(null);
      (prisma as any).leadSource.findFirst.mockResolvedValue({ id: 'src-matched-1' });
    });

    it.each([
      ['RTO', LeadSourceType.RTO],
      ['REFERENCE', LeadSourceType.REFERENCE],
      ['RESELL', LeadSourceType.RESELL],
      ['RECELL', LeadSourceType.RESELL],
      ['INCOMING', LeadSourceType.INCOMING],
    ])(
      'persists %s as %s even when created by a Salesperson while keeping response sanitized',
      async (inputSource, expectedEnum) => {
        jest.spyOn(prisma.lead, 'create').mockResolvedValue({
          id: 'lead-src-1',
          leadCode: 'MEL-LEAD-000105',
          customerName: 'Source Test Patient',
          phoneNumber: '9876540001',
          status: LeadStatus.ASSIGNED,
          sourceType: expectedEnum,
          customSourceName: null,
          createdAt: new Date(),
        } as any);

        const created = await service.createManualLead(
          {
            customerName: 'Source Test Patient',
            phoneNumber: '9876540001',
            sourceType: inputSource,
          } as any,
          'rep-1',
          RoleType.SALESPERSON,
        );

        const createArg = (prisma.lead.create as jest.Mock).mock.calls[0][0];
        expect(createArg.data.sourceType).toBe(expectedEnum);
        expect(createArg.data.customSourceName).toBeNull();
        expect(createArg.data.sourceId).toBe('src-matched-1');
        // Privacy invariant preserved on salesperson response
        expect((created as any).sourceType).toBeUndefined();
        expect((created as any).customSourceName).toBeUndefined();
      },
    );

    it('persists manual customSourceName when sourceType is OTHER', async () => {
      jest.spyOn(prisma.lead, 'create').mockResolvedValue({
        id: 'lead-other-1',
        leadCode: 'MEL-LEAD-000106',
        customerName: 'Custom Source Patient',
        phoneNumber: '9876540002',
        status: LeadStatus.NEW,
        sourceType: LeadSourceType.OTHER,
        customSourceName: 'YouTube Seminar',
        createdAt: new Date(),
      } as any);

      const created = await service.createManualLead(
        {
          customerName: 'Custom Source Patient',
          phoneNumber: '9876540002',
          sourceType: 'OTHER',
          customSourceName: '  YouTube Seminar  ',
        } as any,
        'admin-1',
        RoleType.SUPER_ADMIN,
      );

      const createArg = (prisma.lead.create as jest.Mock).mock.calls[0][0];
      expect(createArg.data.sourceType).toBe(LeadSourceType.OTHER);
      expect(createArg.data.customSourceName).toBe('YouTube Seminar');
      expect(createArg.data.rawPayload).toEqual({ customSourceName: 'YouTube Seminar' });
      expect((created as any).sourceType).toBe(LeadSourceType.OTHER);
      expect((created as any).customSourceName).toBe('YouTube Seminar');
    });

    it('rejects sourceType OTHER when customSourceName is blank', async () => {
      await expect(
        service.createManualLead(
          {
            customerName: 'Missing Custom Source',
            phoneNumber: '9876540003',
            sourceType: 'OTHER',
            customSourceName: '   ',
          } as any,
          'rep-1',
          RoleType.SALESPERSON,
        ),
      ).rejects.toThrow('Please specify a custom lead source name when selecting Other');
    });
  });

  describe('Approval Pending Reason Visibility for Salesperson', () => {
    it('exposes open latestApprovalRequest (with pending reason & officer) to Salesperson without leaking lead sources', async () => {
      jest.spyOn(prisma.lead, 'findMany').mockResolvedValue([
        {
          id: 'lead-pend-1',
          leadCode: 'MEL-LEAD-000501',
          customerName: 'Maheshbhai Patel',
          phoneNumber: '9876500111',
          status: LeadStatus.APPROVAL_REQUESTED,
          sourceType: LeadSourceType.FACEBOOK_ADS,
          campaignName: 'SecretCampaign',
          createdAt: new Date(),
          assignedToId: 'rep-1',
          approvalRequests: [
            {
              id: 'apr-1',
              officerNotes:
                '[APPROVAL PENDING: CALL_NOT_ANSWERED | Callback: 2026-12-09T11:30:00.000Z | By: MEL-APR-001] Phone ringing, call again at 5 PM',
              createdAt: new Date(),
              updatedAt: new Date(),
              officer: {
                id: 'apr-user-1',
                employeeCode: 'MEL-APR-001',
                firstName: 'Aakash',
                lastName: 'Panchal',
              },
            },
          ],
        },
      ] as any);
      jest.spyOn(prisma.lead, 'count').mockResolvedValue(1);
      (prisma as any).order.findMany.mockResolvedValue([]);

      const result = await service.findAll(
        { page: 1, limit: 20 } as any,
        RoleType.SALESPERSON,
        'rep-1',
      );

      expect(result.data).toHaveLength(1);
      expect((result.data[0] as any).latestApprovalRequest?.officerNotes).toContain(
        'CALL_NOT_ANSWERED',
      );
      expect((result.data[0] as any).latestApprovalRequest?.officer?.employeeCode).toBe(
        'MEL-APR-001',
      );
      // Privacy invariant strictly preserved
      expect((result.data[0] as any).sourceType).toBeUndefined();
      expect((result.data[0] as any).campaignName).toBeUndefined();
    });
  });
});
