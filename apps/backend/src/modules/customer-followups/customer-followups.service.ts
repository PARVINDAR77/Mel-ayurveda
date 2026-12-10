import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { BatchAssignCustomerFollowUpDto } from './dto/batch-assign-customer-follow-up.dto';
import { LogCustomerFollowUpDto } from './dto/log-customer-follow-up.dto';
import { UpdateFollowUpStatusDto } from './dto/update-follow-up-status.dto';
import { CustomerFollowUpQueryDto } from './dto/customer-follow-up-query.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CustomerFollowUpStatus,
  NotificationType,
  RoleType,
} from '@prisma/client';
import {
  canViewAllClientHistory,
  canViewAllCustomerFollowUps,
  canViewLeadSources,
} from '../../common/utils/rbac.util';

@Injectable()
export class CustomerFollowupsService {
  private readonly logger = new Logger(CustomerFollowupsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private stripMarketingTagsFromNotes(notes?: string | null): string | null {
    if (!notes) return notes ?? null;
    return notes
      .replace(/\[SOURCE:[^\]]*\]/gi, '')
      .replace(/\s*\|\s*Source:\s*[^|\n]*/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  /**
   * Retrieves active salespersons/executives available to receive client follow-ups
   */
  async getFollowUpExecutives() {
    return this.prisma.user.findMany({
      where: {
        role: { in: [RoleType.FOLLOWUP_EXECUTIVE, RoleType.SALESPERSON, RoleType.MANAGEMENT, RoleType.SUPER_ADMIN] },
        isActive: true,
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        role: true,
        phoneNumber: true,
      },
      orderBy: { firstName: 'asc' },
    });
  }

  /**
   * Super Admin batch allocation: Assigns 5, 6, 10 or more clients to a Follow-Up Executive
   */
  async batchAssign(dto: BatchAssignCustomerFollowUpDto, user: AuthenticatedUser) {
    const executive = await this.prisma.user.findUnique({
      where: { id: dto.assignedToId },
      select: { id: true, employeeCode: true, firstName: true, lastName: true },
    });

    if (!executive) {
      throw new NotFoundException(`Executive user with ID ${dto.assignedToId} not found`);
    }

    const customers = await this.prisma.customer.findMany({
      where: { id: { in: dto.customerIds } },
      select: { id: true, customerCode: true, fullName: true },
    });

    if (customers.length === 0) {
      throw new BadRequestException('None of the provided customer IDs exist');
    }

    const scheduledDate = dto.scheduledTime ? new Date(dto.scheduledTime) : new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const createdItems = [];

      for (const cust of customers) {
        // If customer already has an existing pending follow-up, reassign/update it to avoid duplicates
        const existingPending = await tx.customerFollowUp.findFirst({
          where: {
            customerId: cust.id,
            status: CustomerFollowUpStatus.PENDING,
          },
        });

        let followUp;
        if (existingPending) {
          followUp = await tx.customerFollowUp.update({
            where: { id: existingPending.id },
            data: {
              assignedToId: executive.id,
              assignedById: user.id,
              scheduledTime: scheduledDate,
              campaignObjective: dto.campaignObjective.trim(),
              adminDirectives: dto.adminDirectives?.trim() || null,
            },
          });
        } else {
          followUp = await tx.customerFollowUp.create({
            data: {
              customerId: cust.id,
              assignedToId: executive.id,
              assignedById: user.id,
              scheduledTime: scheduledDate,
              campaignObjective: dto.campaignObjective.trim(),
              adminDirectives: dto.adminDirectives?.trim() || null,
              status: CustomerFollowUpStatus.PENDING,
            },
          });
        }
        createdItems.push(followUp);
      }

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'BATCH_CUSTOMER_FOLLOWUP_ALLOCATED',
          entityType: 'CustomerFollowUp',
          entityId: executive.id,
          newState: {
            assignedTo: executive.employeeCode,
            clientCount: customers.length,
            campaignObjective: dto.campaignObjective,
            scheduledDate,
            customerCodes: customers.map((c) => c.customerCode),
          },
        },
      });

      return createdItems;
    });

    // Dispatch real-time notification to the assigned executive
    try {
      await this.notificationsService.createNotification({
        userId: executive.id,
        title: `⚡ ${customers.length} Follow-Up Clients Allocated`,
        message: `Super Admin (${user.employeeCode}) has assigned ${customers.length} client(s) to your care desk. Campaign: "${dto.campaignObjective}".`,
        type: NotificationType.FOLLOWUP_ASSIGNED,
        link: '/sales/customer-care',
      });
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch follow-up allocation notification: ${notifErr}`);
    }

    return {
      success: true,
      message: `Successfully allocated ${customers.length} client(s) to ${executive.firstName} ${executive.lastName} (${executive.employeeCode}).`,
      count: customers.length,
      data: result,
    };
  }

  /**
   * Get follow-up agenda for currently logged-in executive
   * (Super Admin & Management can view system-wide or filter by executive)
   */
  async getMyFollowUps(query: CustomerFollowUpQueryDto, user: AuthenticatedUser) {
    const where: any = {};

    // Positive allowlist: Only SUPER_ADMIN, MANAGEMENT, or RESELLING_ALLOCATION may view other desks' queues
    if (!canViewAllCustomerFollowUps(user)) {
      where.assignedToId = user.id;
    } else if (query.assignedToId) {
      // Super Admin and Management can optionally filter by a specific executive
      where.assignedToId = query.assignedToId;
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.search?.trim()) {
      const s = query.search.trim();
      where.customer = {
        OR: [
          { fullName: { contains: s, mode: 'insensitive' } },
          { phoneNumber: { contains: s } },
          { customerCode: { contains: s, mode: 'insensitive' } },
        ],
      };
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(query.limit) || 50));
    const skip = (page - 1) * limit;

    const [total, items] = await Promise.all([
      this.prisma.customerFollowUp.count({ where }),
      this.prisma.customerFollowUp.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          customer: {
            include: {
              orders: {
                orderBy: { createdAt: 'desc' },
                include: {
                  createdBy: {
                    select: {
                      id: true,
                      employeeCode: true,
                      firstName: true,
                      lastName: true,
                      role: true,
                    },
                  },
                  items: {
                    include: {
                      product: {
                        select: {
                          id: true,
                          sku: true,
                          name: true,
                          sellingPrice: true,
                          targetDisease: true,
                          dosageInstructions: true,
                        },
                      },
                    },
                  },
                  shipment: {
                    select: {
                      id: true,
                      trackingAwb: true,
                      trackingUrl: true,
                      courierPartner: true,
                      status: true,
                      dispatchedAt: true,
                      deliveredAt: true,
                    },
                  },
                },
              },
              followUps: {
                orderBy: { updatedAt: 'desc' },
                include: {
                  assignedTo: {
                    select: { id: true, employeeCode: true, firstName: true, lastName: true },
                  },
                  logs: {
                    orderBy: { createdAt: 'desc' },
                    include: {
                      caller: {
                        select: { id: true, employeeCode: true, firstName: true, lastName: true },
                      },
                    },
                  },
                },
              },
            },
          },
          assignedTo: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          assignedBy: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          logs: {
            orderBy: { createdAt: 'desc' },
            include: {
              caller: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          },
        },
      }),
    ]);

    const sanitizedItems =
      !canViewLeadSources(user)
        ? items.map((fu: any) => ({
            ...fu,
            customer: fu.customer
              ? {
                  ...fu.customer,
                  orders: (fu.customer.orders || []).map((o: any) => ({
                    ...o,
                    notes: this.stripMarketingTagsFromNotes(o.notes),
                  })),
                }
              : fu.customer,
          }))
        : items;

    return {
      data: sanitizedItems,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Super Admin & Management Master overview of all client follow-ups
   */
  async getAllFollowUps(query: CustomerFollowUpQueryDto) {
    const where: any = {};

    if (query.status) {
      where.status = query.status;
    }

    if (query.assignedToId) {
      where.assignedToId = query.assignedToId;
    }

    if (query.search?.trim()) {
      const s = query.search.trim();
      where.customer = {
        OR: [
          { fullName: { contains: s, mode: 'insensitive' } },
          { phoneNumber: { contains: s } },
          { customerCode: { contains: s, mode: 'insensitive' } },
        ],
      };
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(query.limit) || 50));
    const skip = (page - 1) * limit;

    const [total, items] = await Promise.all([
      this.prisma.customerFollowUp.count({ where }),
      this.prisma.customerFollowUp.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          customer: {
            include: {
              orders: {
                orderBy: { createdAt: 'desc' },
                include: {
                  items: {
                    include: {
                      product: {
                        select: {
                          id: true,
                          sku: true,
                          name: true,
                          sellingPrice: true,
                          targetDisease: true,
                          dosageInstructions: true,
                        },
                      },
                    },
                  },
                  shipment: true,
                },
              },
            },
          },
          assignedTo: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          assignedBy: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          logs: {
            orderBy: { createdAt: 'desc' },
            include: {
              caller: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          },
        },
      }),
    ]);

    return {
      data: items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Retrieve a single follow-up detail
   */
  async getFollowUpById(id: string, user?: AuthenticatedUser) {
    const item = await this.prisma.customerFollowUp.findUnique({
      where: { id },
      include: {
        customer: {
          include: {
            orders: {
              orderBy: { createdAt: 'desc' },
              include: {
                items: {
                  include: {
                    product: true,
                  },
                },
                shipment: true,
              },
            },
          },
        },
        assignedTo: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        assignedBy: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        logs: {
          orderBy: { createdAt: 'desc' },
          include: {
            caller: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            },
          },
        },
      },
    });

    if (!item) {
      throw new NotFoundException(`Customer follow-up with ID ${id} not found`);
    }

    if (
      user &&
      !canViewAllCustomerFollowUps(user) &&
      item.assignedToId !== user.id
    ) {
      throw new ForbiddenException(
        'Access denied: You can only view customer follow-ups assigned to your desk.',
      );
    }

    if (user && !canViewLeadSources(user) && item.customer?.orders) {
      item.customer.orders = item.customer.orders.map((o: any) => ({
        ...o,
        notes: this.stripMarketingTagsFromNotes(o.notes),
      }));
    }

    return item;
  }

  /**
   * Record consultation notes, patient relief rating, and schedule next follow-up
   */
  async logConsultation(id: string, dto: LogCustomerFollowUpDto, user: AuthenticatedUser) {
    const followUp = await this.prisma.customerFollowUp.findUnique({
      where: { id },
      include: { customer: true },
    });

    if (!followUp) {
      throw new NotFoundException(`Customer follow-up with ID ${id} not found`);
    }

    if (
      !canViewAllCustomerFollowUps(user) &&
      followUp.assignedToId !== user.id
    ) {
      throw new ForbiddenException(
        'Access denied: You can only log consultations for follow-ups assigned to your desk.',
      );
    }

    const nextDate = dto.nextFollowUpDate ? new Date(dto.nextFollowUpDate) : null;

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Create immutable consultation log
      const log = await tx.customerFollowUpLog.create({
        data: {
          followUpId: followUp.id,
          callerId: user.id,
          disposition: dto.disposition.trim(),
          healthRating: dto.healthRating || null,
          consultationNotes: dto.consultationNotes.trim(),
          patientFeedback: dto.patientFeedback?.trim() || null,
          refillRequested: dto.refillRequested || false,
          nextFollowUpDate: nextDate,
          callDurationSeconds: dto.callDurationSeconds || 0,
        },
      });

      // 2. Determine next status cleanly by outcome & next follow-up date (aligned with Frontend Care dispositions)
      const upperDisp = dto.disposition.trim().toUpperCase();
      let nextStatus: CustomerFollowUpStatus;
      if (nextDate) {
        nextStatus = CustomerFollowUpStatus.RESCHEDULED;
      } else if (
        upperDisp === 'NOT_INTERESTED' ||
        upperDisp === 'INVALID_NUMBER' ||
        upperDisp === 'WRONG_NUMBER'
      ) {
        nextStatus = CustomerFollowUpStatus.CANCELLED;
      } else if (
        upperDisp === 'NO_ANSWER' ||
        upperDisp === 'UNREACHABLE_NO_ANSWER' ||
        upperDisp === 'BUSY_CALL_LATER' ||
        upperDisp === 'BUSY_CALLBACK' ||
        upperDisp === 'FOLLOW_UP_REQUIRED' ||
        upperDisp === 'CONNECTED_REFILL_NEEDED' ||
        upperDisp === 'CONNECTED_REFILL_WANTED' ||
        upperDisp === 'CONNECTED_CONCERN' ||
        upperDisp === 'CONNECTED_DOSAGE_CONCERN'
      ) {
        nextStatus = CustomerFollowUpStatus.IN_PROGRESS;
      } else {
        nextStatus = CustomerFollowUpStatus.COMPLETED;
      }

      const updatedFollowUp = await tx.customerFollowUp.update({
        where: { id: followUp.id },
        data: {
          status: nextStatus,
          completedAt:
            nextStatus === CustomerFollowUpStatus.COMPLETED ||
            nextStatus === CustomerFollowUpStatus.CANCELLED
              ? new Date()
              : null,
          scheduledTime: nextDate || followUp.scheduledTime,
          // CRITICAL: Reset reminderTriggeredAt whenever rescheduled so live exact-time popup fires again!
          ...(nextDate ? { reminderTriggeredAt: null } : {}),
        },
      });

      // If completed, close only older duplicate PENDING follow-ups assigned to this SAME executive
      if (nextStatus === CustomerFollowUpStatus.COMPLETED) {
        await tx.customerFollowUp.updateMany({
          where: {
            customerId: followUp.customerId,
            assignedToId: followUp.assignedToId,
            id: { not: followUp.id },
            status: CustomerFollowUpStatus.PENDING,
          },
          data: {
            status: CustomerFollowUpStatus.COMPLETED,
            completedAt: new Date(),
          },
        });
      }

      // 3. Record Audit Log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'CUSTOMER_FOLLOWUP_LOGGED',
          entityType: 'CustomerFollowUp',
          entityId: followUp.id,
          newState: {
            customerCode: followUp.customer.customerCode,
            disposition: dto.disposition,
            healthRating: dto.healthRating,
            refillRequested: dto.refillRequested,
            nextFollowUpDate: nextDate,
            loggedBy: user.employeeCode,
          },
        },
      });

      return { log, followUp: updatedFollowUp };
    });

    return {
      success: true,
      message: 'Consultation notes and patient health feedback successfully recorded.',
      data: result,
    };
  }

  /**
   * Update follow-up status directly (e.g. PENDING -> COMPLETED, RESCHEDULED, IN_PROGRESS, CANCELLED)
   */
  async updateFollowUpStatus(id: string, dto: UpdateFollowUpStatusDto, user: AuthenticatedUser) {
    const followUp = await this.prisma.customerFollowUp.findUnique({
      where: { id },
      include: { customer: true },
    });

    if (!followUp) {
      throw new NotFoundException(`Customer follow-up with ID ${id} not found`);
    }

    if (
      !canViewAllCustomerFollowUps(user) &&
      followUp.assignedToId !== user.id
    ) {
      throw new ForbiddenException(
        'Access denied: You can only update follow-up status for clients assigned to your desk.',
      );
    }

    // MANDATORY REQUIREMENT: If marking as COMPLETED, consultation notes are mandatory
    if (dto.status === CustomerFollowUpStatus.COMPLETED && (!dto.notes || !dto.notes.trim())) {
      throw new BadRequestException(
        'Consultation notes and patient feedback are mandatory to mark this follow-up as COMPLETED.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const isCompleted = dto.status === CustomerFollowUpStatus.COMPLETED;

      const res = await tx.customerFollowUp.update({
        where: { id },
        data: {
          status: dto.status,
          completedAt: isCompleted ? new Date() : (dto.status === CustomerFollowUpStatus.PENDING ? null : followUp.completedAt),
        },
      });

      // If notes or disposition provided, create a consultation log
      if (dto.notes?.trim() || dto.disposition) {
        await tx.customerFollowUpLog.create({
          data: {
            followUpId: id,
            callerId: user.id,
            disposition: dto.disposition?.trim() || `STATUS_${dto.status}`,
            healthRating: (dto.healthRating as any) || null,
            consultationNotes: dto.notes?.trim() || `Status updated from ${followUp.status} to ${dto.status}`,
            callDurationSeconds: 60,
          },
        });
      }

      // If completed, close only older stale pending duplicate follow-ups assigned to this SAME executive
      if (isCompleted) {
        await tx.customerFollowUp.updateMany({
          where: {
            customerId: followUp.customerId,
            assignedToId: followUp.assignedToId,
            id: { not: id },
            status: CustomerFollowUpStatus.PENDING,
          },
          data: {
            status: CustomerFollowUpStatus.COMPLETED,
            completedAt: new Date(),
          },
        });
      }

      // Record Audit Log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'CUSTOMER_FOLLOWUP_STATUS_UPDATED',
          entityType: 'CustomerFollowUp',
          entityId: id,
          oldState: { status: followUp.status },
          newState: { status: dto.status, notes: dto.notes, disposition: dto.disposition },
        },
      });

      return res;
    });

    return {
      success: true,
      message: `Follow-up status successfully changed to ${dto.status}.`,
      data: updated,
    };
  }

  /**
   * Panel 06 History Section: Searchable client directory with strict least-privilege ownership scoping.
   * Only SUPER_ADMIN, MANAGEMENT, or explicit CUSTOMER_CRM permission can browse all company clients.
   */
  async getClientHistoryDirectory(
    query: {
      search?: string;
      filter?: 'ALL' | 'HAS_FOLLOWUP' | 'REPEAT' | 'REFILL_WANTED';
      page?: number;
      limit?: number;
    },
    user?: AuthenticatedUser,
  ) {
    const andConditions: any[] = [];

    // Strict Least Privilege (Option A): scope non-privileged roles to clients linked to their leads, orders, or care desk
    if (user && !canViewAllClientHistory(user)) {
      andConditions.push({
        OR: [
          { convertedFrom: { assignedToId: user.id } },
          { orders: { some: { createdById: user.id } } },
          { followUps: { some: { assignedToId: user.id } } },
        ],
      });
    }

    if (query.search?.trim()) {
      const s = query.search.trim();
      andConditions.push({
        OR: [
          { fullName: { contains: s, mode: 'insensitive' } },
          { phoneNumber: { contains: s } },
          { alternatePhone: { contains: s } },
          { customerCode: { contains: s, mode: 'insensitive' } },
          { city: { contains: s, mode: 'insensitive' } },
        ],
      });
    }

    if (query.filter === 'HAS_FOLLOWUP') {
      andConditions.push({ followUps: { some: {} } });
    } else if (query.filter === 'REFILL_WANTED') {
      andConditions.push({
        followUps: {
          some: {
            logs: { some: { refillRequested: true } },
          },
        },
      });
    }

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit || 40)));
    const skip = (page - 1) * limit;

    // For REPEAT filter (>= 2 orders), fetch candidate customer IDs accurately before paginating
    if (query.filter === 'REPEAT' && this.prisma.order?.groupBy) {
      const grouped = await this.prisma.order.groupBy({
        by: ['customerId'],
        _count: { id: true },
        having: { id: { _count: { gte: 2 } } },
      });
      andConditions.push({ id: { in: grouped.map((g) => g.customerId) } });
    }

    const where: any = andConditions.length > 0 ? { AND: andConditions } : {};

    const [total, customers] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        skip,
        take: limit,
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          customerCode: true,
          fullName: true,
          phoneNumber: true,
          alternatePhone: true,
          city: true,
          state: true,
          pincode: true,
          createdAt: true,
          orders: {
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              orderNumber: true,
              status: true,
              totalAmount: true,
              paymentMode: true,
              createdAt: true,
              createdBy: {
                select: {
                  id: true,
                  employeeCode: true,
                  firstName: true,
                  lastName: true,
                  role: true,
                },
              },
              shipment: {
                select: { status: true, trackingAwb: true },
              },
            },
          },
          followUps: {
            orderBy: { updatedAt: 'desc' },
            select: {
              id: true,
              status: true,
              campaignObjective: true,
              scheduledTime: true,
              completedAt: true,
              updatedAt: true,
              assignedTo: {
                select: {
                  id: true,
                  employeeCode: true,
                  firstName: true,
                  lastName: true,
                  role: true,
                },
              },
              logs: {
                orderBy: { createdAt: 'desc' },
                take: 3,
                select: {
                  id: true,
                  disposition: true,
                  healthRating: true,
                  refillRequested: true,
                  consultationNotes: true,
                  createdAt: true,
                  caller: {
                    select: {
                      id: true,
                      employeeCode: true,
                      firstName: true,
                      lastName: true,
                      role: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    const mapped = customers
      .map((c) => {
        const orders = c.orders || [];
        const latestOrder = orders[0] || null;
        const totalSpend = orders
          .filter((o) => o.status !== 'CANCELLED')
          .reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);

        const allLogs = (c.followUps || [])
          .flatMap((fu) =>
            (fu.logs || []).map((log) => ({
              ...log,
              followUpId: fu.id,
              followUpStatus: fu.status,
              campaignObjective: fu.campaignObjective,
            })),
          )
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        const latestLog = allLogs[0] || null;
        const latestFollowUp = (c.followUps || [])[0] || null;
        const refillWanted = allLogs.some((l) => l.refillRequested);

        return {
          id: c.id,
          customerCode: c.customerCode,
          fullName: c.fullName,
          phoneNumber: c.phoneNumber,
          alternatePhone: c.alternatePhone,
          city: c.city,
          state: c.state,
          pincode: c.pincode,
          createdAt: c.createdAt,
          totalOrders: orders.length,
          totalSpend,
          totalFollowUps: (c.followUps || []).length,
          totalCareCalls: allLogs.length,
          refillWanted,
          lastOrder: latestOrder
            ? {
                id: latestOrder.id,
                orderNumber: latestOrder.orderNumber,
                status: latestOrder.status,
                totalAmount: Number(latestOrder.totalAmount || 0),
                paymentMode: latestOrder.paymentMode,
                createdAt: latestOrder.createdAt,
                shipmentStatus: latestOrder.shipment?.status || null,
                createdBy: latestOrder.createdBy
                  ? {
                      id: latestOrder.createdBy.id,
                      employeeCode: latestOrder.createdBy.employeeCode,
                      name: `${latestOrder.createdBy.firstName} ${latestOrder.createdBy.lastName}`.trim(),
                      role: latestOrder.createdBy.role,
                    }
                  : null,
              }
            : null,
          lastFollowUp: latestLog
            ? {
                followUpId: latestLog.followUpId,
                status: latestLog.followUpStatus,
                campaignObjective: latestLog.campaignObjective,
                disposition: latestLog.disposition,
                healthRating: latestLog.healthRating,
                refillRequested: latestLog.refillRequested,
                notes: latestLog.consultationNotes,
                timestamp: latestLog.createdAt,
                by: latestLog.caller
                  ? {
                      id: latestLog.caller.id,
                      employeeCode: latestLog.caller.employeeCode,
                      name: `${latestLog.caller.firstName} ${latestLog.caller.lastName}`.trim(),
                      role: latestLog.caller.role,
                    }
                  : null,
              }
            : latestFollowUp
            ? {
                followUpId: latestFollowUp.id,
                status: latestFollowUp.status,
                campaignObjective: latestFollowUp.campaignObjective,
                disposition: null,
                healthRating: null,
                refillRequested: false,
                notes: null,
                timestamp: latestFollowUp.completedAt || latestFollowUp.updatedAt,
                by: latestFollowUp.assignedTo
                  ? {
                      id: latestFollowUp.assignedTo.id,
                      employeeCode: latestFollowUp.assignedTo.employeeCode,
                      name: `${latestFollowUp.assignedTo.firstName} ${latestFollowUp.assignedTo.lastName}`.trim(),
                      role: latestFollowUp.assignedTo.role,
                    }
                  : null,
              }
            : null,
        };
      })
      .filter((item) => (query.filter === 'REPEAT' ? item.totalOrders >= 2 : true));

    return {
      data: mapped,
      meta: {
        page,
        limit,
        total: query.filter === 'REPEAT' ? mapped.length : total,
        totalPages: Math.ceil((query.filter === 'REPEAT' ? mapped.length : total) / limit),
      },
    };
  }

  /**
   * Panel 06 History Section: Complete 360-degree past history dossier for any selected client
   */
  async getClientFullHistory(customerId: string, user?: AuthenticatedUser) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        customerCode: true,
        fullName: true,
        phoneNumber: true,
        alternatePhone: true,
        email: true,
        address: true,
        city: true,
        state: true,
        pincode: true,
        createdAt: true,
        convertedFrom: {
          // STRICT INVARIANT: ZERO lead source / campaign / ad / costPerLead fields exposed
          select: {
            id: true,
            leadCode: true,
            productInterest: true,
            customerRequirements: true,
            notes: true,
            convertedAt: true,
            createdAt: true,
            assignedTo: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                role: true,
              },
            },
            callLogs: {
              orderBy: { calledAt: 'desc' },
              select: {
                id: true,
                callOutcome: true,
                durationSeconds: true,
                notes: true,
                calledAt: true,
                caller: {
                  select: {
                    id: true,
                    employeeCode: true,
                    firstName: true,
                    lastName: true,
                    role: true,
                  },
                },
              },
            },
            approvalRequests: {
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                decision: true,
                decisionReason: true,
                officerNotes: true,
                cancellationReason: true,
                cancellationNotes: true,
                decidedAt: true,
                createdAt: true,
                officer: {
                  select: {
                    id: true,
                    employeeCode: true,
                    firstName: true,
                    lastName: true,
                    role: true,
                  },
                },
              },
            },
          },
        },
        orders: {
          orderBy: { createdAt: 'desc' },
          include: {
            createdBy: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                role: true,
              },
            },
            items: {
              include: {
                product: {
                  select: {
                    id: true,
                    sku: true,
                    name: true,
                    targetDisease: true,
                    dosageInstructions: true,
                  },
                },
              },
            },
            invoice: {
              select: {
                id: true,
                invoiceNumber: true,
                grandTotal: true,
                issuedAt: true,
              },
            },
            shipment: {
              select: {
                id: true,
                trackingAwb: true,
                trackingUrl: true,
                courierPartner: true,
                status: true,
                dispatchedAt: true,
                deliveredAt: true,
              },
            },
          },
        },
        followUps: {
          orderBy: { updatedAt: 'desc' },
          include: {
            assignedTo: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                role: true,
              },
            },
            assignedBy: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                role: true,
              },
            },
            logs: {
              orderBy: { createdAt: 'desc' },
              include: {
                caller: {
                  select: {
                    id: true,
                    employeeCode: true,
                    firstName: true,
                    lastName: true,
                    role: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!customer) {
      throw new NotFoundException(`Client with ID ${customerId} not found`);
    }

    // Strict Least Privilege (Option A): Anti-IDOR check for non-privileged roles
    if (user && !canViewAllClientHistory(user)) {
      const ownsLead = customer.convertedFrom?.assignedTo?.id === user.id;
      const ownsOrder = (customer.orders || []).some((o) => o.createdBy?.id === user.id);
      const ownsFollowUp = (customer.followUps || []).some((fu) => fu.assignedTo?.id === user.id);

      if (!ownsLead && !ownsOrder && !ownsFollowUp) {
        this.logger.warn(
          `IDOR Violation: User ${user.employeeCode} (${user.role}) attempted to view 360° history of unowned customer ${customer.customerCode}`,
        );
        throw new ForbiddenException(
          'Access denied: You can only view 360° history for clients linked to your leads, orders, or care desk.',
        );
      }
    }

    const formatUser = (u: any) =>
      u
        ? {
            id: u.id,
            employeeCode: u.employeeCode,
            name: `${u.firstName} ${u.lastName}`.trim(),
            role: u.role,
          }
        : null;

    const shouldStripMarketingTags = user ? !canViewLeadSources(user) : false;
    const orders = (customer.orders || []).map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      subtotal: Number(o.subtotal || 0),
      discountAmount: Number(o.discountAmount || 0),
      taxAmount: Number(o.taxAmount || 0),
      totalAmount: Number(o.totalAmount || 0),
      paymentMode: o.paymentMode,
      paymentStatus: o.paymentStatus,
      notes: shouldStripMarketingTags ? this.stripMarketingTagsFromNotes(o.notes) : o.notes,
      createdAt: o.createdAt,
      createdBy: formatUser(o.createdBy),
      invoice: o.invoice
        ? {
            id: o.invoice.id,
            invoiceNumber: o.invoice.invoiceNumber,
            grandTotal: Number(o.invoice.grandTotal || 0),
            issuedAt: o.invoice.issuedAt,
          }
        : null,
      shipment: o.shipment || null,
      items: (o.items || []).map((it) => ({
        id: it.id,
        quantity: it.quantity,
        unitPrice: Number(it.unitPrice || 0),
        totalPrice: Number(it.totalPrice || 0),
        product: it.product,
      })),
    }));

    const followUps = (customer.followUps || []).map((fu) => ({
      id: fu.id,
      status: fu.status,
      campaignObjective: fu.campaignObjective,
      adminDirectives: fu.adminDirectives,
      scheduledTime: fu.scheduledTime,
      completedAt: fu.completedAt,
      createdAt: fu.createdAt,
      updatedAt: fu.updatedAt,
      assignedTo: formatUser(fu.assignedTo),
      assignedBy: formatUser(fu.assignedBy),
      logs: (fu.logs || []).map((l) => ({
        id: l.id,
        disposition: l.disposition,
        healthRating: l.healthRating,
        consultationNotes: l.consultationNotes,
        patientFeedback: l.patientFeedback,
        refillRequested: l.refillRequested,
        callDurationSeconds: l.callDurationSeconds,
        nextFollowUpDate: l.nextFollowUpDate,
        createdAt: l.createdAt,
        caller: formatUser(l.caller),
      })),
    }));

    const allCareLogs = followUps
      .flatMap((fu) =>
        fu.logs.map((l) => ({
          ...l,
          followUpId: fu.id,
          campaignObjective: fu.campaignObjective,
          followUpStatus: fu.status,
        })),
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const preSaleCallLogs = (customer.convertedFrom?.callLogs || []).map((cl) => ({
      id: cl.id,
      callOutcome: cl.callOutcome,
      durationSeconds: cl.durationSeconds,
      notes: cl.notes,
      calledAt: cl.calledAt,
      caller: formatUser(cl.caller),
    }));

    const clinicalApprovals = (customer.convertedFrom?.approvalRequests || []).map((ar) => ({
      id: ar.id,
      decision: ar.decision,
      decisionReason: ar.decisionReason,
      officerNotes: ar.officerNotes,
      cancellationReason: ar.cancellationReason,
      cancellationNotes: ar.cancellationNotes,
      decidedAt: ar.decidedAt || ar.createdAt,
      officer: formatUser(ar.officer),
    }));

    // Build unified newest-first 360° timeline
    const timeline: Array<{
      id: string;
      type:
        | 'ORDER_CREATED'
        | 'CARE_CALL'
        | 'FOLLOWUP_ASSIGNED'
        | 'CLINICAL_APPROVAL'
        | 'PRESALE_CALL';
      timestamp: Date;
      title: string;
      subtitle: string;
      notes: string | null;
      badge: string;
      actor: { id: string; employeeCode: string; name: string; role: string } | null;
      meta?: Record<string, any>;
    }> = [];

    for (const o of orders) {
      const itemSummary = o.items
        .map((i) => `${i.product?.name || 'Item'} ×${i.quantity}`)
        .join(', ');
      timeline.push({
        id: `order-${o.id}`,
        type: 'ORDER_CREATED',
        timestamp: new Date(o.createdAt),
        title: `Order ${o.orderNumber} Created (₹${o.totalAmount.toLocaleString('en-IN')})`,
        subtitle: itemSummary || `${o.paymentMode} • ${o.status}`,
        notes: o.notes || null,
        badge: o.status,
        actor: o.createdBy,
        meta: {
          orderNumber: o.orderNumber,
          totalAmount: o.totalAmount,
          paymentMode: o.paymentMode,
          shipmentStatus: o.shipment?.status || null,
          trackingAwb: o.shipment?.trackingAwb || null,
        },
      });
    }

    for (const l of allCareLogs) {
      timeline.push({
        id: `care-call-${l.id}`,
        type: 'CARE_CALL',
        timestamp: new Date(l.createdAt),
        title: `Post-Sales Care Follow-Up: ${String(l.disposition || '').replace(/_/g, ' ')}`,
        subtitle: `${l.campaignObjective}${l.healthRating ? ` • Relief: ${String(l.healthRating).replace(/_/g, ' ')}` : ''}${l.refillRequested ? ' • Refill Wanted' : ''}`,
        notes: l.consultationNotes || l.patientFeedback || null,
        badge: l.refillRequested ? 'REFILL WANTED' : 'CARE CALL',
        actor: l.caller,
        meta: {
          durationSeconds: l.callDurationSeconds,
          healthRating: l.healthRating,
          refillRequested: l.refillRequested,
          nextFollowUpDate: l.nextFollowUpDate,
        },
      });
    }

    for (const fu of followUps) {
      timeline.push({
        id: `fu-assign-${fu.id}`,
        type: 'FOLLOWUP_ASSIGNED',
        timestamp: new Date(fu.createdAt),
        title: `Follow-Up Assigned to ${fu.assignedTo?.name || 'Executive'}`,
        subtitle: fu.campaignObjective,
        notes: fu.adminDirectives || null,
        badge: fu.status,
        actor: fu.assignedBy,
        meta: {
          assignedTo: fu.assignedTo,
          scheduledTime: fu.scheduledTime,
          completedAt: fu.completedAt,
        },
      });
    }

    for (const ar of clinicalApprovals) {
      timeline.push({
        id: `approval-${ar.id}`,
        type: 'CLINICAL_APPROVAL',
        timestamp: new Date(ar.decidedAt),
        title: `Clinical Review: ${ar.decision || 'PENDING'}`,
        subtitle: ar.decisionReason || ar.cancellationReason || 'Doctor medical verification',
        notes: ar.officerNotes || ar.cancellationNotes || null,
        badge: ar.decision || 'PENDING',
        actor: ar.officer,
      });
    }

    for (const cl of preSaleCallLogs) {
      timeline.push({
        id: `presale-call-${cl.id}`,
        type: 'PRESALE_CALL',
        timestamp: new Date(cl.calledAt),
        title: `Pre-Sales Consultation Call (${String(cl.callOutcome || '').replace(/_/g, ' ')})`,
        subtitle: `Duration: ${Math.floor((cl.durationSeconds || 0) / 60)}m ${(cl.durationSeconds || 0) % 60}s`,
        notes: cl.notes || null,
        badge: 'PRE-SALE CALL',
        actor: cl.caller,
      });
    }

    timeline.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    const totalSpend = orders
      .filter((o) => o.status !== 'CANCELLED')
      .reduce((sum, o) => sum + o.totalAmount, 0);

    const lastOrder = orders[0] || null;
    const lastCareLog = allCareLogs[0] || null;
    const latestFollowUp = followUps[0] || null;

    return {
      customer: {
        id: customer.id,
        customerCode: customer.customerCode,
        fullName: customer.fullName,
        phoneNumber: customer.phoneNumber,
        alternatePhone: customer.alternatePhone,
        email: customer.email,
        address: customer.address,
        city: customer.city,
        state: customer.state,
        pincode: customer.pincode,
        createdAt: customer.createdAt,
      },
      summary: {
        totalOrders: orders.length,
        totalSpend,
        totalFollowUps: followUps.length,
        totalCareCalls: allCareLogs.length,
        totalPreSaleCalls: preSaleCallLogs.length,
        originalConsultant: formatUser(customer.convertedFrom?.assignedTo),
        currentCareOwner: latestFollowUp?.assignedTo || null,
        lastOrder: lastOrder
          ? {
              id: lastOrder.id,
              orderNumber: lastOrder.orderNumber,
              status: lastOrder.status,
              totalAmount: lastOrder.totalAmount,
              paymentMode: lastOrder.paymentMode,
              createdAt: lastOrder.createdAt,
              createdBy: lastOrder.createdBy,
              shipmentStatus: lastOrder.shipment?.status || null,
            }
          : null,
        lastFollowUp: lastCareLog
          ? {
              timestamp: lastCareLog.createdAt,
              disposition: lastCareLog.disposition,
              healthRating: lastCareLog.healthRating,
              refillRequested: lastCareLog.refillRequested,
              notes: lastCareLog.consultationNotes,
              by: lastCareLog.caller,
            }
          : latestFollowUp
          ? {
              timestamp: latestFollowUp.completedAt || latestFollowUp.updatedAt,
              disposition: latestFollowUp.status,
              healthRating: null,
              refillRequested: false,
              notes: latestFollowUp.campaignObjective,
              by: latestFollowUp.assignedTo,
            }
          : null,
      },
      leadProfile: customer.convertedFrom
        ? {
            leadCode: customer.convertedFrom.leadCode,
            productInterest: customer.convertedFrom.productInterest,
            customerRequirements: customer.convertedFrom.customerRequirements,
            notes: customer.convertedFrom.notes,
            convertedAt: customer.convertedFrom.convertedAt,
            createdAt: customer.convertedFrom.createdAt,
            assignedTo: formatUser(customer.convertedFrom.assignedTo),
          }
        : null,
      orders,
      followUps,
      careCallLogs: allCareLogs,
      preSaleCallLogs,
      clinicalApprovals,
      timeline,
    };
  }
}
