import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { DecideApprovalDto, SendBackTarget } from './dto/decide-approval.dto';
import { ApprovalQueueQueryDto, ApprovalQueueFilter } from './dto/approval-queue-query.dto';
import { SubmitApprovalDto } from './dto/submit-approval.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  ApprovalDecision,
  LeadStatus,
  RoleType,
  PendingDecision,
  NotificationType,
  OrderStatus,
  FollowUpStatus,
  PaymentMode,
  PaymentStatus,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { ClientCancelFollowupDto } from './dto/client-cancel-followup.dto';
import { ImportPendingSheetDto } from './dto/import-pending-sheet.dto';

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Submit an approved customer deal directly to Panel 04 Approval Officer queue.
   */
  async submitApproval(dto: SubmitApprovalDto, user: AuthenticatedUser) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: dto.leadId },
    });
    if (!lead) {
      throw new NotFoundException(`Lead with ID ${dto.leadId} not found`);
    }

    if (user.role === RoleType.SALESPERSON && lead.assignedToId !== user.id) {
      throw new ForbiddenException('Access denied: You can only submit your own assigned leads for approval');
    }

    if (lead.status === LeadStatus.APPROVED || lead.status === LeadStatus.CONVERTED) {
      throw new BadRequestException(`Lead is already ${lead.status}`);
    }

    const existingReq = await this.prisma.approvalRequest.findFirst({
      where: { leadId: lead.id, decision: null },
    });
    if (existingReq) {
      return { success: true, message: 'Already submitted for approval', approvalRequest: existingReq };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const approvalRequest = await tx.approvalRequest.create({
        data: {
          leadId: lead.id,
        },
      });

      await tx.lead.update({
        where: { id: lead.id },
        data: { status: LeadStatus.APPROVAL_REQUESTED },
      });

      // Close any active pending review
      const activePending = await tx.pendingReview.findFirst({
        where: { leadId: lead.id, decision: null },
      });
      if (activePending) {
        await tx.pendingReview.update({
          where: { id: activePending.id },
          data: {
            decision: PendingDecision.APPROVE,
            reviewerNotes: dto.notes || 'Approved directly and forwarded to approvals',
            decidedAt: new Date(),
            claimedById: user.id,
          },
        });
      }

      await tx.leadStatusHistory.create({
        data: {
          leadId: lead.id,
          fromStatus: lead.status,
          toStatus: LeadStatus.APPROVAL_REQUESTED,
          changedById: user.id,
          reason: dto.notes || 'Submitted for final approval by sales consultant',
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'APPROVAL_REQUEST_SUBMITTED',
          entityType: 'ApprovalRequest',
          entityId: approvalRequest.id,
          newState: {
            leadCode: lead.leadCode,
            submittedBy: user.employeeCode,
            notes: dto.notes,
          },
        },
      });

      this.logger.log(`Lead ${lead.leadCode} submitted for approval by ${user.employeeCode}`);

      return {
        success: true,
        approvalRequest,
        leadStatus: LeadStatus.APPROVAL_REQUESTED,
      };
    });

    // Dispatch real-time live notification to Approval Officers & Super Admin
    try {
      await this.notificationsService.dispatchToRole(
        [RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN],
        {
          title: 'Final Approval Required',
          message: `Lead ${lead.leadCode} (${lead.customerName}) submitted for final medical sign-off.`,
          type: NotificationType.APPROVAL_GRANTED,
          link: '/approval/queue',
        },
      );
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch approval submission notification: ${notifErr}`);
    }

    return result;
  }

  /**
   * Retrieves the centralized Approval Queue for medical advisors & commercial heads.
   */
  async getQueue(query: ApprovalQueueQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where: any = {};
    const filter = query.filter || ApprovalQueueFilter.ALL_ACTIVE;

    if (filter === ApprovalQueueFilter.ALL_ACTIVE) {
      where.decision = null;
    } else if (filter === ApprovalQueueFilter.PENDING) {
      where.decision = null;
      where.officerId = null;
    } else if (filter === ApprovalQueueFilter.CLAIMED) {
      where.decision = null;
      where.officerId = { not: null };
    } else if (filter === ApprovalQueueFilter.DECIDED) {
      where.decision = { not: null };
    }

    if (query.search) {
      const s = query.search.trim();
      where.lead = {
        OR: [
          { customerName: { contains: s, mode: 'insensitive' } },
          { phoneNumber: { contains: s } },
          { leadCode: { contains: s, mode: 'insensitive' } },
        ],
      };
    }

    const [total, requests] = await Promise.all([
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' }, // Newest forwarded to approval first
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
              priority: true,
              status: true,
              rawPayload: true,
              assignedTo: {
                select: {
                  id: true,
                  employeeCode: true,
                  firstName: true,
                  lastName: true,
                },
              },
              pendingReviews: {
                orderBy: { createdAt: 'desc' },
                take: 1,
                select: {
                  reason: true,
                  decision: true,
                  reviewerNotes: true,
                  createdAt: true,
                },
              },
            },
          },
          officer: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      }),
    ]);

    // Deduplicate by leadId so each customer lead appears exactly once in the queue
    const seenLeadIds = new Set<string>();
    const deduplicated = requests.filter((r) => {
      if (!r.leadId) return true;
      if (seenLeadIds.has(r.leadId)) return false;
      seenLeadIds.add(r.leadId);
      return true;
    });

    // Fetch latest linked formulation orders for all leads in the queue to show exact prescribed medicines
    const leadIds = deduplicated.map((r) => r.leadId).filter(Boolean) as string[];
    const phoneNumbers = deduplicated.map((r) => r.lead?.phoneNumber).filter(Boolean) as string[];
    const phoneDigitsList = phoneNumbers.map((p) => p.replace(/\D/g, '').slice(-10)).filter(Boolean);

    const ordersByLeadId = new Map<string, any>();
    if (leadIds.length > 0) {
      const orders = await this.prisma.order.findMany({
        where: {
          OR: [
            { customer: { convertedFromId: { in: leadIds } } },
            ...leadIds.map((lid) => ({ notes: { contains: lid } })),
            ...(phoneNumbers.length > 0 ? [{ customer: { phoneNumber: { in: phoneNumbers } } }] : []),
            ...(phoneDigitsList.length > 0 ? [{ customer: { phoneNumber: { in: phoneDigitsList } } }] : []),
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: {
          items: {
            include: {
              product: {
                select: {
                  id: true,
                  sku: true,
                  name: true,
                  dosageForm: true,
                  sellingPrice: true,
                  mrpPrice: true,
                  targetDisease: true,
                },
              },
            },
          },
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
        },
      });

      // Prioritize DRAFT orders awaiting approval ahead of older historical orders (e.g. repeat clients)
      const prioritizedOrders = [...orders].sort((a, b) => {
        const aDraft = a.status === OrderStatus.DRAFT ? 0 : 1;
        const bDraft = b.status === OrderStatus.DRAFT ? 0 : 1;
        if (aDraft !== bDraft) return aDraft - bDraft;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      // Map orders to leads accurately
      for (const order of prioritizedOrders) {
        // 1. Direct convertedFromId match
        if (order.customer?.convertedFromId && !ordersByLeadId.has(order.customer.convertedFromId)) {
          ordersByLeadId.set(order.customer.convertedFromId, order);
        }
        // 2. Note [LEAD:xxx] match
        for (const lid of leadIds) {
          if (!ordersByLeadId.has(lid) && order.notes?.includes(lid)) {
            ordersByLeadId.set(lid, order);
          }
        }
        // 3. Customer phone match
        for (const r of deduplicated) {
          if (r.leadId && !ordersByLeadId.has(r.leadId) && r.lead?.phoneNumber) {
            const cleanLeadPhone = r.lead.phoneNumber.replace(/\D/g, '').slice(-10);
            const cleanCustPhone = order.customer?.phoneNumber?.replace(/\D/g, '').slice(-10);
            if (cleanLeadPhone && cleanCustPhone && cleanLeadPhone === cleanCustPhone) {
              ordersByLeadId.set(r.leadId, order);
            }
          }
        }
      }
    }

    const enriched = deduplicated.map((r) => {
      const rawPayload = (r.lead as any)?.rawPayload;
      const pendingSheet =
        rawPayload && typeof rawPayload === 'object' && rawPayload.pendingSheet
          ? rawPayload.pendingSheet
          : null;
      return {
        ...r,
        pendingSheet,
        order: r.leadId ? ordersByLeadId.get(r.leadId) || null : null,
      };
    });

    // Determine the active Excel sheet column headers from the most recent Pending Sheet batch in queue
    let activeSheetHeaders: string[] = [];
    let activeSheetFileName: string | null = null;
    let latestUploadedMs = -1;
    for (const item of enriched) {
      const ps = item.pendingSheet;
      if (ps && Array.isArray(ps.headers) && ps.headers.length > 0) {
        const ts = ps.uploadedAt ? new Date(ps.uploadedAt).getTime() : 0;
        if (ts >= latestUploadedMs) {
          latestUploadedMs = ts;
          activeSheetHeaders = ps.headers;
          activeSheetFileName = ps.fileName || null;
        }
      }
    }

    return {
      data: enriched,
      meta: {
        page,
        limit,
        total: enriched.length,
        totalPages: Math.ceil(enriched.length / limit),
        activeSheetHeaders,
        activeSheetFileName,
      },
    };
  }

  /**
   * Claim an approval request to lock it and prevent concurrent audit collisions
   */
  async claimApproval(id: string, user: AuthenticatedUser) {
    const request = await this.prisma.approvalRequest.findUnique({
      where: { id },
      include: {
        officer: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        lead: true,
      },
    });

    if (!request) {
      throw new NotFoundException(`Approval request with ID ${id} not found`);
    }

    if (request.decision !== null) {
      throw new BadRequestException('Cannot claim an approval request that has already been decided');
    }

    // Collision check
    if (
      request.officerId &&
      request.officerId !== user.id &&
      user.role !== RoleType.SUPER_ADMIN
    ) {
      throw new ConflictException(
        `This approval request is already claimed by officer ${request.officer?.employeeCode} (${request.officer?.firstName})`,
      );
    }

    const updated = await this.prisma.approvalRequest.update({
      where: { id },
      data: { officerId: user.id },
      include: {
        officer: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });

    this.logger.log(
      `Approval request ${id} for lead ${request.lead.leadCode} claimed by ${user.employeeCode}`,
    );

    return updated;
  }

  /**
   * Final sign-off decision engine:
   * 1. APPROVE: Lead -> APPROVED (Unlocks "Convert to Customer" in Panel 05)
   * 2. REJECT: Lead -> REJECTED (Permanent commercial/medical disqualification)
   * 3. SEND_BACK: Lead -> PENDING_REVIEW (or CONTACTED) for rectification
   */
  async decideApproval(
    id: string,
    dto: DecideApprovalDto,
    user: AuthenticatedUser,
  ) {
    const request = await this.prisma.approvalRequest.findUnique({
      where: { id },
      include: { lead: true },
    });

    if (!request) {
      throw new NotFoundException(`Approval request with ID ${id} not found`);
    }

    if (request.decision !== null) {
      throw new ConflictException(
        `Approval request ${id} has already been resolved with decision ${request.decision}`,
      );
    }

    let nextLeadStatus: LeadStatus;
    if (dto.decision === ApprovalDecision.APPROVE) {
      nextLeadStatus = LeadStatus.APPROVED;
    } else if (dto.decision === ApprovalDecision.REJECT) {
      nextLeadStatus = LeadStatus.REJECTED;
    } else {
      // SEND_BACK: returns directly to Salesperson (Pending Review is decommissioned)
      nextLeadStatus = LeadStatus.CONTACTED;
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Update ApprovalRequest
      const decidedRequest = await tx.approvalRequest.update({
        where: { id },
        data: {
          decision: dto.decision,
          decisionReason:
            dto.decisionReason ||
            (dto.decision === ApprovalDecision.APPROVE
              ? 'CLINICAL_VERIFIED_PRICING_CLEARED'
              : 'REJECTED_BY_OFFICER'),
          officerNotes: dto.officerNotes.trim(),
          decidedAt: new Date(),
          officerId: request.officerId || user.id,
        },
        include: {
          officer: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
        },
      });

      // Synchronize and close any duplicate open approval requests for this lead
      await tx.approvalRequest.updateMany({
        where: { leadId: request.leadId, decision: null, id: { not: id } },
        data: {
          decision: dto.decision,
          decisionReason: 'Synchronized with primary approval clearance',
          officerNotes: dto.officerNotes.trim(),
          decidedAt: new Date(),
          officerId: request.officerId || user.id,
        },
      });

      // 2. Transition lead state
      await tx.lead.update({
        where: { id: request.leadId },
        data: { status: nextLeadStatus },
      });

      // 3. Connect Approval to Billing: Advance associated draft orders to CONFIRMED
      const rawLeadPhone = request.lead.phoneNumber || '';
      const leadDigits = rawLeadPhone.replace(/\D/g, '').slice(-10);

      // Find all draft orders associated with this lead directly, via customer, or via notes
      const draftOrders = await tx.order.findMany({
        where: {
          status: OrderStatus.DRAFT,
          OR: [
            { customer: { convertedFromId: request.leadId } },
            ...(rawLeadPhone ? [{ customer: { phoneNumber: rawLeadPhone } }] : []),
            ...(leadDigits
              ? [
                  { customer: { phoneNumber: leadDigits } },
                  { customer: { phoneNumber: `+91${leadDigits}` } },
                  { customer: { phoneNumber: { contains: leadDigits } } },
                ]
              : []),
            { notes: { contains: request.leadId } },
            { notes: { contains: request.lead.leadCode } },
          ],
        },
        include: {
          customer: true,
        },
      });

      if (draftOrders.length > 0) {
        for (const draftOrder of draftOrders) {
          if (dto.decision === ApprovalDecision.APPROVE) {
            await tx.order.update({
              where: { id: draftOrder.id },
              data: { status: OrderStatus.CONFIRMED },
            });

            // Ensure customer fullName is synchronized with lead customerName
            if (
              draftOrder.customer &&
              request.lead.customerName &&
              draftOrder.customer.fullName !== request.lead.customerName
            ) {
              await tx.customer.update({
                where: { id: draftOrder.customerId },
                data: {
                  fullName: request.lead.customerName,
                  convertedFromId: request.leadId,
                },
              });
            }

            this.logger.log(
              `Order ${draftOrder.orderNumber} successfully advanced to CONFIRMED upon approval of lead ${request.lead.leadCode}. Now awaiting GST billing.`,
            );
          } else if (dto.decision === ApprovalDecision.REJECT) {
            await tx.order.update({
              where: { id: draftOrder.id },
              data: {
                status: OrderStatus.CANCELLED,
                notes: `${draftOrder.notes || ''}\n[DOCTOR REJECTED: ${dto.decisionReason || 'CLINICAL_DISQUALIFICATION'}] ${dto.officerNotes}`.trim(),
              },
            });
          }
        }
      }

      // Check if this approval request represents a Course Refill Order from Customer Care
      const isRefillDeal =
        draftOrders.some((o) => o.notes?.includes('[REFILL_ORDER]')) ||
        request.lead.productInterest?.startsWith('[REFILL]') ||
        request.officerNotes?.includes('[REFILL ORDER');

      if (isRefillDeal && dto.decision === ApprovalDecision.REJECT) {
        // Find customer
        const targetCustomer =
          draftOrders[0]?.customer ||
          (await tx.customer.findFirst({
            where: {
              OR: [
                { convertedFromId: request.leadId },
                { phoneNumber: request.lead.phoneNumber },
              ],
            },
          }));

        if (targetCustomer && request.lead.assignedToId) {
          const doctorDirective = `⚠️ [DOCTOR CLINICAL REJECTION] Reason: "${dto.decisionReason || 'CLINICAL_DISQUALIFICATION'}". Doctor Notes: "${dto.officerNotes.trim()}". Please contact patient to clarify health feedback and adjust formulation.`;

          const existingPendingFollowUp = await tx.customerFollowUp.findFirst({
            where: {
              customerId: targetCustomer.id,
              status: 'PENDING',
            },
          });

          if (existingPendingFollowUp) {
            await tx.customerFollowUp.update({
              where: { id: existingPendingFollowUp.id },
              data: {
                assignedToId: request.lead.assignedToId,
                assignedById: user.id,
                campaignObjective: 'DOCTOR_REJECTED_REFILL',
                adminDirectives: doctorDirective,
                status: 'PENDING',
              },
            });
          } else {
            await tx.customerFollowUp.create({
              data: {
                customerId: targetCustomer.id,
                assignedToId: request.lead.assignedToId,
                assignedById: user.id,
                campaignObjective: 'DOCTOR_REJECTED_REFILL',
                adminDirectives: doctorDirective,
                status: 'PENDING',
              },
            });
          }
        }
      }

      // 4. Log lead status transition
      await tx.leadStatusHistory.create({
        data: {
          leadId: request.leadId,
          fromStatus: request.lead.status,
          toStatus: nextLeadStatus,
          changedById: user.id,
          reason: `Approval Decision: ${dto.decision}${dto.decisionReason ? ` (${dto.decisionReason})` : ''} - ${dto.officerNotes.slice(0, 100)}`,
        },
      });

      // 5. Record audit log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'APPROVAL_REQUEST_DECIDED',
          entityType: 'ApprovalRequest',
          entityId: request.id,
          newState: {
            leadCode: request.lead.leadCode,
            decision: dto.decision,
            reason: dto.decisionReason,
            officerNotes: dto.officerNotes,
            nextStatus: nextLeadStatus,
            decidedBy: user.employeeCode,
          },
        },
      });

      this.logger.log(
        `Approval request ${id} decided: ${dto.decision}. Lead ${request.lead.leadCode} -> ${nextLeadStatus}`,
      );

      return {
        success: true,
        decision: dto.decision,
        nextLeadStatus,
        approvalRequest: decidedRequest,
      };
    });

    // Dispatch real-time live notifications based on approval outcome
    try {
      const isRefillDeal =
        request.lead.productInterest?.startsWith('[REFILL]') ||
        request.officerNotes?.includes('[REFILL ORDER');

      if (dto.decision === ApprovalDecision.APPROVE) {
        // 1. Notify Billing and Super Admin that order is approved and ready for invoicing
        await this.notificationsService.dispatchToRole(
          [RoleType.BILLING_EXECUTIVE, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
          {
            title: isRefillDeal ? 'Course Refill Approved - Ready for Billing' : 'Order Approved - Ready for GST Billing',
            message: `Lead ${request.lead.leadCode} (${request.lead.customerName}) has been medically cleared. Order is confirmed and ready for GST invoicing.`,
            type: NotificationType.APPROVAL_GRANTED,
            link: '/billing',
          },
        );

        // 2. Notify assigned executive
        if (request.lead.assignedToId) {
          await this.notificationsService.createNotification({
            userId: request.lead.assignedToId,
            title: isRefillDeal ? '✅ Course Refill Approved by Doctor!' : 'Deal Approved! Final Sign-Off Granted',
            message: isRefillDeal
              ? `Great news! Course Refill for ${request.lead.customerName} has received doctor clearance and moved to billing.`
              : `Congratulations! Lead ${request.lead.leadCode} (${request.lead.customerName}) has received doctor clearance and moved to billing.`,
            type: NotificationType.SUCCESS,
            link: isRefillDeal ? '/sales/customer-care' : '/sales/leads',
          });
        }
      } else if (dto.decision === ApprovalDecision.REJECT) {
        if (request.lead.assignedToId) {
          await this.notificationsService.createNotification({
            userId: request.lead.assignedToId,
            title: isRefillDeal ? '⚠️ Doctor Rejected Course Refill Order' : 'Deal Disqualified by Approval Doctor',
            message: isRefillDeal
              ? `Dr. ${user.employeeCode} rejected the refill order for ${request.lead.customerName}: "${dto.officerNotes}". Customer has been returned to your care desk for resolution.`
              : `Lead ${request.lead.leadCode} was disqualified: ${dto.officerNotes}`,
            type: NotificationType.WARNING,
            link: isRefillDeal ? '/sales/customer-care' : '/sales/leads',
          });
        }
      } else {
        // SEND_BACK: notify assigned salesperson
        if (request.lead.assignedToId) {
          await this.notificationsService.createNotification({
            userId: request.lead.assignedToId,
            title: 'Deal Sent Back from Approvals for Clarification',
            message: `Lead ${request.lead.leadCode} returned with doctor feedback: ${dto.officerNotes}`,
            type: NotificationType.WARNING,
            link: isRefillDeal ? '/sales/customer-care' : '/sales/leads',
          });
        }
      }
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch approval decision notifications: ${notifErr}`);
    }

    return result;
  }

  /**
   * Retrieves full verification dossier for the approval authority
   */
  async getApprovalDossier(id: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new NotFoundException(`Invalid approval ID format: ${id}`);
    }

    const request = await this.prisma.approvalRequest.findUnique({
      where: { id },
      include: {
        officer: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        lead: {
          include: {
            assignedTo: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                phoneNumber: true,
              },
            },
            pendingReviews: {
              orderBy: { createdAt: 'desc' },
              include: {
                claimedBy: {
                  select: { id: true, employeeCode: true, firstName: true, lastName: true },
                },
              },
            },
            callLogs: {
              orderBy: { calledAt: 'desc' },
              include: {
                caller: {
                  select: { id: true, employeeCode: true, firstName: true, lastName: true },
                },
              },
            },
            followUps: {
              orderBy: { scheduledTime: 'desc' },
            },
            statusHistory: {
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(`Approval request with ID ${id} not found`);
    }

    // Attach linked formulation order for clinical and commercial audit
    let linkedOrder = null;
    if (request.lead) {
      const phoneDigits = request.lead.phoneNumber.replace(/\D/g, '').slice(-10);
      linkedOrder = await this.prisma.order.findFirst({
        where: {
          OR: [
            { customer: { convertedFromId: request.lead.id } },
            { customer: { phoneNumber: request.lead.phoneNumber } },
            { customer: { phoneNumber: phoneDigits } },
            { customer: { phoneNumber: `+91${phoneDigits}` } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: {
          items: {
            include: {
              product: {
                select: { id: true, sku: true, name: true, mrpPrice: true, sellingPrice: true, targetDisease: true },
              },
            },
          },
          customer: true,
          createdBy: { select: { id: true, employeeCode: true, firstName: true, lastName: true, role: true } },
        },
      });
    }

    return {
      ...request,
      order: linkedOrder,
    };
  }

  /**
   * Retrieves approval history for a specific lead
   */
  async getApprovalsForLead(leadId: string) {
    return this.prisma.approvalRequest.findMany({
      where: { leadId },
      orderBy: { createdAt: 'desc' },
      include: {
        officer: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
  }

  /**
   * Approval Dashboard KPIs
   */
  async getMetrics() {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const [totalRequests, newRequests, inReview, approvedToday, rejectedToday] =
      await Promise.all([
        this.prisma.approvalRequest.count({
          where: { decision: null },
        }),
        this.prisma.approvalRequest.count({
          where: { decision: null, officerId: null },
        }),
        this.prisma.approvalRequest.count({
          where: { decision: null, officerId: { not: null } },
        }),
        this.prisma.approvalRequest.count({
          where: { decision: ApprovalDecision.APPROVE, decidedAt: { gte: startOfToday } },
        }),
        this.prisma.approvalRequest.count({
          where: { decision: ApprovalDecision.REJECT, decidedAt: { gte: startOfToday } },
        }),
      ]);

    return {
      totalRequests,
      newRequests,
      inReview,
      approvedToday,
      rejectedToday,
    };
  }

  /**
   * Record customer cancellation during medical verification call and automatically route follow-up to sales
   */
  async clientCancelFollowup(
    id: string,
    dto: ClientCancelFollowupDto,
    user: AuthenticatedUser,
  ) {
    const request = await this.prisma.approvalRequest.findUnique({
      where: { id },
      include: {
        lead: {
          include: {
            assignedTo: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            },
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(`Approval request with ID ${id} not found`);
    }

    if (request.decision !== null) {
      throw new ConflictException(
        `Approval request ${id} has already been resolved with decision ${request.decision}`,
      );
    }

    const scheduledDate = new Date(dto.scheduledTime);
    if (isNaN(scheduledDate.getTime())) {
      throw new BadRequestException('Invalid scheduled callback timestamp format');
    }

    // Determine target salesperson: lead's assignedToId or linked order's createdById or user.id
    let targetSalespersonId = request.lead.assignedToId;

    const rawPhone = request.lead.phoneNumber || '';
    const digits = rawPhone.replace(/\D/g, '').slice(-10);

    const linkedDraftOrder = await this.prisma.order.findFirst({
      where: {
        status: OrderStatus.DRAFT,
        OR: [
          { customer: { convertedFromId: request.leadId } },
          { notes: { contains: request.leadId } },
          { notes: { contains: request.lead.leadCode } },
          ...(rawPhone ? [{ customer: { phoneNumber: rawPhone } }] : []),
          ...(digits ? [{ customer: { phoneNumber: { contains: digits } } }] : []),
        ],
      },
      include: {
        createdBy: true,
      },
    });

    if (!targetSalespersonId && linkedDraftOrder?.createdById) {
      targetSalespersonId = linkedDraftOrder.createdById;
    }

    if (!targetSalespersonId) {
      targetSalespersonId = user.id;
    }

    const fullReminderNotes = `[Approval Officer Cancellation Feedback: ${dto.cancellationReason}] ${dto.clientFeedback}${
      dto.officerInternalNotes ? ` | Advice: ${dto.officerInternalNotes}` : ''
    }`;

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Create FollowUp record assigned to the salesperson
      const followUp = await tx.followUp.create({
        data: {
          leadId: request.leadId,
          assignedToId: targetSalespersonId!,
          scheduledTime: scheduledDate,
          status: FollowUpStatus.SCHEDULED,
          reminderNotes: fullReminderNotes.slice(0, 500),
        },
      });

      // 2. Update ApprovalRequest
      const updatedRequest = await tx.approvalRequest.update({
        where: { id },
        data: {
          decision: ApprovalDecision.CANCELLED_FOLLOWUP,
          decisionReason: dto.cancellationReason,
          officerNotes: dto.officerInternalNotes?.trim() || dto.clientFeedback.trim(),
          cancellationReason: dto.cancellationReason,
          cancellationNotes: dto.clientFeedback.trim(),
          followUpId: followUp.id,
          decidedAt: new Date(),
          officerId: request.officerId || user.id,
        },
        include: {
          officer: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          followUp: true,
        },
      });

      // Synchronize any duplicate open approval requests for this lead
      await tx.approvalRequest.updateMany({
        where: { leadId: request.leadId, decision: null, id: { not: id } },
        data: {
          decision: ApprovalDecision.CANCELLED_FOLLOWUP,
          decisionReason: dto.cancellationReason,
          officerNotes: dto.officerInternalNotes?.trim() || dto.clientFeedback.trim(),
          cancellationReason: dto.cancellationReason,
          cancellationNotes: dto.clientFeedback.trim(),
          decidedAt: new Date(),
          officerId: request.officerId || user.id,
        },
      });

      // 3. Update Lead status to FOLLOW_UP_REQUIRED
      await tx.lead.update({
        where: { id: request.leadId },
        data: {
          status: LeadStatus.FOLLOW_UP_REQUIRED,
          assignedToId: targetSalespersonId,
        },
      });

      // 4. Cancel draft orders with cancellation notes
      if (linkedDraftOrder) {
        await tx.order.update({
          where: { id: linkedDraftOrder.id },
          data: {
            status: OrderStatus.CANCELLED,
            notes: `${linkedDraftOrder.notes || ''}\n[CANCELLED IN VERIFICATION: ${dto.cancellationReason}] ${dto.clientFeedback}`.trim(),
          },
        });
      }

      // 4b. If refill order, create dedicated Customer Care Follow-Up for the originating executive
      const isRefillDeal =
        linkedDraftOrder?.notes?.includes('[REFILL_ORDER]') ||
        request.lead.productInterest?.startsWith('[REFILL]') ||
        request.officerNotes?.includes('[REFILL ORDER');

      if (isRefillDeal && linkedDraftOrder?.customerId) {
        const cancelDirective = `⚠️ [VERIFICATION CANCELLED] Reason: ${dto.cancellationReason} | Feedback: "${dto.clientFeedback}"${
          dto.officerInternalNotes ? ` | Doctor Advice: ${dto.officerInternalNotes}` : ''
        }`;

        const existingPending = await tx.customerFollowUp.findFirst({
          where: {
            customerId: linkedDraftOrder.customerId,
            status: 'PENDING',
          },
        });

        if (existingPending) {
          await tx.customerFollowUp.update({
            where: { id: existingPending.id },
            data: {
              assignedToId: targetSalespersonId!,
              assignedById: user.id,
              campaignObjective: 'DOCTOR_REJECTED_REFILL',
              adminDirectives: cancelDirective,
              status: 'PENDING',
              scheduledTime: scheduledDate,
            },
          });
        } else {
          await tx.customerFollowUp.create({
            data: {
              customerId: linkedDraftOrder.customerId,
              assignedToId: targetSalespersonId!,
              assignedById: user.id,
              campaignObjective: 'DOCTOR_REJECTED_REFILL',
              adminDirectives: cancelDirective,
              status: 'PENDING',
              scheduledTime: scheduledDate,
            },
          });
        }
      }

      // 5. Lead status history
      await tx.leadStatusHistory.create({
        data: {
          leadId: request.leadId,
          fromStatus: request.lead.status,
          toStatus: LeadStatus.FOLLOW_UP_REQUIRED,
          changedById: user.id,
          reason: `Verification Cancelled by Client: ${dto.cancellationReason} - Follow-up routed to salesperson`,
        },
      });

      // 6. Audit log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'APPROVAL_CLIENT_CANCELLED_FOLLOWUP',
          entityType: 'ApprovalRequest',
          entityId: request.id,
          newState: {
            leadCode: request.lead.leadCode,
            cancellationReason: dto.cancellationReason,
            feedback: dto.clientFeedback,
            assignedToId: targetSalespersonId,
            scheduledTime: scheduledDate.toISOString(),
            followUpId: followUp.id,
          },
        },
      });

      return {
        success: true,
        approvalRequest: updatedRequest,
        followUp,
      };
    });

    // 7. Dispatch real-time live notification to the executive
    try {
      if (targetSalespersonId) {
        const isRefillDeal =
          linkedDraftOrder?.notes?.includes('[REFILL_ORDER]') ||
          request.lead.productInterest?.startsWith('[REFILL]') ||
          request.officerNotes?.includes('[REFILL ORDER');

        await this.notificationsService.createNotification({
          userId: targetSalespersonId,
          title: `⚠️ Verification Cancelled: ${request.lead.customerName || request.lead.leadCode}`,
          message: isRefillDeal
            ? `Client cancelled refill order during verification (${dto.cancellationReason}): "${dto.clientFeedback}". Scheduled callback added to your Customer Care Desk.`
            : `Client cancelled order during verification (${dto.cancellationReason}): "${dto.clientFeedback}". Scheduled callback added to your agenda.`,
          type: NotificationType.FOLLOWUP_ASSIGNED,
          link: isRefillDeal ? '/sales/customer-care' : '/sales/follow-ups',
        });
      }
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch salesperson follow-up notification: ${notifErr}`);
    }

    return result;
  }

  /**
   * Retrieve all verification-cancelled deals routed to sales follow-up
   */
  async getCancellationsQueue(query: { page?: number; limit?: number; search?: string; reason?: string }) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 50;
    const skip = (page - 1) * limit;

    const where: any = {
      decision: ApprovalDecision.CANCELLED_FOLLOWUP,
    };

    if (query.reason && query.reason !== 'ALL') {
      where.cancellationReason = query.reason;
    }

    if (query.search && query.search.trim()) {
      const s = query.search.trim();
      where.lead = {
        OR: [
          { customerName: { contains: s, mode: 'insensitive' } },
          { phoneNumber: { contains: s } },
          { leadCode: { contains: s, mode: 'insensitive' } },
        ],
      };
    }

    const [total, requests] = await Promise.all([
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: { decidedAt: 'desc' },
        include: {
          lead: {
            include: {
              assignedTo: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          },
          officer: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          followUp: {
            include: {
              assignedTo: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          },
        },
      }),
    ]);

    // Attach latest order and prescribed items
    const leadIds = requests.map((r) => r.leadId).filter(Boolean);
    const phoneNumbers = requests.map((r) => r.lead?.phoneNumber).filter(Boolean);

    const orders = await this.prisma.order.findMany({
      where: {
        OR: [
          { customer: { convertedFromId: { in: leadIds } } },
          ...leadIds.map((lid) => ({ notes: { contains: lid } })),
          ...(phoneNumbers.length > 0 ? [{ customer: { phoneNumber: { in: phoneNumbers } } }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: {
        customer: true,
        items: {
          include: {
            product: { select: { id: true, sku: true, name: true, sellingPrice: true } },
          },
        },
      },
    });

    const ordersByLeadId = new Map<string, any>();
    for (const o of orders) {
      if (o.customer?.convertedFromId && !ordersByLeadId.has(o.customer.convertedFromId)) {
        ordersByLeadId.set(o.customer.convertedFromId, o);
      }
      for (const lid of leadIds) {
        if (o.notes?.includes(lid) && !ordersByLeadId.has(lid)) {
          ordersByLeadId.set(lid, o);
        }
      }
    }

    const enriched = requests.map((req) => ({
      ...req,
      order: ordersByLeadId.get(req.leadId) || null,
    }));

    return {
      data: enriched,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Retrieve metrics for verification-cancellation recoveries
   */
  async getCancellationsMetrics() {
    const [totalCancelled, pendingCallbacks, completedCallbacks] = await Promise.all([
      this.prisma.approvalRequest.count({
        where: { decision: ApprovalDecision.CANCELLED_FOLLOWUP },
      }),
      this.prisma.followUp.count({
        where: {
          approvalRequests: { some: { decision: ApprovalDecision.CANCELLED_FOLLOWUP } },
          status: FollowUpStatus.SCHEDULED,
        },
      }),
      this.prisma.followUp.count({
        where: {
          approvalRequests: { some: { decision: ApprovalDecision.CANCELLED_FOLLOWUP } },
          status: FollowUpStatus.COMPLETED,
        },
      }),
    ]);

    return {
      totalCancelled,
      pendingCallbacks,
      completedCallbacks,
    };
  }

  /**
   * Imports an uploaded Excel/CSV sheet into Panel 03 Pending Sheet while preserving
   * the exact top header names and cell values (including duplicate headers) inside Lead.rawPayload.pendingSheet.
   * Also auto-creates linked Customer, DRAFT Order, and ApprovalRequest so 1-click Approve flows straight to Billing.
   */
  async importPendingSheet(dto: ImportPendingSheetDto, user: AuthenticatedUser) {
    const rawHeaders = Array.isArray(dto.headers) ? dto.headers : [];
    const cleanHeaders = rawHeaders.map((h, idx) => {
      const text = String(h ?? '').trim();
      return text || `Column ${idx + 1}`;
    });

    if (cleanHeaders.length === 0) {
      throw new BadRequestException('Excel sheet must contain at least one column header.');
    }

    const inputRows = Array.isArray(dto.rows) ? dto.rows : [];
    if (inputRows.length === 0) {
      throw new BadRequestException('Excel sheet must contain at least one data row.');
    }

    const fileName = (dto.fileName || 'Pending_Sheet.xlsx').trim().slice(0, 255);
    const batchId = `sheet-${Date.now()}`;
    const uploadedAt = new Date().toISOString();

    const normalizeKey = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normalizedHeaderKeys = cleanHeaders.map(normalizeKey);

    const pickCell = (cells: string[], aliases: string[]): string => {
      for (const alias of aliases) {
        const exactIdx = normalizedHeaderKeys.findIndex((k) => k === alias);
        if (exactIdx >= 0 && cells[exactIdx]?.trim()) return cells[exactIdx].trim();
      }
      for (const alias of aliases) {
        const partialIdx = normalizedHeaderKeys.findIndex((k) => k.includes(alias));
        if (partialIdx >= 0 && cells[partialIdx]?.trim()) return cells[partialIdx].trim();
      }
      return '';
    };

    const availableProducts = this.prisma.product?.findMany
      ? await this.prisma.product.findMany({ where: { isActive: true } })
      : [];

    const year = new Date().getFullYear();
    const orderPrefix = `MEL-ORD-${year}-`;
    const [existingLeadCount, latestOrders, existingCustomerCount] = await Promise.all([
      this.prisma.lead?.count ? this.prisma.lead.count() : Promise.resolve(0),
      this.prisma.order?.findMany
        ? this.prisma.order.findMany({
            where: { orderNumber: { startsWith: orderPrefix } },
            select: { orderNumber: true },
            orderBy: { orderNumber: 'desc' },
            take: 30,
          })
        : Promise.resolve([]),
      this.prisma.customer?.count ? this.prisma.customer.count() : Promise.resolve(0),
    ]);

    let maxOrdNum = 100;
    for (const o of latestOrders || []) {
      const parsed = parseInt(String(o.orderNumber || '').replace(orderPrefix, '').trim(), 10);
      if (!isNaN(parsed) && parsed > maxOrdNum) maxOrdNum = parsed;
    }

    let importedCount = 0;
    let skippedCount = 0;
    const uniqueSuffix = Date.now().toString().slice(-4);

    for (let rowIdx = 0; rowIdx < inputRows.length; rowIdx++) {
      const rawCells = Array.isArray(inputRows[rowIdx]?.cells) ? inputRows[rowIdx].cells : [];
      const normalizedCells = cleanHeaders.map((_, colIdx) =>
        String(rawCells[colIdx] ?? '').trim(),
      );

      // Skip completely empty rows
      if (!normalizedCells.some((val) => val.length > 0)) {
        skippedCount += 1;
        continue;
      }

      const customerName =
        pickCell(normalizedCells, [
          'customersname',
          'customername',
          'patientname',
          'clientname',
          'fullname',
          'name',
          'customer',
          'patient',
        ]) || `Sheet Entry #${rowIdx + 1}`;

      const rawPhone = pickCell(normalizedCells, [
        'mobile',
        'mobilenumber',
        'phonenumber',
        'phone',
        'contact',
        'contactnumber',
        'whatsapp',
      ]);
      const phoneDigits = rawPhone.replace(/\D/g, '').slice(-10);
      const displayPhone = phoneDigits.length >= 7 ? phoneDigits : rawPhone.slice(0, 20) || 'N/A';

      const altPhone = pickCell(normalizedCells, [
        'almobile',
        'altmobile',
        'alternatemobile',
        'alternatephone',
        'altphone',
      ]);
      const address = pickCell(normalizedCells, ['address', 'shippingaddress', 'fulladdress']);
      const city = pickCell(normalizedCells, ['city', 'district', 'town']);
      const state = pickCell(normalizedCells, ['state', 'province']) || 'Gujarat';
      const pincode = pickCell(normalizedCells, ['pincode', 'pin', 'zipcode', 'postalcode'])
        .replace(/\D/g, '')
        .slice(0, 10);
      const diseaseOrProduct =
        pickCell(normalizedCells, [
          'disease',
          'product1',
          'product',
          'medicine',
          'formulation',
          'ailment',
          'concern',
        ]) || 'Ayurvedic Product';

      const amountRaw = pickCell(normalizedCells, [
        'amount',
        'totalamount',
        'grandtotal',
        'total',
        'price',
        'codamount',
        'billamount',
      ]);
      const parsedAmount = Number(amountRaw.replace(/[^0-9.]/g, '')) || 0;

      const payModeStr = pickCell(normalizedCells, ['paymentmode', 'payment', 'mode']).toUpperCase();
      let paymentMode: PaymentMode = PaymentMode.CASH_ON_DELIVERY;
      if (payModeStr.includes('UPI')) paymentMode = PaymentMode.UPI;
      else if (payModeStr.includes('PREPAID') || payModeStr.includes('ONLINE')) {
        paymentMode = PaymentMode.PREPAID;
      } else if (payModeStr.includes('CARD')) paymentMode = PaymentMode.CARD;

      const leadCode = `MEL-SHT-${String(existingLeadCount + importedCount + 1).padStart(5, '0')}-${uniqueSuffix}`;
      maxOrdNum += 1;
      const orderNumber = `${orderPrefix}${String(maxOrdNum).padStart(5, '0')}`;

      await this.prisma.$transaction(async (tx) => {
        // 1. Create Lead preserving exact Excel sheet columns & row values in rawPayload.pendingSheet
        const lead = await tx.lead.create({
          data: {
            leadCode,
            customerName: customerName.slice(0, 150),
            phoneNumber: displayPhone.slice(0, 20),
            alternatePhone: altPhone ? altPhone.slice(0, 20) : undefined,
            address: address ? address.slice(0, 500) : undefined,
            city: city ? city.slice(0, 100) : undefined,
            state: state.slice(0, 100),
            productInterest: diseaseOrProduct.slice(0, 255),
            notes: `Imported from Pending Excel Sheet: ${fileName} (Row ${rowIdx + 1})`,
            status: LeadStatus.APPROVAL_REQUESTED,
            createdById: user.id,
            assignedToId: user.id,
            rawPayload: {
              pendingSheet: {
                batchId,
                fileName,
                uploadedAt,
                uploadedBy: user.employeeCode,
                rowIndex: rowIdx,
                headers: cleanHeaders,
                cells: normalizedCells,
              },
            },
          },
        });

        // 2. Link/Create Customer & DRAFT Order so 1-click Approve unlocks Billing Queue smoothly
        if (availableProducts.length > 0 && tx.customer && tx.order) {
          const customerPhoneKey =
            phoneDigits.length >= 7
              ? phoneDigits
              : `SHT${uniqueSuffix}${String(rowIdx + 1).padStart(4, '0')}`;

          let customer = await tx.customer.findFirst({
            where: {
              OR: [
                { phoneNumber: customerPhoneKey },
                ...(phoneDigits.length === 10
                  ? [{ phoneNumber: `+91${phoneDigits}` }]
                  : []),
              ],
            },
          });

          if (!customer) {
            const customerCode = `MEL-CUST-${String(existingCustomerCount + importedCount + 1).padStart(4, '0')}-${uniqueSuffix}`;
            customer = await tx.customer.create({
              data: {
                customerCode,
                fullName: customerName.slice(0, 150),
                phoneNumber: customerPhoneKey.slice(0, 20),
                alternatePhone: altPhone ? altPhone.slice(0, 20) : undefined,
                address: address ? address.slice(0, 500) : undefined,
                city: city ? city.slice(0, 100) : 'Gujarat',
                state: state.slice(0, 100),
                pincode: pincode || undefined,
                convertedFromId: lead.id,
              },
            });
          }

          const lowerDisease = diseaseOrProduct.toLowerCase();
          const matchedProd =
            availableProducts.find(
              (p: any) =>
                p.name?.toLowerCase().includes(lowerDisease) ||
                lowerDisease.includes(p.name?.toLowerCase() || '___') ||
                (p.sku && p.sku.toLowerCase() === lowerDisease),
            ) || availableProducts[0];

          const unitPrice =
            parsedAmount > 0 ? parsedAmount : Number(matchedProd?.sellingPrice || 0);
          const totalAmt = parsedAmount > 0 ? parsedAmount : unitPrice;
          const subtotal = Number((totalAmt / 1.12).toFixed(2));
          const taxAmount = Number((totalAmt - subtotal).toFixed(2));

          await tx.order.create({
            data: {
              orderNumber,
              customerId: customer.id,
              createdById: user.id,
              status: OrderStatus.DRAFT,
              subtotal,
              discountAmount: 0,
              taxAmount,
              totalAmount: Number(totalAmt.toFixed(2)),
              paymentMode,
              paymentStatus: PaymentStatus.PENDING,
              notes: `[LEAD:${lead.id}] [${leadCode}] [PENDING_SHEET:${fileName}]`,
              items: {
                create: [
                  {
                    productId: matchedProd.id,
                    quantity: 1,
                    unitPrice,
                    totalPrice: unitPrice,
                  },
                ],
              },
            },
          });
        }

        // 3. Create open ApprovalRequest so row appears immediately in Pending Sheet & Queue
        await tx.approvalRequest.create({
          data: {
            leadId: lead.id,
            officerNotes: `Imported from Pending Excel Sheet: ${fileName}`,
          },
        });
      });

      importedCount += 1;
    }

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'PENDING_SHEET_IMPORTED',
        entityType: 'ApprovalRequest',
        entityId: batchId,
        newState: {
          batchId,
          fileName,
          headersCount: cleanHeaders.length,
          headers: cleanHeaders,
          importedCount,
          skippedCount,
          uploadedBy: user.employeeCode,
        },
      },
    });

    this.logger.log(
      `Pending Sheet imported (${fileName}): ${importedCount} rows, ${cleanHeaders.length} columns by ${user.employeeCode}`,
    );

    return {
      success: true,
      batchId,
      fileName,
      headers: cleanHeaders,
      importedCount,
      skippedCount,
    };
  }
}
