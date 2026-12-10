import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { DecideApprovalDto, SendBackTarget } from './dto/decide-approval.dto';
import { ApprovalQueueQueryDto, ApprovalQueueFilter } from './dto/approval-queue-query.dto';
import { SubmitApprovalDto } from './dto/submit-approval.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  ApprovalDecision,
  LeadSourceType,
  LeadStatus,
  RoleType,
  PendingDecision,
  NotificationType,
  OrderStatus,
  FollowUpStatus,
  PaymentMode,
  PaymentStatus,
  GstCalculationMode,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { ClientCancelFollowupDto } from './dto/client-cancel-followup.dto';
import { ImportPendingSheetDto } from './dto/import-pending-sheet.dto';
import { ReapproveFollowupDto } from './dto/reapprove-followup.dto';
import { MarkApprovalPendingDto } from './dto/mark-approval-pending.dto';
import {
  evaluatePendingSheetRowState,
  parsePendingSheetStatus,
} from './pending-sheet-row-state.util';
import {
  calculateMultiItemGstBreakdown,
  GstModeType,
} from '../operations/utils/gst-calculator.util';
import { getIstDayBounds } from '../../common/utils/ist-date.util';
import { canInspectClinicalLead } from '../../common/utils/rbac.util';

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

    if (!canInspectClinicalLead(user) && lead.assignedToId !== user.id) {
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
   * Self-healing reconciliation for active Pending Sheet queues:
   * 1. Any active DRAFT Order (not cancelled, no cancelled shipment) without an open ApprovalRequest
   *    (e.g., orders created without leadId, imported via Excel, or re-submitted via Fix & Re-submit)
   *    is linked to its Lead (or gets a clean Lead record) and receives an open ApprovalRequest (decision: null)
   *    preserving its original order creation date and any [APPROVAL PENDING: ...] remarks.
   * 2. Any Lead in APPROVAL_REQUESTED / PENDING_REVIEW / UNDER_REVIEW that has no open ApprovalRequest
   *    and no non-DRAFT terminal order receives an open ApprovalRequest so nothing is ever stranded invisible.
   */
  private async reconcileOrphanedPendingItems(): Promise<void> {
    if (
      typeof this.prisma.order?.findMany !== 'function' ||
      typeof this.prisma.lead?.findMany !== 'function' ||
      typeof this.prisma.approvalRequest?.findFirst !== 'function' ||
      typeof this.prisma.approvalRequest?.create !== 'function'
    ) {
      return;
    }

    try {
      const [openApprovals, draftOrders] = await Promise.all([
        this.prisma.approvalRequest.findMany({
          where: { decision: null },
          select: { leadId: true },
        }),
        this.prisma.order.findMany({
          where: {
            status: OrderStatus.DRAFT,
            OR: [{ shipment: null }, { shipment: { status: { not: 'CANCELLED' } } }],
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
          include: {
            customer: {
              select: {
                id: true,
                fullName: true,
                phoneNumber: true,
                alternatePhone: true,
                address: true,
                city: true,
                state: true,
                convertedFromId: true,
              },
            },
            items: {
              include: {
                product: { select: { name: true } },
              },
            },
          },
        }),
      ]);

      const openLeadIds = new Set<string>(
        (openApprovals || []).map((r: any) => r.leadId).filter(Boolean),
      );

      // Step A: Reconcile orphaned DRAFT Orders into open ApprovalRequests
      for (const draftOrder of draftOrders || []) {
        let targetLeadId: string | null = null;

        // 1. Explicit [LEAD:<uuid>] tag in order notes
        const leadTagMatch = String(draftOrder.notes || '').match(
          /\[LEAD:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/i,
        );
        if (leadTagMatch?.[1]) {
          targetLeadId = leadTagMatch[1];
        }

        // 2. Customer convertedFromId
        if (!targetLeadId && draftOrder.customer?.convertedFromId) {
          targetLeadId = draftOrder.customer.convertedFromId;
        }

        // 3. Match latest Lead by customer phone number
        if (!targetLeadId && draftOrder.customer?.phoneNumber && typeof this.prisma.lead?.findFirst === 'function') {
          const rawPhone = String(draftOrder.customer.phoneNumber).trim();
          const digits = rawPhone.replace(/\D/g, '').slice(-10);
          const matchedLead = await this.prisma.lead.findFirst({
            where: {
              OR: [
                { phoneNumber: rawPhone },
                ...(digits.length === 10
                  ? [{ phoneNumber: digits }, { phoneNumber: `+91${digits}` }]
                  : []),
              ],
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true },
          });
          if (matchedLead?.id) {
            targetLeadId = matchedLead.id;
          }
        }

        // Verify targetLeadId actually exists; otherwise create a clean Lead record for this DRAFT order
        if (targetLeadId && typeof this.prisma.lead?.findUnique === 'function') {
          const exists = await this.prisma.lead.findUnique({
            where: { id: targetLeadId },
            select: { id: true, status: true },
          });
          if (!exists) {
            targetLeadId = null;
          } else if (openLeadIds.has(exists.id)) {
            continue;
          }
        } else if (targetLeadId && openLeadIds.has(targetLeadId)) {
          continue;
        }

        if (!targetLeadId && typeof this.prisma.lead?.create === 'function') {
          const rand = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 100)
            .toString()
            .padStart(2, '0')}`;
          const safeOrderSuffix = String(draftOrder.orderNumber || rand)
            .replace(/[^A-Za-z0-9-]/g, '')
            .slice(-12);
          const productSummary = Array.isArray(draftOrder.items) && draftOrder.items.length > 0
            ? draftOrder.items.map((it: any) => it.product?.name || 'Formulation').join(', ').slice(0, 250)
            : 'Ayurvedic Formulation Order';

          const createdLead = await this.prisma.lead.create({
            data: {
              leadCode: `MEL-LEAD-ORD-${safeOrderSuffix}-${rand}`.slice(0, 50),
              customerName: draftOrder.customer?.fullName || 'Patient',
              phoneNumber: draftOrder.customer?.phoneNumber || '0000000000',
              alternatePhone: draftOrder.customer?.alternatePhone || null,
              address: draftOrder.customer?.address || null,
              city: draftOrder.customer?.city || null,
              state: draftOrder.customer?.state || null,
              productInterest: productSummary,
              status: LeadStatus.APPROVAL_REQUESTED,
              assignedToId: draftOrder.createdById || null,
              createdById: draftOrder.createdById || null,
              createdAt: draftOrder.createdAt || new Date(),
            },
          });
          targetLeadId = createdLead.id;

          if (draftOrder.customerId && !draftOrder.customer?.convertedFromId && typeof this.prisma.customer?.update === 'function') {
            try {
              await this.prisma.customer.update({
                where: { id: draftOrder.customerId },
                data: { convertedFromId: targetLeadId },
              });
            } catch {
              // Non-blocking customer back-link
            }
          }
        }

        if (!targetLeadId || openLeadIds.has(targetLeadId)) {
          continue;
        }

        // Guard against race condition duplicates
        const existingOpen = await this.prisma.approvalRequest.findFirst({
          where: { leadId: targetLeadId, decision: null },
          select: { id: true },
        });
        if (existingOpen) {
          openLeadIds.add(targetLeadId);
          continue;
        }

        // Keep lead status aligned with Pending Sheet
        if (typeof this.prisma.lead?.update === 'function') {
          try {
            await this.prisma.lead.update({
              where: { id: targetLeadId },
              data: { status: LeadStatus.APPROVAL_REQUESTED },
            });
          } catch {
            // Non-blocking status sync
          }
        }

        // Preserve any [APPROVAL PENDING: ...] banner from order.notes + formulations summary
        const pendingBannerLine = String(draftOrder.notes || '')
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l.startsWith('[APPROVAL PENDING:'));
        const formulationSummary =
          Array.isArray(draftOrder.items) && draftOrder.items.length > 0
            ? draftOrder.items
                .map((it: any) => `${it.product?.name || 'Formulation'} (×${it.quantity || 1})`)
                .join(', ')
            : 'Ayurvedic Formulation';
        const baseSummary = `Formulations: ${formulationSummary} | Order ${draftOrder.orderNumber} (₹${draftOrder.totalAmount})`;
        const officerNotes = pendingBannerLine
          ? `${pendingBannerLine} | ${baseSummary}`
          : baseSummary;

        await this.prisma.approvalRequest.create({
          data: {
            leadId: targetLeadId,
            officerNotes,
            createdAt: draftOrder.createdAt || new Date(),
          },
        });
        openLeadIds.add(targetLeadId);
        this.logger.log(
          `Reconciled orphaned DRAFT order ${draftOrder.orderNumber} into Pending Sheet (leadId=${targetLeadId}).`,
        );
      }

      // Step B: Reconcile orphaned APPROVAL_REQUESTED / PENDING_REVIEW / UNDER_REVIEW leads
      const orphanedLeads = await this.prisma.lead.findMany({
        where: {
          status: {
            in: [LeadStatus.APPROVAL_REQUESTED, LeadStatus.PENDING_REVIEW, LeadStatus.UNDER_REVIEW],
          },
          approvalRequests: { none: { decision: null } },
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          leadCode: true,
          status: true,
          phoneNumber: true,
          productInterest: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      for (const lead of orphanedLeads || []) {
        if (openLeadIds.has(lead.id)) continue;

        // Skip leads that already have a confirmed/billed/shipped/delivered order
        const terminalOrder =
          typeof this.prisma.order?.findFirst === 'function'
            ? await this.prisma.order.findFirst({
                where: {
                  status: {
                    in: [
                      OrderStatus.CONFIRMED,
                      OrderStatus.PROCESSING,
                      OrderStatus.SHIPPED,
                      OrderStatus.DELIVERED,
                    ],
                  },
                  OR: [
                    { customer: { convertedFromId: lead.id } },
                    { notes: { contains: `[LEAD:${lead.id}]` } },
                  ],
                },
                select: { id: true },
              })
            : null;
        if (terminalOrder) continue;

        const existingOpen = await this.prisma.approvalRequest.findFirst({
          where: { leadId: lead.id, decision: null },
          select: { id: true },
        });
        if (existingOpen) {
          openLeadIds.add(lead.id);
          continue;
        }

        if (lead.status !== LeadStatus.APPROVAL_REQUESTED && typeof this.prisma.lead?.update === 'function') {
          try {
            await this.prisma.lead.update({
              where: { id: lead.id },
              data: { status: LeadStatus.APPROVAL_REQUESTED },
            });
          } catch {
            // Non-blocking status sync
          }
        }

        await this.prisma.approvalRequest.create({
          data: {
            leadId: lead.id,
            officerNotes: lead.productInterest
              ? `Product Inquiry: ${lead.productInterest}`
              : 'Awaiting Confirmation Team verification',
            createdAt: lead.updatedAt || lead.createdAt || new Date(),
          },
        });
        openLeadIds.add(lead.id);
        this.logger.log(
          `Reconciled orphaned ${lead.status} lead ${lead.leadCode} into Pending Sheet.`,
        );
      }
    } catch (reconcileErr) {
      this.logger.warn(`Pending Sheet orphan reconciliation skipped: ${reconcileErr}`);
    }
  }

  /**
   * Retrieves the centralized Approval Queue for medical advisors & commercial heads.
   */
  async getQueue(query: ApprovalQueueQueryDto, user?: AuthenticatedUser) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(300, Number(query.limit) || 20));
    const skip = (page - 1) * limit;
    const isSalesperson = user?.role === RoleType.SALESPERSON;

    const where: any = {};
    const filter = query.filter || ApprovalQueueFilter.ALL_ACTIVE;

    // Self-heal any orphaned DRAFT orders or APPROVAL_REQUESTED/PENDING_REVIEW leads before reading active Pending Sheet
    if (
      filter === ApprovalQueueFilter.ALL_ACTIVE ||
      filter === ApprovalQueueFilter.PENDING ||
      filter === ApprovalQueueFilter.CLAIMED
    ) {
      await this.reconcileOrphanedPendingItems();
    }

    if (filter === ApprovalQueueFilter.ALL_ACTIVE) {
      where.decision = null;
    } else if (filter === ApprovalQueueFilter.PENDING) {
      where.decision = null;
      where.officerId = null;
    } else if (filter === ApprovalQueueFilter.CLAIMED) {
      where.decision = null;
      where.officerId = { not: null };
    } else if (filter === ApprovalQueueFilter.APPROVED) {
      where.decision = ApprovalDecision.APPROVE;
    } else if (filter === ApprovalQueueFilter.DECIDED) {
      where.decision = { not: null };
    }

    const leadFilter: any = {};
    if (isSalesperson && user?.id) {
      leadFilter.assignedToId = user.id;
    }
    if (query.search) {
      const s = query.search.trim();
      leadFilter.OR = [
        { customerName: { contains: s, mode: 'insensitive' } },
        { phoneNumber: { contains: s } },
        { leadCode: { contains: s, mode: 'insensitive' } },
      ];
    }
    if (Object.keys(leadFilter).length > 0) {
      where.lead = leadFilter;
    }

    const [total, requests] = await Promise.all([
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy:
          filter === ApprovalQueueFilter.APPROVED || filter === ApprovalQueueFilter.DECIDED
            ? [{ decidedAt: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }]
            : [{ createdAt: 'desc' }, { updatedAt: 'desc' }], // Newest strictly on top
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
              sourceType: true,
              customSourceName: true,
              source: {
                select: { id: true, name: true },
              },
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
                  gstRate: true,
                },
              },
            },
          },
          createdBy: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              role: true,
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
          shipment: {
            select: {
              status: true,
              trackingAwb: true,
            },
          },
          invoice: {
            select: {
              id: true,
              invoiceNumber: true,
              grandTotal: true,
            },
          },
        },
      });

      // Prioritize orders cleanly:
      // - For APPROVED (Confirm Sheet): CONFIRMED/PROCESSING/SHIPPED/DELIVERED orders first
      // - For Active Pending Sheet: DRAFT orders awaiting approval first
      const prioritizedOrders = [...orders].sort((a, b) => {
        if (filter === ApprovalQueueFilter.APPROVED) {
          const rank = (st: OrderStatus) =>
            st === OrderStatus.CONFIRMED ||
            st === OrderStatus.PROCESSING ||
            st === OrderStatus.SHIPPED ||
            st === OrderStatus.DELIVERED
              ? 0
              : st === OrderStatus.DRAFT
                ? 1
                : 2;
          const diff = rank(a.status) - rank(b.status);
          if (diff !== 0) return diff;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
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
        // 3. Customer phone match (never attach an older historical non-DRAFT order onto a brand-new Pending Sheet request)
        for (const r of deduplicated) {
          if (r.leadId && !ordersByLeadId.has(r.leadId) && r.lead?.phoneNumber) {
            const cleanLeadPhone = r.lead.phoneNumber.replace(/\D/g, '').slice(-10);
            const cleanCustPhone = order.customer?.phoneNumber?.replace(/\D/g, '').slice(-10);
            if (cleanLeadPhone && cleanCustPhone && cleanLeadPhone === cleanCustPhone) {
              const isStaleHistoricalOrder =
                filter !== ApprovalQueueFilter.APPROVED &&
                order.status !== OrderStatus.DRAFT &&
                order.createdAt &&
                r.createdAt &&
                new Date(order.createdAt).getTime() < new Date(r.createdAt).getTime() - 5 * 60 * 1000;
              if (!isStaleHistoricalOrder) {
                ordersByLeadId.set(r.leadId, order);
              }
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
      const linkedOrder = r.leadId ? ordersByLeadId.get(r.leadId) || null : null;
      const rowState = evaluatePendingSheetRowState(
        { ...r, pendingSheet },
        linkedOrder,
      );
      const sanitizedLead =
        isSalesperson && r.lead
          ? (() => {
              const {
                sourceType: _st,
                customSourceName: _csn,
                source: _src,
                rawPayload: _rp,
                ...leadRest
              } = r.lead as any;
              return leadRest;
            })()
          : r.lead;
      return {
        ...r,
        lead: sanitizedLead,
        pendingSheet: isSalesperson ? null : pendingSheet,
        order: linkedOrder,
        isPendingApproval: rowState.isPendingApproval,
        rowCategory: rowState.rowCategory,
        detectedStatusLabel: rowState.detectedStatusLabel,
      };
    });

    // Determine the active Excel sheet column headers from:
    // 1. The persistent PendingSheetTemplate record (survives even after all imported rows are approved/cleared!)
    // 2. Any newer pendingSheet row in the active queue
    let activeSheetHeaders: string[] = [];
    let activeSheetFileName: string | null = null;
    let latestUploadedMs = -1;
    let hasSavedTemplate = false;

    if (this.prisma.auditLog?.findFirst) {
      try {
        const savedTemplate = await this.prisma.auditLog.findFirst({
          where: {
            entityType: 'PendingSheetTemplate',
            action: 'PENDING_SHEET_TEMPLATE_SAVED',
          },
          orderBy: { createdAt: 'desc' },
          select: { newState: true, createdAt: true },
        });
        const tplState = (savedTemplate?.newState || {}) as Record<string, any>;
        if (Array.isArray(tplState.headers) && tplState.headers.length > 0) {
          hasSavedTemplate = true;
          activeSheetHeaders = tplState.headers;
          activeSheetFileName = tplState.fileName || null;
          latestUploadedMs = tplState.uploadedAt
            ? new Date(tplState.uploadedAt).getTime()
            : savedTemplate?.createdAt
            ? savedTemplate.createdAt.getTime()
            : 0;
        }
      } catch {
        // Non-blocking fallback to row metadata
      }
    }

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

    // Backfill permanent template once for sheets imported before persistent templates existed
    if (
      !hasSavedTemplate &&
      activeSheetHeaders.length > 0 &&
      typeof this.prisma.auditLog?.findFirst === 'function' &&
      typeof this.prisma.auditLog?.create === 'function'
    ) {
      try {
        await this.prisma.auditLog.create({
          data: {
            userId: null,
            action: 'PENDING_SHEET_TEMPLATE_SAVED',
            entityType: 'PendingSheetTemplate',
            entityId: 'ACTIVE',
            newState: {
              fileName: activeSheetFileName || 'Pending_Sheet.xlsx',
              uploadedAt:
                latestUploadedMs > 0
                  ? new Date(latestUploadedMs).toISOString()
                  : new Date().toISOString(),
              headers: activeSheetHeaders,
            },
          },
        });
      } catch {
        // Non-blocking backfill
      }
    }

    const pendingApprovalCount = enriched.filter((item) => item.isPendingApproval).length;
    const previousDataCount = enriched.length - pendingApprovalCount;
    const markedPendingCount = enriched.filter(
      (item) =>
        item.isPendingApproval &&
        (String(item.officerNotes || '').includes('[APPROVAL PENDING:') ||
          String(item.order?.notes || '').includes('[APPROVAL PENDING:')),
    ).length;
    const newArrivalsCount = Math.max(0, pendingApprovalCount - markedPendingCount);

    const effectiveTotal = Math.max(total, enriched.length);

    return {
      data: enriched,
      meta: {
        page,
        limit,
        total: effectiveTotal,
        totalPages: Math.ceil(effectiveTotal / limit),
        pendingApprovalCount,
        previousDataCount,
        markedPendingCount,
        newArrivalsCount,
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

    if (dto.decision === ApprovalDecision.CANCELLED_FOLLOWUP) {
      throw new BadRequestException(
        'Use POST /approvals/:id/client-cancel-followup to record client cancellation and schedule follow-up.',
      );
    }

    // Load latest linked order so historical Delivered/Shipped/Cancelled orders cannot be re-approved
    const rawLeadPhoneCheck = request.lead?.phoneNumber || '';
    const leadDigitsCheck = rawLeadPhoneCheck.replace(/\D/g, '').slice(-10);
    const linkedOrdersForCheck = this.prisma.order?.findMany
      ? await this.prisma.order.findMany({
          where: {
            OR: [
              { customer: { convertedFromId: request.leadId } },
              ...(rawLeadPhoneCheck ? [{ customer: { phoneNumber: rawLeadPhoneCheck } }] : []),
              ...(leadDigitsCheck.length === 10
                ? [
                    { customer: { phoneNumber: leadDigitsCheck } },
                    { customer: { phoneNumber: `+91${leadDigitsCheck}` } },
                  ]
                : []),
              { notes: { contains: request.leadId } },
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
          include: { shipment: { select: { status: true } } },
        })
      : [];
    const primaryLinkedOrder =
      linkedOrdersForCheck.find((o: any) => o.status === OrderStatus.DRAFT) ||
      linkedOrdersForCheck[0] ||
      null;

    const rowState = evaluatePendingSheetRowState(request, primaryLinkedOrder);
    if (!rowState.isPendingApproval && dto.decision === ApprovalDecision.APPROVE) {
      throw new BadRequestException(
        `Cannot approve previous/historical or incomplete record (${rowState.detectedStatusLabel}). Only Pending Approval rows can be approved.`,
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
            ...(leadDigits.length === 10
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

            // Preserve Approval Officer's edited Customer.fullName (NEVER revert it back to stale Lead.customerName!).
            // Only fill blank Customer.fullName from Lead, or sync edited Customer.fullName back to Lead.
            if (draftOrder.customer) {
              const custName = draftOrder.customer.fullName?.trim() || '';
              const leadName = request.lead.customerName?.trim() || '';
              if (!custName && leadName) {
                await tx.customer.update({
                  where: { id: draftOrder.customerId },
                  data: {
                    fullName: leadName,
                    convertedFromId: draftOrder.customer.convertedFromId || request.leadId,
                  },
                });
              } else if (custName && custName !== leadName) {
                await tx.lead.update({
                  where: { id: request.leadId },
                  data: { customerName: custName.slice(0, 150) },
                });
              }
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
      } else if (
        !isRefillDeal &&
        (dto.decision === ApprovalDecision.REJECT || dto.decision === ApprovalDecision.SEND_BACK) &&
        request.lead.assignedToId &&
        tx.followUp?.create
      ) {
        // Route Approval Sign-Off rejections & send-backs into Sales Follow-up Agenda -> Verification Cancelled Deals
        // so the salesperson can click Reschedule, edit the pre-filled order, and re-submit with a particular reason
        const reasonTag = dto.decisionReason?.trim() || (dto.decision === ApprovalDecision.SEND_BACK ? 'SENT_BACK_FOR_CORRECTION' : 'APPROVAL_REJECTED');
        const recoveryNote = `[Approval Officer Cancellation Feedback: ${reasonTag}] ${dto.officerNotes.trim()}`.slice(0, 500);
        const recoveryFollowUp = await tx.followUp.create({
          data: {
            leadId: request.leadId,
            assignedToId: request.lead.assignedToId,
            scheduledTime: new Date(Date.now() + 30 * 60 * 1000),
            status: FollowUpStatus.SCHEDULED,
            reminderNotes: recoveryNote,
          },
        });
        await tx.approvalRequest.update({
          where: { id },
          data: {
            cancellationReason: reasonTag.slice(0, 100),
            cancellationNotes: dto.officerNotes.trim(),
            followUpId: recoveryFollowUp.id,
          },
        });
      }

      // 4. Auto-complete any open Approval Officer pending callback reminders for this lead
      if (tx.followUp?.updateMany) {
        await tx.followUp.updateMany({
          where: {
            leadId: request.leadId,
            status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
            reminderNotes: { contains: '[APPROVAL PENDING CALLBACK' },
          },
          data: {
            status: FollowUpStatus.COMPLETED,
            completedAt: new Date(),
          },
        });
      }

      // 5. Log lead status transition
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
            link: isRefillDeal ? '/sales/customer-care' : '/sales/follow-ups?tab=VERIFICATION_CANCELLED',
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
            link: isRefillDeal ? '/sales/customer-care' : '/sales/follow-ups?tab=VERIFICATION_CANCELLED',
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
  async getApprovalDossier(id: string, user?: AuthenticatedUser) {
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

    if (user?.role === RoleType.SALESPERSON && request.lead?.assignedToId !== user.id) {
      throw new ForbiddenException(
        'Access denied: You can only view approval dossiers for your own assigned leads',
      );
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
            ...(phoneDigits.length === 10
              ? [
                  { customer: { phoneNumber: phoneDigits } },
                  { customer: { phoneNumber: `+91${phoneDigits}` } },
                ]
              : []),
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

    const sanitizedLead =
      user?.role === RoleType.SALESPERSON && request.lead
        ? (() => {
            const {
              sourceType: _st,
              customSourceName: _csn,
              sourceId: _sid,
              campaignName: _cn,
              adSetName: _asn,
              adName: _an,
              costPerLead: _cpl,
              rawPayload: _rp,
              ...leadRest
            } = request.lead as any;
            return leadRest;
          })()
        : request.lead;

    return {
      ...request,
      lead: sanitizedLead,
      order: linkedOrder,
    };
  }

  /**
   * Retrieves approval history for a specific lead
   */
  async getApprovalsForLead(leadId: string, user?: AuthenticatedUser) {
    if (user?.role === RoleType.SALESPERSON) {
      const lead = await this.prisma.lead.findUnique({
        where: { id: leadId },
        select: { assignedToId: true },
      });
      if (!lead) {
        throw new NotFoundException(`Lead with ID ${leadId} not found`);
      }
      if (lead.assignedToId !== user.id) {
        throw new ForbiddenException(
          'Access denied: You can only view approval history for your own assigned leads',
        );
      }
    }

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
    const { start: startOfToday } = getIstDayBounds();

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

    const rawPhone = request.lead.phoneNumber || '';
    const digits = rawPhone.replace(/\D/g, '').slice(-10);

    const linkedOrders = await this.prisma.order.findMany({
      where: {
        OR: [
          { customer: { convertedFromId: request.leadId } },
          { notes: { contains: request.leadId } },
          { notes: { contains: request.lead.leadCode } },
          ...(rawPhone ? [{ customer: { phoneNumber: rawPhone } }] : []),
          ...(digits.length === 10
            ? [
                { customer: { phoneNumber: digits } },
                { customer: { phoneNumber: `+91${digits}` } },
                { customer: { phoneNumber: { contains: digits } } },
              ]
            : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: {
        createdBy: true,
        shipment: { select: { status: true } },
      },
    });
    const linkedDraftOrders = linkedOrders.filter((o) => o.status === OrderStatus.DRAFT);
    const linkedDraftOrder = linkedDraftOrders[0] || null;
    const primaryOrderForState = linkedDraftOrder || linkedOrders[0] || null;

    const rowState = evaluatePendingSheetRowState(request, primaryOrderForState);
    if (!rowState.isPendingApproval) {
      throw new BadRequestException(
        `Cannot cancel a previous/historical or incomplete record (${rowState.detectedStatusLabel}). Only Pending Approval rows can be cancelled.`,
      );
    }

    const scheduledDate = new Date(dto.scheduledTime);
    if (isNaN(scheduledDate.getTime())) {
      throw new BadRequestException('Invalid scheduled callback timestamp format');
    }

    // Determine target salesperson: lead's assignedToId or linked order's createdById or user.id
    let targetSalespersonId = request.lead.assignedToId;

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
      // 0. Auto-complete any open Approval Officer pending callback reminders for this lead
      if (tx.followUp?.updateMany) {
        await tx.followUp.updateMany({
          where: {
            leadId: request.leadId,
            status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
            reminderNotes: { contains: '[APPROVAL PENDING CALLBACK' },
          },
          data: {
            status: FollowUpStatus.COMPLETED,
            completedAt: new Date(),
          },
        });
      }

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

      // 4. Cancel ALL linked draft orders with cancellation notes
      for (const draftOrd of linkedDraftOrders) {
        await tx.order.update({
          where: { id: draftOrd.id },
          data: {
            status: OrderStatus.CANCELLED,
            notes: `${draftOrd.notes || ''}\n[CANCELLED IN VERIFICATION: ${dto.cancellationReason}] ${dto.clientFeedback}`.trim(),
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
   * Mark an approval request as PENDING with a scheduled live callback reminder for the Approval Officer.
   * - Keeps the Lead & DRAFT Order right inside Panel 03 Pending Sheet (decision stays null) so it can be approved later.
   * - Schedules a live timed callback reminder (`[APPROVAL PENDING CALLBACK: ...]`) owned by the Approval Officer.
   * - Tags the DRAFT Order notes & notifies the particular booking Salesperson in real time.
   */
  async markPendingFollowup(
    id: string,
    dto: MarkApprovalPendingDto,
    user: AuthenticatedUser,
  ) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new NotFoundException(`Invalid approval request ID format: ${id}`);
    }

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

    if (!request || !request.lead) {
      throw new NotFoundException(`Approval request with ID ${id} not found`);
    }

    const scheduledDate = new Date(dto.scheduledTime);
    if (isNaN(scheduledDate.getTime())) {
      throw new BadRequestException('Invalid scheduled callback timestamp format');
    }

    const cleanReason = dto.pendingReason.trim().toUpperCase().slice(0, 80);
    const cleanNotes = dto.pendingNotes.trim().slice(0, 350);
    const formattedIstTime = scheduledDate.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    const rawPhone = request.lead.phoneNumber || '';
    const digits = rawPhone.replace(/\D/g, '').slice(-10);

    const linkedOrders = this.prisma.order?.findMany
      ? await this.prisma.order.findMany({
          where: {
            status: OrderStatus.DRAFT,
            OR: [
              { customer: { convertedFromId: request.leadId } },
              { notes: { contains: request.leadId } },
              { notes: { contains: request.lead.leadCode } },
              ...(rawPhone ? [{ customer: { phoneNumber: rawPhone } }] : []),
              ...(digits.length === 10
                ? [
                    { customer: { phoneNumber: digits } },
                    { customer: { phoneNumber: `+91${digits}` } },
                  ]
                : []),
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 3,
        })
      : [];
    const linkedDraftOrder = linkedOrders[0] || null;

    const bookingSalespersonId =
      request.lead.assignedToId || linkedDraftOrder?.createdById || null;

    const pendingBanner = `[APPROVAL PENDING: ${cleanReason} | Callback: ${scheduledDate.toISOString()} | By: ${user.employeeCode}] ${cleanNotes}`;
    const callbackReminderNotes = `[APPROVAL PENDING CALLBACK: ${cleanReason}] ${cleanNotes}`.slice(0, 500);

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Create or reschedule Approval Officer's live callback FollowUp (strictly owned by this Approval Officer)
      let pendingFollowUp: any = null;
      const existingPendingFu = tx.followUp?.findFirst
        ? await tx.followUp.findFirst({
            where: {
              leadId: request.leadId,
              assignedToId: user.id,
              status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
              reminderNotes: { contains: '[APPROVAL PENDING CALLBACK' },
            },
            orderBy: { createdAt: 'desc' },
          })
        : null;

      if (existingPendingFu && tx.followUp?.update) {
        pendingFollowUp = await tx.followUp.update({
          where: { id: existingPendingFu.id },
          data: {
            scheduledTime: scheduledDate,
            status: FollowUpStatus.SCHEDULED,
            reminderTriggeredAt: null,
            completedAt: null,
            reminderNotes: callbackReminderNotes,
          },
        });
      } else if (tx.followUp?.create) {
        pendingFollowUp = await tx.followUp.create({
          data: {
            leadId: request.leadId,
            assignedToId: user.id,
            scheduledTime: scheduledDate,
            status: FollowUpStatus.SCHEDULED,
            reminderNotes: callbackReminderNotes,
          },
        });
      }

      // 2. Keep ApprovalRequest OPEN in Pending Sheet (decision = null) with updated Pending Callback header
      const stripOldPendingPrefix = (raw?: string | null) => {
        if (!raw) return '';
        return raw
          .split('|')
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('[APPROVAL PENDING:'))
          .join(' | ');
      };
      const existingSummaryTail = stripOldPendingPrefix(request.officerNotes);
      const mergedOfficerNotes = existingSummaryTail
        ? `${pendingBanner} | ${existingSummaryTail}`
        : pendingBanner;

      let activeRequest: any;
      if (request.decision === null) {
        activeRequest = await tx.approvalRequest.update({
          where: { id: request.id },
          data: {
            officerId: user.id,
            officerNotes: mergedOfficerNotes,
            followUpId: pendingFollowUp?.id || request.followUpId || undefined,
          },
        });
      } else {
        // Re-opened from Confirm Sheet into Pending Sheet
        const existingOpen = tx.approvalRequest?.findFirst
          ? await tx.approvalRequest.findFirst({
              where: { leadId: request.leadId, decision: null },
            })
          : null;
        if (existingOpen) {
          activeRequest = await tx.approvalRequest.update({
            where: { id: existingOpen.id },
            data: {
              officerId: user.id,
              officerNotes: mergedOfficerNotes,
              followUpId: pendingFollowUp?.id || undefined,
            },
          });
        } else {
          activeRequest = await tx.approvalRequest.create({
            data: {
              leadId: request.leadId,
              officerId: user.id,
              officerNotes: mergedOfficerNotes,
              followUpId: pendingFollowUp?.id || undefined,
            },
          });
        }
      }

      // 3. Keep Lead in APPROVAL_REQUESTED so it stays visible & approvable in Pending Sheet
      if (request.lead.status !== LeadStatus.APPROVAL_REQUESTED) {
        await tx.lead.update({
          where: { id: request.leadId },
          data: { status: LeadStatus.APPROVAL_REQUESTED },
        });
      }

      // 4. Keep DRAFT Order active & tag its notes with [APPROVAL PENDING: ...] so the particular Salesperson sees it live
      if (linkedDraftOrder && tx.order?.update) {
        const cleanedOldLines = (linkedDraftOrder.notes || '')
          .split('\n')
          .filter((line) => !line.trim().startsWith('[APPROVAL PENDING:'))
          .join('\n')
          .trim();
        const updatedOrderNotes = cleanedOldLines
          ? `${cleanedOldLines}\n${pendingBanner}`
          : pendingBanner;
        await tx.order.update({
          where: { id: linkedDraftOrder.id },
          data: { notes: updatedOrderNotes },
        });
      }

      // 5. Record LeadStatusHistory & AuditLog
      await tx.leadStatusHistory.create({
        data: {
          leadId: request.leadId,
          fromStatus: request.lead.status,
          toStatus: LeadStatus.APPROVAL_REQUESTED,
          changedById: user.id,
          reason: `Approval marked PENDING (${cleanReason}) by ${user.employeeCode} — Callback set for ${formattedIstTime}: ${cleanNotes}`,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'APPROVAL_MARKED_PENDING',
          entityType: 'ApprovalRequest',
          entityId: activeRequest?.id || request.id,
          newState: {
            leadCode: request.lead.leadCode,
            orderNumber: linkedDraftOrder?.orderNumber || null,
            pendingReason: cleanReason,
            pendingNotes: cleanNotes,
            scheduledTime: scheduledDate.toISOString(),
            followUpId: pendingFollowUp?.id || null,
            bookingSalespersonId,
            markedBy: user.employeeCode,
          },
        },
      });

      return {
        success: true,
        approvalRequest: activeRequest,
        followUp: pendingFollowUp,
        scheduledTime: scheduledDate.toISOString(),
        bookingSalespersonId,
      };
    });

    // 6. Dispatch real-time notification to the particular booking Salesperson
    try {
      if (bookingSalespersonId && bookingSalespersonId !== user.id) {
        const readableReason = cleanReason.replace(/_/g, ' ');
        await this.notificationsService.createNotification({
          userId: bookingSalespersonId,
          title: `⏳ Approval Pending: ${request.lead.customerName || request.lead.leadCode}`,
          message: `Confirmation Team (${user.employeeCode}) marked ${
            linkedDraftOrder?.orderNumber ? `Order ${linkedDraftOrder.orderNumber}` : `Lead ${request.lead.leadCode}`
          } as PENDING (${readableReason}) — Callback scheduled for ${formattedIstTime}. Note: "${cleanNotes}"`,
          type: NotificationType.WARNING,
          link: '/sales/leads',
        });
      }
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch approval-pending notification to salesperson: ${notifErr}`);
    }

    return result;
  }

  /**
   * Retrieve all verification-cancelled / rejected follow-up deals for Confirm Sheet
   */
  async getCancellationsQueue(query: { page?: number; limit?: number; search?: string; reason?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(query.limit) || 100));
    const skip = (page - 1) * limit;

    const where: any = {
      OR: [
        { decision: ApprovalDecision.CANCELLED_FOLLOWUP },
        {
          decision: { in: [ApprovalDecision.REJECT, ApprovalDecision.SEND_BACK] },
          followUpId: { not: null },
        },
      ],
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

    const [total, requests, savedTemplate] = await Promise.all([
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: { decidedAt: 'desc' },
        include: {
          lead: {
            include: {
              source: {
                select: { id: true, name: true },
              },
              assignedTo: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true, role: true },
              },
            },
          },
          officer: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          followUp: {
            include: {
              assignedTo: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true, role: true },
              },
            },
          },
        },
      }),
      this.prisma.auditLog?.findFirst
        ? this.prisma.auditLog
            .findFirst({
              where: {
                entityType: 'PendingSheetTemplate',
                action: 'PENDING_SHEET_TEMPLATE_SAVED',
              },
              orderBy: { createdAt: 'desc' },
              select: { newState: true },
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    // Attach latest order (prioritizing open DRAFT if Sales already re-submitted) and check open approvals
    const leadIds = Array.from(new Set(requests.map((r) => r.leadId).filter(Boolean)));
    const phoneNumbers = Array.from(new Set(requests.map((r) => r.lead?.phoneNumber).filter(Boolean)));

    const [orders, openApprovals] = await Promise.all([
      leadIds.length > 0
        ? this.prisma.order.findMany({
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
              createdBy: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true, role: true },
              },
              shipment: {
                select: { status: true, trackingAwb: true },
              },
              items: {
                include: {
                  product: {
                    select: {
                      id: true,
                      sku: true,
                      name: true,
                      dosageForm: true,
                      mrpPrice: true,
                      sellingPrice: true,
                      targetDisease: true,
                      gstRate: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
      leadIds.length > 0 && this.prisma.approvalRequest?.findMany
        ? this.prisma.approvalRequest.findMany({
            where: { leadId: { in: leadIds }, decision: null },
            orderBy: { createdAt: 'desc' },
            select: { id: true, leadId: true, officerNotes: true, createdAt: true },
          })
        : Promise.resolve([]),
    ]);

    const openApprovalByLeadId = new Map<string, any>();
    for (const oa of openApprovals) {
      if (oa.leadId && !openApprovalByLeadId.has(oa.leadId)) {
        openApprovalByLeadId.set(oa.leadId, oa);
      }
    }

    // Prioritize active DRAFT / CONFIRMED orders ahead of older CANCELLED orders
    const prioritizedOrders = [...orders].sort((a, b) => {
      const rank = (st: OrderStatus) =>
        st === OrderStatus.DRAFT ? 0 : st === OrderStatus.CONFIRMED ? 1 : 2;
      const diff = rank(a.status) - rank(b.status);
      if (diff !== 0) return diff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    const ordersByLeadId = new Map<string, any>();
    for (const o of prioritizedOrders) {
      if (o.customer?.convertedFromId && !ordersByLeadId.has(o.customer.convertedFromId)) {
        ordersByLeadId.set(o.customer.convertedFromId, o);
      }
      for (const lid of leadIds) {
        if (o.notes?.includes(lid) && !ordersByLeadId.has(lid)) {
          ordersByLeadId.set(lid, o);
        }
      }
      for (const req of requests) {
        if (req.leadId && !ordersByLeadId.has(req.leadId) && req.lead?.phoneNumber) {
          const cleanLeadPhone = req.lead.phoneNumber.replace(/\D/g, '').slice(-10);
          const cleanCustPhone = o.customer?.phoneNumber?.replace(/\D/g, '').slice(-10);
          if (cleanLeadPhone && cleanCustPhone && cleanLeadPhone === cleanCustPhone) {
            ordersByLeadId.set(req.leadId, o);
          }
        }
      }
    }

    const enriched = requests.map((req) => {
      const openReq = req.leadId ? openApprovalByLeadId.get(req.leadId) || null : null;
      return {
        ...req,
        order: ordersByLeadId.get(req.leadId) || null,
        openApprovalRequest: openReq,
        hasPendingResubmission: Boolean(openReq),
      };
    });

    const tplState = (savedTemplate as any)?.newState;
    const activeSheetHeaders: string[] = Array.isArray(tplState?.headers) ? tplState.headers : [];
    const activeSheetFileName: string | null = tplState?.fileName || null;

    return {
      data: enriched,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        activeSheetHeaders,
        activeSheetFileName,
      },
    };
  }

  /**
   * Re-Approve an order directly from Confirm Sheet (Verification Follow-ups):
   * Atomically saves all edited client/address/pincode/product/price details to Customer + Lead + Order,
   * promotes open DRAFT or creates a fresh CONFIRMED order (preserving the booking Salesperson as createdById),
   * closes any open ApprovalRequest / logs an APPROVE sign-off, completes the FollowUp, and releases to Billing!
   */
  async reapproveFromFollowUp(id: string, dto: ReapproveFollowupDto, user: AuthenticatedUser) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new NotFoundException(`Invalid approval request ID format: ${id}`);
    }

    const request = await this.prisma.approvalRequest.findUnique({
      where: { id },
      include: {
        lead: {
          include: {
            assignedTo: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true, role: true },
            },
          },
        },
        followUp: true,
      },
    });

    if (!request || !request.lead) {
      throw new NotFoundException(`Approval record ${id} not found`);
    }

    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Please prescribe at least one formulation item before approving.');
    }

    const cleanName = dto.customerName.trim();
    const cleanPhone = dto.phoneNumber.replace(/\D/g, '').slice(-10) || dto.phoneNumber.trim();
    const cleanAlt = dto.alternatePhone?.trim() || null;
    const cleanAddr = dto.shippingAddress.trim();
    const cleanCity = dto.city.trim();
    const cleanState = dto.state?.trim() || 'Gujarat';
    const cleanPin = dto.pincode?.trim() || null;

    // Fetch active GST configuration
    const gstConfigRow = this.prisma.billingTaxConfig?.findFirst
      ? await this.prisma.billingTaxConfig.findFirst({ orderBy: { updatedAt: 'desc' } })
      : null;
    const gstCfg = gstConfigRow
      ? {
          gstMode: gstConfigRow.gstMode as GstModeType,
          defaultGstRate: Number(gstConfigRow.defaultGstRate),
          overrideProductGst: Boolean(gstConfigRow.overrideProductGst),
          roundOffEnabled: Boolean(gstConfigRow.roundOffEnabled),
          companyState: gstConfigRow.companyState || 'Gujarat',
        }
      : {
          gstMode: GstCalculationMode.INCLUSIVE as GstModeType,
          defaultGstRate: 12,
          overrideProductGst: false,
          roundOffEnabled: true,
          companyState: 'Gujarat',
        };

    const year = new Date().getFullYear();
    const orderPrefix = `MEL-ORD-${year}-`;

    const result = await this.prisma.$transaction(async (tx) => {
      // Guard against double-approving a lead that already has an active CONFIRMED/billed order
      const existingLeadOrders = await tx.order.findMany({
        where: {
          OR: [
            { notes: { contains: `[LEAD:${request.leadId}]` } },
            { customer: { convertedFromId: request.leadId } },
            ...(cleanPhone ? [{ customer: { phoneNumber: cleanPhone } }] : []),
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: {
          customer: true,
        },
      });

      const activeConfirmedOrder = existingLeadOrders.find(
        (o) =>
          (o.notes?.includes(`[LEAD:${request.leadId}]`) || o.customer?.convertedFromId === request.leadId) &&
          (o.status === OrderStatus.CONFIRMED ||
            o.status === OrderStatus.PROCESSING ||
            o.status === OrderStatus.SHIPPED ||
            o.status === OrderStatus.DELIVERED),
      );
      if (
        (request.lead.status === LeadStatus.APPROVED || request.lead.status === LeadStatus.CONVERTED) &&
        activeConfirmedOrder
      ) {
        throw new ConflictException(
          `Lead ${request.lead.leadCode} is already approved (${activeConfirmedOrder.orderNumber}) and sent to Billing.`,
        );
      }

      const existingDraftOrder = existingLeadOrders.find(
        (o) =>
          o.status === OrderStatus.DRAFT &&
          (o.notes?.includes(`[LEAD:${request.leadId}]`) || o.customer?.convertedFromId === request.leadId),
      );
      const previousOrder = existingDraftOrder || existingLeadOrders[0] || null;

      // 1. Resolve & update Customer with ALL edited client details
      let customer =
        previousOrder?.customer ||
        (await tx.customer.findFirst({
          where: {
            OR: [
              { convertedFromId: request.leadId },
              { phoneNumber: cleanPhone },
              { phoneNumber: `+91${cleanPhone}` },
              { phoneNumber: request.lead.phoneNumber },
            ],
          },
        }));

      if (customer) {
        let safePhoneToUpdate: string | undefined = undefined;
        if (cleanPhone && cleanPhone !== customer.phoneNumber) {
          const conflicting = await tx.customer.findFirst({
            where: { phoneNumber: cleanPhone, id: { not: customer.id } },
            select: { id: true, fullName: true },
          });
          if (conflicting) {
            throw new ConflictException(
              `Mobile number ${cleanPhone} is already registered to another customer (${conflicting.fullName || conflicting.id}).`,
            );
          }
          safePhoneToUpdate = cleanPhone;
        }
        customer = await tx.customer.update({
          where: { id: customer.id },
          data: {
            fullName: cleanName.slice(0, 150),
            phoneNumber: safePhoneToUpdate,
            alternatePhone: cleanAlt ? cleanAlt.slice(0, 20) : null,
            address: cleanAddr.slice(0, 500),
            city: cleanCity.slice(0, 100),
            state: cleanState.slice(0, 100),
            pincode: cleanPin ? cleanPin.slice(0, 10) : null,
          },
        });
      } else {
        const custCount = await tx.customer.count();
        const ts = Date.now().toString().slice(-4);
        customer = await tx.customer.create({
          data: {
            customerCode: `MEL-CUST-${String(custCount + 1).padStart(4, '0')}-${ts}`,
            fullName: cleanName.slice(0, 150),
            phoneNumber: cleanPhone.slice(0, 20),
            alternatePhone: cleanAlt ? cleanAlt.slice(0, 20) : null,
            address: cleanAddr.slice(0, 500),
            city: cleanCity.slice(0, 100),
            state: cleanState.slice(0, 100),
            pincode: cleanPin ? cleanPin.slice(0, 10) : null,
            convertedFromId: request.leadId,
          },
        });
      }

      // 2. Sync ALL edited details onto Lead and mark APPROVED
      await tx.lead.update({
        where: { id: request.leadId },
        data: {
          customerName: cleanName.slice(0, 150),
          phoneNumber: cleanPhone.slice(0, 20),
          alternatePhone: cleanAlt ? cleanAlt.slice(0, 20) : null,
          address: cleanAddr.slice(0, 500),
          city: cleanCity.slice(0, 100),
          state: cleanState.slice(0, 100),
          status: LeadStatus.APPROVED,
        },
      });

      // 3. Resolve all product items & compute exact GST breakdown using updated customer state
      const isUuid = (str: string) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str);
      let subtotal = 0;
      const rawLines: Array<{
        productId: string;
        quantity: number;
        unitPrice: number;
        totalPrice: number;
        mrpPrice: number;
        gstRate: number;
        productName: string;
      }> = [];

      for (const itemDto of dto.items) {
        let product = isUuid(itemDto.productId)
          ? await tx.product.findUnique({ where: { id: itemDto.productId } })
          : await tx.product.findFirst({ where: { sku: itemDto.productId } });

        if (!product && /^MEL-[A-Z0-9-]+$/i.test(itemDto.productId)) {
          let defaultCategory = await tx.productCategory.findFirst();
          if (!defaultCategory) {
            defaultCategory = await tx.productCategory.create({
              data: { name: 'Ayurvedic Formulations', description: 'Standard Formulations' },
            });
          }
          product = await tx.product.create({
            data: {
              sku: itemDto.productId,
              name: itemDto.dosageInstructions?.replace(/^Prescribed for /, '') || 'Ayurvedic Formulation',
              sellingPrice: itemDto.unitPrice || 1850,
              mrpPrice: (itemDto.unitPrice || 1850) * 1.25,
              categoryId: defaultCategory.id,
              isActive: true,
            },
          });
        }

        if (!product) {
          throw new NotFoundException(`Product with ID ${itemDto.productId} not found`);
        }

        const unitPrice =
          itemDto.unitPrice !== undefined && itemDto.unitPrice !== null
            ? Number(itemDto.unitPrice)
            : Number(product.sellingPrice);
        const lineTotal = Number((unitPrice * itemDto.quantity).toFixed(2));
        subtotal += lineTotal;
        rawLines.push({
          productId: product.id,
          quantity: itemDto.quantity,
          unitPrice,
          totalPrice: lineTotal,
          mrpPrice: Number(product.mrpPrice || unitPrice),
          gstRate: product.gstRate !== undefined && product.gstRate !== null ? Number(product.gstRate) : 12.0,
          productName: product.name,
        });
      }

      subtotal = Number(subtotal.toFixed(2));
      const discountAmount = Math.min(subtotal, Math.max(0, Number(dto.discountAmount || 0)));
      const isIntraState = cleanState
        .toLowerCase()
        .includes((gstCfg.companyState || 'Gujarat').trim().toLowerCase());
      const calc = calculateMultiItemGstBreakdown(rawLines, {
        discountAmount,
        gstMode: gstCfg.gstMode,
        overrideGstRate: gstCfg.overrideProductGst ? gstCfg.defaultGstRate : undefined,
        isIntraState,
        roundOffEnabled: gstCfg.roundOffEnabled,
      });

      const orderItemsCreate = rawLines.map((line, idx) => ({
        productId: line.productId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        totalPrice: line.totalPrice,
        gstRate: calc.items[idx]?.gstRate ?? line.gstRate,
        taxableAmount: calc.items[idx]?.taxableAmount ?? line.totalPrice,
        gstAmount: calc.items[idx]?.lineTaxAmount ?? 0,
      }));

      // Preserve the original Salesperson as createdById (NEVER credit the Approval Officer!)
      const bookingSalespersonId =
        request.lead.assignedToId ||
        request.followUp?.assignedToId ||
        previousOrder?.createdById ||
        user.id;

      const composedNotes = [
        dto.notes?.trim(),
        `[LEAD:${request.leadId}] [LEAD_CUSTOMER:${cleanName}]`,
        `[APPROVED FROM CONFIRM SHEET by ${user.employeeCode}]`,
      ]
        .filter(Boolean)
        .join(' | ');

      const resolvedReapproveMode = dto.paymentMode || PaymentMode.CASH_ON_DELIVERY;
      let resolvedReapproveAdvance = 0;
      if (resolvedReapproveMode === PaymentMode.ADVANCE_PAYMENT) {
        const parsedAdv = Number(dto.advancePayment ?? 0);
        if (!Number.isFinite(parsedAdv) || parsedAdv <= 0) {
          throw new BadRequestException(
            'Please enter a valid Advance Payment amount greater than ₹0 when Advance Payment is selected.',
          );
        }
        if (calc.grandTotal > 0 && parsedAdv > Number(calc.grandTotal.toFixed(2))) {
          throw new BadRequestException(
            `Advance Payment (₹${parsedAdv.toFixed(2)}) cannot exceed the Final Agreed Payable total (₹${calc.grandTotal.toFixed(2)}).`,
          );
        }
        resolvedReapproveAdvance = Number(parsedAdv.toFixed(2));
      }

      let confirmedOrder: any;
      if (existingDraftOrder) {
        if (tx.orderItem?.deleteMany) {
          await tx.orderItem.deleteMany({ where: { orderId: existingDraftOrder.id } });
        }
        confirmedOrder = await tx.order.update({
          where: { id: existingDraftOrder.id },
          data: {
            customerId: customer.id,
            status: OrderStatus.CONFIRMED,
            subtotal,
            discountAmount,
            taxAmount: calc.totalTax,
            totalAmount: calc.grandTotal,
            gstMode: gstCfg.gstMode as GstCalculationMode,
            appliedGstRate: calc.effectiveGstRate,
            paymentMode: resolvedReapproveMode,
            advancePayment: resolvedReapproveAdvance,
            paymentStatus: PaymentStatus.PENDING,
            notes: composedNotes,
            items: { create: orderItemsCreate },
          } as any,
          include: {
            customer: true,
            items: { include: { product: true } },
            createdBy: { select: { id: true, employeeCode: true, firstName: true, lastName: true, role: true } },
          },
        });
      } else {
        // Generate next sequential order number safely
        const recentOrders = await tx.order.findMany({
          where: { orderNumber: { startsWith: orderPrefix } },
          select: { orderNumber: true },
          orderBy: { orderNumber: 'desc' },
          take: 30,
        });
        let maxNum = 0;
        for (const ro of recentOrders) {
          const tail = ro.orderNumber.replace(orderPrefix, '').replace(/\D/g, '');
          const n = parseInt(tail, 10);
          if (!isNaN(n) && n > maxNum) maxNum = n;
        }
        const newOrderNumber = `${orderPrefix}${String(maxNum + 1).padStart(5, '0')}`;

        confirmedOrder = await tx.order.create({
          data: {
            orderNumber: newOrderNumber,
            customerId: customer.id,
            createdById: bookingSalespersonId,
            status: OrderStatus.CONFIRMED,
            subtotal,
            discountAmount,
            taxAmount: calc.totalTax,
            totalAmount: calc.grandTotal,
            gstMode: gstCfg.gstMode as GstCalculationMode,
            appliedGstRate: calc.effectiveGstRate,
            paymentMode: resolvedReapproveMode,
            advancePayment: resolvedReapproveAdvance,
            paymentStatus: PaymentStatus.PENDING,
            notes: composedNotes,
            items: { create: orderItemsCreate },
          } as any,
          include: {
            customer: true,
            items: { include: { product: true } },
            createdBy: { select: { id: true, employeeCode: true, firstName: true, lastName: true, role: true } },
          },
        });
      }

      // 4. Close any open ApprovalRequest for this lead as APPROVE, or log an APPROVE record
      const openApprovalReqs = await tx.approvalRequest.findMany({
        where: { leadId: request.leadId, decision: null },
        select: { id: true },
      });
      const officerRemarks =
        dto.officerNotes?.trim() ||
        `Recovered & approved from Confirm Sheet by ${user.employeeCode} (Order ${confirmedOrder.orderNumber}, ₹${calc.grandTotal})`;

      if (openApprovalReqs.length > 0) {
        await tx.approvalRequest.updateMany({
          where: { leadId: request.leadId, decision: null },
          data: {
            decision: ApprovalDecision.APPROVE,
            decisionReason: 'CLINICAL_VERIFIED_PRICING_CLEARED',
            officerNotes: officerRemarks,
            officerId: user.id,
            decidedAt: new Date(),
          },
        });
      } else {
        await tx.approvalRequest.create({
          data: {
            leadId: request.leadId,
            officerId: user.id,
            decision: ApprovalDecision.APPROVE,
            decisionReason: 'CLINICAL_VERIFIED_PRICING_CLEARED',
            officerNotes: officerRemarks,
            followUpId: request.followUpId || undefined,
            decidedAt: new Date(),
          },
        });
      }

      // 5. Mark linked FollowUp & any open Approval Pending Callback reminders COMPLETED
      if (tx.followUp?.updateMany) {
        await tx.followUp.updateMany({
          where: {
            leadId: request.leadId,
            status: { in: [FollowUpStatus.SCHEDULED, FollowUpStatus.OVERDUE] },
            reminderNotes: { contains: '[APPROVAL PENDING CALLBACK' },
          },
          data: {
            status: FollowUpStatus.COMPLETED,
            completedAt: new Date(),
          },
        });
      }
      if (request.followUpId && tx.followUp?.update) {
        const tag = `[APPROVED FROM CONFIRM SHEET by ${user.employeeCode}: ${confirmedOrder.orderNumber}]`;
        const baseNotes = (request.followUp?.reminderNotes || '').trim();
        const maxBase = Math.max(0, 495 - tag.length);
        const trimmedBase = baseNotes.length > maxBase ? `${baseNotes.slice(0, Math.max(0, maxBase - 1))}…` : baseNotes;
        const merged = trimmedBase ? `${trimmedBase}\n${tag}` : tag;

        await tx.followUp.update({
          where: { id: request.followUpId },
          data: {
            status: FollowUpStatus.COMPLETED,
            completedAt: new Date(),
            reminderNotes: merged.slice(0, 500),
          },
        });
      }

      // 6. Log LeadStatusHistory & AuditLog
      await tx.leadStatusHistory.create({
        data: {
          leadId: request.leadId,
          fromStatus: request.lead.status,
          toStatus: LeadStatus.APPROVED,
          changedById: user.id,
          reason: `Re-approved from Confirm Sheet by ${user.employeeCode} -> Order ${confirmedOrder.orderNumber} (₹${calc.grandTotal})`,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'APPROVAL_REAPPROVED_FROM_CONFIRM_SHEET',
          entityType: 'ApprovalRequest',
          entityId: request.id,
          newState: {
            leadCode: request.lead.leadCode,
            orderId: confirmedOrder.id,
            orderNumber: confirmedOrder.orderNumber,
            totalAmount: confirmedOrder.totalAmount,
            customerName: cleanName,
            approvedBy: user.employeeCode,
            bookingSalespersonId,
          },
        },
      });

      return {
        success: true,
        order: confirmedOrder,
        leadStatus: LeadStatus.APPROVED,
        bookingSalespersonId,
      };
    });

    // Notify Billing Team and Booking Salesperson
    try {
      await this.notificationsService.dispatchToRole(
        [RoleType.BILLING_EXECUTIVE, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
        {
          title: 'Order Approved from Confirm Sheet — Ready for GST Billing',
          message: `Recovered Order ${result.order.orderNumber} for ${cleanName} (₹${Number(result.order.totalAmount).toFixed(2)}) approved by ${user.employeeCode} and released to Billing.`,
          type: NotificationType.APPROVAL_GRANTED,
          link: '/billing',
        },
      );
      if (result.bookingSalespersonId && result.bookingSalespersonId !== user.id) {
        await this.notificationsService.createNotification({
          userId: result.bookingSalespersonId,
          title: '✅ Recovered Deal Approved & Sent to Billing!',
          message: `Lead ${request.lead.leadCode} (${cleanName}) was approved from Confirm Sheet (Order ${result.order.orderNumber}) and moved to Billing.`,
          type: NotificationType.SUCCESS,
          link: '/sales/orders',
        });
      }
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch confirm-sheet reapproval notifications: ${notifErr}`);
    }

    return result;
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
   * Dismisses/archives a ghost, duplicate, or historical row from the active Pending Sheet queue
   * without losing the persistent Excel column template.
   */
  async dismissPendingRow(id: string, user: AuthenticatedUser) {
    const request = await this.prisma.approvalRequest.findUnique({
      where: { id },
      include: { lead: true },
    });
    if (!request) {
      throw new NotFoundException(`Approval request with ID ${id} not found`);
    }

    if (request.decision !== null) {
      throw new ConflictException(
        `Approval request ${id} is already decided (${request.decision}) and cannot be dismissed.`,
      );
    }
    const legacySheet = ((request.lead as any)?.rawPayload as any)?.pendingSheet;
    if (
      legacySheet &&
      Array.isArray(legacySheet.headers) &&
      legacySheet.headers.length > 0 &&
      typeof this.prisma.auditLog?.findFirst === 'function' &&
      typeof this.prisma.auditLog?.create === 'function'
    ) {
      try {
        const existingTemplate = await this.prisma.auditLog.findFirst({
          where: {
            entityType: 'PendingSheetTemplate',
            action: 'PENDING_SHEET_TEMPLATE_SAVED',
          },
          select: { id: true },
        });
        if (!existingTemplate) {
          await this.prisma.auditLog.create({
            data: {
              userId: user.id,
              action: 'PENDING_SHEET_TEMPLATE_SAVED',
              entityType: 'PendingSheetTemplate',
              entityId: 'ACTIVE',
              newState: {
                fileName: legacySheet.fileName || 'Pending_Sheet.xlsx',
                uploadedAt: legacySheet.uploadedAt || new Date().toISOString(),
                uploadedBy: user.employeeCode,
                headers: legacySheet.headers,
              },
            },
          });
        }
      } catch {
        // Non-blocking template preservation
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.approvalRequest.update({
        where: { id },
        data: {
          decision: ApprovalDecision.REJECT,
          decisionReason: 'DISMISSED_FROM_PENDING_SHEET',
          officerNotes: `Dismissed from Pending Sheet by ${user.employeeCode}`,
          decidedAt: new Date(),
          officerId: request.officerId || user.id,
        },
      });

      if (request.lead?.status === LeadStatus.APPROVAL_REQUESTED) {
        await tx.lead.update({
          where: { id: request.leadId },
          data: { status: LeadStatus.REJECTED },
        });
      }

      if (tx.order?.updateMany) {
        await tx.order.updateMany({
          where: {
            status: OrderStatus.DRAFT,
            OR: [
              { customer: { convertedFromId: request.leadId } },
              { notes: { contains: `[LEAD:${request.leadId}]` } },
            ],
          },
          data: {
            status: OrderStatus.CANCELLED,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'PENDING_SHEET_ROW_DISMISSED',
          entityType: 'ApprovalRequest',
          entityId: id,
          newState: {
            leadCode: request.lead?.leadCode || null,
            dismissedBy: user.employeeCode,
          },
        },
      });
    });

    return { success: true, dismissedId: id };
  }

  /**
   * Imports an uploaded Excel/CSV sheet into Panel 03 Pending Sheet while:
   * 1. Persisting the exact Excel column template (all 27+ headers) so it never disappears even after rows clear.
   * 2. Saving ALL 27 fields accurately (Source of Lead, Payment Mode, Delivery Status, Order ID, Date, Agent,
   *    Customer Name, Mobile, Alt Mobile, Address, Pin Code, City, State, Disease, Amount, and ALL 6 Product + Quantity pairs).
   * 3. Smartly separating Previous/Historical rows (Delivered/Delevered/Shipped/In Transit/RTO/Cancelled) into Orders History
   *    instead of polluting the live Approval Queue, and skipping incomplete ghost rows lacking Customer Name, Mobile, & Order ID.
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

    const importMode = dto.importMode || 'SMART_AUTO';
    const inputRows = Array.isArray(dto.rows) ? dto.rows : [];
    if (importMode !== 'TEMPLATE_ONLY' && inputRows.length === 0) {
      throw new BadRequestException('Excel sheet must contain at least one data row.');
    }

    const fileName = (dto.fileName || 'Pending_Sheet.xlsx').trim().slice(0, 255);
    const batchId = `sheet-${Date.now()}`;
    const uploadedAt = new Date().toISOString();

    // 0. Always persist the active Pending Sheet column schema so the exact Excel headers stay active permanently
    if (this.prisma.auditLog?.create) {
      await this.prisma.auditLog.create({
        data: {
          userId: user.id,
          action: 'PENDING_SHEET_TEMPLATE_SAVED',
          entityType: 'PendingSheetTemplate',
          entityId: 'ACTIVE',
          newState: {
            batchId,
            fileName,
            uploadedAt,
            uploadedBy: user.employeeCode,
            headers: cleanHeaders,
          },
        },
      });
    }

    if (importMode === 'TEMPLATE_ONLY') {
      await this.prisma.auditLog.create({
        data: {
          userId: user.id,
          action: 'PENDING_SHEET_IMPORTED',
          entityType: 'ApprovalRequest',
          entityId: batchId,
          newState: {
            batchId,
            fileName,
            importMode,
            headersCount: cleanHeaders.length,
            headers: cleanHeaders,
            importedCount: 0,
            importedPendingCount: 0,
            archivedHistoricalCount: 0,
            skippedCount: inputRows.length,
            uploadedBy: user.employeeCode,
          },
        },
      });

      return {
        success: true,
        importMode,
        batchId,
        fileName,
        headers: cleanHeaders,
        importedCount: 0,
        importedPendingCount: 0,
        archivedHistoricalCount: 0,
        skippedCount: inputRows.length,
      };
    }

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

    const parseExcelDate = (raw: string): Date => {
      const text = raw.trim();
      if (!text) return new Date();
      // Handle DD-MM-YYYY or DD/MM/YYYY
      const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      if (dmy) {
        const day = Number(dmy[1]);
        const month = Number(dmy[2]);
        let yr = Number(dmy[3]);
        if (yr < 100) yr += 2000;
        if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
          const dt = new Date(yr, month - 1, day, 12, 0, 0);
          if (!isNaN(dt.getTime())) return dt;
        }
      }
      const parsed = new Date(text);
      if (!isNaN(parsed.getTime()) && parsed.getFullYear() >= 2000 && parsed.getFullYear() <= 2100) {
        return parsed;
      }
      return new Date();
    };

    const parseSourceMeta = (
      raw: string,
    ): { sourceType: LeadSourceType; customSourceName: string | null } => {
      const trimmed = raw.trim();
      const s = trimmed.toLowerCase();
      if (!trimmed) return { sourceType: LeadSourceType.MANUAL, customSourceName: null };
      if (s.includes('whatsapp') || /\bwa\b/.test(s)) return { sourceType: LeadSourceType.WHATSAPP, customSourceName: null };
      if (s.includes('facebook') || /\bfb\b/.test(s)) return { sourceType: LeadSourceType.FACEBOOK_ADS, customSourceName: null };
      if (s === 'rto' || /\brto\b/.test(s)) return { sourceType: LeadSourceType.RTO, customSourceName: null };
      if (s.includes('reference') || s.includes('referral') || /\bref\b/.test(s)) {
        return { sourceType: LeadSourceType.REFERENCE, customSourceName: null };
      }
      if (s.includes('resell') || s.includes('recell')) return { sourceType: LeadSourceType.RESELL, customSourceName: null };
      if (s.includes('incoming')) return { sourceType: LeadSourceType.INCOMING, customSourceName: null };
      if (s.includes('insta') || /\big\b/.test(s)) return { sourceType: LeadSourceType.INSTAGRAM_ADS, customSourceName: null };
      if (s.includes('google') || /\bgads\b/.test(s)) return { sourceType: LeadSourceType.GOOGLE_ADS, customSourceName: null };
      if (s.includes('web') || s.includes('site') || s.includes('shopify')) {
        return { sourceType: LeadSourceType.WEBSITE, customSourceName: null };
      }
      if (s === 'manual') return { sourceType: LeadSourceType.MANUAL, customSourceName: null };
      if (s === 'other') return { sourceType: LeadSourceType.OTHER, customSourceName: null };
      const cleanedOther = trimmed
        .replace(/^other\s*[:(-]\s*/i, '')
        .replace(/\)\s*$/, '')
        .trim();
      return {
        sourceType: LeadSourceType.OTHER,
        customSourceName: (cleanedOther || trimmed).slice(0, 150),
      };
    };

    const parsePaymentMode = (raw: string): PaymentMode => {
      const s = raw.toUpperCase();
      if (s.includes('INDIAN') && s.includes('POST')) return PaymentMode.INDIAN_POST;
      if (s.includes('INDIA') && s.includes('POST')) return PaymentMode.INDIAN_POST;
      if (s === 'POST' || s.includes('SPEED POST')) return PaymentMode.INDIAN_POST;
      if (s.includes('NANDAN')) return PaymentMode.NANDAN_COURIER;
      if (s.includes('FACE') || s.includes('F2F')) return PaymentMode.FACE_TO_FACE;
      if (s.includes('HOLD')) return PaymentMode.HOLD;
      if (s.includes('ADVANCE')) return PaymentMode.ADVANCE_PAYMENT;
      if (s.includes('UPI')) return PaymentMode.UPI;
      if (s.includes('NET') && s.includes('BANK')) return PaymentMode.NET_BANKING;
      if (s.includes('CARD')) return PaymentMode.CARD;
      if (s.includes('PREPAID') || s.includes('ONLINE')) return PaymentMode.PREPAID;
      return PaymentMode.CASH_ON_DELIVERY;
    };

    const parseHistoricalOrderStatus = (
      raw: string,
    ): { orderStatus: OrderStatus; isHistorical: boolean } => {
      const parsed = parsePendingSheetStatus(raw);
      return { orderStatus: parsed.orderStatus, isHistorical: parsed.isHistorical };
    };

    const extractProductPairs = (cells: string[]): Array<{ name: string; quantity: number }> => {
      const pairs: Array<{ name: string; quantity: number }> = [];
      for (let colIdx = 0; colIdx < normalizedHeaderKeys.length; colIdx++) {
        const key = normalizedHeaderKeys[colIdx];
        const isProductCol =
          /^product\d+$/.test(key) ||
          key === 'product' ||
          key === 'medicine' ||
          key === 'formulation' ||
          key === 'item';
        if (!isProductCol) continue;

        const prodText = (cells[colIdx] || '').trim();
        if (!prodText || prodText === '-' || prodText === '—') continue;

        // Check immediately following column for paired QUANTITY / QUANITY / QTY
        let qty = 1;
        const nextKey = normalizedHeaderKeys[colIdx + 1] || '';
        if (nextKey.includes('quan') || nextKey === 'qty') {
          const parsedQty = parseInt(String(cells[colIdx + 1] || '').replace(/[^0-9]/g, ''), 10);
          if (!isNaN(parsedQty) && parsedQty > 0) {
            qty = parsedQty;
          }
        }
        pairs.push({ name: prodText, quantity: qty });
      }
      return pairs;
    };

    const [
      availableProductsRaw,
      allUsers,
      leadSources,
      gstConfig,
      existingLeadCount,
      latestOrders,
      existingCustomerCount,
    ] = await Promise.all([
      this.prisma.product?.findMany
        ? this.prisma.product.findMany({ where: { isActive: true } })
        : Promise.resolve([]),
      this.prisma.user?.findMany
        ? this.prisma.user.findMany({
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          })
        : Promise.resolve([]),
      this.prisma.leadSource?.findMany
        ? this.prisma.leadSource.findMany({ select: { id: true, name: true, sourceType: true } })
        : Promise.resolve([]),
      this.prisma.billingTaxConfig?.findFirst
        ? this.prisma.billingTaxConfig.findFirst({ orderBy: { updatedAt: 'desc' } })
        : Promise.resolve(null),
      this.prisma.lead?.count ? this.prisma.lead.count() : Promise.resolve(0),
      this.prisma.order?.findMany
        ? this.prisma.order.findMany({
            where: { orderNumber: { startsWith: `MEL-ORD-${new Date().getFullYear()}-` } },
            select: { orderNumber: true },
            orderBy: { orderNumber: 'desc' },
            take: 30,
          })
        : Promise.resolve([]),
      this.prisma.customer?.count ? this.prisma.customer.count() : Promise.resolve(0),
    ]);

    const availableProducts: any[] = Array.isArray(availableProductsRaw)
      ? [...availableProductsRaw]
      : [];
    const gstRatePct =
      gstConfig?.defaultGstRate !== undefined && gstConfig?.defaultGstRate !== null
        ? Number(gstConfig.defaultGstRate)
        : 5;

    const year = new Date().getFullYear();
    const orderPrefix = `MEL-ORD-${year}-`;
    let maxOrdNum = 100;
    for (const o of latestOrders || []) {
      const parsed = parseInt(String(o.orderNumber || '').replace(orderPrefix, '').trim(), 10);
      if (!isNaN(parsed) && parsed > maxOrdNum) maxOrdNum = parsed;
    }

    let importedPendingCount = 0;
    let archivedHistoricalCount = 0;
    let skippedCount = 0;
    const uniqueSuffix = Date.now().toString().slice(-4);
    const usedOrderNumbers = new Set<string>();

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

      const rawCustomerName = pickCell(normalizedCells, [
        'customersname',
        'customername',
        'patientname',
        'clientname',
        'fullname',
        'name',
        'customer',
        'patient',
      ]);

      const rawPhone = pickCell(normalizedCells, [
        'mobile',
        'mobilenumber',
        'phonenumber',
        'phone',
        'contact',
        'contactnumber',
      ]);
      const phoneDigits = rawPhone.replace(/\D/g, '').slice(-10);

      const rawOrderId = pickCell(normalizedCells, ['orderid', 'orderno', 'ordernumber', 'ordercode']);

      // Protect Pending Sheet from ghost/sample rows lacking Customer Name, Mobile, and Order ID
      if (!rawCustomerName && phoneDigits.length < 7 && !rawOrderId) {
        skippedCount += 1;
        continue;
      }

      const customerName = rawCustomerName || `Customer ${phoneDigits || rawOrderId}`;
      const displayPhone = phoneDigits.length >= 7 ? phoneDigits : rawPhone.slice(0, 20) || 'N/A';

      const sourceRaw = pickCell(normalizedCells, ['sourceoflead', 'leadsource', 'source', 'channel']);
      const { sourceType, customSourceName } = sourceRaw
        ? parseSourceMeta(sourceRaw)
        : { sourceType: LeadSourceType.MANUAL, customSourceName: null };
      const matchedSource = (leadSources || []).find(
        (ls: any) =>
          ls.sourceType === sourceType ||
          (sourceRaw && ls.name?.toLowerCase().includes(sourceRaw.toLowerCase())),
      );

      const statusRaw = pickCell(normalizedCells, [
        'deliveredintransitrtoshipped',
        'deliverystatus',
        'orderstatus',
        'delivered',
        'status',
      ]);
      const statusInfo = parseHistoricalOrderStatus(statusRaw);
      const routeToPendingQueue =
        importMode === 'ALL_TO_PENDING' ? true : !statusInfo.isHistorical;

      // Always preserve true historical Order/Lead status (never overwrite Delivered/Shipped/RTO/Cancelled to DRAFT)
      const finalOrderStatus = statusInfo.isHistorical
        ? statusInfo.orderStatus
        : OrderStatus.DRAFT;
      const finalLeadStatus = statusInfo.isHistorical
        ? statusInfo.orderStatus === OrderStatus.CANCELLED ||
          statusInfo.orderStatus === OrderStatus.RETURNED
          ? LeadStatus.REJECTED
          : LeadStatus.CONVERTED
        : LeadStatus.APPROVAL_REQUESTED;

      const dateRaw = pickCell(normalizedCells, ['date', 'orderdate', 'bookingdate', 'createdat']);
      const orderDate = parseExcelDate(dateRaw);

      const agentRaw = pickCell(normalizedCells, ['agent', 'salesagent', 'salesperson', 'consultant']);
      let resolvedAgentId = user.id;
      if (agentRaw && Array.isArray(allUsers) && allUsers.length > 0) {
        const aq = agentRaw.toLowerCase();
        const matchedAgent = allUsers.find((u: any) => {
          const full = `${u.firstName || ''} ${u.lastName || ''}`.trim().toLowerCase();
          return (
            (u.employeeCode && aq.includes(u.employeeCode.toLowerCase())) ||
            (full && (aq === full || aq.includes(full) || full.includes(aq))) ||
            (u.firstName && aq === u.firstName.toLowerCase())
          );
        });
        if (matchedAgent) {
          resolvedAgentId = matchedAgent.id;
        }
      }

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

      const productPairs = extractProductPairs(normalizedCells);
      const diseaseRaw = pickCell(normalizedCells, ['disease', 'ailment', 'concern', 'problem']);
      const diseaseOrProduct = diseaseRaw || productPairs[0]?.name || 'Ayurvedic Product';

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

      const payModeStr = pickCell(normalizedCells, ['paymentmode', 'payment', 'mode']);
      const paymentMode = parsePaymentMode(payModeStr);

      const totalProcessed = importedPendingCount + archivedHistoricalCount;
      const leadCode = `MEL-SHT-${String(existingLeadCount + totalProcessed + 1).padStart(5, '0')}-${uniqueSuffix}`;

      // Preserve Excel ORDER ID if provided and unused; otherwise generate next sequential order number
      let orderNumber = rawOrderId.slice(0, 48);
      if (orderNumber) {
        let collision = usedOrderNumbers.has(orderNumber.toUpperCase());
        if (!collision && this.prisma.order?.findUnique) {
          const existingOrd = await this.prisma.order.findUnique({
            where: { orderNumber },
            select: { id: true },
          });
          collision = Boolean(existingOrd);
        }
        if (collision) {
          orderNumber = `${orderNumber}-${uniqueSuffix}-${rowIdx + 1}`.slice(0, 50);
        }
      } else {
        maxOrdNum += 1;
        orderNumber = `${orderPrefix}${String(maxOrdNum).padStart(5, '0')}`;
      }
      usedOrderNumbers.add(orderNumber.toUpperCase());

      await this.prisma.$transaction(async (tx) => {
        // 1. Create Lead preserving ALL 27 Excel columns + exact Source, Agent, Date & Status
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
            sourceType,
            ...(customSourceName ? { customSourceName } : {}),
            ...(matchedSource?.id ? { sourceId: matchedSource.id } : {}),
            notes: `Imported from Excel Sheet: ${fileName} (Row ${rowIdx + 1})${statusRaw ? ` | Excel Status: ${statusRaw}` : ''}`,
            status: finalLeadStatus,
            createdById: resolvedAgentId,
            assignedToId: resolvedAgentId,
            createdAt: orderDate,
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

        // 2. Link/Create Customer & Order with ALL 6 Product + Quantity line items
        if (tx.customer && tx.order) {
          const customerPhoneKey =
            phoneDigits.length >= 7
              ? phoneDigits
              : `SHT${uniqueSuffix}${String(rowIdx + 1).padStart(4, '0')}`;

          let customer = await tx.customer.findFirst({
            where: {
              OR: [
                { phoneNumber: customerPhoneKey },
                ...(phoneDigits.length === 10 ? [{ phoneNumber: `+91${phoneDigits}` }] : []),
              ],
            },
          });

          if (!customer) {
            const customerCode = `MEL-CUST-${String(existingCustomerCount + totalProcessed + 1).padStart(4, '0')}-${uniqueSuffix}`;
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
          } else if (tx.customer.update) {
            // Fill in missing shipping/contact fields from Excel without clobbering existing data
            const patchCust: Record<string, any> = {};
            if (!customer.address && address) patchCust.address = address.slice(0, 500);
            if (!customer.city && city) patchCust.city = city.slice(0, 100);
            if (!customer.state && state) patchCust.state = state.slice(0, 100);
            if (!customer.pincode && pincode) patchCust.pincode = pincode;
            if (!customer.alternatePhone && altPhone) patchCust.alternatePhone = altPhone.slice(0, 20);
            if (Object.keys(patchCust).length > 0) {
              customer = await tx.customer.update({
                where: { id: customer.id },
                data: patchCust,
              });
            }
          }

          // Resolve ALL 1..6 Product + Quantity pairs
          const resolvedLines: Array<{ product: any; quantity: number; rawName: string }> = [];
          const effectivePairs =
            productPairs.length > 0
              ? productPairs
              : [{ name: diseaseOrProduct, quantity: 1 }];

          for (const pair of effectivePairs) {
            const lower = pair.name.toLowerCase();
            let matchedProd = availableProducts.find(
              (p: any) =>
                p.name?.toLowerCase() === lower ||
                (p.sku && p.sku.toLowerCase() === lower) ||
                p.name?.toLowerCase().includes(lower) ||
                lower.includes(p.name?.toLowerCase() || '___'),
            );

            // Preserve exact unknown Excel product name in catalog when Prisma product creation is available
            if (!matchedProd && tx.product?.create && tx.productCategory?.findFirst) {
              try {
                let category = await tx.productCategory.findFirst();
                if (!category && tx.productCategory.create) {
                  category = await tx.productCategory.create({
                    data: { name: 'Ayurvedic Formulations', description: 'Imported Catalog Formulations' },
                  });
                }
                if (category) {
                  const skuSlug = pair.name
                    .toUpperCase()
                    .replace(/[^A-Z0-9]+/g, '-')
                    .replace(/^-|-$/g, '')
                    .slice(0, 16);
                  const newSku = `MEL-IMP-${skuSlug || 'PRD'}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
                  const defaultPrice = parsedAmount > 0 ? Math.round(parsedAmount / effectivePairs.length) : 1000;
                  matchedProd = await tx.product.create({
                    data: {
                      sku: newSku,
                      name: pair.name.slice(0, 150),
                      targetDisease: diseaseRaw || 'Ayurvedic Wellness',
                      sellingPrice: defaultPrice,
                      mrpPrice: Math.round(defaultPrice * 1.25),
                      gstRate: gstRatePct,
                      categoryId: category.id,
                      isActive: true,
                    },
                  });
                  availableProducts.push(matchedProd);
                }
              } catch {
                // Non-fatal fallback below
              }
            }

            if (!matchedProd && availableProducts.length > 0) {
              matchedProd = availableProducts[0];
            }

            if (matchedProd) {
              resolvedLines.push({
                product: matchedProd,
                quantity: Math.max(1, pair.quantity),
                rawName: pair.name,
              });
            }
          }

          if (resolvedLines.length > 0) {
            // Distribute parsedAmount accurately across all line items so sum === parsedAmount
            const catalogSum = resolvedLines.reduce(
              (s, l) => s + Number(l.product?.sellingPrice || 0) * l.quantity,
              0,
            );
            const totalUnits = resolvedLines.reduce((s, l) => s + l.quantity, 0) || 1;
            const totalAmt = parsedAmount > 0 ? parsedAmount : catalogSum;

            let runningTotal = 0;
            const orderItemsCreate = resolvedLines.map((line, idx) => {
              let lineTotal: number;
              if (idx === resolvedLines.length - 1) {
                lineTotal = Number(Math.max(0, totalAmt - runningTotal).toFixed(2));
              } else if (catalogSum > 0 && parsedAmount > 0) {
                const ratio = (Number(line.product?.sellingPrice || 0) * line.quantity) / catalogSum;
                lineTotal = Number((totalAmt * ratio).toFixed(2));
              } else if (parsedAmount > 0) {
                lineTotal = Number(((totalAmt * line.quantity) / totalUnits).toFixed(2));
              } else {
                lineTotal = Number((Number(line.product?.sellingPrice || 0) * line.quantity).toFixed(2));
              }
              runningTotal += lineTotal;
              const unitPrice = Number((lineTotal / line.quantity).toFixed(2));
              return {
                productId: line.product.id,
                quantity: line.quantity,
                unitPrice,
                totalPrice: lineTotal,
              };
            });

            const divisor = 1 + gstRatePct / 100;
            const subtotal = Number((totalAmt / divisor).toFixed(2));
            const taxAmount = Number((totalAmt - subtotal).toFixed(2));

            await tx.order.create({
              data: {
                orderNumber,
                customerId: customer.id,
                createdById: resolvedAgentId,
                status: finalOrderStatus,
                subtotal,
                discountAmount: 0,
                taxAmount,
                totalAmount: Number(totalAmt.toFixed(2)),
                paymentMode,
                paymentStatus:
                  finalOrderStatus === OrderStatus.DELIVERED
                    ? PaymentStatus.PAID
                    : PaymentStatus.PENDING,
                createdAt: orderDate,
                notes: [
                  `[LEAD:${lead.id}]`,
                  `[${leadCode}]`,
                  `[PENDING_SHEET:${fileName}]`,
                  sourceRaw ? `[SOURCE:${sourceRaw}]` : null,
                  statusRaw ? `[EXCEL_STATUS:${statusRaw}]` : null,
                  agentRaw ? `[AGENT:${agentRaw}]` : null,
                ]
                  .filter(Boolean)
                  .join(' '),
                items: {
                  create: orderItemsCreate,
                },
              },
            });
          }
        }

        // 3. Create open ApprovalRequest ONLY for rows that genuinely need Pending Sheet confirmation
        if (routeToPendingQueue) {
          await tx.approvalRequest.create({
            data: {
              leadId: lead.id,
              officerNotes: `Imported from Pending Excel Sheet: ${fileName}`,
            },
          });
        }
      });

      if (routeToPendingQueue) {
        importedPendingCount += 1;
      } else {
        archivedHistoricalCount += 1;
      }
    }

    const totalImported = importedPendingCount + archivedHistoricalCount;

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'PENDING_SHEET_IMPORTED',
        entityType: 'ApprovalRequest',
        entityId: batchId,
        newState: {
          batchId,
          fileName,
          importMode,
          headersCount: cleanHeaders.length,
          headers: cleanHeaders,
          importedCount: totalImported,
          importedPendingCount,
          archivedHistoricalCount,
          skippedCount,
          uploadedBy: user.employeeCode,
        },
      },
    });

    this.logger.log(
      `Pending Sheet imported (${fileName}, mode=${importMode}): ${importedPendingCount} pending, ${archivedHistoricalCount} historical archived, ${skippedCount} skipped, ${cleanHeaders.length} columns by ${user.employeeCode}`,
    );

    return {
      success: true,
      importMode,
      batchId,
      fileName,
      headers: cleanHeaders,
      importedCount: totalImported,
      importedPendingCount,
      archivedHistoricalCount,
      skippedCount,
    };
  }
}
