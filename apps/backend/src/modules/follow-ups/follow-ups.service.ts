import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateFollowUpDto } from './dto/create-follow-up.dto';
import { RescheduleFollowUpDto } from './dto/update-follow-up.dto';
import {
  FollowUpQueryDto,
  FollowUpFilterStatus,
  FollowUpDateRange,
} from './dto/follow-up-query.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  FollowUpStatus,
  CustomerFollowUpStatus,
  LeadStatus,
  RoleType,
  NotificationType,
} from '@prisma/client';
import { sanitizeLeadForSalesperson } from '../leads/dto/lead-projections';
import { NotificationsService } from '../notifications/notifications.service';
import { getIstDayBounds } from '../../common/utils/ist-date.util';

@Injectable()
export class FollowUpsService {
  private readonly logger = new Logger(FollowUpsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  /**
   * Schedule a new callback for a lead.
   * ANTI-IDOR: Salespersons can only schedule callbacks for their assigned leads.
   */
  async createFollowUp(dto: CreateFollowUpDto, user: AuthenticatedUser) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: dto.leadId },
    });

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${dto.leadId} not found`);
    }

    if (user.role === RoleType.SALESPERSON && lead.assignedToId !== user.id) {
      this.logger.warn(
        `IDOR Violation: Salesperson ${user.employeeCode} attempted to schedule follow-up for lead ${lead.leadCode} assigned to ${lead.assignedToId}`,
      );
      throw new ForbiddenException(
        'Access denied: You can only schedule follow-ups for leads assigned to you',
      );
    }

    const scheduledDate = new Date(dto.scheduledTime);
    if (isNaN(scheduledDate.getTime())) {
      throw new BadRequestException('Invalid scheduled callback timestamp format');
    }

    const assignedToId =
      user.role === RoleType.SALESPERSON
        ? user.id
        : dto.assignedToId || lead.assignedToId || user.id;

    return this.prisma.$transaction(async (tx) => {
      const followUp = await tx.followUp.create({
        data: {
          leadId: lead.id,
          assignedToId,
          scheduledTime: scheduledDate,
          reminderNotes: dto.reminderNotes ? dto.reminderNotes.slice(0, 500) : undefined,
          status: FollowUpStatus.SCHEDULED,
        },
        include: {
          assignedTo: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });

      // Advance lead status to FOLLOW_UP_REQUIRED if in initial contact stages
      if (
        lead.status === LeadStatus.NEW ||
        lead.status === LeadStatus.ASSIGNED ||
        lead.status === LeadStatus.CONTACTED
      ) {
        await tx.lead.update({
          where: { id: lead.id },
          data: { status: LeadStatus.FOLLOW_UP_REQUIRED },
        });

        await tx.leadStatusHistory.create({
          data: {
            leadId: lead.id,
            fromStatus: lead.status,
            toStatus: LeadStatus.FOLLOW_UP_REQUIRED,
            changedById: user.id,
            reason: `Follow-up scheduled for ${scheduledDate.toISOString()}`,
          },
        });
      }

      return followUp;
    });
  }

  /**
   * Retrieves follow-ups for the current salesperson with overdue recalculation
   */
  async getMyFollowUps(query: FollowUpQueryDto, user: AuthenticatedUser) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(query.limit) || 100));
    const skip = (page - 1) * limit;

    const now = new Date();
    const { start: startOfToday, end: endOfToday } = getIstDayBounds(now);

    // 1. Synchronize overdue statuses automatically
    await this.prisma.followUp.updateMany({
      where: {
        assignedToId: user.id,
        status: FollowUpStatus.SCHEDULED,
        scheduledTime: { lt: now },
      },
      data: {
        status: FollowUpStatus.OVERDUE,
      },
    });

    // 2. Build where clause
    const where: any = {};
    if (user.role === RoleType.SALESPERSON) {
      where.assignedToId = user.id;
    } else if (query.assignedToId) {
      where.assignedToId = query.assignedToId;
    }

    // Tab-based section filtering
    if (query.tab === 'VERIFICATION_CANCELLED') {
      where.reminderNotes = { contains: '[Approval Officer' };
      where.status = { not: FollowUpStatus.CANCELLED };
    } else if (query.tab === 'SCHEDULED' || query.tab === 'ACTIVE') {
      where.status = FollowUpStatus.SCHEDULED;
    } else if (query.tab === 'OVERDUE') {
      where.status = FollowUpStatus.OVERDUE;
    } else if (query.tab === 'COMPLETED') {
      where.status = FollowUpStatus.COMPLETED;
    } else if (query.tab === 'ALL' || query.status === FollowUpFilterStatus.ALL) {
      // return all
    } else if (query.status) {
      where.status = query.status as FollowUpStatus;
    } else {
      // By default: prioritize active and scheduled follow-ups so completed history doesn't hide them
      where.status = { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] };
    }

    if (query.range) {
      if (query.range === FollowUpDateRange.TODAY) {
        where.scheduledTime = { gte: startOfToday, lte: endOfToday };
      } else if (query.range === FollowUpDateRange.UPCOMING) {
        where.scheduledTime = { gt: endOfToday };
        where.status = FollowUpStatus.SCHEDULED;
      } else if (query.range === FollowUpDateRange.OVERDUE) {
        where.status = FollowUpStatus.OVERDUE;
      }
    }

    if (query.search && query.search.trim()) {
      const s = query.search.trim();
      where.OR = [
        { reminderNotes: { contains: s, mode: 'insensitive' } },
        { lead: { customerName: { contains: s, mode: 'insensitive' } } },
        { lead: { phoneNumber: { contains: s } } },
        { lead: { leadCode: { contains: s, mode: 'insensitive' } } },
      ];
    }

    const baseUserFilter = user.role === RoleType.SALESPERSON ? { assignedToId: user.id } : query.assignedToId ? { assignedToId: query.assignedToId } : {};

    const [total, followUps, verificationCancelledCount, dueTodayCount, overdueCount, completedTodayCount, activeScheduledCount, allCount] =
      await Promise.all([
        this.prisma.followUp.count({ where }),
        this.prisma.followUp.findMany({
          where,
          skip,
          take: limit,
          orderBy: [
            { createdAt: 'desc' },
            { scheduledTime: 'asc' },
          ],
          include: {
            lead: {
              select: {
                id: true,
                leadCode: true,
                customerName: true,
                phoneNumber: true,
                alternatePhone: true,
                address: true,
                city: true,
                state: true,
                productInterest: true,
                customerRequirements: true,
                notes: true,
                priority: true,
                status: true,
                assignedToId: true,
              },
            },
          },
        }),
        this.prisma.followUp.count({
          where: {
            ...baseUserFilter,
            status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
            reminderNotes: { contains: '[Approval Officer' },
          },
        }),
        this.prisma.followUp.count({
          where: {
            ...baseUserFilter,
            status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
            scheduledTime: { gte: startOfToday, lte: endOfToday },
          },
        }),
        this.prisma.followUp.count({
          where: {
            ...baseUserFilter,
            status: FollowUpStatus.OVERDUE,
          },
        }),
        this.prisma.followUp.count({
          where: {
            ...baseUserFilter,
            status: FollowUpStatus.COMPLETED,
            completedAt: { gte: startOfToday, lte: endOfToday },
          },
        }),
        this.prisma.followUp.count({
          where: {
            ...baseUserFilter,
            status: FollowUpStatus.SCHEDULED,
          },
        }),
        this.prisma.followUp.count({
          where: {
            ...baseUserFilter,
          },
        }),
      ]);

    // Enrich follow-ups with latest linked Order (including CANCELLED/DRAFT orders) so Sales can
    // re-submit verification-cancelled deals with 100% pre-filled customer, address, pincode & product details
    const leadIds = Array.from(
      new Set(followUps.map((f) => f.leadId).filter(Boolean) as string[]),
    );
    const phoneDigitsList = Array.from(
      new Set(
        followUps
          .map((f) => String(f.lead?.phoneNumber || '').replace(/\D/g, '').slice(-10))
          .filter((d) => d.length === 10),
      ),
    );

    const ordersByLeadId = new Map<string, any>();
    if (leadIds.length > 0 && this.prisma.order?.findMany) {
      const candidateOrders = await this.prisma.order.findMany({
        where: {
          OR: [
            { customer: { convertedFromId: { in: leadIds } } },
            ...leadIds.map((lid) => ({ notes: { contains: `[LEAD:${lid}]` } })),
            ...(phoneDigitsList.length > 0
              ? [
                  { customer: { phoneNumber: { in: phoneDigitsList } } },
                  { customer: { phoneNumber: { in: phoneDigitsList.map((d) => `+91${d}`) } } },
                ]
              : []),
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: {
          customer: {
            select: {
              id: true,
              fullName: true,
              phoneNumber: true,
              alternatePhone: true,
              address: true,
              pincode: true,
              city: true,
              state: true,
              convertedFromId: true,
            },
          },
          items: {
            include: {
              product: {
                select: {
                  id: true,
                  sku: true,
                  name: true,
                  mrpPrice: true,
                  sellingPrice: true,
                  targetDisease: true,
                  gstRate: true,
                },
              },
            },
          },
        },
      });

      const extractTaggedLeadId = (notes?: string | null): string | null => {
        if (!notes) return null;
        const m = notes.match(/\[LEAD:([0-9a-f-]{36})\]/i);
        return m ? m[1] : null;
      };

      // Pass 1: Strict [LEAD:<leadId>] tag match (highest fidelity, isolates repeat customers)
      for (const ord of candidateOrders) {
        const taggedLeadId = extractTaggedLeadId(ord.notes);
        if (taggedLeadId && leadIds.includes(taggedLeadId) && !ordersByLeadId.has(taggedLeadId)) {
          ordersByLeadId.set(taggedLeadId, ord);
        }
      }

      // Pass 2: Customer.convertedFromId match (skip orders explicitly tagged for a different lead)
      for (const ord of candidateOrders) {
        const taggedLeadId = extractTaggedLeadId(ord.notes);
        const convLeadId = ord.customer?.convertedFromId;
        if (
          convLeadId &&
          leadIds.includes(convLeadId) &&
          !ordersByLeadId.has(convLeadId) &&
          (!taggedLeadId || taggedLeadId === convLeadId)
        ) {
          ordersByLeadId.set(convLeadId, ord);
        }
      }

      // Pass 3: Phone fallback ONLY for untagged orders so repeat-customer leads stay isolated
      for (const f of followUps) {
        if (!f.leadId || ordersByLeadId.has(f.leadId) || !f.lead?.phoneNumber) continue;
        const cleanLeadPhone = String(f.lead.phoneNumber).replace(/\D/g, '').slice(-10);
        if (cleanLeadPhone.length !== 10) continue;
        const phoneMatch = candidateOrders.find((ord) => {
          const taggedLeadId = extractTaggedLeadId(ord.notes);
          if (taggedLeadId && taggedLeadId !== f.leadId) return false;
          const cleanOrdPhone = String(ord.customer?.phoneNumber || '').replace(/\D/g, '').slice(-10);
          return cleanOrdPhone === cleanLeadPhone;
        });
        if (phoneMatch) {
          ordersByLeadId.set(f.leadId, phoneMatch);
        }
      }
    }

    const parseCancellationContext = (notes?: string | null) => {
      if (!notes || !notes.includes('[Approval Officer')) return null;
      const firstLine = notes.split('\n')[0] || notes;
      const match = firstLine.match(/\[Approval Officer Cancellation Feedback:\s*([^\]]+)\]\s*(.*)/);
      if (!match) {
        return { reasonCode: 'VERIFICATION_CANCELLED', feedback: firstLine.trim() };
      }
      return {
        reasonCode: match[1].trim(),
        feedback: match[2].trim(),
      };
    };

    // Sanitize leads for salesperson while attaching pre-fill order & cancellation context
    const formattedData = followUps.map((f) => ({
      ...f,
      lead: user.role === RoleType.SALESPERSON ? sanitizeLeadForSalesperson(f.lead) : f.lead,
      previousOrder: f.leadId ? ordersByLeadId.get(f.leadId) || null : null,
      cancellationContext: parseCancellationContext(f.reminderNotes),
    }));

    return {
      data: formattedData,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      summary: {
        verificationCancelledCount,
        dueTodayCount,
        overdueCount,
        completedTodayCount,
        activeScheduledCount,
        allCount,
      },
    };
  }

  /**
   * Retrieves follow-up schedule for a specific lead
   */
  async getFollowUpsForLead(leadId: string, user: AuthenticatedUser) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { id: true, leadCode: true, assignedToId: true },
    });

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${leadId} not found`);
    }

    if (user.role === RoleType.SALESPERSON && lead.assignedToId !== user.id) {
      throw new ForbiddenException(
        'Access denied: You can only view follow-ups for your assigned leads',
      );
    }

    return this.prisma.followUp.findMany({
      where: { leadId },
      orderBy: { scheduledTime: 'desc' },
      include: {
        assignedTo: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });
  }

  /**
   * Manually mark a follow-up as completed
   */
  async completeFollowUp(id: string, user: AuthenticatedUser) {
    const followUp = await this.prisma.followUp.findUnique({
      where: { id },
    });

    if (!followUp) {
      throw new NotFoundException(`Follow-up with ID ${id} not found`);
    }

    if (
      (user.role === RoleType.SALESPERSON ||
        user.role === RoleType.APPROVAL_OFFICER ||
        user.role === RoleType.PENDING_REVIEWER) &&
      followUp.assignedToId !== user.id
    ) {
      throw new ForbiddenException(
        'Access denied: You can only complete your own scheduled follow-ups',
      );
    }

    if (
      followUp.status === FollowUpStatus.COMPLETED ||
      followUp.status === FollowUpStatus.CANCELLED
    ) {
      throw new BadRequestException(
        `Follow-up is already ${followUp.status} and cannot be modified.`,
      );
    }

    return this.prisma.followUp.update({
      where: { id },
      data: {
        status: FollowUpStatus.COMPLETED,
        completedAt: new Date(),
      },
    });
  }

  /**
   * Cancel an existing follow-up
   */
  async cancelFollowUp(id: string, reason: string | undefined, user: AuthenticatedUser) {
    const followUp = await this.prisma.followUp.findUnique({
      where: { id },
    });

    if (!followUp) {
      throw new NotFoundException(`Follow-up with ID ${id} not found`);
    }

    if (user.role === RoleType.SALESPERSON && followUp.assignedToId !== user.id) {
      throw new ForbiddenException(
        'Access denied: You can only cancel your own scheduled follow-ups',
      );
    }

    if (
      followUp.status === FollowUpStatus.COMPLETED ||
      followUp.status === FollowUpStatus.CANCELLED
    ) {
      throw new BadRequestException(
        `Follow-up is already ${followUp.status} and cannot be cancelled.`,
      );
    }

    return this.prisma.followUp.update({
      where: { id },
      data: {
        status: FollowUpStatus.CANCELLED,
        reminderNotes: reason
          ? `${followUp.reminderNotes || ''} [Cancelled: ${reason}]`.trim().slice(0, 500)
          : followUp.reminderNotes,
      },
    });
  }

  /**
   * Reschedule an existing follow-up
   */
  async rescheduleFollowUp(
    id: string,
    dto: RescheduleFollowUpDto,
    user: AuthenticatedUser,
  ) {
    const followUp = await this.prisma.followUp.findUnique({
      where: { id },
    });

    if (!followUp) {
      throw new NotFoundException(`Follow-up with ID ${id} not found`);
    }

    if (
      (user.role === RoleType.SALESPERSON ||
        user.role === RoleType.APPROVAL_OFFICER ||
        user.role === RoleType.PENDING_REVIEWER) &&
      followUp.assignedToId !== user.id
    ) {
      throw new ForbiddenException(
        'Access denied: You can only reschedule your own follow-ups',
      );
    }

    if (
      followUp.status === FollowUpStatus.COMPLETED ||
      followUp.status === FollowUpStatus.CANCELLED
    ) {
      throw new BadRequestException(
        `Cannot reschedule a ${followUp.status} follow-up. Create a new follow-up instead.`,
      );
    }

    const scheduledDate = new Date(dto.scheduledTime);
    if (isNaN(scheduledDate.getTime())) {
      throw new BadRequestException('Invalid reschedule timestamp format');
    }

    return this.prisma.followUp.update({
      where: { id },
      data: {
        scheduledTime: scheduledDate,
        status: FollowUpStatus.SCHEDULED,
        reminderTriggeredAt: null,
        reminderNotes: dto.reason
          ? `${followUp.reminderNotes || ''} [Rescheduled: ${dto.reason}]`.trim().slice(0, 500)
          : followUp.reminderNotes,
      },
    });
  }

  /**
   * Snooze a sales lead follow-up by N minutes or to an exact new ISO timestamp
   */
  async snoozeFollowUp(
    id: string,
    snoozeMinutes: number | undefined,
    scheduledTime: string | undefined,
    user: AuthenticatedUser,
  ) {
    const followUp = await this.prisma.followUp.findUnique({ where: { id } });
    if (!followUp) {
      throw new NotFoundException(`Follow-up with ID ${id} not found`);
    }

    if (
      (user.role === RoleType.SALESPERSON ||
        user.role === RoleType.APPROVAL_OFFICER ||
        user.role === RoleType.PENDING_REVIEWER) &&
      followUp.assignedToId !== user.id
    ) {
      throw new ForbiddenException('Access denied: You can only snooze your own follow-ups');
    }

    if (
      followUp.status === FollowUpStatus.COMPLETED ||
      followUp.status === FollowUpStatus.CANCELLED
    ) {
      throw new BadRequestException(`Cannot snooze a ${followUp.status} follow-up.`);
    }

    let nextTime: Date;
    if (scheduledTime) {
      const parsed = new Date(scheduledTime);
      if (isNaN(parsed.getTime())) {
        throw new BadRequestException('Invalid reschedule date/time');
      }
      nextTime = parsed;
    } else {
      const mins = Math.max(1, Math.min(Number(snoozeMinutes) || 15, 10080));
      nextTime = new Date(Date.now() + mins * 60 * 1000);
    }

    return this.prisma.followUp.update({
      where: { id },
      data: {
        scheduledTime: nextTime,
        status: FollowUpStatus.SCHEDULED,
        reminderTriggeredAt: null,
        completedAt: null,
      },
    });
  }

  /**
   * Snooze a Resell Team (CustomerFollowUp) reminder by N minutes or to an exact timestamp
   */
  async snoozeCustomerFollowUp(
    id: string,
    snoozeMinutes: number | undefined,
    scheduledTime: string | undefined,
    user: AuthenticatedUser,
  ) {
    const item = await this.prisma.customerFollowUp.findUnique({ where: { id } });
    if (!item) {
      throw new NotFoundException(`Customer follow-up with ID ${id} not found`);
    }

    if (
      (user.role === RoleType.FOLLOWUP_EXECUTIVE || user.role === RoleType.SALESPERSON) &&
      item.assignedToId !== user.id
    ) {
      throw new ForbiddenException('Access denied: You can only snooze your own assigned follow-ups');
    }

    if (
      item.status === CustomerFollowUpStatus.COMPLETED ||
      item.status === CustomerFollowUpStatus.CANCELLED
    ) {
      throw new BadRequestException(`Cannot snooze a ${item.status} customer follow-up.`);
    }

    let nextTime: Date;
    if (scheduledTime) {
      const parsed = new Date(scheduledTime);
      if (isNaN(parsed.getTime())) {
        throw new BadRequestException('Invalid reschedule date/time');
      }
      nextTime = parsed;
    } else {
      const mins = Math.max(1, Math.min(Number(snoozeMinutes) || 15, 10080));
      nextTime = new Date(Date.now() + mins * 60 * 1000);
    }

    return this.prisma.customerFollowUp.update({
      where: { id },
      data: {
        scheduledTime: nextTime,
        status: CustomerFollowUpStatus.RESCHEDULED,
        reminderTriggeredAt: null,
      },
    });
  }

  /**
   * Returns currently DUE / OVERDUE uncompleted follow-ups strictly owned by `user.id`
   * and strictly filtered to the active panel scope (`SALES`, `RESELL`, or `APPROVAL`).
   */
  async getDueFollowUps(user: AuthenticatedUser, rawScope?: string) {
    const now = new Date();
    const upperScope = String(rawScope || '').trim().toUpperCase();
    const scope: 'SALES' | 'RESELL' | 'APPROVAL' | 'AUTO' =
      upperScope === 'SALES' || upperScope === 'RESELL' || upperScope === 'APPROVAL'
        ? upperScope
        : 'AUTO';

    const isAdmin = user.role === RoleType.SUPER_ADMIN;
    const isManagement = user.role === RoleType.MANAGEMENT;
    const isSales = user.role === RoleType.SALESPERSON;
    const isResell = user.role === RoleType.FOLLOWUP_EXECUTIVE;
    const isApproval =
      user.role === RoleType.APPROVAL_OFFICER || user.role === RoleType.PENDING_REVIEWER;

    const allowSales =
      (scope === 'SALES' || (scope === 'AUTO' && !isResell && !isApproval)) &&
      (isSales || isAdmin || isManagement || Boolean(user.extraPermissions?.includes('SALES_LEADS')));

    const allowResell =
      (scope === 'RESELL' || (scope === 'AUTO' && isResell)) &&
      (isResell || isAdmin || isManagement || Boolean(user.extraPermissions?.includes('FOLLOWUP_CARE')));

    const allowApproval =
      (scope === 'APPROVAL' || (scope === 'AUTO' && isApproval)) &&
      (isApproval || isAdmin || isManagement || Boolean(user.extraPermissions?.includes('CLINICAL_APPROVAL')));

    const results: any[] = [];

    // 1. Panel 02 (Sales) & Panel 03 (Approval Pending Callbacks) Follow-Ups — strictly owned by current user
    if (allowSales || allowApproval) {
      const leadFollowUpsDue = await this.prisma.followUp.findMany({
        where: {
          assignedToId: user.id,
          status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
          scheduledTime: { lte: now },
        },
        orderBy: { scheduledTime: 'asc' },
        take: 25,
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
              priority: true,
              status: true,
            },
          },
          assignedTo: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
        },
      });

      for (const f of leadFollowUpsDue) {
        const isApprovalPendingCallback = Boolean(
          f.reminderNotes?.includes('[APPROVAL PENDING CALLBACK'),
        );

        if (isApprovalPendingCallback) {
          if (!allowApproval) continue;
          const cleanApprovalNote = (f.reminderNotes || '')
            .replace(/^\[APPROVAL PENDING CALLBACK:\s*([^\]]+)\]\s*/i, (_, code) => `${String(code).replace(/_/g, ' ')}: `)
            .trim();
          results.push({
            kind: 'APPROVAL_FOLLOWUP',
            id: f.id,
            scheduledTime: f.scheduledTime,
            status: f.status,
            reminderNotes: cleanApprovalNote || 'Scheduled approval verification callback',
            leadId: f.leadId,
            customerName: f.lead?.customerName || 'Client',
            phoneNumber: f.lead?.phoneNumber || '',
            referenceCode: f.lead?.leadCode || '',
            subtitle: f.lead?.productInterest || f.lead?.city || 'Approval Verification',
            assignedTo: f.assignedTo,
            targetLink: `/approval?approveLeadId=${f.leadId}`,
            agendaLink: '/approval',
          });
        } else {
          if (!allowSales) continue;
          results.push({
            kind: 'SALES_FOLLOWUP',
            id: f.id,
            scheduledTime: f.scheduledTime,
            status: f.status,
            reminderNotes: f.reminderNotes || 'Scheduled consultation callback',
            leadId: f.leadId,
            customerName: f.lead?.customerName || 'Client',
            phoneNumber: f.lead?.phoneNumber || '',
            referenceCode: f.lead?.leadCode || '',
            subtitle: f.lead?.productInterest || f.lead?.city || 'Sales Consultation',
            assignedTo: f.assignedTo,
            targetLink: `/sales/calling?leadId=${f.leadId}`,
            agendaLink: '/sales/follow-ups',
          });
        }
      }
    }

    // 2. Panel 06: Resell Team / Customer Care Follow-Ups (strictly owned by current user — even for SUPER_ADMIN)
    if (allowResell) {
      const careDue = await this.prisma.customerFollowUp.findMany({
        where: {
          assignedToId: user.id,
          status: { in: [CustomerFollowUpStatus.PENDING, CustomerFollowUpStatus.RESCHEDULED] },
          scheduledTime: { lte: now },
        },
        orderBy: { scheduledTime: 'asc' },
        take: 15,
        include: {
          customer: {
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              phoneNumber: true,
              city: true,
            },
          },
          assignedTo: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          logs: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              patientFeedback: true,
              consultationNotes: true,
              disposition: true,
            },
          },
        },
      });

      for (const c of careDue) {
        const latestLog = Array.isArray((c as any).logs) ? (c as any).logs[0] : null;
        const freshNote =
          latestLog?.patientFeedback?.trim() ||
          latestLog?.consultationNotes?.trim() ||
          c.adminDirectives ||
          c.campaignObjective ||
          'Scheduled Resell / Care Call';

        results.push({
          kind: 'CUSTOMER_FOLLOWUP',
          id: c.id,
          scheduledTime: c.scheduledTime,
          status: c.status,
          reminderNotes: freshNote,
          customerId: c.customerId,
          customerName: c.customer?.fullName || 'Patient',
          phoneNumber: c.customer?.phoneNumber || '',
          referenceCode: c.customer?.customerCode || '',
          subtitle: c.campaignObjective || 'Resell Team Follow-Up',
          assignedTo: c.assignedTo,
          targetLink: `/sales/customer-care/calling?followUpId=${c.id}`,
          agendaLink: '/sales/customer-care',
        });
      }
    }

    results.sort(
      (a, b) => new Date(a.scheduledTime).getTime() - new Date(b.scheduledTime).getTime(),
    );

    return results;
  }

  /**
   * 15-second background scheduler tick: fires exact-time SSE live notifications for due Sales & Resell follow-ups
   */
  async processDueFollowUpReminders(): Promise<number> {
    if (!this.notificationsService) return 0;
    const now = new Date();
    let fired = 0;

    // 1. Sales Follow-Ups
    const dueSales = await this.prisma.followUp.findMany({
      where: {
        status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
        scheduledTime: { lte: now },
        reminderTriggeredAt: null,
      },
      orderBy: { scheduledTime: 'asc' },
      take: 25,
      include: {
        lead: {
          select: {
            id: true,
            leadCode: true,
            customerName: true,
            phoneNumber: true,
          },
        },
      },
    });

    for (const item of dueSales) {
      const claimed = await this.prisma.followUp.updateMany({
        where: {
          id: item.id,
          reminderTriggeredAt: null,
          status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
        },
        data: {
          reminderTriggeredAt: now,
          status: FollowUpStatus.OVERDUE,
        },
      });

      if (claimed.count === 0) continue;

      try {
        const isApprovalPendingCallback = Boolean(
          item.reminderNotes?.includes('[APPROVAL PENDING CALLBACK'),
        );
        const cleanNote = isApprovalPendingCallback
          ? (item.reminderNotes || '').replace(
              /^\[APPROVAL PENDING CALLBACK:\s*([^\]]+)\]\s*/i,
              (_, code) => `${String(code).replace(/_/g, ' ')}: `,
            )
          : item.reminderNotes || 'Scheduled consultation callback is due now!';

        await this.notificationsService.createNotification({
          userId: item.assignedToId,
          title: isApprovalPendingCallback
            ? `⏰ Approval Callback Due: ${item.lead?.customerName || 'Client'} (${item.lead?.leadCode || ''})`
            : `⏰ Follow-Up Call Due: ${item.lead?.customerName || 'Client'} (${item.lead?.leadCode || ''})`,
          message: `${item.lead?.phoneNumber ? `Ph: ${item.lead.phoneNumber} • ` : ''}${cleanNote}`,
          type: NotificationType.URGENT,
          link: isApprovalPendingCallback
            ? `/approval?approveLeadId=${item.leadId}`
            : `/sales/calling?leadId=${item.leadId}`,
        });
        fired += 1;
      } catch (err) {
        this.logger.warn(`Failed dispatching sales follow-up reminder ${item.id}: ${err}`);
      }
    }

    // 2. Resell Team (CustomerFollowUp)
    const dueCare = await this.prisma.customerFollowUp.findMany({
      where: {
        status: { in: [CustomerFollowUpStatus.PENDING, CustomerFollowUpStatus.RESCHEDULED] },
        scheduledTime: { lte: now },
        reminderTriggeredAt: null,
      },
      orderBy: { scheduledTime: 'asc' },
      take: 25,
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            fullName: true,
            phoneNumber: true,
          },
        },
      },
    });

    for (const item of dueCare) {
      const claimed = await this.prisma.customerFollowUp.updateMany({
        where: {
          id: item.id,
          reminderTriggeredAt: null,
          status: { in: [CustomerFollowUpStatus.PENDING, CustomerFollowUpStatus.RESCHEDULED] },
        },
        data: {
          reminderTriggeredAt: now,
        },
      });

      if (claimed.count === 0) continue;

      try {
        await this.notificationsService.createNotification({
          userId: item.assignedToId,
          title: `⏰ Resell Follow-Up Due: ${item.customer?.fullName || 'Patient'}`,
          message: `${item.customer?.phoneNumber ? `Ph: ${item.customer.phoneNumber} • ` : ''}${item.campaignObjective || 'Scheduled care callback'}`,
          type: NotificationType.URGENT,
          link: `/sales/customer-care/calling?followUpId=${item.id}`,
        });
        fired += 1;
      } catch (err) {
        this.logger.warn(`Failed dispatching resell follow-up reminder ${item.id}: ${err}`);
      }
    }

    return fired;
  }
}
