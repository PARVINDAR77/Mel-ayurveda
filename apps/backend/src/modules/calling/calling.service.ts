import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCallLogDto } from './dto/create-call-log.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CallOutcome, LeadStatus, RoleType, FollowUpStatus } from '@prisma/client';
import { getIstDayBounds } from '../../common/utils/ist-date.util';
import { canAccessAllLeads, canInspectClinicalLead } from '../../common/utils/rbac.util';

@Injectable()
export class CallingService {
  private readonly logger = new Logger(CallingService.name);

  // Outcome to Next Lead State mapping — strictly stays inside Sales pipeline (never auto-routes to Approval / Pending Review)
  private readonly outcomeStatusMap: Record<CallOutcome, LeadStatus> = {
    [CallOutcome.INTERESTED]: LeadStatus.INTERESTED,
    [CallOutcome.NOT_INTERESTED]: LeadStatus.NOT_INTERESTED,
    [CallOutcome.NO_ANSWER]: LeadStatus.CONTACTED,
    [CallOutcome.BUSY_CALL_LATER]: LeadStatus.FOLLOW_UP_REQUIRED,
    [CallOutcome.INVALID_NUMBER]: LeadStatus.INVALID_NUMBER,
    [CallOutcome.FOLLOW_UP_REQUIRED]: LeadStatus.FOLLOW_UP_REQUIRED,
    [CallOutcome.PENDING_REVIEW]: LeadStatus.FOLLOW_UP_REQUIRED,
    [CallOutcome.REJECTED]: LeadStatus.NOT_INTERESTED,
  };

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records an immutable call attempt.
   * STRICT SECURITY & ROUTING RULES:
   * 1. Anti-IDOR: Tele-salespersons can ONLY log calls for leads assigned to them.
   * 2. Immutability: Call logs are strictly APPEND-ONLY (no edit or delete allowed).
   * 3. Automatic lead status transition & lastContactedAt timestamp update strictly by call outcome.
   * 4. Automatic completion of previous pending follow-ups for this lead.
   * 5. Optional exact-date/time follow-up scheduling in the same atomic transaction (triggers live reminder popup).
   * 6. STRICT ISOLATION: Call logs NEVER auto-submit leads into Panel 03 Confirmation Team / Approval Queue
   *    or Pending Review. Orders only enter Confirmation Team when booked via Create Order.
   */
  async createCallLog(dto: CreateCallLogDto, user: AuthenticatedUser) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: dto.leadId },
    });

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${dto.leadId} not found`);
    }

    // STRICT INVARIANT: Only SUPER_ADMIN, MANAGEMENT, or LEAD_DISTRIBUTION may log calls on other reps' leads
    if (!canAccessAllLeads(user) && lead.assignedToId !== user.id) {
      this.logger.warn(
        `IDOR Violation attempt: User ${user.id} (${user.employeeCode}, ${user.role}) attempted to log call for lead ${lead.leadCode} owned by ${lead.assignedToId}`,
      );
      throw new ForbiddenException(
        'Access denied: You can only record calls for leads currently assigned to you',
      );
    }

    // Validate scheduled follow-up time if provided (never invent a silent duplicate 24h follow-up)
    let scheduledDate: Date | null = null;
    if (dto.scheduledFollowUpTime) {
      scheduledDate = new Date(dto.scheduledFollowUpTime);
      if (isNaN(scheduledDate.getTime())) {
        throw new BadRequestException('Invalid scheduled follow-up date format');
      }
    }

    // Route lead strictly by Consultation Outcome (never force APPROVAL_REQUESTED from a call log,
    // and never regress already CONVERTED / APPROVED / APPROVAL_REQUESTED leads back to earlier stages!)
    const protectedLeadStatuses: LeadStatus[] = [
      LeadStatus.CONVERTED,
      LeadStatus.APPROVED,
      LeadStatus.APPROVAL_REQUESTED,
    ];
    const mappedStatus = this.outcomeStatusMap[dto.callOutcome] || LeadStatus.CONTACTED;
    const candidateStatus =
      dto.callOutcome === CallOutcome.NO_ANSWER && scheduledDate
        ? LeadStatus.FOLLOW_UP_REQUIRED
        : mappedStatus;
    const nextStatus = protectedLeadStatuses.includes(lead.status)
      ? lead.status
      : candidateStatus;

    return this.prisma.$transaction(async (tx) => {
      // 1. Create immutable call log entry
      const callLog = await tx.callLog.create({
        data: {
          leadId: lead.id,
          callerId: user.id,
          callOutcome: dto.callOutcome,
          durationSeconds: dto.durationSeconds ?? 0,
          notes: dto.notes,
        },
        include: {
          caller: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });

      // 2. Update Lead status and lastContactedAt timestamp
      await tx.lead.update({
        where: { id: lead.id },
        data: {
          status: nextStatus,
          lastContactedAt: new Date(),
        },
      });

      // 3. Record status transition history if status changed
      if (lead.status !== nextStatus) {
        await tx.leadStatusHistory.create({
          data: {
            leadId: lead.id,
            fromStatus: lead.status,
            toStatus: nextStatus,
            changedById: user.id,
            reason: `Call outcome: ${dto.callOutcome}${dto.notes ? ` - ${dto.notes.slice(0, 100)}` : ''}`,
          },
        });
      }

      // 4. Auto-complete previous open follow-ups for this lead
      await tx.followUp.updateMany({
        where: {
          leadId: lead.id,
          status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
        },
        data: {
          status: FollowUpStatus.COMPLETED,
          completedAt: new Date(),
        },
      });

      // 5. Schedule single exact-time follow-up if date/time was selected
      let newFollowUp = null;
      if (scheduledDate) {
        newFollowUp = await tx.followUp.create({
          data: {
            leadId: lead.id,
            assignedToId: lead.assignedToId || user.id,
            scheduledTime: scheduledDate,
            reminderNotes: (
              dto.followUpNotes?.trim() ||
              dto.notes?.trim() ||
              `Callback scheduled (${dto.callOutcome.replace(/_/g, ' ')})`
            ).slice(0, 500),
            status: FollowUpStatus.SCHEDULED,
          },
        });
      }

      this.logger.log(
        `Call logged for lead ${lead.leadCode} by ${user.employeeCode}. Outcome: ${dto.callOutcome}. Next Status: ${nextStatus}${scheduledDate ? ` | Follow-up: ${scheduledDate.toISOString()}` : ''}`,
      );

      return {
        callLog,
        previousStatus: lead.status,
        newStatus: nextStatus,
        followUp: newFollowUp,
      };
    });
  }

  /**
   * Retrieves chronological call history for a lead.
   * Salespersons can only access call history for their assigned leads.
   */
  async getLogsForLead(leadId: string, user: AuthenticatedUser) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { id: true, leadCode: true, assignedToId: true },
    });

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${leadId} not found`);
    }

    if (!canInspectClinicalLead(user) && lead.assignedToId !== user.id) {
      throw new ForbiddenException(
        'Access denied: You can only view call history for your assigned leads',
      );
    }

    return this.prisma.callLog.findMany({
      where: { leadId },
      orderBy: { calledAt: 'desc' },
      include: {
        caller: {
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
   * Generates personal call analytics and KPIs for the current employee
   */
  async getMyCallingAnalytics(user: AuthenticatedUser) {
    const now = new Date();
    const { start: startOfToday } = getIstDayBounds(now);
    const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [todayCalls, weekCalls, allCalls] = await Promise.all([
      this.prisma.callLog.findMany({
        where: {
          callerId: user.id,
          calledAt: { gte: startOfToday },
        },
      }),
      this.prisma.callLog.findMany({
        where: {
          callerId: user.id,
          calledAt: { gte: startOfWeek },
        },
      }),
      this.prisma.callLog.findMany({
        where: {
          callerId: user.id,
        },
      }),
    ]);

    const totalSecondsToday = todayCalls.reduce((acc, c) => acc + c.durationSeconds, 0);
    const totalSecondsAll = allCalls.reduce((acc, c) => acc + c.durationSeconds, 0);

    const breakdownByOutcome: Record<string, number> = {};
    for (const outcome of Object.values(CallOutcome)) {
      breakdownByOutcome[outcome] = 0;
    }
    for (const call of allCalls) {
      breakdownByOutcome[call.callOutcome] = (breakdownByOutcome[call.callOutcome] || 0) + 1;
    }

    const interestedCount = breakdownByOutcome[CallOutcome.INTERESTED] || 0;
    const conversionRate =
      allCalls.length > 0
        ? Number(((interestedCount / allCalls.length) * 100).toFixed(1))
        : 0;

    return {
      caller: {
        id: user.id,
        employeeCode: user.employeeCode,
        name: `${user.firstName} ${user.lastName}`,
      },
      today: {
        totalCalls: todayCalls.length,
        totalDurationSeconds: totalSecondsToday,
        averageDurationSeconds:
          todayCalls.length > 0 ? Math.round(totalSecondsToday / todayCalls.length) : 0,
      },
      last7Days: {
        totalCalls: weekCalls.length,
      },
      overall: {
        totalCalls: allCalls.length,
        totalDurationSeconds: totalSecondsAll,
        averageDurationSeconds:
          allCalls.length > 0 ? Math.round(totalSecondsAll / allCalls.length) : 0,
        interestedCount,
        conversionRate,
        breakdownByOutcome,
      },
    };
  }
}
