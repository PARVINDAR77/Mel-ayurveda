import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RoleType, LeadStatus, OrderStatus, FollowUpStatus } from '@prisma/client';
import { getIstDateKey, getIstDayBounds, getIstMonthStart } from '../../common/utils/ist-date.util';
import { evaluatePendingSheetRowState } from '../approvals/pending-sheet-row-state.util';

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Dynamic dashboard dispatcher based on authenticated user's role
   */
  async getDashboard(user: any) {
    switch (user.role) {
      case RoleType.SUPER_ADMIN:
        return this.getAdminDashboard();
      case RoleType.SALESPERSON:
      case RoleType.FOLLOWUP_EXECUTIVE:
        return this.getSalesDashboard(user.id);
      case RoleType.PENDING_REVIEWER:
        return this.getApprovalDashboard(user.id);
      case RoleType.APPROVAL_OFFICER:
        return this.getApprovalDashboard(user.id);
      case RoleType.MANAGEMENT:
      case RoleType.BILLING_EXECUTIVE:
        return this.getManagementDashboard();
      default:
        throw new ForbiddenException('User role is not authorized for any dashboard view');
    }
  }

  /**
   * Counts genuinely pending approval rows (excluding historical PREVIOUS_DATA Excel rows).
   */
  private async countGenuinePendingApprovals(): Promise<number> {
    if (typeof this.prisma.approvalRequest?.findMany === 'function') {
      const openReqs = await this.prisma.approvalRequest.findMany({
        where: { decision: null },
        select: {
          id: true,
          leadId: true,
          decision: true,
          lead: {
            select: {
              id: true,
              customerName: true,
              phoneNumber: true,
              status: true,
              rawPayload: true,
            },
          },
        },
      });
      const seenLeadIds = new Set<string>();
      let count = 0;
      for (const r of openReqs) {
        if (r.leadId) {
          if (seenLeadIds.has(r.leadId)) continue;
          seenLeadIds.add(r.leadId);
        }
        const rawPayload = (r.lead as any)?.rawPayload;
        const pendingSheet =
          rawPayload && typeof rawPayload === 'object' && rawPayload.pendingSheet
            ? rawPayload.pendingSheet
            : null;
        const state = evaluatePendingSheetRowState({ ...r, pendingSheet });
        if (state.isPendingApproval) count += 1;
      }
      return count;
    }
    return this.prisma.approvalRequest.count({ where: { decision: null } });
  }

  /**
   * Panel 01: Super Admin Executive Master Dashboard
   */
  async getAdminDashboard() {
    const istToday = this.getIstTodayYmd();
    const todayStart = new Date(`${istToday}T00:00:00.000+05:30`);
    const todayEnd = new Date(`${istToday}T23:59:59.999+05:30`);
    const [istYear, istMonth] = istToday.split('-');
    const startOfMonth = new Date(`${istYear}-${istMonth}-01T00:00:00.000+05:30`);

    // Lead, Order, Call, and Approval metrics
    const [
      totalLeads,
      leadsThisMonth,
      convertedLeads,
      pendingReviewLeads,
      approvalRequestedLeads,
      approvedLeads,
      rejectedLeads,
      leadSources,
      salespeople,
      totalOrders,
      confirmedOrders,
      draftOrders,
      orderAggregates,
      todaysSalesAggregate,
      monthlySalesAggregate,
      totalCalls,
      callsToday,
      pendingApprovals,
      recentOrders,
      inventorySummary,
      recentAuditLogs,
    ] = await Promise.all([
      this.prisma.lead.count(),
      this.prisma.lead.count({ where: { createdAt: { gte: startOfMonth } } }),
      this.prisma.lead.count({ where: { status: LeadStatus.CONVERTED } }),
      this.prisma.lead.count({ where: { status: { in: [LeadStatus.PENDING_REVIEW, LeadStatus.UNDER_REVIEW] } } }),
      this.prisma.lead.count({ where: { status: LeadStatus.APPROVAL_REQUESTED } }),
      this.prisma.lead.count({ where: { status: LeadStatus.APPROVED } }),
      this.prisma.lead.count({ where: { status: LeadStatus.REJECTED } }),
      this.prisma.leadSource.findMany({
        include: {
          _count: { select: { leads: true } },
        },
      }),
      this.prisma.user.findMany({
        where: { role: RoleType.SALESPERSON },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          isActive: true,
          _count: {
            select: {
              assignedLeads: true,
              callLogs: true,
            },
          },
        },
      }),
      this.prisma.order.count(),
      this.prisma.order.count({
        where: {
          status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.SHIPPED, OrderStatus.DELIVERED] },
        },
      }),
      this.prisma.order.count({ where: { status: OrderStatus.DRAFT } }),
      this.prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: {
          status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.SHIPPED, OrderStatus.DELIVERED] },
        },
      }),
      this.prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: {
          status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.SHIPPED, OrderStatus.DELIVERED] },
          createdAt: { gte: todayStart, lte: todayEnd },
        },
      }),
      this.prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: {
          status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.SHIPPED, OrderStatus.DELIVERED] },
          createdAt: { gte: startOfMonth },
        },
      }),
      this.prisma.callLog.count(),
      this.prisma.callLog.count({
        where: { calledAt: { gte: todayStart, lte: todayEnd } },
      }),
      this.countGenuinePendingApprovals(),
      this.prisma.order.findMany({
        take: 6,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: {
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              phoneNumber: true,
              city: true,
              state: true,
            },
          },
          items: {
            include: {
              product: {
                select: { id: true, name: true, sku: true },
              },
            },
          },
        },
      }),
      this.prisma.inventory.findMany({
        select: {
          availableQuantity: true,
          lowStockThreshold: true,
        },
      }),
      this.prisma.auditLog.findMany({
        take: 10,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: { employeeCode: true, firstName: true, lastName: true },
          },
        },
      }),
    ]);

    // Lead Source breakdown (Admin ONLY)
    const sourceDistribution = leadSources.map((source) => ({
      sourceId: source.id,
      sourceName: source.name,
      channel: source.sourceType,
      leadsCount: source._count.leads,
      percentage: totalLeads > 0 ? Number(((source._count.leads / totalLeads) * 100).toFixed(1)) : 0,
    }));

    // Sales team performance overview (batched with groupBy to avoid N+1 queries; falls back cleanly in partial mocks)
    const repIds = salespeople.map((r) => r.id);
    const realizedStatuses = [
      OrderStatus.CONFIRMED,
      OrderStatus.PROCESSING,
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
    ];
    let salesTeamPerformance: Array<any>;
    if (
      repIds.length > 0 &&
      typeof (this.prisma.lead as any)?.groupBy === 'function' &&
      typeof (this.prisma.callLog as any)?.groupBy === 'function' &&
      typeof (this.prisma.order as any)?.groupBy === 'function'
    ) {
      const [convGroups, callGroups, orderGroups] = await Promise.all([
        this.prisma.lead.groupBy({
          by: ['assignedToId'],
          where: { assignedToId: { in: repIds }, status: LeadStatus.CONVERTED },
          _count: { id: true },
        }),
        this.prisma.callLog.groupBy({
          by: ['callerId'],
          where: { callerId: { in: repIds }, calledAt: { gte: todayStart, lte: todayEnd } },
          _count: { id: true },
        }),
        this.prisma.order.groupBy({
          by: ['createdById'],
          where: {
            createdById: { in: repIds },
            createdAt: { gte: todayStart, lte: todayEnd },
            status: { in: realizedStatuses },
          },
          _count: { id: true },
          _sum: { totalAmount: true },
        }),
      ]);
      const convMap = new Map(convGroups.map((g) => [g.assignedToId, g._count.id]));
      const callsMap = new Map(callGroups.map((g) => [g.callerId, g._count.id]));
      const ordersMap = new Map(
        orderGroups.map((g) => [
          g.createdById,
          { count: g._count.id, sum: Number(g._sum.totalAmount || 0) },
        ]),
      );

      salesTeamPerformance = salespeople.map((rep) => {
        const conversions = convMap.get(rep.id) || 0;
        const repCallsToday = callsMap.get(rep.id) || 0;
        const ordStat = ordersMap.get(rep.id) || { count: 0, sum: 0 };
        const conversionRate =
          rep._count.assignedLeads > 0
            ? Number(((conversions / rep._count.assignedLeads) * 100).toFixed(1))
            : 0;
        return {
          id: rep.id,
          employeeCode: rep.employeeCode,
          name: `${rep.firstName} ${rep.lastName}`,
          isActive: rep.isActive,
          assignedLeads: rep._count.assignedLeads,
          callsLogged: rep._count.callLogs,
          callsToday: repCallsToday,
          ordersToday: ordStat.count,
          salesAmountToday: ordStat.sum,
          conversions,
          conversionRate,
        };
      });
    } else {
      salesTeamPerformance = await Promise.all(
        salespeople.map(async (rep) => {
          const [conversions, repCallsToday, repOrdersToday, repAmountTodayAgg] = await Promise.all([
            this.prisma.lead.count({
              where: {
                assignedToId: rep.id,
                status: LeadStatus.CONVERTED,
              },
            }),
            this.prisma.callLog.count({
              where: {
                callerId: rep.id,
                calledAt: { gte: todayStart, lte: todayEnd },
              },
            }),
            this.prisma.order.count({
              where: {
                createdById: rep.id,
                createdAt: { gte: todayStart, lte: todayEnd },
                status: { in: realizedStatuses },
              },
            }),
            this.prisma.order.aggregate({
              where: {
                createdById: rep.id,
                createdAt: { gte: todayStart, lte: todayEnd },
                status: { in: realizedStatuses },
              },
              _sum: { totalAmount: true },
            }),
          ]);
          const conversionRate =
            rep._count.assignedLeads > 0
              ? Number(((conversions / rep._count.assignedLeads) * 100).toFixed(1))
              : 0;

          return {
            id: rep.id,
            employeeCode: rep.employeeCode,
            name: `${rep.firstName} ${rep.lastName}`,
            isActive: rep.isActive,
            assignedLeads: rep._count.assignedLeads,
            callsLogged: rep._count.callLogs,
            callsToday: repCallsToday || 0,
            ordersToday: repOrdersToday || 0,
            salesAmountToday: Number(repAmountTodayAgg?._sum?.totalAmount || 0),
            conversions,
            conversionRate,
          };
        }),
      );
    }

    salesTeamPerformance.sort(
      (a, b) =>
        b.salesAmountToday - a.salesAmountToday ||
        b.ordersToday - a.ordersToday ||
        b.callsToday - a.callsToday,
    );

    const overallConversionRate =
      totalLeads > 0 ? Number(((convertedLeads / totalLeads) * 100).toFixed(1)) : 0;

    const lowStockAlerts = inventorySummary.filter(
      (item) => item.availableQuantity <= item.lowStockThreshold,
    ).length;

    return {
      overview: {
        totalLeads,
        leadsThisMonth,
        convertedLeads,
        pendingReviewLeads,
        approvalRequestedLeads,
        approvedLeads,
        rejectedLeads,
        overallConversionRate,
        totalOrders,
        confirmedOrders,
        draftOrders,
        grossSalesRevenue: Number(orderAggregates._sum.totalAmount || 0),
        todaysSales: Number(todaysSalesAggregate._sum.totalAmount || 0),
        monthlySales: Number(monthlySalesAggregate._sum.totalAmount || 0),
        totalCalls,
        callsToday,
        pendingApprovals,
        lowStockAlerts,
      },
      sourceDistribution,
      salesTeamPerformance,
      recentOrders: recentOrders.map((ord) => ({
        id: ord.id,
        orderNumber: ord.orderNumber,
        customerName: ord.customer?.fullName || 'Customer',
        customerPhone: ord.customer?.phoneNumber,
        customerLocation: [ord.customer?.city, ord.customer?.state].filter(Boolean).join(', '),
        itemCount: ord.items.length,
        primaryItem: ord.items[0]?.product?.name || 'Ayurvedic Medicine',
        totalAmount: Number(ord.totalAmount),
        paymentMode: ord.paymentMode,
        status: ord.status,
        createdAt: ord.createdAt,
      })),
      recentActivityFeed: recentAuditLogs.map((log) => ({
        id: log.id,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId,
        actor: log.user ? `${log.user.employeeCode} (${log.user.firstName})` : 'System',
        createdAt: log.createdAt,
      })),
    };
  }

  /**
   * Panel 02: Salesperson Dashboard
   * MANDATORY INVARIANT: STRICT ZERO LEAD SOURCE DATA.
   * Under no circumstances may source name, campaign ID, ad ID, or spend be exposed here.
   */
  async getSalesDashboard(salespersonId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: salespersonId },
      select: { id: true, employeeCode: true, firstName: true, lastName: true },
    });

    if (!user) {
      throw new NotFoundException('Salesperson not found');
    }

    const { start: todayStart, end: todayEnd } = getIstDayBounds();

    const [
      totalAssigned,
      newLeads,
      contactedLeads,
      followUpRequiredLeads,
      pendingReviewLeads,
      approvedLeads,
      convertedLeads,
      rejectedLeads,
      callsLoggedToday,
      totalCallsLogged,
      followUpsScheduledToday,
      pendingFollowUps,
      overdueFollowUps,
    ] = await Promise.all([
      this.prisma.lead.count({ where: { assignedToId: salespersonId } }),
      this.prisma.lead.count({
        where: {
          assignedToId: salespersonId,
          status: { in: [LeadStatus.NEW, LeadStatus.ASSIGNED] },
        },
      }),
      this.prisma.lead.count({
        where: { assignedToId: salespersonId, status: LeadStatus.CONTACTED },
      }),
      this.prisma.lead.count({
        where: { assignedToId: salespersonId, status: LeadStatus.FOLLOW_UP_REQUIRED },
      }),
      this.prisma.lead.count({
        where: {
          assignedToId: salespersonId,
          status: { in: [LeadStatus.PENDING_REVIEW, LeadStatus.UNDER_REVIEW] },
        },
      }),
      this.prisma.lead.count({
        where: {
          assignedToId: salespersonId,
          status: LeadStatus.APPROVED,
        },
      }),
      this.prisma.lead.count({
        where: { assignedToId: salespersonId, status: LeadStatus.CONVERTED },
      }),
      this.prisma.lead.count({
        where: { assignedToId: salespersonId, status: LeadStatus.REJECTED },
      }),
      this.prisma.callLog.count({
        where: {
          callerId: salespersonId,
          calledAt: { gte: todayStart, lte: todayEnd },
        },
      }),
      this.prisma.callLog.count({
        where: { callerId: salespersonId },
      }),
      this.prisma.followUp.count({
        where: {
          assignedToId: salespersonId,
          createdAt: { gte: todayStart, lte: todayEnd },
        },
      }),
      this.prisma.followUp.count({
        where: {
          assignedToId: salespersonId,
          status: FollowUpStatus.SCHEDULED,
          scheduledTime: { lte: todayEnd },
        },
      }),
      this.prisma.followUp.count({
        where: {
          assignedToId: salespersonId,
          status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
          scheduledTime: { lt: todayStart },
        },
      }),
    ]);

    const conversionRate =
      totalAssigned > 0 ? Number(((convertedLeads / totalAssigned) * 100).toFixed(1)) : 0;

    return {
      salesperson: {
        id: user.id,
        employeeCode: user.employeeCode,
        name: `${user.firstName} ${user.lastName}`,
      },
      pipeline: {
        totalAssigned,
        newLeads,
        contactedLeads,
        followUpRequiredLeads,
        pendingReviewLeads,
        approvedLeads,
        convertedLeads,
        rejectedLeads,
        conversionRate,
      },
      todayActivity: {
        callsLoggedToday,
        followUpsScheduledToday,
        pendingFollowUpsToday: pendingFollowUps,
        overdueFollowUps,
      },
      performance: {
        totalCallsLogged,
        conversionRate,
      },
    };
  }

  /**
   * Panel 03: Pending Review Dashboard
   */
  async getPendingReviewDashboard(userId?: string) {
    const now = new Date();
    const { start: todayStart } = getIstDayBounds(now);
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [
      totalPendingQueue,
      inReviewQueue,
      overdueReviewsCount,
      decidedToday,
      approvedToday,
      rejectedToday,
      followUpRequestedToday,
      sendBackToday,
      urgentPendingCount,
      highPendingCount,
    ] = await Promise.all([
      this.prisma.lead.count({
        where: { status: LeadStatus.PENDING_REVIEW },
      }),
      this.prisma.lead.count({
        where: { status: LeadStatus.UNDER_REVIEW },
      }),
      this.prisma.pendingReview.count({
        where: {
          decision: null,
          createdAt: { lt: twentyFourHoursAgo },
        },
      }),
      this.prisma.pendingReview.count({
        where: {
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.pendingReview.count({
        where: {
          decision: 'APPROVE',
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.pendingReview.count({
        where: {
          decision: 'REJECT',
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.pendingReview.count({
        where: {
          decision: 'REQUEST_FOLLOW_UP',
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.pendingReview.count({
        where: {
          decision: 'SEND_BACK',
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.lead.count({
        where: {
          status: { in: [LeadStatus.PENDING_REVIEW, LeadStatus.UNDER_REVIEW] },
          priority: 'URGENT',
        },
      }),
      this.prisma.lead.count({
        where: {
          status: { in: [LeadStatus.PENDING_REVIEW, LeadStatus.UNDER_REVIEW] },
          priority: 'HIGH',
        },
      }),
    ]);

    return {
      queue: {
        totalPendingInQueue: totalPendingQueue,
        underReviewCount: inReviewQueue,
        totalOpenWorkload: totalPendingQueue + inReviewQueue,
        overdueReviewsCount, // > 24 hours SLA
        slaBreachRiskCount: Math.min(
          totalPendingQueue + inReviewQueue,
          urgentPendingCount + overdueReviewsCount,
        ),
      },
      todayActivity: {
        totalDecidedToday: decidedToday,
        approvedToday,
        rejectedToday,
        followUpRequestedToday,
        sendBackToday,
        approvalRateToday:
          decidedToday > 0 ? Number(((approvedToday / decidedToday) * 100).toFixed(1)) : 0,
      },
      priorityBreakdown: {
        urgent: urgentPendingCount,
        high: highPendingCount,
        normal: Math.max(0, totalPendingQueue + inReviewQueue - urgentPendingCount - highPendingCount),
      },
    };
  }

  /**
   * Panel 04: Approval Authority Dashboard
   */
  async getApprovalDashboard(userId?: string) {
    const { start: todayStart } = getIstDayBounds();

    const [
      totalPendingApproval,
      decidedToday,
      approvedToday,
      rejectedToday,
      sendBackToday,
      topDiseaseCategories,
      orderValueApproved,
    ] = await Promise.all([
      this.countGenuinePendingApprovals(),
      this.prisma.approvalRequest.count({
        where: { decidedAt: { gte: todayStart } },
      }),
      this.prisma.approvalRequest.count({
        where: {
          decision: 'APPROVE',
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.approvalRequest.count({
        where: {
          decision: 'REJECT',
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.approvalRequest.count({
        where: {
          decision: 'SEND_BACK',
          decidedAt: { gte: todayStart },
        },
      }),
      this.prisma.productCategory.findMany({
        take: 5,
        include: {
          _count: { select: { products: true } },
        },
      }),
      this.prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: { status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.SHIPPED, OrderStatus.DELIVERED] } },
      }),
    ]);

    const cancelledFollowupToday = Math.max(
      0,
      decidedToday - approvedToday - rejectedToday - sendBackToday,
    );

    return {
      queue: {
        totalPendingApproval,
      },
      todayActivity: {
        totalDecidedToday: decidedToday,
        approvedToday,
        rejectedToday,
        sendBackToday,
        cancelledFollowupToday,
        approvalRate:
          decidedToday > 0 ? Number(((approvedToday / decidedToday) * 100).toFixed(1)) : 0,
      },
      commercialImpact: {
        totalApprovedOrderValue: Number(orderValueApproved._sum.totalAmount || 0),
      },
      diseaseCategories: topDiseaseCategories.map((c: any) => ({
        id: c.id,
        name: c.name,
        productsCount: c._count.products,
      })),
    };
  }

  /**
   * Panel 05: Management Dashboard
   */
  async getManagementDashboard() {
    const startOfMonth = getIstMonthStart();
    const realizedStatuses = [
      OrderStatus.CONFIRMED,
      OrderStatus.PROCESSING,
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
    ];

    const [
      totalCustomers,
      newCustomersThisMonth,
      totalOrders,
      draftOrders,
      confirmedOrders,
      processingOrders,
      shippedOrders,
      deliveredOrders,
      cancelledOrders,
      returnedOrders,
      revenueAggregate,
      deliveredRevenueAggregate,
      invoiceTaxAggregates,
      lowStockInventory,
      topProducts,
    ] = await Promise.all([
      this.prisma.customer.count(),
      this.prisma.customer.count({ where: { createdAt: { gte: startOfMonth } } }),
      this.prisma.order.count(),
      this.prisma.order.count({ where: { status: OrderStatus.DRAFT } }),
      this.prisma.order.count({ where: { status: OrderStatus.CONFIRMED } }),
      this.prisma.order.count({ where: { status: OrderStatus.PROCESSING } }),
      this.prisma.order.count({ where: { status: OrderStatus.SHIPPED } }),
      this.prisma.order.count({ where: { status: OrderStatus.DELIVERED } }),
      this.prisma.order.count({ where: { status: OrderStatus.CANCELLED } }),
      this.prisma.order.count({ where: { status: OrderStatus.RETURNED } }),
      this.prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: { status: { in: realizedStatuses } },
      }),
      this.prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: { status: OrderStatus.DELIVERED },
      }),
      this.prisma.invoice.aggregate({
        where: {
          order: { status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] } },
        },
        _sum: {
          cgstAmount: true,
          sgstAmount: true,
          igstAmount: true,
          totalTax: true,
          grandTotal: true,
        },
      }),
      this.prisma.inventory.findMany({
        include: { product: true },
      }),
      this.prisma.orderItem.groupBy({
        by: ['productId'],
        where: {
          order: { status: { in: realizedStatuses } },
        },
        _sum: { quantity: true, totalPrice: true },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 5,
      }),
    ]);

    const lowStockAlerts = lowStockInventory
      .filter((inv) => inv.availableQuantity <= inv.lowStockThreshold)
      .map((inv) => ({
        productId: inv.productId,
        productName: inv.product.name,
        sku: inv.product.sku,
        availableQuantity: inv.availableQuantity,
        reservedQuantity: inv.reservedQuantity,
        lowStockThreshold: inv.lowStockThreshold,
      }));

    const fulfilledOrdersCount = deliveredOrders;
    const attemptedOrdersCount = deliveredOrders + returnedOrders + cancelledOrders;
    const deliverySuccessRate =
      attemptedOrdersCount > 0
        ? Number(((fulfilledOrdersCount / attemptedOrdersCount) * 100).toFixed(1))
        : 0;

    // Attach product names to top sold items (batched via findMany when available)
    const topProductIds = topProducts.map((item) => item.productId);
    let topSellingProducts: Array<any>;
    if (topProductIds.length > 0 && typeof (this.prisma.product as any)?.findMany === 'function') {
      const prodRows = await this.prisma.product.findMany({
        where: { id: { in: topProductIds } },
        select: { id: true, name: true, sku: true },
      });
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));
      topSellingProducts = topProducts.map((item) => {
        const prod = prodMap.get(item.productId);
        return {
          productId: item.productId,
          productName: prod?.name || 'Unknown',
          sku: prod?.sku || 'N/A',
          unitsSold: item._sum.quantity || 0,
          revenue: Number(item._sum.totalPrice || 0),
        };
      });
    } else {
      topSellingProducts = await Promise.all(
        topProducts.map(async (item) => {
          const prod = await this.prisma.product.findUnique({
            where: { id: item.productId },
            select: { name: true, sku: true },
          });
          return {
            productId: item.productId,
            productName: prod?.name || 'Unknown',
            sku: prod?.sku || 'N/A',
            unitsSold: item._sum.quantity || 0,
            revenue: Number(item._sum.totalPrice || 0),
          };
        }),
      );
    }

    return {
      customers: {
        totalCustomers,
        newCustomersThisMonth,
      },
      orders: {
        totalOrders,
        draftOrders,
        confirmedOrders,
        processingOrders,
        shippedOrders,
        deliveredOrders,
        cancelledOrders,
        returnedOrders,
        deliverySuccessRate,
      },
      financials: {
        grossRevenue: Number(revenueAggregate._sum.totalAmount || 0),
        deliveredRevenue: Number(deliveredRevenueAggregate._sum.totalAmount || 0),
        totalTaxCollected: Number(invoiceTaxAggregates._sum.totalTax || 0),
        cgstCollected: Number(invoiceTaxAggregates._sum.cgstAmount || 0),
        sgstCollected: Number(invoiceTaxAggregates._sum.sgstAmount || 0),
        igstCollected: Number(invoiceTaxAggregates._sum.igstAmount || 0),
        invoicedGrandTotal: Number(invoiceTaxAggregates._sum.grandTotal || 0),
      },
      inventoryHealth: {
        totalSkusTracked: lowStockInventory.length,
        lowStockCount: lowStockAlerts.length,
        lowStockAlerts,
      },
      topSellingProducts,
    };
  }

  /**
   * Returns current YYYY-MM-DD in IST (Asia/Kolkata, UTC+05:30), immune to UTC VPS timezone
   */
  private getIstTodayYmd(): string {
    return getIstDateKey(new Date());
  }

  private isValidCalendarYmd(ymd?: string): ymd is string {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
    const [y, m, d] = ymd.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /**
   * Helper to parse IST (+05:30) date/month/range boundaries for staff activity aggregation
   */
  private parseDateRange(
    mode?: 'daily' | 'monthly' | 'range',
    dateStr?: string,
    monthStr?: string,
    startDateStr?: string,
    endDateStr?: string,
  ) {
    const istTodayYmd = this.getIstTodayYmd();
    const [todayYear, todayMonth] = istTodayYmd.split('-').map(Number);

    if (mode === 'range' && this.isValidCalendarYmd(startDateStr)) {
      const safeEndStr = this.isValidCalendarYmd(endDateStr) ? endDateStr : startDateStr;
      const [fromYmd, toYmd] =
        startDateStr <= safeEndStr ? [startDateStr, safeEndStr] : [safeEndStr, startDateStr];

      const startDate = new Date(`${fromYmd}T00:00:00.000+05:30`);
      const endDate = new Date(`${toYmd}T23:59:59.999+05:30`);

      const [endYear, endMonth] = toYmd.split('-').map(Number);
      const lastDayOfEndMonth = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
      const monthStart = new Date(
        `${endYear}-${String(endMonth).padStart(2, '0')}-01T00:00:00.000+05:30`,
      );
      const monthEnd = new Date(
        `${endYear}-${String(endMonth).padStart(2, '0')}-${String(lastDayOfEndMonth).padStart(2, '0')}T23:59:59.999+05:30`,
      );

      const fmt = (d: Date) =>
        d.toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });

      const rangeLabel = fromYmd === toYmd ? fmt(startDate) : `${fmt(startDate)} – ${fmt(endDate)}`;

      return {
        mode: 'range' as const,
        startDate,
        endDate,
        label: rangeLabel,
        dateStr: fromYmd,
        endDateStr: toYmd,
        monthStart,
        monthEnd,
      };
    } else if (mode === 'monthly') {
      let year = todayYear;
      let month = todayMonth; // 1-indexed
      if (monthStr && /^\d{4}-\d{2}$/.test(monthStr)) {
        const parts = monthStr.split('-').map(Number);
        if (parts[0] >= 2000 && parts[0] <= 2100 && parts[1] >= 1 && parts[1] <= 12) {
          year = parts[0];
          month = parts[1];
        }
      }
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const ym = `${year}-${String(month).padStart(2, '0')}`;
      const startDate = new Date(`${ym}-01T00:00:00.000+05:30`);
      const endDate = new Date(`${ym}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`);
      const monthLabel = startDate.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        month: 'long',
        year: 'numeric',
      });
      return {
        mode: 'monthly' as const,
        startDate,
        endDate,
        label: monthLabel,
        dateStr: ym,
        endDateStr: ym,
        monthStart: startDate,
        monthEnd: endDate,
      };
    } else {
      const targetYmd = this.isValidCalendarYmd(dateStr) ? dateStr : istTodayYmd;
      const startDate = new Date(`${targetYmd}T00:00:00.000+05:30`);
      const endDate = new Date(`${targetYmd}T23:59:59.999+05:30`);
      const isToday = targetYmd === istTodayYmd;

      const formattedDate = startDate.toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      const dateLabel = isToday ? `Today, ${formattedDate}` : formattedDate;

      const [tYear, tMonth] = targetYmd.split('-').map(Number);
      const lastDay = new Date(Date.UTC(tYear, tMonth, 0)).getUTCDate();
      const ym = `${tYear}-${String(tMonth).padStart(2, '0')}`;
      const monthStart = new Date(`${ym}-01T00:00:00.000+05:30`);
      const monthEnd = new Date(`${ym}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`);

      return {
        mode: 'daily' as const,
        startDate,
        endDate,
        label: dateLabel,
        dateStr: targetYmd,
        endDateStr: targetYmd,
        monthStart,
        monthEnd,
      };
    }
  }

  /**
   * Panel 01: Super Admin Staff Daily & Monthly Activity, Sales Monitoring Sheet & Incentive Ledger
   */
  async getStaffDailyActivity(query: {
    mode?: 'daily' | 'monthly' | 'range';
    date?: string;
    month?: string;
    startDate?: string;
    endDate?: string;
    role?: RoleType;
  }) {
    const range = this.parseDateRange(
      query.mode,
      query.date,
      query.month,
      query.startDate,
      query.endDate,
    );
    const { startDate, endDate, monthStart, monthEnd, mode, label, dateStr, endDateStr } = range;

    const validRole =
      query.role && (Object.values(RoleType) as string[]).includes(query.role)
        ? query.role
        : undefined;

    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        ...(validRole ? { role: validRole } : {}),
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        email: true,
        phoneNumber: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
      orderBy: [
        { role: 'asc' },
        { employeeCode: 'asc' },
      ],
    });

    let totalCalls = 0;
    let totalCallDurationSeconds = 0;
    let totalOrdersCreated = 0;
    let totalRevenueRealized = 0;
    let totalInvoicesIssued = 0;
    let totalIncentivePool = 0;

    let topPerformer = {
      employeeCode: '',
      name: '',
      revenue: 0,
      orders: 0,
    };

    const userIds = users.map((u) => u.id);
    const confirmedStatuses: OrderStatus[] = [
      OrderStatus.CONFIRMED,
      OrderStatus.PROCESSING,
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
    ];
    const mStart = mode === 'monthly' ? startDate : monthStart;
    const mEnd = mode === 'monthly' ? endDate : monthEnd;

    // Batched groupBy fast path (collapses 16*N queries into ~10 constant DB queries!)
    const canBatchGroupBy =
      userIds.length > 0 &&
      typeof (this.prisma.lead as any)?.groupBy === 'function' &&
      typeof (this.prisma.order as any)?.groupBy === 'function' &&
      typeof (this.prisma.callLog as any)?.groupBy === 'function' &&
      typeof (this.prisma.customerFollowUpLog as any)?.groupBy === 'function' &&
      typeof (this.prisma.approvalRequest as any)?.groupBy === 'function' &&
      typeof (this.prisma.pendingReview as any)?.groupBy === 'function' &&
      typeof (this.prisma.auditLog as any)?.groupBy === 'function';

    let batchMaps: any = null;
    if (canBatchGroupBy) {
      const [
        leadsGrp,
        callGrp,
        callOutcomeGrp,
        fuCallGrp,
        orderStatusGrp,
        mtdOrderGrp,
        mtdCallsGrp,
        approvalsGrp,
        reviewsGrp,
        invoicesGrp,
      ] = await Promise.all([
        this.prisma.lead.groupBy({
          by: ['assignedToId'],
          where: {
            assignedToId: { in: userIds },
            OR: [
              { assignedAt: { gte: startDate, lte: endDate } },
              { createdAt: { gte: startDate, lte: endDate } },
            ],
          },
          _count: { id: true },
        }),
        this.prisma.callLog.groupBy({
          by: ['callerId'],
          where: { callerId: { in: userIds }, calledAt: { gte: startDate, lte: endDate } },
          _count: { id: true },
          _sum: { durationSeconds: true },
        }),
        this.prisma.callLog.groupBy({
          by: ['callerId', 'callOutcome'],
          where: { callerId: { in: userIds }, calledAt: { gte: startDate, lte: endDate } },
          _count: { id: true },
        }),
        this.prisma.customerFollowUpLog.groupBy({
          by: ['callerId'],
          where: { callerId: { in: userIds }, createdAt: { gte: startDate, lte: endDate } },
          _count: { id: true },
          _sum: { callDurationSeconds: true },
        }),
        this.prisma.order.groupBy({
          by: ['createdById', 'status'],
          where: {
            createdById: { in: userIds },
            createdAt: { gte: startDate, lte: endDate },
            status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] },
          },
          _count: { id: true },
          _sum: { totalAmount: true },
        }),
        this.prisma.order.groupBy({
          by: ['createdById'],
          where: {
            createdById: { in: userIds },
            createdAt: { gte: mStart, lte: mEnd },
            status: { in: confirmedStatuses },
          },
          _count: { id: true },
          _sum: { totalAmount: true },
        }),
        this.prisma.callLog.groupBy({
          by: ['callerId'],
          where: { callerId: { in: userIds }, calledAt: { gte: mStart, lte: mEnd } },
          _count: { id: true },
        }),
        this.prisma.approvalRequest.groupBy({
          by: ['officerId'],
          where: {
            officerId: { in: userIds },
            decision: { not: null },
            decidedAt: { gte: startDate, lte: endDate },
          },
          _count: { id: true },
        }),
        this.prisma.pendingReview.groupBy({
          by: ['claimedById'],
          where: {
            claimedById: { in: userIds },
            decision: { not: null },
            decidedAt: { gte: startDate, lte: endDate },
          },
          _count: { id: true },
        }),
        this.prisma.auditLog.groupBy({
          by: ['userId'],
          where: {
            userId: { in: userIds },
            action: 'INVOICE_GENERATED',
            createdAt: { gte: startDate, lte: endDate },
          },
          _count: { id: true },
        }),
      ]);

      const callOutcomesByUser = new Map<string, Record<string, number>>();
      for (const row of callOutcomeGrp) {
        const cur = callOutcomesByUser.get(row.callerId) || {};
        cur[row.callOutcome] = row._count.id;
        callOutcomesByUser.set(row.callerId, cur);
      }

      const ordersByUser = new Map<
        string,
        { totalCount: number; totalRev: number; confCount: number; confRev: number; pendCount: number; pendRev: number }
      >();
      for (const row of orderStatusGrp) {
        const cur = ordersByUser.get(row.createdById) || {
          totalCount: 0,
          totalRev: 0,
          confCount: 0,
          confRev: 0,
          pendCount: 0,
          pendRev: 0,
        };
        const cnt = row._count.id;
        const rev = Number(row._sum.totalAmount || 0);
        cur.totalCount += cnt;
        cur.totalRev += rev;
        if (confirmedStatuses.includes(row.status)) {
          cur.confCount += cnt;
          cur.confRev += rev;
        } else if (row.status === OrderStatus.DRAFT) {
          cur.pendCount += cnt;
          cur.pendRev += rev;
        }
        ordersByUser.set(row.createdById, cur);
      }

      batchMaps = {
        leads: new Map(leadsGrp.map((g) => [g.assignedToId, g._count.id])),
        calls: new Map(
          callGrp.map((g) => [
            g.callerId,
            { count: g._count.id, dur: Number(g._sum.durationSeconds || 0) },
          ]),
        ),
        callOutcomes: callOutcomesByUser,
        fuCalls: new Map(
          fuCallGrp.map((g) => [
            g.callerId,
            { count: g._count.id, dur: Number(g._sum.callDurationSeconds || 0) },
          ]),
        ),
        orders: ordersByUser,
        mtdOrders: new Map(
          mtdOrderGrp.map((g) => [
            g.createdById,
            { count: g._count.id, rev: Number(g._sum.totalAmount || 0) },
          ]),
        ),
        mtdCalls: new Map(mtdCallsGrp.map((g) => [g.callerId, g._count.id])),
        approvals: new Map(approvalsGrp.map((g) => [g.officerId, g._count.id])),
        reviews: new Map(reviewsGrp.map((g) => [g.claimedById, g._count.id])),
        invoices: new Map(invoicesGrp.map((g) => [g.userId, g._count.id])),
      };
    }

    const staff = await Promise.all(
      users.map(async (u) => {
        let leadsAssigned = 0;
        let leadCallsCount = 0;
        let followUpCallsCount = 0;
        let callDurationSeconds = 0;
        let callOutcomes: Record<string, number> = {};
        let ordersCount = 0;
        let revenueRealized = 0;
        let confirmedOrdersCount = 0;
        let confirmedRevenue = 0;
        let pendingOrdersCount = 0;
        let pendingRevenue = 0;
        let mtdOrdersCount = 0;
        let monthlyAchieved = 0;
        let mtdCallsCount = 0;
        let approvalsCount = 0;
        let reviewsCount = 0;
        let invoicesCount = 0;

        if (batchMaps) {
          leadsAssigned = batchMaps.leads.get(u.id) || 0;
          const cStat = batchMaps.calls.get(u.id) || { count: 0, dur: 0 };
          const fuStat = batchMaps.fuCalls.get(u.id) || { count: 0, dur: 0 };
          leadCallsCount = cStat.count;
          followUpCallsCount = fuStat.count;
          callDurationSeconds = cStat.dur + fuStat.dur;
          callOutcomes = batchMaps.callOutcomes.get(u.id) || {};
          const oStat = batchMaps.orders.get(u.id) || {
            totalCount: 0,
            totalRev: 0,
            confCount: 0,
            confRev: 0,
            pendCount: 0,
            pendRev: 0,
          };
          ordersCount = oStat.totalCount;
          revenueRealized = oStat.totalRev;
          confirmedOrdersCount = oStat.confCount;
          confirmedRevenue = oStat.confRev;
          pendingOrdersCount = oStat.pendCount;
          pendingRevenue = oStat.pendRev;
          const mStat = batchMaps.mtdOrders.get(u.id) || { count: 0, rev: 0 };
          mtdOrdersCount = mStat.count;
          monthlyAchieved = mStat.rev;
          mtdCallsCount = batchMaps.mtdCalls.get(u.id) || 0;
          approvalsCount = u.role === RoleType.APPROVAL_OFFICER ? batchMaps.approvals.get(u.id) || 0 : 0;
          reviewsCount = u.role === RoleType.PENDING_REVIEWER ? batchMaps.reviews.get(u.id) || 0 : 0;
          invoicesCount = u.role === RoleType.BILLING_EXECUTIVE ? batchMaps.invoices.get(u.id) || 0 : 0;
        } else {
          // Fallback per-user queries for unit-test mocks without groupBy
          leadsAssigned = await this.prisma.lead.count({
            where: {
              assignedToId: u.id,
              OR: [
                { assignedAt: { gte: startDate, lte: endDate } },
                { createdAt: { gte: startDate, lte: endDate } },
              ],
            },
          });

          const [
            lc,
            callsDurationAgg,
            callOutcomesRaw,
            fc,
            followUpDurationAgg,
          ] = await Promise.all([
            this.prisma.callLog.count({
              where: { callerId: u.id, calledAt: { gte: startDate, lte: endDate } },
            }),
            this.prisma.callLog.aggregate({
              where: { callerId: u.id, calledAt: { gte: startDate, lte: endDate } },
              _sum: { durationSeconds: true },
            }),
            this.prisma.callLog.groupBy({
              by: ['callOutcome'],
              where: { callerId: u.id, calledAt: { gte: startDate, lte: endDate } },
              _count: true,
            }),
            this.prisma.customerFollowUpLog?.count
              ? this.prisma.customerFollowUpLog.count({
                  where: { callerId: u.id, createdAt: { gte: startDate, lte: endDate } },
                })
              : Promise.resolve(0),
            this.prisma.customerFollowUpLog?.aggregate
              ? this.prisma.customerFollowUpLog.aggregate({
                  where: { callerId: u.id, createdAt: { gte: startDate, lte: endDate } },
                  _sum: { callDurationSeconds: true },
                })
              : Promise.resolve({ _sum: { callDurationSeconds: 0 } }),
          ]);

          leadCallsCount = lc;
          followUpCallsCount = fc;
          callDurationSeconds =
            (callsDurationAgg?._sum?.durationSeconds || 0) +
            (followUpDurationAgg?._sum?.callDurationSeconds || 0);
          callOutcomes = (callOutcomesRaw || []).reduce((acc, curr) => {
            acc[curr.callOutcome] = curr._count;
            return acc;
          }, {} as Record<string, number>);

          const [
            oc,
            ordersRevenueAgg,
            coc,
            confirmedRevenueAgg,
            poc,
            pendingRevenueAgg,
          ] = await Promise.all([
            this.prisma.order.count({
              where: {
                createdById: u.id,
                createdAt: { gte: startDate, lte: endDate },
                status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] },
              },
            }),
            this.prisma.order.aggregate({
              where: {
                createdById: u.id,
                createdAt: { gte: startDate, lte: endDate },
                status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] },
              },
              _sum: { totalAmount: true },
            }),
            this.prisma.order.count({
              where: {
                createdById: u.id,
                createdAt: { gte: startDate, lte: endDate },
                status: { in: confirmedStatuses },
              },
            }),
            this.prisma.order.aggregate({
              where: {
                createdById: u.id,
                createdAt: { gte: startDate, lte: endDate },
                status: { in: confirmedStatuses },
              },
              _sum: { totalAmount: true },
            }),
            this.prisma.order.count({
              where: {
                createdById: u.id,
                createdAt: { gte: startDate, lte: endDate },
                status: OrderStatus.DRAFT,
              },
            }),
            this.prisma.order.aggregate({
              where: {
                createdById: u.id,
                createdAt: { gte: startDate, lte: endDate },
                status: OrderStatus.DRAFT,
              },
              _sum: { totalAmount: true },
            }),
          ]);

          ordersCount = oc;
          revenueRealized = Number(ordersRevenueAgg?._sum?.totalAmount || 0);
          confirmedOrdersCount = coc;
          confirmedRevenue = Number(confirmedRevenueAgg?._sum?.totalAmount || 0);
          pendingOrdersCount = poc;
          pendingRevenue = Number(pendingRevenueAgg?._sum?.totalAmount || 0);

          const [moc, mtdRevenueAgg, mcc] = await Promise.all([
            this.prisma.order.count({
              where: {
                createdById: u.id,
                createdAt: { gte: mStart, lte: mEnd },
                status: { in: confirmedStatuses },
              },
            }),
            this.prisma.order.aggregate({
              where: {
                createdById: u.id,
                createdAt: { gte: mStart, lte: mEnd },
                status: { in: confirmedStatuses },
              },
              _sum: { totalAmount: true },
            }),
            this.prisma.callLog.count({
              where: { callerId: u.id, calledAt: { gte: mStart, lte: mEnd } },
            }),
          ]);
          mtdOrdersCount = moc;
          monthlyAchieved = Number(mtdRevenueAgg?._sum?.totalAmount || 0);
          mtdCallsCount = mcc;

          if (u.role === RoleType.APPROVAL_OFFICER) {
            approvalsCount = await this.prisma.approvalRequest.count({
              where: {
                officerId: u.id,
                decision: { not: null },
                decidedAt: { gte: startDate, lte: endDate },
              },
            });
          } else if (u.role === RoleType.PENDING_REVIEWER) {
            reviewsCount = await this.prisma.pendingReview.count({
              where: {
                claimedById: u.id,
                decision: { not: null },
                decidedAt: { gte: startDate, lte: endDate },
              },
            });
          } else if (u.role === RoleType.BILLING_EXECUTIVE) {
            invoicesCount = await this.prisma.auditLog.count({
              where: {
                userId: u.id,
                action: 'INVOICE_GENERATED',
                createdAt: { gte: startDate, lte: endDate },
              },
            });
          }
        }

        const callsCount = leadCallsCount + followUpCallsCount;
        const avgOrderValue = ordersCount > 0 ? Math.round(revenueRealized / ordersCount) : 0;
        const monthlyTarget = 100000; // Baseline ₹1,00,000 monthly quota
        const monthlyQuotaPercentage =
          monthlyTarget > 0 ? Number(((monthlyAchieved / monthlyTarget) * 100).toFixed(1)) : 0;
        const followupsCount = followUpCallsCount;

        // 6. Incentive Calculation Engine (strictly on CONFIRMED/realized revenue; monthly milestones only in monthly mode)
        let baseIncentive = 0;
        let milestoneBonus = 0;
        let activityBonus = 0;

        if (u.role === RoleType.SALESPERSON || u.role === RoleType.SUPER_ADMIN) {
          baseIncentive = Math.round(confirmedRevenue * 0.03);

          if (mode === 'monthly') {
            if (monthlyAchieved >= 200000) {
              milestoneBonus = 10000;
            } else if (monthlyAchieved >= 100000) {
              milestoneBonus = 4000;
            } else if (monthlyAchieved >= 50000) {
              milestoneBonus = 1500;
            }
          }

          if (mode === 'daily' && callsCount >= 35) {
            activityBonus += 150;
          } else if (mode === 'monthly' && mtdCallsCount >= 600) {
            activityBonus += 2500;
          }
        } else if (u.role === RoleType.APPROVAL_OFFICER) {
          baseIncentive = approvalsCount * 25;
        } else if (u.role === RoleType.BILLING_EXECUTIVE) {
          baseIncentive = invoicesCount * 15;
        } else if (u.role === RoleType.FOLLOWUP_EXECUTIVE) {
          baseIncentive = followupsCount * 40;
        }

        const totalIncentive = baseIncentive + milestoneBonus + activityBonus;
        const conversionRate =
          leadsAssigned > 0 ? Number(((ordersCount / leadsAssigned) * 100).toFixed(1)) : 0;

        totalCalls += callsCount;
        totalCallDurationSeconds += callDurationSeconds;
        totalOrdersCreated += ordersCount;
        totalRevenueRealized += revenueRealized;
        totalInvoicesIssued += invoicesCount;
        totalIncentivePool += totalIncentive;

        if (revenueRealized > topPerformer.revenue) {
          topPerformer = {
            employeeCode: u.employeeCode,
            name: `${u.firstName} ${u.lastName}`,
            revenue: revenueRealized,
            orders: ordersCount,
          };
        }

        return {
          id: u.id,
          employeeCode: u.employeeCode,
          name: `${u.firstName} ${u.lastName}`,
          role: u.role,
          isActive: u.isActive,
          phoneNumber: u.phoneNumber,
          email: u.email,
          leadsAssigned,
          callsCount,
          leadCallsCount,
          followUpCallsCount,
          callDurationSeconds,
          callOutcomes,
          ordersCount,
          confirmedOrdersCount,
          pendingOrdersCount,
          revenueRealized,
          confirmedRevenue,
          pendingRevenue,
          avgOrderValue,
          conversionRate,
          monthlyTarget,
          monthlyAchieved,
          monthlyQuotaPercentage,
          mtdOrdersCount,
          approvalsCount,
          reviewsCount,
          invoicesCount,
          followupsCount,
          baseIncentive,
          milestoneBonus,
          activityBonus,
          totalIncentive,
        };
      }),
    );

    // Build Sales Monitoring Pivot Sheet (sorted by Amount Generated DESC -> Orders DESC -> Calls DESC)
    const sheetRows = staff
      .map((s) => ({
        id: s.id,
        employeeCode: s.employeeCode,
        name: s.name,
        role: s.role,
        callsCount: s.callsCount,
        leadCallsCount: s.leadCallsCount,
        followUpCallsCount: s.followUpCallsCount,
        callDurationSeconds: s.callDurationSeconds,
        ordersCount: s.ordersCount,
        confirmedOrdersCount: s.confirmedOrdersCount,
        pendingOrdersCount: s.pendingOrdersCount,
        amountGenerated: s.revenueRealized,
        confirmedRevenue: s.confirmedRevenue,
        pendingRevenue: s.pendingRevenue,
        avgOrderValue: s.avgOrderValue,
        leadsAssigned: s.leadsAssigned,
        conversionRate: s.conversionRate,
      }))
      .sort(
        (a, b) =>
          b.amountGenerated - a.amountGenerated ||
          b.ordersCount - a.ordersCount ||
          b.callsCount - a.callsCount ||
          a.name.localeCompare(b.name),
      );

    const salesScopeRows = query.role
      ? sheetRows
      : sheetRows.filter(
          (r) => r.role === RoleType.SALESPERSON || r.role === RoleType.FOLLOWUP_EXECUTIVE,
        );

    const grandTotalOrders = salesScopeRows.reduce((sum, r) => sum + r.ordersCount, 0);
    const grandTotalAmount = salesScopeRows.reduce((sum, r) => sum + r.amountGenerated, 0);
    const grandTotalCalls = salesScopeRows.reduce((sum, r) => sum + r.callsCount, 0);
    const grandTotalDuration = salesScopeRows.reduce((sum, r) => sum + r.callDurationSeconds, 0);
    const grandTotalConfirmedOrders = salesScopeRows.reduce(
      (sum, r) => sum + r.confirmedOrdersCount,
      0,
    );
    const grandTotalPendingOrders = salesScopeRows.reduce(
      (sum, r) => sum + r.pendingOrdersCount,
      0,
    );
    const grandTotalConfirmedRevenue = salesScopeRows.reduce(
      (sum, r) => sum + r.confirmedRevenue,
      0,
    );
    const grandTotalPendingRevenue = salesScopeRows.reduce(
      (sum, r) => sum + r.pendingRevenue,
      0,
    );

    return {
      timeframe: {
        mode,
        label,
        date: dateStr,
        endDateStr,
        startDate,
        endDate,
      },
      summaryKpis: {
        totalActiveStaff: users.length,
        totalCalls,
        totalCallDurationSeconds,
        totalOrdersCreated,
        totalRevenueRealized,
        totalInvoicesIssued,
        totalIncentivePool,
        topPerformer: topPerformer.revenue > 0 ? topPerformer : null,
      },
      salesMonitoringSheet: {
        rows: sheetRows,
        grandTotal: {
          agentCount: salesScopeRows.length,
          callsCount: grandTotalCalls,
          callDurationSeconds: grandTotalDuration,
          ordersCount: grandTotalOrders,
          confirmedOrdersCount: grandTotalConfirmedOrders,
          pendingOrdersCount: grandTotalPendingOrders,
          amountGenerated: grandTotalAmount,
          confirmedRevenue: grandTotalConfirmedRevenue,
          pendingRevenue: grandTotalPendingRevenue,
          avgOrderValue:
            grandTotalOrders > 0 ? Math.round(grandTotalAmount / grandTotalOrders) : 0,
        },
      },
      staff,
    };
  }

  /**
   * Panel 01: Drill-down chronological day log for a specific staff member
   */
  async getStaffDayLog(userId: string, dateStr?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        email: true,
        phoneNumber: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
      },
    });

    if (!user) {
      throw new NotFoundException(`Employee with ID ${userId} not found`);
    }

    const range = this.parseDateRange('daily', dateStr);
    const { startDate, endDate, dateStr: normalizedDate, label } = range;

    // Calls on this day
    const calls = await this.prisma.callLog.findMany({
      where: { callerId: userId, calledAt: { gte: startDate, lte: endDate } },
      include: {
        lead: {
          select: {
            id: true,
            leadCode: true,
            customerName: true,
            phoneNumber: true,
            city: true,
            state: true,
            productInterest: true,
            status: true,
          },
        },
      },
      orderBy: { calledAt: 'desc' },
    });

    // Leads assigned on this day
    const leads = await this.prisma.lead.findMany({
      where: {
        assignedToId: userId,
        OR: [
          { assignedAt: { gte: startDate, lte: endDate } },
          { createdAt: { gte: startDate, lte: endDate } },
        ],
      },
      select: {
        id: true,
        leadCode: true,
        customerName: true,
        phoneNumber: true,
        productInterest: true,
        priority: true,
        status: true,
        sourceType: true,
        createdAt: true,
        assignedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Orders created on this day
    const orders = await this.prisma.order.findMany({
      where: {
        createdById: userId,
        createdAt: { gte: startDate, lte: endDate },
      },
      include: {
        customer: { select: { fullName: true, phoneNumber: true, city: true, state: true } },
        items: { include: { product: { select: { name: true, sku: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Audit logs on this day
    const auditLogs = await this.prisma.auditLog.findMany({
      where: {
        userId,
        createdAt: { gte: startDate, lte: endDate },
      },
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        createdAt: true,
        ipAddress: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    // Customer care follow-up consultations on this day
    const followUpLogs = await this.prisma.customerFollowUpLog.findMany({
      where: {
        callerId: userId,
        createdAt: { gte: startDate, lte: endDate },
      },
      include: {
        followUp: {
          include: {
            customer: {
              select: {
                id: true,
                customerCode: true,
                fullName: true,
                phoneNumber: true,
                city: true,
                state: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      user,
      date: normalizedDate,
      label,
      calls,
      leads,
      orders,
      followUpLogs,
      auditLogs,
    };
  }
}
