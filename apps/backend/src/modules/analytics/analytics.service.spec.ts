import { Test, TestingModule } from '@nestjs/testing';
import { AnalyticsService } from './analytics.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RoleType, LeadStatus, OrderStatus } from '@prisma/client';

describe('AnalyticsService (Bundle 14 Unit Tests)', () => {
  let service: AnalyticsService;
  let prisma: any;

  const mockPrisma = {
    lead: {
      count: jest.fn(),
    },
    leadSource: {
      findMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    order: {
      count: jest.fn(),
      aggregate: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    orderItem: {
      groupBy: jest.fn(),
    },
    inventory: {
      findMany: jest.fn(),
    },
    auditLog: {
      findMany: jest.fn(),
    },
    callLog: {
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    customerFollowUpLog: {
      count: jest.fn(),
      aggregate: jest.fn(),
    },
    followUp: {
      count: jest.fn(),
    },
    pendingReview: {
      count: jest.fn(),
    },
    approvalRequest: {
      count: jest.fn(),
    },
    customer: {
      count: jest.fn(),
    },
    productCategory: {
      findMany: jest.fn(),
    },
    invoice: {
      aggregate: jest.fn(),
    },
    product: {
      findUnique: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnalyticsService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<AnalyticsService>(AnalyticsService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getAdminDashboard', () => {
    it('should aggregate system-wide metrics and include source distribution', async () => {
      prisma.lead.count.mockResolvedValue(100);
      prisma.leadSource.findMany.mockResolvedValue([
        {
          id: 'src-1',
          name: 'Meta Ads',
          sourceType: 'FACEBOOK_ADS',
          _count: { leads: 50 },
        },
      ]);
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'user-sales-1',
          employeeCode: 'MEL-SAL-001',
          firstName: 'Ramesh',
          lastName: 'Patel',
          isActive: true,
          _count: { assignedLeads: 20, callLogs: 45 },
        },
      ]);
      prisma.order.count.mockResolvedValue(15);
      prisma.order.aggregate.mockResolvedValue({ _sum: { totalAmount: 75000 } });
      prisma.inventory.findMany.mockResolvedValue([
        { availableQuantity: 10, lowStockThreshold: 20 },
      ]);
      prisma.auditLog.findMany.mockResolvedValue([]);

      const result = await service.getAdminDashboard();

      expect(result.overview.totalLeads).toBe(100);
      expect(result.overview.lowStockAlerts).toBe(1);
      expect(result.sourceDistribution).toHaveLength(1);
      expect(result.sourceDistribution[0].sourceName).toBe('Meta Ads');
      expect(result.sourceDistribution[0].percentage).toBe(50);
      expect(result.salesTeamPerformance).toHaveLength(1);
      expect(result.salesTeamPerformance[0].employeeCode).toBe('MEL-SAL-001');
    });
  });

  describe('getSalesDashboard (Strict Zero Lead Source Data)', () => {
    it('should return salesperson pipeline with STRICT ZERO lead source data', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-sales-1',
        employeeCode: 'MEL-SAL-001',
        firstName: 'Ramesh',
        lastName: 'Patel',
      });
      prisma.lead.count.mockResolvedValue(25);
      prisma.callLog.count.mockResolvedValue(10);
      prisma.followUp.count.mockResolvedValue(3);

      const result = await service.getSalesDashboard('user-sales-1');

      expect(result.salesperson.employeeCode).toBe('MEL-SAL-001');
      expect(result.pipeline.totalAssigned).toBe(25);
      expect(result.todayActivity.callsLoggedToday).toBe(10);

      // STRICT ZERO LEAD SOURCE DATA VERIFICATION
      const resultString = JSON.stringify(result).toLowerCase();
      expect(resultString).not.toContain('leadsource');
      expect(resultString).not.toContain('sourcetype');
      expect(resultString).not.toContain('campaign');
      expect(resultString).not.toContain('facebook');
      expect(resultString).not.toContain('costperlead');
      expect((result as any).sourceDistribution).toBeUndefined();
    });
  });

  describe('getPendingReviewDashboard', () => {
    it('should calculate pending review queue metrics and overdue reviews', async () => {
      prisma.lead.count
        .mockResolvedValueOnce(8)  // totalPendingQueue
        .mockResolvedValueOnce(3)  // inReviewQueue
        .mockResolvedValueOnce(2)  // urgentPendingCount
        .mockResolvedValueOnce(4); // highPendingCount
      prisma.pendingReview.count
        .mockResolvedValueOnce(1)  // overdueReviewsCount
        .mockResolvedValueOnce(5)  // decidedToday
        .mockResolvedValueOnce(4)  // approvedToday
        .mockResolvedValueOnce(1)  // rejectedToday
        .mockResolvedValueOnce(0)  // followUpRequestedToday
        .mockResolvedValueOnce(0); // sendBackToday

      const result = await service.getPendingReviewDashboard('user-pnd-1');

      expect(result.queue.totalPendingInQueue).toBe(8);
      expect(result.queue.underReviewCount).toBe(3);
      expect(result.queue.totalOpenWorkload).toBe(11);
      expect(result.queue.overdueReviewsCount).toBe(1);
      expect(result.todayActivity.totalDecidedToday).toBe(5);
      expect(result.todayActivity.approvedToday).toBe(4);
      expect(result.todayActivity.approvalRateToday).toBe(80);
    });
  });

  describe('getApprovalDashboard', () => {
    it('should calculate approval metrics and commercial totals', async () => {
      prisma.approvalRequest.count
        .mockResolvedValueOnce(6)  // totalPendingApproval
        .mockResolvedValueOnce(4)  // decidedToday
        .mockResolvedValueOnce(3)  // approvedToday
        .mockResolvedValueOnce(1)  // rejectedToday
        .mockResolvedValueOnce(0); // sendBackToday
      prisma.productCategory.findMany.mockResolvedValue([
        { id: 'cat-1', name: 'Sandhivata', _count: { products: 3 } },
      ]);
      prisma.order.aggregate.mockResolvedValue({ _sum: { totalAmount: 45000 } });

      const result = await service.getApprovalDashboard('user-apr-1');

      expect(result.queue.totalPendingApproval).toBe(6);
      expect(result.todayActivity.approvedToday).toBe(3);
      expect(result.todayActivity.approvalRate).toBe(75);
      expect(result.commercialImpact.totalApprovedOrderValue).toBe(45000);
      expect(result.diseaseCategories).toHaveLength(1);
    });
  });

  describe('getManagementDashboard', () => {
    it('should aggregate fulfillment, GST tax totals, and low stock items', async () => {
      prisma.customer.count.mockResolvedValue(120);
      prisma.order.count
        .mockResolvedValueOnce(50)  // total
        .mockResolvedValueOnce(5)   // draft
        .mockResolvedValueOnce(10)  // confirmed
        .mockResolvedValueOnce(5)   // processing
        .mockResolvedValueOnce(10)  // shipped
        .mockResolvedValueOnce(18)  // delivered
        .mockResolvedValueOnce(2)   // cancelled
        .mockResolvedValueOnce(0);  // returned
      prisma.order.aggregate
        .mockResolvedValueOnce({ _sum: { totalAmount: 250000 } })
        .mockResolvedValueOnce({ _sum: { totalAmount: 90000 } });
      prisma.invoice.aggregate.mockResolvedValue({
        _sum: {
          totalTax: 30000,
          cgstAmount: 10000,
          sgstAmount: 10000,
          igstAmount: 10000,
          grandTotal: 280000,
        },
      });
      prisma.inventory.findMany.mockResolvedValue([
        {
          productId: 'prod-1',
          availableQuantity: 5,
          reservedQuantity: 2,
          lowStockThreshold: 10,
          product: { name: 'Joint Care Oil', sku: 'SKU-01' },
        },
      ]);
      prisma.orderItem.groupBy.mockResolvedValue([
        { productId: 'prod-1', _sum: { quantity: 40, totalPrice: 40000 } },
      ]);
      prisma.product.findUnique.mockResolvedValue({
        name: 'Joint Care Oil',
        sku: 'SKU-01',
      });

      const result = await service.getManagementDashboard();

      expect(result.customers.totalCustomers).toBe(120);
      expect(result.orders.totalOrders).toBe(50);
      expect(result.orders.deliveredOrders).toBe(18);
      // attempted = 18 + 0 + 2 = 20. 18 / 20 = 90%
      expect(result.orders.deliverySuccessRate).toBe(90);
      expect(result.financials.grossRevenue).toBe(250000);
      expect(result.financials.deliveredRevenue).toBe(90000);
      expect(result.financials.cgstCollected).toBe(10000);
      expect(result.financials.sgstCollected).toBe(10000);
      expect(result.financials.igstCollected).toBe(10000);
      expect(result.inventoryHealth.lowStockCount).toBe(1);
      expect(result.topSellingProducts[0].productName).toBe('Joint Care Oil');
    });
  });

  describe('getDashboard dispatcher', () => {
    it('should delegate to getSalesDashboard when user is SALESPERSON', async () => {
      const spy = jest.spyOn(service, 'getSalesDashboard').mockResolvedValue({} as any);
      await service.getDashboard({ id: 'sales-1', role: RoleType.SALESPERSON });
      expect(spy).toHaveBeenCalledWith('sales-1');
    });

    it('should delegate to getAdminDashboard when user is SUPER_ADMIN', async () => {
      const spy = jest.spyOn(service, 'getAdminDashboard').mockResolvedValue({} as any);
      await service.getDashboard({ id: 'admin-1', role: RoleType.SUPER_ADMIN });
      expect(spy).toHaveBeenCalled();
    });
  });

  describe('getStaffDailyActivity & Sales Monitoring Sheet (IST Bounds)', () => {
    it('should compute exact IST (+05:30) daily bounds, combine CallLog + FollowUp calls, and calculate Grand Total', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'agent-1',
          employeeCode: 'MEL-SAL-001',
          firstName: 'Ankita',
          lastName: 'Jadav',
          email: 'ankita@melayurveda.com',
          phoneNumber: '9876543210',
          role: RoleType.SALESPERSON,
          isActive: true,
          lastLoginAt: null,
          createdAt: new Date(),
        },
        {
          id: 'agent-2',
          employeeCode: 'MEL-SAL-002',
          firstName: 'Bhavesh',
          lastName: 'Rajput',
          email: 'bhavesh@melayurveda.com',
          phoneNumber: '9876543211',
          role: RoleType.SALESPERSON,
          isActive: true,
          lastLoginAt: null,
          createdAt: new Date(),
        },
      ]);

      prisma.lead.count.mockResolvedValue(10);
      // Agent 1: 12 lead calls + 3 follow-up calls = 15 calls; Agent 2: 20 lead calls + 0 follow-up = 20 calls
      prisma.callLog.count.mockImplementation(({ where }: any) =>
        Promise.resolve(where.callerId === 'agent-1' ? 12 : 20),
      );
      prisma.callLog.aggregate.mockImplementation(({ where }: any) =>
        Promise.resolve({ _sum: { durationSeconds: where.callerId === 'agent-1' ? 600 : 1200 } }),
      );
      prisma.callLog.groupBy.mockResolvedValue([]);
      prisma.customerFollowUpLog.count.mockImplementation(({ where }: any) =>
        Promise.resolve(where.callerId === 'agent-1' ? 3 : 0),
      );
      prisma.customerFollowUpLog.aggregate.mockImplementation(({ where }: any) =>
        Promise.resolve({
          _sum: { callDurationSeconds: where.callerId === 'agent-1' ? 180 : 0 },
        }),
      );

      // Agent 1: 1 order (₹1,700 confirmed); Agent 2: 4 orders (₹12,000 confirmed)
      prisma.order.count.mockImplementation(({ where }: any) => {
        if (where.status === OrderStatus.DRAFT) return Promise.resolve(0);
        return Promise.resolve(where.createdById === 'agent-1' ? 1 : 4);
      });
      prisma.order.aggregate.mockImplementation(({ where }: any) => {
        if (where.status === OrderStatus.DRAFT) {
          return Promise.resolve({ _sum: { totalAmount: 0 } });
        }
        return Promise.resolve({
          _sum: { totalAmount: where.createdById === 'agent-1' ? 1700 : 12000 },
        });
      });

      const result = await service.getStaffDailyActivity({
        mode: 'daily',
        date: '2026-12-01',
      });

      // Exact IST bounds check: 2026-12-01T00:00:00.000+05:30 -> 2026-11-30T18:30:00.000Z
      expect(result.timeframe.startDate.toISOString()).toBe('2026-11-30T18:30:00.000Z');
      expect(result.timeframe.endDate.toISOString()).toBe('2026-12-01T18:29:59.999Z');

      // Sorted by amountGenerated DESC: Bhavesh (₹12,000) first, Ankita (₹1,700) second
      expect(result.salesMonitoringSheet.rows).toHaveLength(2);
      expect(result.salesMonitoringSheet.rows[0].name).toBe('Bhavesh Rajput');
      expect(result.salesMonitoringSheet.rows[0].amountGenerated).toBe(12000);
      expect(result.salesMonitoringSheet.rows[1].name).toBe('Ankita Jadav');
      expect(result.salesMonitoringSheet.rows[1].callsCount).toBe(15); // 12 + 3 follow-ups
      expect(result.salesMonitoringSheet.rows[1].callDurationSeconds).toBe(780); // 600 + 180

      // Grand Total verification
      expect(result.salesMonitoringSheet.grandTotal).toEqual({
        agentCount: 2,
        callsCount: 35,
        callDurationSeconds: 1980,
        ordersCount: 5,
        confirmedOrdersCount: 5,
        pendingOrdersCount: 0,
        amountGenerated: 13700,
        confirmedRevenue: 13700,
        pendingRevenue: 0,
        avgOrderValue: 2740,
      });
    });

    it('should support custom date range mode in IST', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      const result = await service.getStaffDailyActivity({
        mode: 'range',
        startDate: '2026-11-25',
        endDate: '2026-12-01',
      });

      expect(result.timeframe.mode).toBe('range');
      expect(result.timeframe.startDate.toISOString()).toBe('2026-11-24T18:30:00.000Z');
      expect(result.timeframe.endDate.toISOString()).toBe('2026-12-01T18:29:59.999Z');
      expect(result.salesMonitoringSheet.grandTotal.amountGenerated).toBe(0);
    });
  });
});
