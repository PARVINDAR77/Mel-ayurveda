import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { OrderStatus, RoleType } from '@prisma/client';
import { CustomerFollowupsService } from '../modules/customer-followups/customer-followups.service';
import { OrdersService } from '../modules/orders/orders.service';
import { LeadsService } from '../modules/leads/leads.service';
import { InvoicesService } from '../modules/operations/invoices.service';
import { ReturnsService } from '../modules/operations/returns.service';
import { WafService } from '../modules/waf/waf.service';
import { NotificationsService } from '../modules/notifications/notifications.service';
import { JwtStrategy } from '../modules/auth/strategies/jwt.strategy';
import { hasApiPermission } from './constants/permissions.registry';
import { stripInternalOrderTags } from './utils/rbac.util';

describe('Security Hardening Regression Suite (Phases 1-3)', () => {
  describe('1. Client 360° History Strict Least Privilege (Option A)', () => {
    it('blocks SALESPERSON from viewing unowned customer 360 history with 403 Forbidden', async () => {
      const prisma: any = {
        customer: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'cust-other',
            customerCode: 'MEL-CUST-9999',
            fullName: 'Other Patient',
            phoneNumber: '9999999999',
            convertedFrom: { assignedTo: { id: 'rep-B', employeeCode: 'MEL-SAL-002', firstName: 'B', lastName: 'Rep', role: RoleType.SALESPERSON }, callLogs: [], approvalRequests: [] },
            orders: [{ id: 'ord-B', orderNumber: 'MEL-ORD-99', status: 'DELIVERED', subtotal: 1000, discountAmount: 0, taxAmount: 0, totalAmount: 1000, paymentMode: 'CASH_ON_DELIVERY', paymentStatus: 'PAID', notes: null, createdAt: new Date(), createdBy: { id: 'rep-B', employeeCode: 'MEL-SAL-002', firstName: 'B', lastName: 'Rep', role: RoleType.SALESPERSON }, items: [], invoice: null, shipment: null }],
            followUps: [],
          }),
        },
      };
      const service = new CustomerFollowupsService(prisma, { createNotification: jest.fn() } as any);

      await expect(
        service.getClientFullHistory('cust-other', {
          id: 'rep-A',
          employeeCode: 'MEL-SAL-001',
          email: 'a@mel.com',
          firstName: 'A',
          lastName: 'Rep',
          role: RoleType.SALESPERSON,
          isActive: true,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('scopes getClientHistoryDirectory query to own leads/orders/followUps for FOLLOWUP_EXECUTIVE', async () => {
      const prisma: any = {
        customer: {
          count: jest.fn().mockResolvedValue(0),
          findMany: jest.fn().mockResolvedValue([]),
        },
      };
      const service = new CustomerFollowupsService(prisma, { createNotification: jest.fn() } as any);

      await service.getClientHistoryDirectory(
        { search: 'Rohan', page: 1, limit: 20 },
        {
          id: 'flw-1',
          employeeCode: 'MEL-FLW-001',
          email: 'flw@mel.com',
          firstName: 'Divya',
          lastName: 'Patel',
          role: RoleType.FOLLOWUP_EXECUTIVE,
          isActive: true,
        },
      );

      expect(prisma.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: expect.arrayContaining([
              expect.objectContaining({
                OR: [
                  { convertedFrom: { assignedToId: 'flw-1' } },
                  { orders: { some: { createdById: 'flw-1' } } },
                  { followUps: { some: { assignedToId: 'flw-1' } } },
                ],
              }),
            ]),
          }),
        }),
      );
    });
  });

  describe('2. Order-Creation & Update Bypass Prevention', () => {
    const mockNotifications: any = {
      createNotification: jest.fn().mockResolvedValue({}),
      dispatchToRole: jest.fn().mockResolvedValue([]),
    };

    const salesUser: any = {
      id: 'sal-1',
      employeeCode: 'MEL-SAL-001',
      email: 'sal@mel.com',
      firstName: 'Sal',
      lastName: 'One',
      role: RoleType.SALESPERSON,
      isActive: true,
    };

    it('blocks fake followUpId refill bypass with 403 Forbidden', async () => {
      const prisma: any = {
        customerFollowUp: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const service = new OrdersService(prisma, mockNotifications);

      await expect(
        service.createDraftOrder(
          {
            isRefill: true,
            followUpId: '00000000-0000-4000-8000-000000000001',
            items: [{ productId: 'prod-1', quantity: 1 }],
          },
          salesUser,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks SALESPERSON from creating orders on unassigned leads (assignedToId === null)', async () => {
      const prisma: any = {
        lead: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'lead-unassigned',
            customerName: 'Unassigned Lead',
            phoneNumber: '9876543210',
            assignedToId: null,
          }),
        },
      };
      const service = new OrdersService(prisma, mockNotifications);

      await expect(
        service.createDraftOrder(
          {
            leadId: 'lead-unassigned',
            items: [{ productId: 'prod-1', quantity: 1 }],
          },
          salesUser,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks non-SUPER_ADMIN from auto-creating unknown MEL-* products during order creation', async () => {
      const prisma: any = {
        lead: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'lead-1',
            customerName: 'Patient One',
            phoneNumber: '9876543210',
            assignedToId: 'sal-1',
          }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cust-1', phoneNumber: '9876543210', convertedFromId: 'lead-1' }),
          update: jest.fn().mockResolvedValue({ id: 'cust-1', phoneNumber: '9876543210', convertedFromId: 'lead-1' }),
        },
        product: {
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn(),
        },
        productCategory: { findFirst: jest.fn() },
      };
      const service = new OrdersService(prisma, mockNotifications);

      await expect(
        service.createDraftOrder(
          {
            leadId: 'lead-1',
            items: [{ productId: 'MEL-ROGUE-INJECTED-999', quantity: 1 }],
          },
          salesUser,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('strips forged [LEAD:<uuid>] and [REFILL_ORDER] tags from user notes', () => {
      const cleaned = stripInternalOrderTags(
        'Take after dinner [LEAD:11111111-1111-4111-8111-111111111111] [REFILL_ORDER] [APPROVAL PENDING:FAKE]',
      );
      expect(cleaned).toBe('Take after dinner');
      expect(cleaned).not.toContain('[LEAD:');
      expect(cleaned).not.toContain('[REFILL_ORDER]');
    });

    it('prevents non-sales role (BILLING_EXECUTIVE + SALES_LEADS) from bypassing approval in updateOrder & bulkImportOrders', async () => {
      const billingWithSales: any = {
        id: 'bil-1',
        employeeCode: 'MEL-BIL-001',
        email: 'bil@mel.com',
        firstName: 'Ram',
        lastName: 'Patel',
        role: RoleType.BILLING_EXECUTIVE,
        extraPermissions: ['SALES_LEADS'],
        isActive: true,
      };

      const prisma: any = {
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ord-other',
            orderNumber: 'MEL-ORD-2026-00001',
            createdById: 'sal-other',
            status: OrderStatus.DRAFT,
            subtotal: 1000,
            taxAmount: 0,
            discountAmount: 0,
            totalAmount: 1000,
            items: [],
            customer: { id: 'cust-1', state: 'Gujarat' },
          }),
          create: jest.fn().mockResolvedValue({ id: 'ord-imp-1', orderNumber: 'MEL-ORD-2026-00101', status: OrderStatus.DRAFT }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        product: { findMany: jest.fn().mockResolvedValue([{ id: 'prod-1', name: 'Oil', sku: 'MEL-1', sellingPrice: 500 }]) },
        user: { findMany: jest.fn().mockResolvedValue([]) },
        customer: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cust-1', fullName: 'Test', phoneNumber: '9876543210' }),
          update: jest.fn().mockResolvedValue({ id: 'cust-1' }),
        },
        approvalRequest: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
        lead: { create: jest.fn().mockResolvedValue({ id: 'lead-imp-1' }) },
      };

      const service = new OrdersService(prisma, mockNotifications);

      // Cannot edit another rep's order
      await expect(
        service.updateOrder('ord-other', { status: OrderStatus.CONFIRMED } as any, billingWithSales),
      ).rejects.toThrow(ForbiddenException);

      // Bulk import forces DRAFT and creatorId = bil-1 (cannot import CONFIRMED or spoof agent)
      await service.bulkImportOrders(
        {
          orders: [
            {
              mobile: '9876543210',
              customerName: 'Test',
              status: 'DELIVERED',
              agent: 'MEL-SAL-001',
              amount: 1500,
            },
          ],
        } as any,
        billingWithSales,
      );

      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.DRAFT,
            createdById: 'bil-1',
          }),
        }),
      );
    });
  });

  describe('3. Permissions Registry & Lead Source Privacy Allowlists', () => {
    it('blocks /orders/bulk-import, /orders/:id/confirm, and /roles for extraPermissions', () => {
      expect(hasApiPermission(['SALES_LEADS'], '/api/v1/orders/bulk-import', 'POST')).toBe(false);
      expect(hasApiPermission(['FOLLOWUP_CARE'], '/api/v1/orders/bulk-import', 'POST')).toBe(false);
      expect(hasApiPermission(['ORDERS_MANAGEMENT'], '/api/v1/orders/123/confirm', 'POST')).toBe(false);
      expect(hasApiPermission(['ORDERS_MANAGEMENT'], '/api/v1/orders/bulk-import', 'POST')).toBe(false);
      expect(hasApiPermission(['SALES_LEADS', 'CUSTOMER_CRM'], '/api/v1/roles', 'GET')).toBe(false);
    });

    it('strips CPL, campaign, and sourceType for APPROVAL_OFFICER and PENDING_REVIEWER in LeadsService.findById', async () => {
      const prisma: any = {
        lead: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'lead-1',
            leadCode: 'MEL-LEAD-000101',
            customerName: 'Aarav',
            phoneNumber: '9876543210',
            assignedToId: 'sal-1',
            sourceType: 'FACEBOOK_ADS',
            campaignName: 'Secret_HighROI_Campaign',
            costPerLead: 250,
            rawPayload: { fbclid: 'secret' },
          }),
        },
      };
      const service = new LeadsService(prisma);

      const officerResult: any = await service.findById('lead-1', RoleType.APPROVAL_OFFICER, 'apr-1');
      expect(officerResult.sourceType).toBeUndefined();
      expect(officerResult.campaignName).toBeUndefined();
      expect(officerResult.costPerLead).toBeUndefined();
      expect(officerResult.rawPayload).toBeUndefined();
    });
  });

  describe('4. Invoices/Returns Limit Clamping & Ownership Scoping', () => {
    it('clamps take to <= 200 in InvoicesService.getBillingQueue and scopes FOLLOWUP_EXECUTIVE', async () => {
      const prisma: any = {
        order: {
          count: jest.fn().mockResolvedValue(0),
          findMany: jest.fn().mockResolvedValue([]),
        },
      };
      const service = new InvoicesService(prisma, { dispatchToRole: jest.fn(), createNotification: jest.fn() } as any);

      await service.getBillingQueue(1, 99999, undefined, undefined, {
        id: 'flw-1',
        employeeCode: 'MEL-FLW-001',
        email: 'flw@mel.com',
        firstName: 'Divya',
        lastName: 'Patel',
        role: RoleType.FOLLOWUP_EXECUTIVE,
        isActive: true,
      });

      expect(prisma.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 200,
          where: expect.objectContaining({ createdById: 'flw-1' }),
        }),
      );
    });

    it('clamps take to <= 200 in ReturnsService.getHistory', async () => {
      const prisma: any = {
        orderReturn: {
          count: jest.fn().mockResolvedValue(0),
          findMany: jest.fn().mockResolvedValue([]),
        },
      };
      const service = new ReturnsService(prisma);

      await service.getHistory(1, 50000);
      expect(prisma.orderReturn.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 200 }));
    });
  });

  describe('5. WAF Permanent Blacklist Sync, SSE Tickets & Instant JWT Revocation', () => {
    it('retains MANUAL_BLACKLIST bans older than 15 minutes across cluster syncs', async () => {
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      const farFuture = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
      const mockPrisma: any = {
        auditLog: {
          findMany: jest.fn(async ({ where }: any) => {
            if (where?.action?.in?.includes('WAF_IP_BANNED')) {
              return [
                {
                  action: 'WAF_IP_BANNED',
                  entityId: '198.51.100.200',
                  createdAt: twoHoursAgo,
                  newState: {
                    banScope: 'MANUAL_BLACKLIST',
                    reason: 'Scraper attack',
                    expiresAt: farFuture.toISOString(),
                  },
                },
              ];
            }
            return [];
          }),
        },
      };

      const waf = new WafService(undefined, mockPrisma);
      await waf.syncClusterBansFromDatabase();

      expect(waf.isIpBanned('198.51.100.200')).toMatchObject({
        isBanned: true,
        banScope: 'MANUAL_BLACKLIST',
      });
      waf.onModuleDestroy();
    });

    it('issues single-use SSE stream tickets and rejects replay or revoked tokenVersion', async () => {
      let currentTv = 2;
      const prisma: any = {
        user: {
          findUnique: jest.fn(async () => ({ id: 'u-1', isActive: true, tokenVersion: currentTv })),
        },
      };
      const service = new NotificationsService(prisma);

      const { ticket } = await service.createStreamTicket('u-1');
      expect(await service.consumeStreamTicket(ticket)).toBe('u-1');

      // Single-use replay must be rejected
      await expect(service.consumeStreamTicket(ticket)).rejects.toThrow(UnauthorizedException);

      // Revoked tokenVersion must be rejected even on an unused ticket
      const { ticket: ticket2 } = await service.createStreamTicket('u-1');
      currentTv = 3;
      await expect(service.consumeStreamTicket(ticket2)).rejects.toThrow(UnauthorizedException);

      service.onModuleDestroy();
    });

    it('rejects JWT access tokens immediately in JwtStrategy.validate() when tokenVersion mismatches', async () => {
      const configService: any = {
        get: jest.fn((key: string) => (key === 'NODE_ENV' ? 'development' : undefined)),
      };
      const prisma: any = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'u-1',
            employeeCode: 'MEL-SAL-001',
            email: 'sal@mel.com',
            firstName: 'Sal',
            lastName: 'One',
            phoneNumber: '9876543210',
            role: RoleType.SALESPERSON,
            extraPermissions: [],
            isActive: true,
            isAcceptingLeads: true,
            tokenVersion: 4,
          }),
        },
      };
      const strategy = new JwtStrategy(configService, prisma);

      await expect(
        strategy.validate({ sub: 'u-1', email: 'sal@mel.com', role: 'SALESPERSON', employeeCode: 'MEL-SAL-001', tv: 3 }),
      ).rejects.toThrow(UnauthorizedException);

      const validUser = await strategy.validate({
        sub: 'u-1',
        email: 'sal@mel.com',
        role: 'SALESPERSON',
        employeeCode: 'MEL-SAL-001',
        tv: 4,
      });
      expect(validUser.id).toBe('u-1');
    });
  });
});
