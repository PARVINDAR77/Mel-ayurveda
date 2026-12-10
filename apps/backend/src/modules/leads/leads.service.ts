import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { LeadPriority, LeadStatus, LeadSourceType, OrderStatus, RoleType } from '@prisma/client';
import { CreateManualLeadDto, UpdateLeadDto } from './dto/create-manual-lead.dto';
import { LeadQueryDto } from './dto/lead-query.dto';
import { BulkImportLeadsDto } from './dto/bulk-import-leads.dto';
import { sanitizeLeadForSalesperson, formatLeadForAdmin } from './dto/lead-projections';
import { getIstDateKey } from '../../common/utils/ist-date.util';
import {
  canAccessAllLeads,
  canInspectClinicalLead,
  canViewLeadSources,
} from '../../common/utils/rbac.util';

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Generates sequential lead identifier: MEL-LEAD-000101, MEL-LEAD-000102, ...
   */
  async generateLeadCode(): Promise<string> {
    const prefix = 'MEL-LEAD-';
    const existing = await this.prisma.lead.findMany({
      where: { leadCode: { startsWith: prefix } },
      select: { leadCode: true },
      orderBy: { leadCode: 'desc' },
      take: 200,
    });

    let maxNumber = 100; // Baseline start
    for (const l of existing) {
      // Strictly match sequential MEL-LEAD-000101 codes so year-prefixed bulk codes (MEL-LEAD-2026-...) never poison the sequence
      const exactMatch = l.leadCode.match(/^MEL-LEAD-(\d+)$/);
      if (exactMatch) {
        const parsed = parseInt(exactMatch[1], 10);
        if (!isNaN(parsed) && parsed > maxNumber) {
          maxNumber = parsed;
        }
      }
    }

    let nextNumber = maxNumber + 1;
    let candidate = `${prefix}${String(nextNumber).padStart(6, '0')}`;
    if (typeof this.prisma.lead?.findUnique === 'function') {
      while (await this.prisma.lead.findUnique({ where: { leadCode: candidate }, select: { id: true } })) {
        nextNumber += 1;
        candidate = `${prefix}${String(nextNumber).padStart(6, '0')}`;
      }
    }
    return candidate;
  }

  /**
   * Normalizes Indian phone number to canonical 10 digits
   */
  normalizePhoneNumber(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return digits;
    if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
    if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
    return digits.slice(-10);
  }

  /**
   * Deduplication Check: Look up active lead with same phone number within 30 days.
   * For SALESPERSON, masks cross-rep customer/owner details to prevent duplicate-probe PII leakage.
   */
  async checkDuplicate(
    phone: string,
    user?: { id: string; role: RoleType | string; extraPermissions?: string[] },
  ) {
    const normalized = this.normalizePhoneNumber(phone);
    if (!normalized || normalized.length < 7) {
      return {
        isDuplicate: false,
        normalizedPhone: normalized,
        existingLead: null,
      };
    }
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const existing = await this.prisma.lead.findFirst({
      where: {
        phoneNumber: normalized,
        createdAt: { gte: thirtyDaysAgo },
      },
      include: {
        assignedTo: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const isOtherRepLead =
      Boolean(user) &&
      !canAccessAllLeads(user) &&
      existing &&
      existing.assignedToId &&
      existing.assignedToId !== user!.id;

    return {
      isDuplicate: !!existing,
      normalizedPhone: normalized,
      existingLead: existing
        ? isOtherRepLead
          ? {
              leadCode: existing.leadCode,
              status: existing.status,
              createdAt: existing.createdAt,
              ownedByAnotherSalesperson: true,
            }
          : {
              id: existing.id,
              leadCode: existing.leadCode,
              customerName: existing.customerName,
              status: existing.status,
              assignedTo: existing.assignedTo,
              createdAt: existing.createdAt,
            }
        : null,
    };
  }

  /**
   * Create Manual Lead with creator session attribution & deduplication check
   */
  async createManualLead(
    dto: CreateManualLeadDto,
    creatorId: string,
    creatorRole?: RoleType,
    extraPermissions?: string[],
  ) {
    const normalizedPhone = this.normalizePhoneNumber(dto.phoneNumber);

    // Duplicate check
    const dupCheck = await this.checkDuplicate(normalizedPhone);
    if (dupCheck.isDuplicate && dupCheck.existingLead) {
      this.logger.warn(`Duplicate lead alert: ${normalizedPhone} already exists as ${dupCheck.existingLead.leadCode}`);
    }

    const creator = await this.prisma.user.findUnique({ where: { id: creatorId } });
    const effectiveRole = creatorRole || (creator?.role as RoleType | undefined);
    const effectiveExtraPerms = extraPermissions ?? (creator as any)?.extraPermissions ?? [];
    const allowAllLeadAccess = canAccessAllLeads(effectiveRole, effectiveExtraPerms);
    const allowLeadSources = canViewLeadSources(effectiveRole, effectiveExtraPerms);

    let assignedToId: string | null = null;
    let assignedAt: Date | null = null;
    let initialStatus: LeadStatus = LeadStatus.NEW;

    if (!allowAllLeadAccess) {
      // SECURITY: Non-privileged staff cannot spoof assignToEmployeeId to dump leads onto another rep's desk
      assignedToId = creatorId;
      assignedAt = new Date();
      initialStatus = LeadStatus.ASSIGNED;
    } else if (dto.assignToEmployeeId) {
      const assignee = await this.prisma.user.findUnique({
        where: { id: dto.assignToEmployeeId },
      });

      if (!assignee) {
        throw new NotFoundException(`Assignee employee ID ${dto.assignToEmployeeId} not found`);
      }
      if (!assignee.isActive) {
        throw new BadRequestException('Cannot assign lead to a deactivated employee');
      }
      if (assignee.role !== RoleType.SALESPERSON && assignee.role !== RoleType.SUPER_ADMIN) {
        throw new BadRequestException('Leads can only be assigned to Salespersons or Administrators');
      }

      assignedToId = assignee.id;
      assignedAt = new Date();
      initialStatus = LeadStatus.ASSIGNED;
    }

    // Resolve source type, optional custom "Other" source label, and source ID for all creators
    // (Salespersons can tag the lead's intake channel when creating a lead, while read responses remain strictly sanitized.)
    let resolvedSourceType: LeadSourceType = LeadSourceType.MANUAL;
    let resolvedCustomSourceName: string | null = null;
    let sourceId: string | null = null;

    if (dto.sourceType && dto.sourceType.trim()) {
      const upperSource = dto.sourceType.trim().toUpperCase();
      if (upperSource.includes('FACEBOOK') || upperSource === 'FB') {
        resolvedSourceType = LeadSourceType.FACEBOOK_ADS;
      } else if (upperSource === 'RTO' || upperSource.includes('RTO')) {
        resolvedSourceType = LeadSourceType.RTO;
      } else if (upperSource.includes('REFERENCE') || upperSource.includes('REFERRAL')) {
        resolvedSourceType = LeadSourceType.REFERENCE;
      } else if (upperSource.includes('RESELL') || upperSource.includes('RECELL')) {
        resolvedSourceType = LeadSourceType.RESELL;
      } else if (upperSource.includes('INCOMING')) {
        resolvedSourceType = LeadSourceType.INCOMING;
      } else if (upperSource.includes('WHATSAPP') || upperSource === 'WA') {
        resolvedSourceType = LeadSourceType.WHATSAPP;
      } else if (upperSource.includes('INSTAGRAM') || upperSource === 'IG') {
        resolvedSourceType = LeadSourceType.INSTAGRAM_ADS;
      } else if (upperSource.includes('GOOGLE')) {
        resolvedSourceType = LeadSourceType.GOOGLE_ADS;
      } else if (upperSource.includes('WEBSITE') || upperSource === 'WEB') {
        resolvedSourceType = LeadSourceType.WEBSITE;
      } else if (upperSource === 'OTHER') {
        resolvedSourceType = LeadSourceType.OTHER;
      } else if (upperSource === 'MANUAL') {
        resolvedSourceType = LeadSourceType.MANUAL;
      } else {
        resolvedSourceType = LeadSourceType.OTHER;
        resolvedCustomSourceName = dto.sourceType.trim().slice(0, 150);
      }

      if (resolvedSourceType === LeadSourceType.OTHER) {
        const trimmedCustom = dto.customSourceName?.trim();
        if (trimmedCustom) {
          resolvedCustomSourceName = trimmedCustom.slice(0, 150);
        }
        if (!resolvedCustomSourceName) {
          throw new BadRequestException(
            'Please specify a custom lead source name when selecting Other',
          );
        }
      }

      if (this.prisma.leadSource?.findFirst) {
        const matchedSource = await this.prisma.leadSource.findFirst({
          where: { sourceType: resolvedSourceType },
        });
        if (matchedSource) {
          sourceId = matchedSource.id;
        }
      }
    }

    // Persist optional inquiryDate cleanly WITHOUT collapsing same-day leads to a fixed 12:00:00 timestamp:
    // - If inquiryDate is today (IST), keep createdAt as exact current timestamp so every new lead strictly sorts on top.
    // - If inquiryDate is a different (backdated) YYYY-MM-DD, preserve current IST time-of-day so same-day entries stay ordered.
    let createdAtOverride: Date | undefined;
    if (dto.inquiryDate && dto.inquiryDate.trim()) {
      const rawDate = dto.inquiryDate.trim();
      const now = new Date();
      const todayIst = getIstDateKey(now);
      if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        if (rawDate !== todayIst) {
          const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
          const hh = String(istNow.getUTCHours()).padStart(2, '0');
          const mm = String(istNow.getUTCMinutes()).padStart(2, '0');
          const ss = String(istNow.getUTCSeconds()).padStart(2, '0');
          const ms = String(istNow.getUTCMilliseconds()).padStart(3, '0');
          const parsed = new Date(`${rawDate}T${hh}:${mm}:${ss}.${ms}+05:30`);
          if (!isNaN(parsed.getTime())) {
            createdAtOverride = parsed;
          }
        }
      } else {
        const parsed = new Date(rawDate);
        if (!isNaN(parsed.getTime())) {
          createdAtOverride = parsed;
        }
      }
    }

    const rawPayloadData: Record<string, string> = {};
    if (dto.inquiryDate && dto.inquiryDate.trim()) {
      rawPayloadData.inquiryDate = dto.inquiryDate.trim();
    }
    if (resolvedCustomSourceName) {
      rawPayloadData.customSourceName = resolvedCustomSourceName;
    }

    // Database transaction with P2002 retry on leadCode race
    let newLead: any = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const leadCode = await this.generateLeadCode();
      try {
        newLead = await this.prisma.$transaction(async (tx) => {
          const lead = await tx.lead.create({
            data: {
              leadCode,
              customerName: dto.customerName.trim(),
              phoneNumber: normalizedPhone,
              alternatePhone: dto.alternatePhone ? this.normalizePhoneNumber(dto.alternatePhone) : null,
              email: dto.email?.trim().toLowerCase(),
              state: dto.state?.trim(),
              city: dto.city?.trim(),
              address: dto.address?.trim(),
              productInterest: dto.productInterest?.trim(),
              customerRequirements: dto.customerRequirements?.trim(),
              notes: dto.notes?.trim(),
              priority: dto.priority || LeadPriority.NORMAL,
              status: initialStatus,
              sourceType: resolvedSourceType,
              customSourceName: resolvedCustomSourceName,
              sourceId,
              createdById: creatorId, // Guaranteed authenticated creator!
              assignedToId,
              assignedAt,
              ...(createdAtOverride ? { createdAt: createdAtOverride } : {}),
              ...(Object.keys(rawPayloadData).length > 0 ? { rawPayload: rawPayloadData } : {}),
            },
            include: {
              assignedTo: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          });

          // If assigned immediately, record assignment history row
          if (assignedToId) {
            await tx.leadAssignment.create({
              data: {
                leadId: lead.id,
                assignedById: creatorId,
                assignedToId,
                reassignmentReason: 'Initial manual assignment upon intake',
                isActive: true,
              },
            });
          }

          // Record status history
          await tx.leadStatusHistory.create({
            data: {
              leadId: lead.id,
              fromStatus: LeadStatus.NEW,
              toStatus: initialStatus,
              changedById: creatorId,
              reason: 'Manual lead creation',
            },
          });

          // Record audit log
          await tx.auditLog.create({
            data: {
              userId: creatorId,
              action: 'LEAD_CREATED_MANUAL',
              entityType: 'Lead',
              entityId: lead.id,
              newState: { leadCode, customerName: lead.customerName, status: lead.status },
            },
          });

          return lead;
        });
        break;
      } catch (err: any) {
        if (err?.code === 'P2002' && attempt < 3) {
          continue;
        }
        throw err;
      }
    }

    this.logger.log(`Manual Lead ${newLead.leadCode} created by user ${creatorId}. Status: ${newLead.status}`);
    return allowLeadSources ? formatLeadForAdmin(newLead) : sanitizeLeadForSalesperson(newLead);
  }

  /**
   * Retrieves leads with strict positive-allowlist Lead Source Privacy & ownership scoping
   */
  async findAll(
    query: LeadQueryDto,
    userRole: RoleType,
    currentUserId: string,
    extraPermissions?: string[],
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const allowAllLeadAccess = canAccessAllLeads(userRole, extraPermissions);
    const allowLeadSources = canViewLeadSources(userRole, extraPermissions);

    const where: any = {};

    // STRICT INVARIANT: Only SUPER_ADMIN, MANAGEMENT, or LEAD_DISTRIBUTION may view other consultants' leads
    if (!allowAllLeadAccess) {
      where.assignedToId = currentUserId;
    } else if (query.assignedToId) {
      where.assignedToId = query.assignedToId;
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.priority) {
      where.priority = query.priority;
    }

    // Only Admin, Management, or LEAD_SOURCES_ADS can filter by sourceType
    if (query.sourceType && allowLeadSources) {
      where.sourceType = query.sourceType;
    }

    if (query.search) {
      const s = query.search.trim();
      where.OR = [
        { customerName: { contains: s, mode: 'insensitive' } },
        { phoneNumber: { contains: s } },
        { city: { contains: s, mode: 'insensitive' } },
        { leadCode: { contains: s, mode: 'insensitive' } },
      ];
    }

    const [total, leads] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.findMany({
        where,
        skip,
        take: limit,
        orderBy: [
          { createdAt: 'desc' },
          { assignedAt: { sort: 'desc', nulls: 'last' } },
          { leadCode: 'desc' },
        ],
        include: {
          assignedTo: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          source: allowLeadSources,
          createdBy: allowLeadSources
            ? { select: { id: true, employeeCode: true, firstName: true, lastName: true } }
            : false,
          callLogs: {
            take: 3,
            orderBy: { calledAt: 'desc' },
          },
          followUps: {
            where: { status: 'SCHEDULED' },
            take: 1,
            orderBy: { scheduledTime: 'asc' },
          },
          approvalRequests: {
            where: { decision: null },
            take: 1,
            orderBy: { updatedAt: 'desc' },
            select: {
              id: true,
              officerNotes: true,
              createdAt: true,
              updatedAt: true,
              officer: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          },
        },
      }),
    ]);

    // Enrich leads with linked latest order & auto-reconcile stale APPROVED/CONVERTED leads whose orders were all rejected/cancelled
    let enrichedLeads: any[] = leads;
    if (leads.length > 0 && this.prisma.order?.findMany) {
      try {
        const leadIds = leads.map((l) => l.id);
        const rawPhones = leads.map((l) => l.phoneNumber).filter(Boolean);
        const digitPhones = rawPhones
          .map((p) => String(p).replace(/\D/g, '').slice(-10))
          .filter((d) => d.length === 10);

        const linkedOrders = await this.prisma.order.findMany({
          where: {
            OR: [
              { customer: { convertedFromId: { in: leadIds } } },
              ...(rawPhones.length > 0 ? [{ customer: { phoneNumber: { in: rawPhones } } }] : []),
              ...(digitPhones.length > 0
                ? [
                    { customer: { phoneNumber: { in: digitPhones } } },
                    { customer: { phoneNumber: { in: digitPhones.map((d) => `+91${d}`) } } },
                  ]
                : []),
            ],
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            notes: true,
            createdAt: true,
            updatedAt: true,
            customer: {
              select: {
                convertedFromId: true,
                phoneNumber: true,
              },
            },
            shipment: {
              select: {
                status: true,
                trackingAwb: true,
                delhiveryInstructions: true,
                delhiveryNslCode: true,
              },
            },
          },
        });

        const leadById = new Map<string, any>(leads.map((l) => [l.id, l]));
        const ordersByLeadId = new Map<string, any[]>();
        const leadIdByPhoneDigits = new Map<string, string[]>();
        for (const l of leads) {
          const digits = String(l.phoneNumber || '').replace(/\D/g, '').slice(-10);
          if (digits.length === 10) {
            const list = leadIdByPhoneDigits.get(digits) || [];
            list.push(l.id);
            leadIdByPhoneDigits.set(digits, list);
          }
        }

        const pushOrder = (lid: string, ord: any, isExplicitLink: boolean) => {
          const targetLead = leadById.get(lid);
          if (!targetLead) return;
          // For phone-matched orders (not explicitly linked via convertedFromId or [LEAD:id]),
          // only correlate orders created on or after this lead's createdAt so old cancelled
          // orders never taint a repeat customer's brand-new inquiry!
          if (!isExplicitLink && targetLead.createdAt && ord.createdAt) {
            const leadTs = new Date(targetLead.createdAt).getTime();
            const ordTs = new Date(ord.createdAt).getTime();
            if (!isNaN(leadTs) && !isNaN(ordTs) && ordTs < leadTs - 5 * 60 * 1000) {
              return;
            }
          }
          const arr = ordersByLeadId.get(lid) || [];
          if (!arr.some((x) => x.id === ord.id)) {
            arr.push(ord);
            ordersByLeadId.set(lid, arr);
          }
        };

        for (const ord of linkedOrders) {
          if (ord.customer?.convertedFromId) {
            pushOrder(ord.customer.convertedFromId, ord, true);
          }
          if (ord.notes) {
            const m = ord.notes.match(/\[LEAD:([0-9a-f-]{36})\]/i);
            if (m?.[1]) pushOrder(m[1], ord, true);
          }
          const cDigits = String(ord.customer?.phoneNumber || '').replace(/\D/g, '').slice(-10);
          if (cDigits.length === 10) {
            const matchedLeadIds = leadIdByPhoneDigits.get(cDigits) || [];
            for (const lid of matchedLeadIds) {
              pushOrder(lid, ord, false);
            }
          }
        }

        enrichedLeads = leads.map((lead) => {
          const relOrders = ordersByLeadId.get(lead.id) || [];
          const activeOrder = relOrders.find(
            (o) =>
              o.status !== OrderStatus.CANCELLED &&
              o.status !== OrderStatus.RETURNED &&
              o.shipment?.status !== 'CANCELLED',
          );
          const latest = activeOrder || relOrders[0] || null;
          const hasActiveOrder = Boolean(activeOrder);
          const allOrdersRejectedOrCancelled =
            relOrders.length > 0 &&
            !hasActiveOrder &&
            Boolean(
              latest &&
                (latest.status === OrderStatus.CANCELLED ||
                  latest.status === OrderStatus.RETURNED ||
                  latest.shipment?.status === 'CANCELLED'),
            );

          // Pure read-only status projection (never issue unawaited DB writes inside GET)
          let effectiveStatus = lead.status;
          if (
            allOrdersRejectedOrCancelled &&
            (lead.status === LeadStatus.APPROVED ||
              lead.status === LeadStatus.CONVERTED ||
              lead.status === LeadStatus.APPROVAL_REQUESTED)
          ) {
            effectiveStatus = LeadStatus.REJECTED;
          }

          const openApproval = Array.isArray((lead as any).approvalRequests)
            ? (lead as any).approvalRequests[0] || null
            : null;

          return {
            ...lead,
            status: effectiveStatus,
            hasActiveOrder,
            latestApprovalRequest: openApproval,
            latestOrder: latest
              ? {
                  id: latest.id,
                  orderNumber: latest.orderNumber,
                  status: latest.status,
                  notes: latest.notes,
                  shipmentStatus: latest.shipment?.status || null,
                  trackingAwb: latest.shipment?.trackingAwb || null,
                  delhiveryInstructions: latest.shipment?.delhiveryInstructions || null,
                  delhiveryNslCode: latest.shipment?.delhiveryNslCode || null,
                  createdAt: latest.createdAt,
                  updatedAt: latest.updatedAt,
                }
              : null,
          };
        });
      } catch (enrichErr) {
        this.logger.debug(`Lead order status enrichment skipped: ${enrichErr}`);
      }
    }

    // STRICT INVARIANT: Quarantine marketing sources unless positive allowlist grants LEAD_SOURCES_ADS
    const formattedData = enrichedLeads.map((lead) =>
      allowLeadSources
        ? formatLeadForAdmin(lead)
        : sanitizeLeadForSalesperson(lead),
    );

    return {
      data: formattedData,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Retrieves single lead by ID with strict positive-allowlist Anti-IDOR & source masking
   */
  async findById(
    id: string,
    userRole: RoleType,
    currentUserId: string,
    extraPermissions?: string[],
  ) {
    const allowLeadSources = canViewLeadSources(userRole, extraPermissions);
    const allowClinicalRead = canInspectClinicalLead(userRole, extraPermissions);

    const lead = await this.prisma.lead.findUnique({
      where: { id },
      include: {
        assignedTo: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true, phoneNumber: true },
        },
        source: allowLeadSources,
        createdBy: allowLeadSources
          ? { select: { id: true, employeeCode: true, firstName: true, lastName: true } }
          : false,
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
        pendingReviews: {
          orderBy: { createdAt: 'desc' },
        },
        approvalRequests: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }

    // STRICT INVARIANT (Anti-IDOR): Non-clinical/non-privileged users can only view their own assigned lead
    if (!allowClinicalRead && lead.assignedToId !== currentUserId) {
      this.logger.warn(
        `IDOR Violation attempt: User ${currentUserId} (${userRole}) attempted to view lead ${lead.leadCode} owned by ${lead.assignedToId}`,
      );
      throw new ForbiddenException('Access denied: You are not authorized to view this lead');
    }

    // Quarantine marketing sources/CPL for ALL roles except SUPER_ADMIN, MANAGEMENT, or LEAD_SOURCES_ADS
    return allowLeadSources
      ? formatLeadForAdmin(lead)
      : sanitizeLeadForSalesperson(lead);
  }

  /**
   * Updates permitted lead details
   */
  async updateLead(
    id: string,
    dto: UpdateLeadDto,
    userRole: RoleType,
    currentUserId: string,
    extraPermissions?: string[],
  ) {
    const lead = await this.prisma.lead.findUnique({ where: { id } });
    if (!lead) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }

    const allowAllLeadAccess = canAccessAllLeads(userRole, extraPermissions);
    const allowLeadSources = canViewLeadSources(userRole, extraPermissions);

    // Non-privileged staff can only update their own assigned lead
    if (!allowAllLeadAccess && lead.assignedToId !== currentUserId) {
      throw new ForbiddenException('Access denied: You are not authorized to update this lead');
    }

    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        customerName: dto.customerName?.trim(),
        alternatePhone: dto.alternatePhone ? this.normalizePhoneNumber(dto.alternatePhone) : undefined,
        email: dto.email?.trim().toLowerCase(),
        state: dto.state?.trim(),
        city: dto.city?.trim(),
        address: dto.address?.trim(),
        productInterest: dto.productInterest?.trim(),
        customerRequirements: dto.customerRequirements?.trim(),
        notes: dto.notes?.trim(),
        priority: dto.priority,
      },
    });

    return allowLeadSources
      ? formatLeadForAdmin(updated)
      : sanitizeLeadForSalesperson(updated);
  }

  /**
   * Bulk import historical leads from Excel / CSV spreadsheet
   */
  async bulkImportLeads(
    dto: BulkImportLeadsDto,
    userRole: RoleType,
    currentUserId: string,
    extraPermissions?: string[],
  ) {
    if (!dto.leads || dto.leads.length === 0) {
      return { success: true, count: 0, imported: 0, skipped: 0, errors: [] };
    }

    const allUsers = await this.prisma.user.findMany({
      select: { id: true, employeeCode: true, firstName: true, lastName: true },
    });

    // Batch Pre-fetch: Lookup all existing phones in a single indexed query to prevent N round-trips
    const allPhones = new Set<string>();
    for (const r of dto.leads) {
      const raw = String(r.mobile || '').replace(/[^0-9]/g, '');
      if (raw.length >= 8) {
        const digits = raw.length > 10 ? raw.slice(-10) : raw;
        allPhones.add(digits);
        allPhones.add(`+91${digits}`);
        allPhones.add(`91${digits}`);
      }
    }

    const existingLeads = await this.prisma.lead.findMany({
      where: { phoneNumber: { in: Array.from(allPhones) } },
      select: { phoneNumber: true, leadCode: true },
    });

    const existingPhoneMap = new Map<string, string>();
    for (const el of existingLeads) {
      const digits = el.phoneNumber.replace(/[^0-9]/g, '').slice(-10);
      existingPhoneMap.set(digits, el.leadCode);
    }

    let importedCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];
    const baseLeadCount = await this.prisma.lead.count();
    const year = new Date().getFullYear();

    for (let i = 0; i < dto.leads.length; i++) {
      const row = dto.leads[i];
      try {
        const rawPhone = String(row.mobile || '').replace(/[^0-9]/g, '');
        if (!rawPhone || rawPhone.length < 8) {
          skippedCount++;
          errors.push(`Row ${i + 1}: Missing or invalid mobile number (${row.mobile || 'empty'})`);
          continue;
        }

        const phoneDigits = rawPhone.length > 10 ? rawPhone.slice(-10) : rawPhone;
        const formattedPhone = phoneDigits;

        // Fast in-memory check against pre-fetched indexed database phone set
        const existingCode = existingPhoneMap.get(phoneDigits);
        if (existingCode) {
          skippedCount++;
          errors.push(`Row ${i + 1}: Lead with phone ${formattedPhone} already exists (${existingCode})`);
          continue;
        }
        // Track in map to prevent duplicate entries inside the same imported spreadsheet
        existingPhoneMap.set(phoneDigits, 'CURRENT_BATCH');

        // Resolve Assigned To (SECURITY: ONLY SUPER_ADMIN / MANAGEMENT / LEAD_DISTRIBUTION can assign to other reps)
        let assignedToId: string | null = currentUserId;
        if (canAccessAllLeads(userRole, extraPermissions) && row.agent) {
          const agentQuery = String(row.agent).toLowerCase();
          const matchedUser = allUsers.find(
            (u) =>
              (u.employeeCode && agentQuery.includes(u.employeeCode.toLowerCase())) ||
              (u.firstName && agentQuery.includes(u.firstName.toLowerCase())) ||
              (u.lastName && agentQuery.includes(u.lastName.toLowerCase())),
          );
          if (matchedUser) {
            assignedToId = matchedUser.id;
          }
        }

        // Generate Lead Code (avoid N per-row count() queries)
        const rand = `${Date.now().toString().slice(-4)}${String(i).padStart(2, '0')}`;
        const leadCode =
          row.leadCode?.trim() ||
          `MEL-LEAD-${year}-${String(baseLeadCount + importedCount + 1).padStart(5, '0')}-${rand}`;

        // Resolve Date
        let createdAt = new Date();
        if (row.date) {
          const dateStr = String(row.date).trim();
          const ddmmyyyy = dateStr.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
          if (ddmmyyyy) {
            createdAt = new Date(Number(ddmmyyyy[3]), Number(ddmmyyyy[2]) - 1, Number(ddmmyyyy[1]), 12, 0, 0);
          } else {
            const parsed = new Date(dateStr);
            if (!isNaN(parsed.getTime())) {
              createdAt = parsed;
            }
          }
        }

        // Resolve Source Type
        let sourceType: LeadSourceType = LeadSourceType.MANUAL;
        let customSourceName: string | null = null;
        const rawSourceText = String(row.sourceOfLead || '').trim();
        const srcStr = rawSourceText.toUpperCase();
        if (srcStr.includes('FACEBOOK') || srcStr === 'FB') sourceType = LeadSourceType.FACEBOOK_ADS;
        else if (srcStr === 'RTO' || srcStr.includes('RTO')) sourceType = LeadSourceType.RTO;
        else if (srcStr.includes('REFERENCE') || srcStr.includes('REFERRAL')) sourceType = LeadSourceType.REFERENCE;
        else if (srcStr.includes('RESELL') || srcStr.includes('RECELL')) sourceType = LeadSourceType.RESELL;
        else if (srcStr.includes('INCOMING')) sourceType = LeadSourceType.INCOMING;
        else if (srcStr.includes('WHATSAPP') || srcStr === 'WA') sourceType = LeadSourceType.WHATSAPP;
        else if (srcStr.includes('INSTAGRAM') || srcStr === 'IG') sourceType = LeadSourceType.INSTAGRAM_ADS;
        else if (srcStr.includes('GOOGLE')) sourceType = LeadSourceType.GOOGLE_ADS;
        else if (srcStr.includes('WEBSITE') || srcStr === 'WEB') sourceType = LeadSourceType.WEBSITE;
        else if (srcStr === 'MANUAL') sourceType = LeadSourceType.MANUAL;
        else if (rawSourceText) {
          sourceType = LeadSourceType.OTHER;
          if (srcStr !== 'OTHER') {
            const cleanedOther = rawSourceText
              .replace(/^other\s*[:(-]\s*/i, '')
              .replace(/\)\s*$/, '')
              .trim();
            customSourceName = (cleanedOther || rawSourceText).slice(0, 150);
          }
        }

        // Resolve Status (check negative NOT / REJECT / LOST BEFORE positive INTEREST!)
        let status: LeadStatus = LeadStatus.NEW;
        const stStr = String(row.status || '').toUpperCase();
        if (stStr.includes('CONVERT')) status = LeadStatus.CONVERTED;
        else if (
          stStr.includes('NOT_INTERESTED') ||
          stStr.includes('NOT INTERESTED') ||
          stStr.includes('UNINTEREST') ||
          stStr.includes('LOST') ||
          stStr.includes('REJECT') ||
          /\bNOT\b/.test(stStr)
        ) {
          status = LeadStatus.NOT_INTERESTED;
        } else if (stStr.includes('INTEREST')) {
          status = LeadStatus.INTERESTED;
        } else if (stStr.includes('CONTACT') || stStr.includes('PROGRESS')) {
          status = LeadStatus.CONTACTED;
        }

        await this.prisma.lead.create({
          data: {
            leadCode,
            customerName: (row.customerName || 'Inbound Prospect').trim(),
            phoneNumber: formattedPhone,
            alternatePhone: row.alternateMobile ? String(row.alternateMobile).trim() : null,
            address: row.address ? String(row.address).trim() : null,
            city: row.city ? String(row.city).trim() : null,
            state: row.state ? String(row.state).trim() : null,
            productInterest: row.productInterest || row.disease || 'General Wellness',
            customerRequirements: row.disease ? `Target condition: ${row.disease}` : null,
            sourceType,
            customSourceName,
            status,
            assignedToId,
            createdAt,
          },
        });

        importedCount++;
      } catch (err: any) {
        skippedCount++;
        errors.push(`Row ${i + 1}: ${err.message || 'Error importing lead'}`);
      }
    }

    return {
      success: true,
      total: dto.leads.length,
      imported: importedCount,
      skipped: skippedCount,
      errors: errors.slice(0, 10),
    };
  }
}
