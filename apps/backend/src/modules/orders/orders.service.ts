import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateDraftOrderDto } from './dto/create-draft-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { DecideOrderDto } from './dto/decide-order.dto';
import { OrderQueryDto } from './dto/order-query.dto';
import { BulkImportOrdersDto } from './dto/bulk-import-orders.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  InventoryTxType,
  OrderStatus,
  PaymentMode,
  PaymentStatus,
  FollowUpStatus,
  LeadStatus,
  LeadPriority,
  RoleType,
  NotificationType,
  GstCalculationMode,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import {
  calculateGstBreakdown,
  calculateMultiItemGstBreakdown,
  GstModeType,
} from '../operations/utils/gst-calculator.util';
import { syncLeadOnOrderRejection } from '../../common/utils/lead-order-sync.util';
import { isCodPaymentMode } from '../../common/utils/payment-mode.util';
import { getIstDayBounds } from '../../common/utils/ist-date.util';
import {
  aggregateOrderItemsByProduct,
  fulfillOrderInventoryIdempotent,
  reserveOrderInventoryIdempotent,
  restockOrderInventoryIdempotent,
} from '../operations/utils/inventory-guard.util';
import {
  canAccessAllLeads,
  canApproveOrTransitionOrders,
  canInspectClinicalLead,
  canManageAllLeadFollowUps,
  canManageAllOrders,
  canViewAllCustomerFollowUps,
  canViewLeadSources,
  hasExtraPermission,
  isPrivilegedAdminOrManagement,
  stripInternalOrderTags,
} from '../../common/utils/rbac.util';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private async getActiveGstConfig() {
    if (!this.prisma.billingTaxConfig) {
      return {
        gstMode: GstCalculationMode.EXCLUSIVE,
        defaultGstRate: 12,
        overrideProductGst: false,
        roundOffEnabled: false,
        companyState: 'Gujarat',
      };
    }

    let cfg = await this.prisma.billingTaxConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    if (!cfg) {
      cfg = await this.prisma.billingTaxConfig.create({
        data: {
          gstMode: GstCalculationMode.INCLUSIVE,
          defaultGstRate: 12.0,
          overrideProductGst: false,
          roundOffEnabled: true,
          companyState: 'Gujarat',
          companyGstin: '24AAUCM4880D1Z6',
        },
      });
    }

    return {
      gstMode: cfg.gstMode,
      defaultGstRate: Number(cfg.defaultGstRate),
      overrideProductGst: cfg.overrideProductGst,
      roundOffEnabled: cfg.roundOffEnabled,
      companyState: cfg.companyState || 'Gujarat',
    };
  }

  /**
   * Generates sequential order identifier: MEL-ORD-YYYY-XXXXX
   */
  async generateOrderNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `MEL-ORD-${year}-`;
    const existing = await this.prisma.order.findMany({
      where: { orderNumber: { startsWith: prefix } },
      select: { orderNumber: true },
      orderBy: { orderNumber: 'desc' },
      take: 50,
    });

    let maxNumber = 100; // Baseline start
    for (const o of existing) {
      const numPart = o.orderNumber.replace(prefix, '').trim();
      const parsed = parseInt(numPart, 10);
      if (!isNaN(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }

    let nextNumber = maxNumber + 1;
    let candidate = `${prefix}${String(nextNumber).padStart(5, '0')}`;

    // Safety verification: ensure candidate order token does not exist in database
    let duplicateCheck = await this.prisma.order.findUnique({
      where: { orderNumber: candidate },
    });
    while (duplicateCheck) {
      nextNumber += 1;
      candidate = `${prefix}${String(nextNumber).padStart(5, '0')}`;
      duplicateCheck = await this.prisma.order.findUnique({
        where: { orderNumber: candidate },
      });
    }

    return candidate;
  }

  /**
   * Create a draft order for a verified customer or lead
   */
  async createDraftOrder(dto: CreateDraftOrderDto, user: AuthenticatedUser) {
    // 0. Strictly verify any supplied Customer Care followUpId against the database before granting refill privileges
    let verifiedCareFollowUp: { id: string; customerId: string; assignedToId: string } | null = null;
    if (dto.followUpId) {
      if (this.prisma.customerFollowUp?.findUnique) {
        verifiedCareFollowUp = await this.prisma.customerFollowUp.findUnique({
          where: { id: dto.followUpId },
          select: { id: true, customerId: true, assignedToId: true },
        });
      }
      if (!verifiedCareFollowUp) {
        throw new ForbiddenException(
          'Invalid or unknown Customer Care follow-up reference for refill order creation.',
        );
      }
      if (!canViewAllCustomerFollowUps(user) && verifiedCareFollowUp.assignedToId !== user.id) {
        throw new ForbiddenException(
          'Access denied: You can only create refill orders for Customer Care follow-ups assigned to your desk.',
        );
      }
      if (dto.customerId && verifiedCareFollowUp.customerId !== dto.customerId) {
        throw new ForbiddenException(
          'Access denied: Customer ID does not match the specified Customer Care follow-up.',
        );
      }
      dto.customerId = verifiedCareFollowUp.customerId;
    }

    const hasCareDeskAccess =
      user.role === RoleType.FOLLOWUP_EXECUTIVE ||
      hasExtraPermission(user, 'FOLLOWUP_CARE') ||
      canViewAllCustomerFollowUps(user);

    let hasVerifiedCustomerCareOwnership = Boolean(verifiedCareFollowUp);
    if (
      !hasVerifiedCustomerCareOwnership &&
      dto.isRefill &&
      dto.customerId &&
      hasCareDeskAccess
    ) {
      if (canViewAllCustomerFollowUps(user)) {
        hasVerifiedCustomerCareOwnership = true;
      } else if (this.prisma.customerFollowUp?.findFirst) {
        const assignedFollowUp = await this.prisma.customerFollowUp.findFirst({
          where: { customerId: dto.customerId, assignedToId: user.id },
          select: { id: true },
        });
        hasVerifiedCustomerCareOwnership = Boolean(assignedFollowUp);
      }
      if (!hasVerifiedCustomerCareOwnership) {
        throw new ForbiddenException(
          'Access denied: You can only create refill orders for clients assigned to your Customer Care desk.',
        );
      }
    }

    // STRICT APPROVAL-FIRST PIPELINE: All non-privileged roles MUST originate orders from an assigned Lead,
    // an owned resubmission Follow-Up, or a DB-verified Customer Care refill assignment.
    const isAuthorizedSalesRefill =
      Boolean(verifiedCareFollowUp) ||
      Boolean(dto.isRefill && hasCareDeskAccess && dto.customerId && hasVerifiedCustomerCareOwnership);

    if (
      !canManageAllOrders(user) &&
      !dto.leadId?.trim() &&
      !dto.resubmitFollowUpId &&
      !isAuthorizedSalesRefill
    ) {
      throw new BadRequestException(
        'Sales orders must be created from an assigned Lead via the Approval button so they enter Confirmation Team review first.',
      );
    }

    let customer: any = null;

    if (dto.customerId) {
      customer = await this.prisma.customer.findUnique({
        where: { id: dto.customerId },
      });
    }

    let resubmitFollowUpRecord: any = null;
    const cleanResubmissionReason = dto.resubmissionReason?.trim() || '';
    const cleanResubmissionNotes = dto.resubmissionNotes?.trim() || '';
    const isApprovalResubmission = Boolean(dto.resubmitFollowUpId);

    if (dto.resubmitFollowUpId) {
      if (!cleanResubmissionReason && !cleanResubmissionNotes) {
        throw new BadRequestException(
          'Please provide a particular reason when re-submitting a cancelled/rejected order for approval.',
        );
      }

      if (this.prisma.followUp?.findUnique) {
        resubmitFollowUpRecord = await this.prisma.followUp.findUnique({
          where: { id: dto.resubmitFollowUpId },
        });
        if (!resubmitFollowUpRecord) {
          throw new NotFoundException(
            `Originating follow-up ID ${dto.resubmitFollowUpId} not found`,
          );
        }
        if (
          !canManageAllLeadFollowUps(user) &&
          !canApproveOrTransitionOrders(user) &&
          resubmitFollowUpRecord.assignedToId !== user.id
        ) {
          throw new ForbiddenException(
            'Access denied: You can only re-submit verification-cancelled follow-ups assigned to you.',
          );
        }
        if (dto.leadId && resubmitFollowUpRecord.leadId !== dto.leadId) {
          throw new BadRequestException(
            'Originating follow-up does not match the selected customer lead.',
          );
        }
        if (!dto.leadId && resubmitFollowUpRecord.leadId) {
          dto.leadId = resubmitFollowUpRecord.leadId;
        }
      }
    }

    let leadRecord: any = null;
    if (dto.leadId) {
      leadRecord = await this.prisma.lead.findUnique({
        where: { id: dto.leadId },
      });

      if (!canAccessAllLeads(user) && !canApproveOrTransitionOrders(user)) {
        if (!leadRecord) {
          throw new NotFoundException(
            'Assigned lead not found. Please select a valid lead before submitting an order for approval.',
          );
        }
        // Strict ownership check: rejects BOTH unassigned leads (assignedToId === null) and other reps' leads
        if (leadRecord.assignedToId !== user.id) {
          throw new ForbiddenException(
            'Access denied: You can only create approval orders for your own assigned leads.',
          );
        }
      }
    }

    // Prevent cross-customer tampering when a non-privileged user supplies a customerId alongside a leadId
    if (customer && leadRecord && !canManageAllOrders(user) && !hasVerifiedCustomerCareOwnership) {
      const leadDigits = String(leadRecord.phoneNumber || '').replace(/\D/g, '').slice(-10);
      const custDigits = String(customer.phoneNumber || '').replace(/\D/g, '').slice(-10);
      const matchesLead =
        customer.convertedFromId === leadRecord.id ||
        (leadDigits.length >= 8 && leadDigits === custDigits);
      if (!matchesLead) {
        throw new ForbiddenException(
          'Access denied: Selected customer profile does not belong to the specified lead.',
        );
      }
    }

    // Determine target customer name safely, prioritizing lead's registered patient name to avoid autofill mixups
    let targetCustomerName = leadRecord?.customerName?.trim() || dto.customerName?.trim() || 'Valued Patient';

    if (!customer && (dto.phoneNumber || dto.leadId || leadRecord)) {
      // SECURITY: For non-privileged users creating from a lead, bind phone lookup STRICTLY to the verified lead's
      // phone number so an arbitrary dto.phoneNumber cannot match and overwrite an unrelated existing Customer profile.
      const rawPhone =
        leadRecord && !canManageAllOrders(user)
          ? leadRecord.phoneNumber
          : dto.phoneNumber || leadRecord?.phoneNumber;
      const phoneDigits = rawPhone ? rawPhone.replace(/\D/g, '').slice(-10) : null;

      if (phoneDigits) {
        customer = await this.prisma.customer.findFirst({
          where: {
            OR: [
              ...(rawPhone ? [{ phoneNumber: rawPhone }] : []),
              { phoneNumber: phoneDigits },
              { phoneNumber: `+91${phoneDigits}` },
              ...(dto.leadId ? [{ convertedFromId: dto.leadId }] : []),
            ],
          },
        });
      }

      // Only attach convertedFromId when no existing customer already claims this leadId (prevents @unique collision & cross-lead hijacking)
      let safeLeadLinkForNewOrUnlinked: string | undefined = dto.leadId || undefined;
      if (safeLeadLinkForNewOrUnlinked && (!customer || !customer.convertedFromId)) {
        const existingLeadOwner = await this.prisma.customer.findFirst({
          where: { convertedFromId: safeLeadLinkForNewOrUnlinked },
          select: { id: true },
        });
        if (existingLeadOwner && (!customer || existingLeadOwner.id !== customer.id)) {
          safeLeadLinkForNewOrUnlinked = undefined;
        }
      }

      if (customer) {
        // Sync customer record with latest order / lead details so billing queue shows correct patient details.
        // Never overwrite an existing customer.convertedFromId so repeat-customer leads remain isolated!
        customer = await this.prisma.customer.update({
          where: { id: customer.id },
          data: {
            fullName: targetCustomerName,
            convertedFromId: customer.convertedFromId || safeLeadLinkForNewOrUnlinked,
            alternatePhone: dto.alternatePhone?.trim() || leadRecord?.alternatePhone || customer.alternatePhone,
            address: dto.shippingAddress?.trim() || leadRecord?.address || customer.address,
            city: dto.city?.trim() || leadRecord?.city || customer.city,
            state: dto.state?.trim() || leadRecord?.state || customer.state,
            pincode: dto.pincode?.trim() || customer.pincode,
          },
        });
      } else {
        // Create new customer record
        const count = await this.prisma.customer.count();
        const timestamp = Date.now().toString().slice(-4);
        const customerCode = `MEL-CUST-${String(count + 1).padStart(4, '0')}-${timestamp}`;
        const phoneToSave = phoneDigits || rawPhone || '0000000000';

        try {
          customer = await this.prisma.customer.create({
            data: {
              customerCode,
              fullName: targetCustomerName,
              phoneNumber: phoneToSave,
              alternatePhone: dto.alternatePhone?.trim() || leadRecord?.alternatePhone,
              address: dto.shippingAddress?.trim() || leadRecord?.address,
              city: dto.city?.trim() || leadRecord?.city || 'Gujarat',
              state: dto.state?.trim() || leadRecord?.state || 'Gujarat',
              pincode: dto.pincode?.trim(),
              convertedFromId: safeLeadLinkForNewOrUnlinked,
            },
          });
        } catch (createErr) {
          customer = await this.prisma.customer.findFirst({
            where: {
              OR: [
                { phoneNumber: phoneToSave },
                ...(phoneDigits ? [{ phoneNumber: phoneDigits }, { phoneNumber: `+91${phoneDigits}` }] : []),
              ],
            },
          });
          if (customer) {
            customer = await this.prisma.customer.update({
              where: { id: customer.id },
              data: {
                fullName: targetCustomerName,
                convertedFromId: customer.convertedFromId || safeLeadLinkForNewOrUnlinked,
              },
            });
          } else {
            throw createErr;
          }
        }
      }
    }

    if (!customer) {
      throw new NotFoundException('Customer could not be found or created. Please provide valid customer details or lead ID.');
    }

    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Order must contain at least one formulation item');
    }

    // Fetch and validate all products (by UUID id or by SKU)
    const productKeys = dto.items.map((i) => i.productId);
    const isUuid = (str: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str);
    const uuidKeys = productKeys.filter((k) => isUuid(k));

    let products = await this.prisma.product.findMany({
      where: {
        OR: [
          ...(uuidKeys.length > 0 ? [{ id: { in: uuidKeys } }] : []),
          { sku: { in: productKeys } },
        ],
        isActive: true,
      },
    });

    // Reject unknown/inactive products for all non-SUPER_ADMIN users (prevents unauthorized catalog injection)
    for (const item of dto.items) {
      const found = products.find((p) => p.id === item.productId || p.sku === item.productId);
      if (!found) {
        const isOfficialCatalogSku = /^MEL-[A-Z0-9-]+$/i.test(item.productId);
        if (
          user.role !== RoleType.SUPER_ADMIN ||
          !isOfficialCatalogSku ||
          !this.prisma.productCategory
        ) {
          throw new BadRequestException(`Formulation "${item.productId}" is invalid or inactive`);
        }
        let defaultCategory = await this.prisma.productCategory.findFirst();
        if (!defaultCategory) {
          defaultCategory = await this.prisma.productCategory.create({
            data: { name: 'Ayurvedic Formulations', description: 'Standard Formulations' },
          });
        }
        const createdProduct = await this.prisma.product.create({
          data: {
            sku: item.productId,
            name: item.dosageInstructions?.replace(/^Prescribed for /, '') || 'Ayurvedic Formulation',
            sellingPrice: item.unitPrice || 1850,
            mrpPrice: (item.unitPrice || 1850) * 1.25,
            categoryId: defaultCategory.id,
            isActive: true,
          },
        });
        products.push(createdProduct);
      }
    }

    const productMap = new Map(products.map((p) => [p.id, p]));
    for (const p of products) {
      productMap.set(p.sku, p);
    }

    // Calculate line items, subtotal, and per-item GST using product-defined GST rates (or global override)
    const gstConfig = await this.getActiveGstConfig();
    let subtotal = 0;
    const rawLineInputs: Array<{
      productId: string;
      quantity: number;
      unitPrice: number;
      totalPrice: number;
      mrpPrice: number;
      gstRate: number;
    }> = [];

    for (const item of dto.items) {
      const product = productMap.get(item.productId)!;
      // Allow custom negotiated unitPrice entered by salesperson to close deals
      const unitPrice =
        item.unitPrice !== undefined && item.unitPrice !== null && !isNaN(Number(item.unitPrice)) && Number(item.unitPrice) >= 0
          ? Number(item.unitPrice)
          : Number(product.sellingPrice);
      const totalPrice = unitPrice * item.quantity;
      const productGstRate =
        product.gstRate !== undefined && product.gstRate !== null ? Number(product.gstRate) : 12.0;

      subtotal += totalPrice;

      rawLineInputs.push({
        productId: product.id,
        quantity: item.quantity,
        unitPrice,
        totalPrice,
        mrpPrice: Number(product.mrpPrice || unitPrice),
        gstRate: productGstRate,
      });
    }

    const rawDiscount = dto.discountAmount ? Math.max(0, Number(dto.discountAmount)) : 0;
    const discountAmount = Math.min(subtotal, rawDiscount);
    const isIntraState = (customer.state || 'Gujarat')
      .trim()
      .toLowerCase()
      .includes(gstConfig.companyState.trim().toLowerCase());

    const gstCalc = calculateMultiItemGstBreakdown(rawLineInputs, {
      discountAmount,
      gstMode: gstConfig.gstMode as GstModeType,
      overrideGstRate: gstConfig.overrideProductGst ? gstConfig.defaultGstRate : undefined,
      isIntraState,
      roundOffEnabled: gstConfig.roundOffEnabled,
    });

    const orderItemsData = rawLineInputs.map((line, idx) => ({
      productId: line.productId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      totalPrice: line.totalPrice,
      gstRate: gstCalc.items[idx]?.gstRate ?? line.gstRate,
      taxableAmount: gstCalc.items[idx]?.taxableAmount ?? line.totalPrice,
      gstAmount: gstCalc.items[idx]?.lineTaxAmount ?? 0,
    }));

    const taxAmount = gstCalc.totalTax;
    const totalAmount = gstCalc.grandTotal;
    const allowLeadSourceMetadata = canViewLeadSources(user);

    const resubmissionReasonCode = cleanResubmissionReason || 'RESUBMITTED_BY_SALES';
    const resubmissionSummary = [
      cleanResubmissionReason ? cleanResubmissionReason.replace(/_/g, ' ') : '',
      cleanResubmissionNotes,
    ]
      .filter(Boolean)
      .join(' — ');

    // SECURITY: Strip reserved system tags from user-controlled notes so attackers cannot inject [LEAD:<uuid>]
    const sanitizedUserNotes = stripInternalOrderTags(dto.notes);
    const sanitizedCareNotes = stripInternalOrderTags(dto.customerCareNotes);

    const composedNotes = [
      sanitizedUserNotes || null,
      dto.leadId ? `[LEAD:${dto.leadId}] [LEAD_CUSTOMER:${targetCustomerName}]` : null,
      isApprovalResubmission
        ? `[RESUBMITTED:${resubmissionReasonCode}]${cleanResubmissionNotes ? ` ${cleanResubmissionNotes}` : ''}`
        : null,
      (dto.isRefill || user.role === RoleType.FOLLOWUP_EXECUTIVE) ? `[REFILL_ORDER] [EXECUTIVE:${user.employeeCode}]` : null,
      dto.followUpId ? `[FOLLOWUP:${dto.followUpId}]` : null,
      sanitizedCareNotes ? `[CARE_NOTES:${sanitizedCareNotes}]` : null,
    ].filter(Boolean).join(' | ');

    const orderInclude = {
      items: {
        include: {
          product: {
            select: { id: true, sku: true, name: true, sellingPrice: true, mrpPrice: true, targetDisease: true },
          },
        },
      },
      customer: {
        select: {
          id: true,
          customerCode: true,
          convertedFromId: true,
          fullName: true,
          phoneNumber: true,
          alternatePhone: true,
          address: true,
          city: true,
          state: true,
          pincode: true,
          convertedFrom: {
            select: {
              ...(allowLeadSourceMetadata ? { sourceType: true, customSourceName: true } : {}),
              productInterest: true,
              alternatePhone: true,
              address: true,
            },
          },
        },
      },
    };

    let createdOrder: any;
    for (let attempt = 0; attempt < 3; attempt++) {
      const generatedOrderNumber = await this.generateOrderNumber();
      try {
        createdOrder = await this.prisma.$transaction(async (tx) => {
          // Match an existing DRAFT order STRICTLY belonging to THIS exact leadId (never hijack drafts from a different lead
          // belonging to the same repeat customer). If found (e.g. SEND_BACK, REQUEST_RECTIFICATION, Approval re-verify,
          // or double-click retry), update it idempotently in-place instead of failing with a dead-end 409 Conflict.
          let existingDraftForLead: { id: string; orderNumber: string } | null = null;
          if (dto.leadId && !dto.isRefill && tx.order?.findFirst) {
            existingDraftForLead = await tx.order.findFirst({
              where: {
                status: OrderStatus.DRAFT,
                OR: [
                  { notes: { contains: `[LEAD:${dto.leadId}]` } },
                  {
                    AND: [
                      { customer: { convertedFromId: dto.leadId } },
                      {
                        OR: [
                          { notes: null },
                          { NOT: { notes: { contains: '[LEAD:' } } },
                        ],
                      },
                    ],
                  },
                ],
              },
              orderBy: { createdAt: 'desc' },
              select: { id: true, orderNumber: true },
            });
          }

          const resolvedPaymentMode = dto.paymentMode || PaymentMode.CASH_ON_DELIVERY;
          let resolvedAdvancePayment = 0;
          if (resolvedPaymentMode === PaymentMode.ADVANCE_PAYMENT) {
            const parsedAdv = Number(dto.advancePayment ?? 0);
            if (!Number.isFinite(parsedAdv) || parsedAdv <= 0) {
              throw new BadRequestException(
                'Please enter a valid Advance Payment amount greater than ₹0 when Advance Payment is selected.',
              );
            }
            if (totalAmount > 0 && parsedAdv > Number(totalAmount.toFixed(2))) {
              throw new BadRequestException(
                `Advance Payment (₹${parsedAdv.toFixed(2)}) cannot exceed the Final Agreed Payable total (₹${totalAmount.toFixed(2)}).`,
              );
            }
            resolvedAdvancePayment = Number(parsedAdv.toFixed(2));
          }

          let order: any;
          if (existingDraftForLead) {
            if (tx.orderItem?.deleteMany) {
              await tx.orderItem.deleteMany({
                where: { orderId: existingDraftForLead.id },
              });
            }
            order = await tx.order.update({
              where: { id: existingDraftForLead.id },
              data: {
                customerId: customer.id,
                subtotal: Number(subtotal.toFixed(2)),
                discountAmount: Number(discountAmount.toFixed(2)),
                taxAmount: Number(taxAmount.toFixed(2)),
                totalAmount: Number(totalAmount.toFixed(2)),
                gstMode: gstConfig.gstMode,
                appliedGstRate: gstCalc.effectiveGstRate,
                paymentMode: resolvedPaymentMode,
                advancePayment: resolvedAdvancePayment,
                paymentStatus: PaymentStatus.PENDING,
                notes: composedNotes,
                items: {
                  create: orderItemsData,
                },
              } as any,
              include: orderInclude,
            });
          } else {
            const isAdminOrApprover =
              user.role === RoleType.APPROVAL_OFFICER ||
              user.role === RoleType.PENDING_REVIEWER ||
              user.role === RoleType.SUPER_ADMIN ||
              user.role === RoleType.MANAGEMENT;
            const orderOwnerId =
              isAdminOrApprover && leadRecord?.assignedToId
                ? leadRecord.assignedToId
                : user.id;

            order = await tx.order.create({
              data: {
                orderNumber: generatedOrderNumber,
                customerId: customer.id,
                createdById: orderOwnerId,
                status: OrderStatus.DRAFT,
                subtotal: Number(subtotal.toFixed(2)),
                discountAmount: Number(discountAmount.toFixed(2)),
                taxAmount: Number(taxAmount.toFixed(2)),
                totalAmount: Number(totalAmount.toFixed(2)),
                gstMode: gstConfig.gstMode,
                appliedGstRate: gstCalc.effectiveGstRate,
                paymentMode: resolvedPaymentMode,
                advancePayment: resolvedAdvancePayment,
                paymentStatus: PaymentStatus.PENDING,
                notes: composedNotes,
                items: {
                  create: orderItemsData,
                },
              } as any,
              include: orderInclude,
            });
          }

          const activeOrderNumber = order.orderNumber || generatedOrderNumber;

          // 1. If associated with a Lead, advance status to APPROVAL_REQUESTED and route directly to Approval Officer queue
          let targetLeadId = dto.leadId;

          // 2. If created as a Course Refill Order from Customer Care Desk, ensure a Refill Lead & Approval Request exist
          const isRefillOrder = Boolean(dto.isRefill || dto.followUpId || user.role === RoleType.FOLLOWUP_EXECUTIVE);

          if (!targetLeadId && isRefillOrder) {
            if (customer.convertedFromId) {
              targetLeadId = customer.convertedFromId;
            } else {
              // Create dedicated Refill retention lead record
              const timestamp = Date.now().toString().slice(-5);
              const leadCode = `MEL-RFL-${timestamp}`;
              const formulationNames = orderItemsData
                .map((it) => productMap.get(it.productId)?.name || 'Ayurvedic Medication')
                .join(', ');

              const newLead = await tx.lead.create({
                data: {
                  leadCode,
                  customerName: customer.fullName || targetCustomerName,
                  phoneNumber: customer.phoneNumber,
                  alternatePhone: customer.alternatePhone,
                  address: customer.address ? `${customer.address}${customer.pincode ? ` - ${customer.pincode}` : ''}` : undefined,
                  city: customer.city || 'Gujarat',
                  state: customer.state || 'Gujarat',
                  productInterest: `[REFILL] ${formulationNames}`.slice(0, 255),
                  customerRequirements:
                    dto.customerCareNotes ||
                    'Monthly medication refill / course continuation requested by client during post-sales follow-up.',
                  status: LeadStatus.APPROVAL_REQUESTED,
                  assignedToId: user.id,
                  createdById: user.id,
                },
              });
              targetLeadId = newLead.id;

              // Connect customer to this lead if not linked
              await tx.customer.update({
                where: { id: customer.id },
                data: { convertedFromId: newLead.id },
              });
            }
          } else if (!targetLeadId) {
            // Ensure EVERY non-refill DRAFT order (even created without dto.leadId) also links to a Lead
            // so it immediately gets an open ApprovalRequest and appears in Panel 03 Pending Sheet
            if (customer.convertedFromId) {
              targetLeadId = customer.convertedFromId;
            } else if (typeof tx.lead?.findFirst === 'function' && customer.phoneNumber) {
              const rawPhone = String(customer.phoneNumber).trim();
              const digits = rawPhone.replace(/\D/g, '').slice(-10);
              const existingLead = await tx.lead.findFirst({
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
              if (existingLead?.id) {
                targetLeadId = existingLead.id;
              }
            }

            if (!targetLeadId && typeof tx.lead?.create === 'function') {
              const timestamp = Date.now().toString().slice(-5);
              const formulationNames = orderItemsData
                .map((it) => productMap.get(it.productId)?.name || 'Ayurvedic Medication')
                .join(', ');
              const directLead = await tx.lead.create({
                data: {
                  leadCode: `MEL-LEAD-ORD-${timestamp}-${Math.floor(Math.random() * 90 + 10)}`,
                  customerName: customer.fullName || targetCustomerName,
                  phoneNumber: customer.phoneNumber || '0000000000',
                  alternatePhone: customer.alternatePhone,
                  address: customer.address || undefined,
                  city: customer.city || 'Gujarat',
                  state: customer.state || 'Gujarat',
                  productInterest: formulationNames.slice(0, 255) || 'Ayurvedic Formulation',
                  status: LeadStatus.APPROVAL_REQUESTED,
                  assignedToId: order.createdById || user.id,
                  createdById: user.id,
                },
              });
              targetLeadId = directLead.id;
              await tx.customer
                .update({
                  where: { id: customer.id },
                  data: { convertedFromId: directLead.id },
                })
                .catch(() => {});
            }
          }

          if (targetLeadId) {
            const lead = await tx.lead.findUnique({ where: { id: targetLeadId } });
            if (lead) {
              await tx.lead.update({
                where: { id: targetLeadId },
                data: {
                  status: LeadStatus.APPROVAL_REQUESTED,
                  ...(dto.alternatePhone?.trim() ? { alternatePhone: dto.alternatePhone.trim() } : {}),
                  ...(dto.shippingAddress?.trim() ? { address: dto.shippingAddress.trim().slice(0, 500) } : {}),
                  ...(dto.city?.trim() ? { city: dto.city.trim().slice(0, 100) } : {}),
                  ...(dto.state?.trim() ? { state: dto.state.trim().slice(0, 100) } : {}),
                  // Never hijack a lead already assigned to another consultant during refill creation
                  ...(isRefillOrder && !lead.assignedToId ? { assignedToId: user.id } : {}),
                },
              });

              await tx.leadStatusHistory.create({
                data: {
                  leadId: targetLeadId,
                  fromStatus: lead.status,
                  toStatus: LeadStatus.APPROVAL_REQUESTED,
                  changedById: user.id,
                  reason: isApprovalResubmission
                    ? `Order ${activeOrderNumber} (₹${order.totalAmount}) re-submitted for approval by ${user.employeeCode} — Reason: ${resubmissionSummary}`
                    : isRefillOrder
                      ? `Course Refill Order ${activeOrderNumber} (₹${order.totalAmount}) created by ${user.employeeCode} - Forwarded for Doctor Clinical Approval`
                      : `Prescription Order ${activeOrderNumber} (₹${order.totalAmount}) ${existingDraftForLead ? 'updated' : 'created'} by ${user.employeeCode} - Submitted for doctor clinical approval`,
                },
              });

              // Create or link ApprovalRequest for this lead
              const existingApproval = await tx.approvalRequest.findFirst({
                where: { leadId: targetLeadId, decision: null },
              });
              const formulationSummary = orderItemsData
                .map((it) => {
                  const p = productMap.get(it.productId);
                  return `${p?.name || 'Formulation'} (×${it.quantity})`;
                })
                .join(', ');
              const noteText = isApprovalResubmission
                ? `[RESUBMITTED FOR APPROVAL: ${resubmissionReasonCode}] ${cleanResubmissionNotes || 'Updated & re-submitted by sales consultant'} | Formulations: ${formulationSummary} | Order ${activeOrderNumber} (₹${order.totalAmount})`
                : isRefillOrder
                  ? `[REFILL ORDER - COURSE CONTINUATION] Formulations: ${formulationSummary} | Order ${activeOrderNumber} (₹${order.totalAmount})${dto.customerCareNotes ? ` | Care Notes: ${dto.customerCareNotes}` : ''}`
                  : `Formulations: ${formulationSummary} | Order ${activeOrderNumber} (₹${order.totalAmount})`;

              if (!existingApproval) {
                await tx.approvalRequest.create({
                  data: {
                    leadId: targetLeadId,
                    officerNotes: noteText,
                  },
                });
              } else {
                await tx.approvalRequest.update({
                  where: { id: existingApproval.id },
                  data: {
                    officerNotes: noteText,
                  },
                });
              }
            }
          }

          // Auto-complete originating Verification Cancelled Follow-Up upon order re-submission
          if (dto.resubmitFollowUpId && tx.followUp?.update) {
            const resubTag = `[RE-SUBMITTED TO APPROVAL: ${resubmissionReasonCode}] ${cleanResubmissionNotes || `Order ${activeOrderNumber}`}`.slice(0, 180);
            const existingReminder = (resubmitFollowUpRecord?.reminderNotes || '').trim();
            const maxBaseLen = Math.max(0, 495 - resubTag.length);
            const trimmedBase = existingReminder.length > maxBaseLen
              ? `${existingReminder.slice(0, Math.max(0, maxBaseLen - 1))}…`
              : existingReminder;
            const mergedReminderNotes = trimmedBase ? `${trimmedBase}\n${resubTag}` : resubTag;

            await tx.followUp.update({
              where: { id: dto.resubmitFollowUpId },
              data: {
                status: FollowUpStatus.COMPLETED,
                completedAt: new Date(),
                reminderNotes: mergedReminderNotes.slice(0, 500),
              },
            });
          }

          // If created from an active Customer Care follow-up, record consultation log
          if (dto.followUpId) {
            try {
              const followUp = await tx.customerFollowUp.findUnique({ where: { id: dto.followUpId } });
              if (followUp) {
                await tx.customerFollowUpLog.create({
                  data: {
                    followUpId: dto.followUpId,
                    callerId: user.id,
                    disposition: 'CONNECTED_REFILL_WANTED',
                    consultationNotes: `[REFILL CREATED] Customer confirmed course continuation. Prescription Order ${activeOrderNumber} (₹${order.totalAmount}) created and forwarded for Doctor Clinical Approval.${dto.customerCareNotes ? ` Notes: ${dto.customerCareNotes}` : ''}`,
                    refillRequested: true,
                  },
                });
              }
            } catch (logErr) {
              this.logger.warn(`Could not log customer follow-up record for refill order: ${logErr}`);
            }
          }

          await tx.auditLog.create({
            data: {
              userId: user.id,
              action: isApprovalResubmission
                ? 'ORDER_RESUBMITTED_FOR_APPROVAL'
                : existingDraftForLead
                  ? 'ORDER_DRAFT_UPDATED'
                  : 'ORDER_DRAFT_CREATED',
              entityType: 'Order',
              entityId: order.id,
              newState: {
                orderNumber: order.orderNumber,
                totalAmount: order.totalAmount,
                customerCode: customer.customerCode,
                createdBy: user.employeeCode,
                negotiatedDiscount: discountAmount,
                itemCount: dto.items.length,
                ...(isApprovalResubmission
                  ? {
                      resubmitFollowUpId: dto.resubmitFollowUpId,
                      resubmissionReason: resubmissionReasonCode,
                      resubmissionNotes: cleanResubmissionNotes,
                    }
                  : {}),
              },
            },
          });

          this.logger.log(
            `Draft order ${existingDraftForLead ? 'updated' : 'created'}: ${order.orderNumber} for customer ${customer.customerCode}. Total: ₹${order.totalAmount}`,
          );

          return order;
        });
        break;
      } catch (err: any) {
        const isNumberCollision =
          err?.code === 'P2002' &&
          JSON.stringify(err?.meta?.target || '').includes('orderNumber');
        if (!isNumberCollision || attempt === 2) {
          throw err;
        }
      }
    }

    // Dispatch real-time live notification
    try {
      if (isApprovalResubmission) {
        await this.notificationsService.dispatchToRole(
          [RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN],
          {
            title: '🔄 Re-Submitted Order Awaiting Approval',
            message: `Order ${createdOrder.orderNumber} for ${customer.fullName || customer.customerCode} (₹${createdOrder.totalAmount.toFixed(2)}) was re-submitted by ${user.employeeCode} (${user.firstName}) — Reason: ${resubmissionSummary}.`,
            type: NotificationType.REVIEW_REQUESTED,
            link: '/approval/queue',
          },
        );
      } else if (dto.isRefill || dto.followUpId || user.role === RoleType.FOLLOWUP_EXECUTIVE) {
        await this.notificationsService.dispatchToRole(
          [RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN],
          {
            title: '🔄 Course Refill Order Awaiting Doctor Approval',
            message: `Course Refill Order ${createdOrder.orderNumber} for patient ${customer.fullName || customer.customerCode} (₹${createdOrder.totalAmount.toFixed(2)}) submitted by ${user.employeeCode} (${user.firstName}) for medical clearance.`,
            type: NotificationType.REVIEW_REQUESTED,
            link: '/approval/queue',
          },
        );
      } else if (dto.leadId) {
        await this.notificationsService.dispatchToRole(
          [RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN],
          {
            title: 'New Order Awaiting Clinical Approval',
            message: `Prescription Order ${createdOrder.orderNumber} created for ${customer.fullName || customer.customerCode} (Total: ₹${createdOrder.totalAmount.toFixed(2)}) is awaiting doctor verification.`,
            type: NotificationType.REVIEW_REQUESTED,
            link: '/approval/queue',
          },
        );
      } else {
        await this.notificationsService.dispatchToRole(
          [RoleType.MANAGEMENT, RoleType.SUPER_ADMIN],
          {
            title: 'New Formulation Order Drafted',
            message: `Order ${createdOrder.orderNumber} created for ${customer.fullName || customer.customerCode}. Total: ₹${createdOrder.totalAmount.toFixed(2)}.`,
            type: NotificationType.INFO,
            link: '/management/orders',
          },
        );
      }
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch order notification: ${notifErr}`);
    }

    return createdOrder;
  }

  /**
   * Finalize and confirm order with atomic inventory reservation
   */
  async confirmOrder(orderId: string, user: AuthenticatedUser) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: {
          include: {
            product: true,
          },
        },
        customer: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }

    if (order.status !== OrderStatus.DRAFT) {
      throw new BadRequestException(
        `Only DRAFT orders can be confirmed. Current order status: ${order.status}`,
      );
    }

    const confirmedOrder = await this.prisma.$transaction(async (tx) => {
      // 1. Verify and atomically reserve inventory aggregated by SKU so duplicate lines cannot bypass checks
      const aggregatedItems = aggregateOrderItemsByProduct(order.items);
      for (const line of aggregatedItems) {
        const inventory = await tx.inventory.findUnique({
          where: { productId: line.productId },
        });
        const matchedItem = order.items.find((i) => i.productId === line.productId);

        if (!inventory || inventory.availableQuantity < line.quantity) {
          throw new BadRequestException(
            `Insufficient inventory for ${matchedItem?.product?.name || line.productName} (SKU: ${matchedItem?.product?.sku || line.productId}). Available: ${inventory?.availableQuantity || 0}, Required: ${line.quantity}`,
          );
        }

        const newAvailable = inventory.availableQuantity - line.quantity;
        const newReserved = inventory.reservedQuantity + line.quantity;

        // Decrement available, increment reserved
        await tx.inventory.update({
          where: { id: inventory.id },
          data: {
            availableQuantity: newAvailable,
            reservedQuantity: newReserved,
          },
        });

        // Record inventory ledger transaction
        await tx.inventoryTransaction.create({
          data: {
            inventoryId: inventory.id,
            type: InventoryTxType.ORDER_RESERVATION,
            quantity: line.quantity,
            balanceAfter: newAvailable,
            notes: `Atomic reservation for Order ${order.orderNumber}`.slice(0, 255),
          },
        });
      }

      // 2. Update order status to CONFIRMED
      const confirmedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.CONFIRMED,
        },
        include: {
          items: {
            include: {
              product: {
                select: { id: true, sku: true, name: true, mrpPrice: true, sellingPrice: true, targetDisease: true },
              },
            },
          },
          customer: true,
        },
      });

      // 3. Automatically transition associated Lead to CONVERTED
      let associatedLead = null;
      if (order.customer?.convertedFromId) {
        associatedLead = await tx.lead.findUnique({
          where: { id: order.customer.convertedFromId },
        });
      } else if (order.customer?.phoneNumber) {
        associatedLead = await tx.lead.findFirst({
          where: { phoneNumber: order.customer.phoneNumber },
          orderBy: { createdAt: 'desc' },
        });
      }

      if (associatedLead && associatedLead.status !== LeadStatus.CONVERTED) {
        await tx.lead.update({
          where: { id: associatedLead.id },
          data: { status: LeadStatus.CONVERTED },
        });

        await tx.leadStatusHistory.create({
          data: {
            leadId: associatedLead.id,
            fromStatus: associatedLead.status,
            toStatus: LeadStatus.CONVERTED,
            changedById: user.id,
            reason: `Order ${order.orderNumber} confirmed by ${user.employeeCode} (${user.role})`,
          },
        });

        if (!order.customer.convertedFromId) {
          await tx.customer.update({
            where: { id: order.customerId },
            data: { convertedFromId: associatedLead.id },
          });
        }
      }

      // 4. Record Audit Log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'ORDER_CONFIRMED',
          entityType: 'Order',
          entityId: order.id,
          newState: {
            orderNumber: order.orderNumber,
            status: OrderStatus.CONFIRMED,
            confirmedBy: user.employeeCode,
          },
        },
      });

      this.logger.log(
        `Order ${order.orderNumber} confirmed by ${user.employeeCode}. Inventory atomically reserved.`,
      );

      return confirmedOrder;
    });

    // Dispatch real-time live notifications for confirmed order
    try {
      // 1. Notify Super Admin and Management
      await this.notificationsService.dispatchToRole(
        [RoleType.SUPER_ADMIN],
        {
          title: 'Order Confirmed & Inventory Reserved',
          message: `Order ${order.orderNumber} confirmed for ${order.customer.fullName || order.customer.customerCode}! Total: ₹${order.totalAmount.toFixed(2)}.`,
          type: NotificationType.ORDER_CONFIRMED,
          link: '/admin/orders',
        },
      );

      // 2. Notify Management / Warehouse for Courier Dispatch
      await this.notificationsService.dispatchToRole(
        [RoleType.MANAGEMENT],
        {
          title: 'Order Confirmed: Ready for Courier Dispatch',
          message: `Order ${order.orderNumber} for ${order.customer.fullName || order.customer.customerCode} is confirmed and waiting for courier dispatch.`,
          type: NotificationType.ORDER_CONFIRMED,
          link: '/management/dispatch',
        },
      );

      // 2. Notify assigned salesperson if associated lead exists
      if (order.customer.convertedFromId) {
        const associatedLead = await this.prisma.lead.findUnique({
          where: { id: order.customer.convertedFromId },
          select: { assignedToId: true, leadCode: true },
        });
        if (associatedLead?.assignedToId) {
          await this.notificationsService.createNotification({
            userId: associatedLead.assignedToId,
            title: 'Commercial Conversion Confirmed!',
            message: `Congratulations! Order ${order.orderNumber} for your lead was confirmed (₹${order.totalAmount.toFixed(2)})!`,
            type: NotificationType.SUCCESS,
            link: '/sales',
          });
        }
      }
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch order confirmation notifications: ${notifErr}`);
    }

    return confirmedOrder;
  }

  /**
   * Retrieves paginated list of orders
   */
  async findAll(query: OrderQueryDto, user?: AuthenticatedUser) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where: any = {};

    // Positive allowlist role scoping: only privileged order managers see all company orders
    const allowLeadSourceMetadata = canViewLeadSources(user);
    const andConditions: any[] = [];
    if (user && !canManageAllOrders(user)) {
      if (user.role === RoleType.FOLLOWUP_EXECUTIVE || hasExtraPermission(user, 'FOLLOWUP_CARE')) {
        andConditions.push({
          OR: [
            { createdById: user.id },
            { customer: { followUps: { some: { assignedToId: user.id } } } },
          ],
        });
      } else {
        andConditions.push({ createdById: user.id });
      }
    } else if (query.createdById) {
      andConditions.push({ createdById: query.createdById });
    }

    if (query.status) {
      andConditions.push({ status: query.status });
    }

    if (query.customerId) {
      andConditions.push({ customerId: query.customerId });
    }

    if (query.search) {
      const s = query.search.trim();
      andConditions.push({
        OR: [
          { orderNumber: { contains: s, mode: 'insensitive' } },
          { customer: { fullName: { contains: s, mode: 'insensitive' } } },
          { customer: { customerCode: { contains: s, mode: 'insensitive' } } },
          { customer: { phoneNumber: { contains: s } } },
        ],
      });
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const [total, orders] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ createdAt: 'desc' }, { orderNumber: 'desc' }],
        include: {
          customer: {
            select: {
              id: true,
              customerCode: true,
              convertedFromId: true,
              fullName: true,
              phoneNumber: true,
              alternatePhone: true,
              address: true,
              city: true,
              state: true,
              pincode: true,
              convertedFrom: {
                select: {
                  ...(allowLeadSourceMetadata ? { sourceType: true, customSourceName: true } : {}),
                  productInterest: true,
                  alternatePhone: true,
                  address: true,
                  approvalRequests: {
                    where: { decision: null },
                    take: 1,
                    orderBy: { updatedAt: 'desc' },
                    select: {
                      id: true,
                      officerNotes: true,
                      updatedAt: true,
                      officer: {
                        select: { employeeCode: true, firstName: true, lastName: true },
                      },
                    },
                  },
                },
              },
            },
          },
          items: {
            include: {
              product: {
                select: { id: true, sku: true, name: true, mrpPrice: true, sellingPrice: true, targetDisease: true },
              },
            },
          },
          createdBy: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          invoice: {
            select: { id: true, invoiceNumber: true, grandTotal: true },
          },
          shipment: {
            select: {
              id: true,
              trackingAwb: true,
              courierPartner: true,
              status: true,
              delhiveryRawStatus: true,
              delhiveryInstructions: true,
              delhiveryNslCode: true,
            },
          },
        },
      }),
    ]);

    return {
      data: orders,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Retrieves single order by ID with items, invoice, and shipment
   */
  async findById(id: string, user?: AuthenticatedUser) {
    const canSeeCareAssignments =
      user?.role === RoleType.FOLLOWUP_EXECUTIVE || hasExtraPermission(user, 'FOLLOWUP_CARE');

    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        customer: {
          include: {
            followUps:
              user && !canManageAllOrders(user) && canSeeCareAssignments
                ? { where: { assignedToId: user.id }, select: { id: true }, take: 1 }
                : false,
            convertedFrom: {
              select: {
                id: true,
                leadCode: true,
                approvalRequests: {
                  where: { decision: null },
                  take: 1,
                  orderBy: { updatedAt: 'desc' },
                  select: {
                    id: true,
                    officerNotes: true,
                    updatedAt: true,
                    officer: {
                      select: { employeeCode: true, firstName: true, lastName: true },
                    },
                  },
                },
              },
            },
          },
        },
        items: {
          include: {
            product: {
              include: {
                category: true,
                inventory: true,
              },
            },
          },
        },
        createdBy: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        invoice: true,
        shipment: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${id} not found`);
    }

    if (user && !canManageAllOrders(user)) {
      if (canSeeCareAssignments) {
        if (order.createdById !== user.id && !((order.customer as any)?.followUps?.length > 0)) {
          throw new ForbiddenException('Access denied: You can only view orders for clients assigned to your desk');
        }
      } else if (order.createdById !== user.id) {
        throw new ForbiddenException('Access denied: You can only view your own booked orders');
      }
    }

    return order;
  }

  /**
   * Cancel an order and release reserved stock if confirmed
   */
  async cancelOrder(
    orderId: string,
    reason: string | undefined,
    user: AuthenticatedUser,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true, customer: true, invoice: { select: { id: true } } },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }

    if (
      order.status === OrderStatus.CANCELLED ||
      order.status === OrderStatus.SHIPPED ||
      order.status === OrderStatus.DELIVERED ||
      order.status === OrderStatus.RETURNED
    ) {
      throw new BadRequestException(
        `Cannot cancel order with status ${order.status}`,
      );
    }

    const cancelledResult = await this.prisma.$transaction(async (tx) => {
      // Idempotently release stock ONLY if it was actually reserved/billed (prevents phantom stock inflation)
      if (order.status === OrderStatus.CONFIRMED || order.status === OrderStatus.PROCESSING) {
        await restockOrderInventoryIdempotent(tx, {
          orderNumber: order.orderNumber,
          items: order.items || [],
          notes: `Stock released upon cancellation of Order ${order.orderNumber}`,
          txType: InventoryTxType.ORDER_CANCELLED,
          requirePriorReservation: !order.invoice && order.status === OrderStatus.CONFIRMED,
        });
      }

      const nextNotes = reason
        ? `${order.notes || ''} [Cancelled: ${reason}]`.trim()
        : order.notes;

      const cancelledOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.CANCELLED,
          notes: nextNotes,
        },
      });

      await syncLeadOnOrderRejection(tx, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderNotes: nextNotes,
        customerId: order.customerId,
        convertedFromId: order.customer?.convertedFromId || null,
        customerPhone: order.customer?.phoneNumber || null,
        changedById: user.id,
        reason: `Order ${order.orderNumber} cancelled by ${user.employeeCode} (${user.role})${reason ? `: ${reason}` : ''}`,
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'ORDER_CANCELLED',
          entityType: 'Order',
          entityId: order.id,
          newState: {
            orderNumber: order.orderNumber,
            reason,
            cancelledBy: user.employeeCode,
          },
        },
      });

      return cancelledOrder;
    });

    if (order.createdById && order.createdById !== user.id) {
      try {
        await this.notificationsService.createNotification({
          userId: order.createdById,
          title: `❌ Order ${order.orderNumber} Cancelled`,
          message: `Order ${order.orderNumber} was cancelled by ${user.employeeCode}${reason ? `: "${reason}"` : ''}. Lead status updated in My Assigned Leads.`,
          type: NotificationType.WARNING,
          link: '/sales/leads',
        });
      } catch (err) {
        this.logger.warn(`Failed to dispatch order cancel notification: ${err}`);
      }
    }

    return cancelledResult;
  }

  /**
   * Order Metrics for Management & Super Admin Dashboards
   */
  async getMetrics() {
    const { start: startOfToday } = getIstDayBounds();

    const [
      totalOrders,
      draftOrders,
      confirmedOrders,
      processingOrders,
      shippedOrders,
      deliveredOrders,
      cancelledOrders,
      returnedOrders,
      totalRevenueAgg,
      todayRevenueAgg,
    ] = await Promise.all([
      this.prisma.order.count(),
      this.prisma.order.count({ where: { status: OrderStatus.DRAFT } }),
      this.prisma.order.count({ where: { status: OrderStatus.CONFIRMED } }),
      this.prisma.order.count({ where: { status: OrderStatus.PROCESSING } }),
      this.prisma.order.count({ where: { status: OrderStatus.SHIPPED } }),
      this.prisma.order.count({ where: { status: OrderStatus.DELIVERED } }),
      this.prisma.order.count({ where: { status: OrderStatus.CANCELLED } }),
      this.prisma.order.count({ where: { status: OrderStatus.RETURNED } }),
      this.prisma.order.aggregate({
        where: {
          status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.SHIPPED, OrderStatus.DELIVERED] },
        },
        _sum: { totalAmount: true },
      }),
      this.prisma.order.aggregate({
        where: {
          status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.SHIPPED, OrderStatus.DELIVERED] },
          createdAt: { gte: startOfToday },
        },
        _sum: { totalAmount: true },
      }),
    ]);

    const totalRevenue = Number(totalRevenueAgg._sum.totalAmount || 0);
    const todayRevenue = Number(todayRevenueAgg._sum.totalAmount || 0);

    return {
      totalOrders,
      draftOrders,
      draftCount: draftOrders,
      confirmedOrders,
      confirmedCount: confirmedOrders,
      processingOrders,
      shippedOrders,
      deliveredOrders,
      cancelledOrders,
      returnedOrders,
      totalRevenue,
      todayRevenue,
    };
  }

  /**
   * Retrieve active formulation order linked to a lead or customer
   */
  async findByLeadId(leadId: string, user?: AuthenticatedUser) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
    });
    if (!lead) return null;

    if (user && !canInspectClinicalLead(user) && lead.assignedToId !== user.id) {
      throw new ForbiddenException('Access denied: You can only view orders linked to your own assigned leads');
    }

    const phoneDigits = lead.phoneNumber.replace(/\D/g, '').slice(-10);

    const order = await this.prisma.order.findFirst({
      where: {
        OR: [
          { customer: { convertedFromId: leadId } },
          { customer: { phoneNumber: lead.phoneNumber } },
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

    return order;
  }

  /**
   * Update order attributes, items, quantities, pricing, and capture approver remarks
   */
  async updateOrder(orderId: string, dto: UpdateOrderDto, user: AuthenticatedUser) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { include: { product: true } },
        customer: true,
        createdBy: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }

    // Positive allowlist check: ONLY approval/management roles can edit other users' orders or transition status/paymentStatus
    const canTransitionAndManageOrder = canApproveOrTransitionOrders(user);
    if (!canTransitionAndManageOrder) {
      if (order.createdById !== user.id) {
        throw new ForbiddenException('You can only edit orders created by your desk');
      }
      if (order.status !== OrderStatus.DRAFT) {
        throw new ForbiddenException(
          `Cannot modify order ${order.orderNumber}: edits are locked once status is ${order.status}.`,
        );
      }
    }

    // Cannot edit cancelled or dispatched orders unless Super Admin
    if (order.status === OrderStatus.CANCELLED && user.role !== RoleType.SUPER_ADMIN) {
      throw new BadRequestException('Cannot edit a CANCELLED order');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // 1. If customer info or address updated, persist to BOTH Customer and linked Lead
      // so Billing Queue, GST Tax Invoice, Shipping Label, and Confirm Sheet all stay 100% synced!
      const effectiveCustomerState = dto.state?.trim() || order.customer?.state || 'Gujarat';
      if (
        dto.customerName !== undefined ||
        dto.phoneNumber !== undefined ||
        dto.shippingAddress !== undefined ||
        dto.city !== undefined ||
        dto.state !== undefined ||
        dto.pincode !== undefined ||
        dto.alternatePhone !== undefined
      ) {
        let safePhoneToUpdate: string | undefined = undefined;
        const trimmedPhone = dto.phoneNumber?.trim();
        if (trimmedPhone && trimmedPhone !== order.customer?.phoneNumber) {
          const conflicting = await tx.customer.findFirst({
            where: { phoneNumber: trimmedPhone, id: { not: order.customerId } },
            select: { id: true, fullName: true },
          });
          if (conflicting) {
            throw new ConflictException(
              `Mobile number ${trimmedPhone} is already registered to another customer (${conflicting.fullName || conflicting.id}).`,
            );
          }
          safePhoneToUpdate = trimmedPhone;
        }

        const cleanName = dto.customerName?.trim() || undefined;
        const cleanAlt =
          dto.alternatePhone !== undefined
            ? dto.alternatePhone.trim() || null
            : undefined;
        const cleanAddr = dto.shippingAddress?.trim() || undefined;
        const cleanCity = dto.city?.trim() || undefined;
        const cleanState = dto.state?.trim() || undefined;
        const cleanPin =
          dto.pincode !== undefined
            ? dto.pincode.trim() || null
            : undefined;

        await tx.customer.update({
          where: { id: order.customerId },
          data: {
            fullName: cleanName,
            phoneNumber: safePhoneToUpdate,
            ...(cleanAlt !== undefined ? { alternatePhone: cleanAlt } : {}),
            address: cleanAddr,
            city: cleanCity,
            state: cleanState,
            ...(cleanPin !== undefined ? { pincode: cleanPin } : {}),
          },
        });

        // Sync edited client details onto linked Lead ONLY if authorized for that lead
        const taggedLeadMatch = order.notes?.match(/\[LEAD:([0-9a-f-]{36})\]/i);
        const linkedLeadId = taggedLeadMatch?.[1] || order.customer?.convertedFromId || null;
        if (linkedLeadId && tx.lead?.update) {
          let canSyncLinkedLead = canTransitionAndManageOrder || canAccessAllLeads(user);
          if (!canSyncLinkedLead && tx.lead?.findUnique) {
            const targetLead = await tx.lead.findUnique({
              where: { id: linkedLeadId },
              select: { id: true, assignedToId: true },
            });
            canSyncLinkedLead = Boolean(targetLead && targetLead.assignedToId === user.id);
          }

          if (canSyncLinkedLead) {
            const leadUpdateData: Record<string, any> = {};
            if (cleanName) leadUpdateData.customerName = cleanName.slice(0, 150);
            if (safePhoneToUpdate) leadUpdateData.phoneNumber = safePhoneToUpdate.slice(0, 20);
            if (cleanAlt !== undefined) leadUpdateData.alternatePhone = cleanAlt ? cleanAlt.slice(0, 20) : null;
            if (cleanAddr) leadUpdateData.address = cleanAddr.slice(0, 500);
            if (cleanCity) leadUpdateData.city = cleanCity.slice(0, 100);
            if (cleanState) leadUpdateData.state = cleanState.slice(0, 100);

            if (Object.keys(leadUpdateData).length > 0) {
              await tx.lead
                .update({
                  where: { id: linkedLeadId },
                  data: leadUpdateData,
                })
                .catch(() => {});
            }
          }
        }
      }

      // 2. If items updated, recalculate financial totals
      let subtotal = Number(order.subtotal);
      let taxAmount = Number(order.taxAmount);
      let discountAmount = Math.max(
        0,
        dto.discountAmount !== undefined ? Number(dto.discountAmount) : Number(order.discountAmount),
      );
      let totalAmount = Number(order.totalAmount);

      if (dto.items && dto.items.length > 0) {
        // Delete existing items
        await tx.orderItem.deleteMany({
          where: { orderId: order.id },
        });

        // Fetch products (by UUID id or SKU) and calculate per-item GST totals
        let newSubtotal = 0;
        const isUuid = (str: string) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str);
        const rawUpdateLines: Array<{
          productId: string;
          quantity: number;
          unitPrice: number;
          totalPrice: number;
          mrpPrice: number;
          gstRate: number;
        }> = [];

        for (const itemDto of dto.items) {
          let product = isUuid(itemDto.productId)
            ? await tx.product.findUnique({ where: { id: itemDto.productId } })
            : await tx.product.findFirst({ where: { sku: itemDto.productId } });

          if (
            !product &&
            user.role === RoleType.SUPER_ADMIN &&
            /^MEL-[A-Z0-9-]+$/i.test(itemDto.productId)
          ) {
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

          const unitPrice = itemDto.unitPrice !== undefined ? Number(itemDto.unitPrice) : Number(product.sellingPrice);
          const lineTotal = Number((unitPrice * itemDto.quantity).toFixed(2));
          newSubtotal += lineTotal;

          rawUpdateLines.push({
            productId: product.id,
            quantity: itemDto.quantity,
            unitPrice,
            totalPrice: lineTotal,
            mrpPrice: Number(product.mrpPrice || unitPrice),
            gstRate: product.gstRate !== undefined && product.gstRate !== null ? Number(product.gstRate) : 12.0,
          });
        }

        subtotal = Number(newSubtotal.toFixed(2));
        discountAmount = Math.min(subtotal, discountAmount);
        const gstCfg = await this.getActiveGstConfig();
        const activeMode = ((order as any).gstMode as GstModeType | undefined) || (gstCfg.gstMode as GstModeType);
        const isIntraState = effectiveCustomerState
          .toLowerCase()
          .includes((gstCfg.companyState || 'Gujarat').trim().toLowerCase());
        const calc = calculateMultiItemGstBreakdown(rawUpdateLines, {
          discountAmount,
          gstMode: activeMode,
          overrideGstRate: gstCfg.overrideProductGst ? gstCfg.defaultGstRate : undefined,
          isIntraState,
          roundOffEnabled: gstCfg.roundOffEnabled,
        });

        await tx.orderItem.createMany({
          data: rawUpdateLines.map((line, idx) => ({
            orderId: order.id,
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            totalPrice: line.totalPrice,
            gstRate: calc.items[idx]?.gstRate ?? line.gstRate,
            taxableAmount: calc.items[idx]?.taxableAmount ?? line.totalPrice,
            gstAmount: calc.items[idx]?.lineTaxAmount ?? 0,
          })),
        });

        taxAmount = calc.totalTax;
        totalAmount = calc.grandTotal;
      } else if (dto.discountAmount !== undefined) {
        discountAmount = Math.min(subtotal, discountAmount);
        const gstCfg = await this.getActiveGstConfig();
        const activeMode = ((order as any).gstMode as GstModeType | undefined) || (gstCfg.gstMode as GstModeType);
        const activeRate =
          (order as any).appliedGstRate !== undefined
            ? Number((order as any).appliedGstRate)
            : gstCfg.defaultGstRate;
        const isIntraState = effectiveCustomerState
          .toLowerCase()
          .includes((gstCfg.companyState || 'Gujarat').trim().toLowerCase());
        const calc = calculateGstBreakdown({
          agreedSubtotal: subtotal,
          discountAmount,
          gstMode: activeMode,
          gstRate: activeRate,
          isIntraState,
          roundOffEnabled: gstCfg.roundOffEnabled,
        });
        taxAmount = calc.totalTax;
        totalAmount = calc.grandTotal;
      }

      // 3. Format notes cleanly: sync [LEAD_CUSTOMER:...] tag if name changed, and retain both notes + approverRemarks
      let formattedNotes = order.notes || '';
      if (dto.customerName?.trim() && formattedNotes.includes('[LEAD_CUSTOMER:')) {
        formattedNotes = formattedNotes.replace(
          /\[LEAD_CUSTOMER:[^\]]+\]/g,
          `[LEAD_CUSTOMER:${dto.customerName.trim()}]`,
        );
      }
      if (dto.notes !== undefined && dto.notes.trim()) {
        // Keep internal [LEAD:...] / [LEAD_CUSTOMER:...] tags and any active [APPROVAL PENDING:...] banner while still DRAFT,
        // and strip any spoofed system tags from incoming user notes.
        const existingPendingLines = (order.notes || '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.startsWith('[APPROVAL PENDING:'));
        const internalTags = (formattedNotes.match(/\[(LEAD|LEAD_CUSTOMER|REFILL_ORDER|EXECUTIVE|FOLLOWUP|RESUBMITTED)[^\]]*\]/g) || []).join(' ');
        const cleanUserNote = stripInternalOrderTags(dto.notes);
        const baseNotes = [cleanUserNote, internalTags].filter(Boolean).join(' | ');
        formattedNotes =
          existingPendingLines.length > 0 && order.status === OrderStatus.DRAFT
            ? `${baseNotes}\n${existingPendingLines[existingPendingLines.length - 1]}`
            : baseNotes;
      }
      if (dto.approverRemarks?.trim()) {
        const timestamp = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
        const remarkEntry = `\n[AMENDMENT by ${user.employeeCode} (${user.role}) - ${timestamp}]: ${dto.approverRemarks.trim()}`;
        formattedNotes = formattedNotes ? `${formattedNotes}${remarkEntry}` : remarkEntry.trim();
      }

      // 4. Update order & lifecycle status transitions ONLY for approval/management roles (positive allowlist)
      let targetPaymentStatus =
        canTransitionAndManageOrder ? dto.paymentStatus || undefined : undefined;
      const targetPaymentRef =
        canTransitionAndManageOrder ? dto.paymentRef || undefined : undefined;
      const targetStatus =
        canTransitionAndManageOrder && dto.status ? dto.status : undefined;

      const effectivePaymentMode = dto.paymentMode || order.paymentMode;
      const existingAdvancePayment = Number((order as any).advancePayment || 0);
      let nextAdvancePayment: number | undefined;
      if (effectivePaymentMode === PaymentMode.ADVANCE_PAYMENT) {
        if (dto.advancePayment !== undefined || dto.paymentMode === PaymentMode.ADVANCE_PAYMENT) {
          const candidateAdv =
            dto.advancePayment !== undefined
              ? Number(dto.advancePayment)
              : existingAdvancePayment;
          if (!Number.isFinite(candidateAdv) || candidateAdv <= 0) {
            throw new BadRequestException(
              'Please enter a valid Advance Payment amount greater than ₹0 when Advance Payment is selected.',
            );
          }
          if (totalAmount > 0 && candidateAdv > Number(totalAmount.toFixed(2))) {
            throw new BadRequestException(
              `Advance Payment (₹${candidateAdv.toFixed(2)}) cannot exceed the order total (₹${totalAmount.toFixed(2)}).`,
            );
          }
          nextAdvancePayment = Number(candidateAdv.toFixed(2));
        }
      } else if (dto.paymentMode !== undefined || dto.advancePayment !== undefined) {
        nextAdvancePayment = 0;
      }

      if (targetStatus === OrderStatus.DELIVERED && isCodPaymentMode(effectivePaymentMode)) {
        targetPaymentStatus = PaymentStatus.PAID;
      }

      // Handle inventory fulfillment if marked DELIVERED (idempotent)
      if (targetStatus === OrderStatus.DELIVERED && order.status !== OrderStatus.DELIVERED) {
        await fulfillOrderInventoryIdempotent(tx, {
          orderNumber: order.orderNumber,
          items: order.items || [],
          notes: `Fulfilled on delivery update for Order ${order.orderNumber}`,
        });
      }

      // Handle inventory reservation if moving from DRAFT to CONFIRMED (idempotent)
      if (targetStatus === OrderStatus.CONFIRMED && order.status === OrderStatus.DRAFT) {
        const itemsToReserve =
          dto.items && dto.items.length > 0
            ? await tx.orderItem.findMany({ where: { orderId: order.id } })
            : order.items;
        await reserveOrderInventoryIdempotent(tx, {
          orderNumber: order.orderNumber,
          items: itemsToReserve || [],
          notes: `Atomic reservation on confirm for Order ${order.orderNumber}`,
        });
      }

      // Handle inventory restoration if moving to CANCELLED or RETURNED from a confirmed/billed/shipped state
      if (
        (targetStatus === OrderStatus.CANCELLED || targetStatus === OrderStatus.RETURNED) &&
        order.status !== targetStatus &&
        order.status !== OrderStatus.DRAFT
      ) {
        await restockOrderInventoryIdempotent(tx, {
          orderNumber: order.orderNumber,
          items: order.items || [],
          notes: `Stock restored on status ${targetStatus} for Order ${order.orderNumber} (${user.employeeCode})`,
          txType:
            targetStatus === OrderStatus.RETURNED
              ? InventoryTxType.RESTOCK
              : InventoryTxType.ORDER_CANCELLED,
          requirePriorReservation: order.status === OrderStatus.CONFIRMED,
        });
      }

      const resOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: targetStatus,
          subtotal,
          taxAmount,
          discountAmount,
          totalAmount,
          paymentMode: dto.paymentMode || undefined,
          ...(nextAdvancePayment !== undefined ? { advancePayment: nextAdvancePayment } : {}),
          paymentStatus: targetPaymentStatus,
          paymentRef: targetPaymentRef,
          notes: formattedNotes || undefined,
        } as any,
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

      // 4b. If status transitioned to CANCELLED or RETURNED from Admin/Management panel, sync Lead status
      if (
        (targetStatus === OrderStatus.CANCELLED || targetStatus === OrderStatus.RETURNED) &&
        order.status !== targetStatus
      ) {
        await syncLeadOnOrderRejection(tx, {
          orderId: order.id,
          orderNumber: order.orderNumber,
          orderNotes: formattedNotes || order.notes,
          customerId: order.customerId,
          convertedFromId: order.customer?.convertedFromId || null,
          customerPhone: order.customer?.phoneNumber || null,
          changedById: user.id,
          reason: `Order ${order.orderNumber} marked ${targetStatus} by ${user.employeeCode} (${user.role})${dto.approverRemarks ? `: ${dto.approverRemarks.trim()}` : ''}`,
        });
      }

      // 4c. When a DRAFT order is edited / re-submitted by Sales (Fix & Re-submit) and remains DRAFT,
      // guarantee an open ApprovalRequest exists so it immediately appears in Panel 03 Pending Sheet
      if (
        order.status === OrderStatus.DRAFT &&
        (!targetStatus || targetStatus === OrderStatus.DRAFT) &&
        user.role === RoleType.SALESPERSON &&
        typeof tx.approvalRequest?.findFirst === 'function' &&
        typeof tx.approvalRequest?.create === 'function'
      ) {
        const leadTagMatch = String(formattedNotes || order.notes || '').match(
          /\[LEAD:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/i,
        );
        const linkedLeadId = leadTagMatch?.[1] || order.customer?.convertedFromId || null;
        if (linkedLeadId) {
          const openReq = await tx.approvalRequest.findFirst({
            where: { leadId: linkedLeadId, decision: null },
            select: { id: true },
          });
          if (!openReq) {
            const formulationSummary = (resOrder.items || [])
              .map((it: any) => `${it.product?.name || 'Formulation'} (×${it.quantity})`)
              .join(', ');
            await tx.lead
              .update({
                where: { id: linkedLeadId },
                data: { status: LeadStatus.APPROVAL_REQUESTED },
              })
              .catch(() => {});
            await tx.approvalRequest.create({
              data: {
                leadId: linkedLeadId,
                officerNotes: `Re-submitted via Fix & Re-submit by ${user.employeeCode} | Formulations: ${formulationSummary || 'Ayurvedic Formulation'} | Order ${order.orderNumber} (₹${totalAmount})`,
              },
            });
          }
        }
      }

      // 5. Audit Log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'ORDER_UPDATED',
          entityType: 'Order',
          entityId: order.id,
          oldState: {
            paymentMode: order.paymentMode,
            advancePayment: existingAdvancePayment,
            totalAmount: Number(order.totalAmount || 0),
          },
          newState: {
            orderNumber: order.orderNumber,
            paymentMode: effectivePaymentMode,
            advancePayment:
              nextAdvancePayment !== undefined ? nextAdvancePayment : existingAdvancePayment,
            totalAmount,
            discountAmount,
            updatedBy: user.employeeCode,
            approverRemarks: dto.approverRemarks || null,
          },
        },
      });

      return resOrder;
    });

    // 6. Real-time notification to salesperson who created the order
    if (order.createdById && order.createdById !== user.id) {
      try {
        await this.notificationsService.createNotification({
          userId: order.createdById,
          title: `✏️ Order ${order.orderNumber} Updated by ${user.employeeCode}`,
          message: dto.approverRemarks
            ? `Approval Authority updated your booked order. Remarks: "${dto.approverRemarks}"`
            : `Order details updated by ${user.employeeCode}. Total: ₹${updated.totalAmount}.`,
          type: NotificationType.INFO,
          link: '/sales/orders',
        });
      } catch (err) {
        this.logger.warn(`Failed to dispatch order update notification: ${err}`);
      }
    }

    return updated;
  }

  /**
   * Decide on order: CONFIRM, REJECT, or REQUEST_RECTIFICATION with structured remarks
   */
  async decideOrder(orderId: string, dto: DecideOrderDto, user: AuthenticatedUser) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { include: { product: true } },
        customer: true,
        createdBy: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }

    if (order.status !== OrderStatus.DRAFT) {
      throw new BadRequestException(
        `Cannot execute order decision on an order in ${order.status} status. Only DRAFT orders can be decided.`,
      );
    }

    const timestamp = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

    if (dto.decision === 'CONFIRM') {
      // Execute confirm logic
      const confirmed = await this.confirmOrder(orderId, user);

      // Append confirmation remarks to notes if provided
      if (dto.remarks?.trim()) {
        const remarkEntry = `\n[CONFIRMED by ${user.employeeCode} (${user.role}) - ${timestamp}]: ${dto.remarks.trim()}`;
        await this.prisma.order.update({
          where: { id: order.id },
          data: { notes: (confirmed.notes || '') + remarkEntry },
        });
      }

      // Notify salesperson
      if (order.createdById && order.createdById !== user.id) {
        try {
          await this.notificationsService.createNotification({
            userId: order.createdById,
            title: `✅ Order ${order.orderNumber} Confirmed!`,
            message: `Approval Authority has verified and confirmed your order. Remarks: "${dto.remarks}". Sent to Courier Dispatch.`,
            type: NotificationType.ORDER_CONFIRMED,
            link: '/sales/orders',
          });
        } catch (err) {
          this.logger.warn(`Failed to dispatch confirm notification: ${err}`);
        }
      }

      return {
        success: true,
        decision: 'CONFIRM',
        message: `Order ${order.orderNumber} successfully confirmed and inventory reserved.`,
        order: confirmed,
      };
    }

    // Otherwise: REJECT or REQUEST_RECTIFICATION
    const isRectification = dto.decision === 'REQUEST_RECTIFICATION';
    const statusNotePrefix = isRectification ? 'RECTIFICATION REQUESTED' : 'ORDER REJECTED';

    const result = await this.prisma.$transaction(async (tx) => {
      // Append remarks to order notes
      const remarkEntry = `\n[${statusNotePrefix} by ${user.employeeCode} (${user.role}) - ${timestamp}]: ${dto.rejectionReason ? `[${dto.rejectionReason}] ` : ''}${dto.remarks.trim()}`;
      const updatedNotes = (order.notes || '') + remarkEntry;

      // If REJECT: mark order as CANCELLED. If REQUEST_RECTIFICATION: keep as DRAFT (ready to fix)
      const targetStatus = isRectification ? OrderStatus.DRAFT : OrderStatus.CANCELLED;

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: targetStatus,
          notes: updatedNotes,
        },
        include: {
          items: { include: { product: true } },
          customer: true,
          createdBy: true,
        },
      });

      // Update associated lead if any: re-open as FOLLOW_UP_REQUIRED so salesperson sees it immediately
      let associatedLead = null;
      if (order.customer.convertedFromId) {
        associatedLead = await tx.lead.findUnique({
          where: { id: order.customer.convertedFromId },
        });
      } else if (order.customer.phoneNumber) {
        associatedLead = await tx.lead.findFirst({
          where: { phoneNumber: order.customer.phoneNumber },
          orderBy: { createdAt: 'desc' },
        });
      }

      if (associatedLead) {
        const nextLeadStatusForDecision = isRectification
          ? LeadStatus.FOLLOW_UP_REQUIRED
          : LeadStatus.REJECTED;

        await tx.lead.update({
          where: { id: associatedLead.id },
          data: {
            status: nextLeadStatusForDecision,
            priority: LeadPriority.URGENT,
          },
        });

        await tx.leadStatusHistory.create({
          data: {
            leadId: associatedLead.id,
            fromStatus: associatedLead.status,
            toStatus: nextLeadStatusForDecision,
            changedById: user.id,
            reason: `Order ${order.orderNumber} ${isRectification ? 'requires rectification' : 'rejected'}: ${dto.remarks.slice(0, 450)}`,
          },
        });
      }

      // Record Audit Log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: isRectification ? 'ORDER_RECTIFICATION_REQUESTED' : 'ORDER_REJECTED',
          entityType: 'Order',
          entityId: order.id,
          newState: {
            orderNumber: order.orderNumber,
            decision: dto.decision,
            reason: dto.rejectionReason || null,
            remarks: dto.remarks,
            decidedBy: user.employeeCode,
          },
        },
      });

      return updatedOrder;
    });

    // Notify booking salesperson
    if (order.createdById) {
      try {
        await this.notificationsService.createNotification({
          userId: order.createdById,
          title: isRectification
            ? `⚠️ Rectification Needed: Order ${order.orderNumber}`
            : `❌ Order ${order.orderNumber} Rejected`,
          message: `Approval Officer ${user.employeeCode} directive: "${dto.remarks}". Click to inspect and fix.`,
          type: NotificationType.WARNING,
          link: '/sales/orders',
        });
      } catch (err) {
        this.logger.warn(`Failed to dispatch rejection notification: ${err}`);
      }
    }

    return {
      success: true,
      decision: dto.decision,
      message: `Order ${order.orderNumber} ${isRectification ? 'marked for rectification' : 'rejected'}. Salesperson notified.`,
      order: result,
    };
  }

  /**
   * Bulk import historical orders from Excel / CSV spreadsheet
   */
  async bulkImportOrders(dto: BulkImportOrdersDto, user: AuthenticatedUser) {
    if (!dto.orders || dto.orders.length === 0) {
      return { success: true, count: 0, imported: 0, skipped: 0, errors: [] };
    }

    const availableProducts = await this.prisma.product.findMany({
      select: { id: true, name: true, sku: true, sellingPrice: true },
    });

    const allUsers = await this.prisma.user.findMany({
      select: { id: true, employeeCode: true, firstName: true, lastName: true },
    });

    let importedCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];

    for (let i = 0; i < dto.orders.length; i++) {
      const row = dto.orders[i];
      try {
        const rawPhone = String(row.mobile || '').replace(/[^0-9]/g, '');
        if (!rawPhone || rawPhone.length < 8) {
          skippedCount++;
          errors.push(`Row ${i + 1}: Missing or invalid mobile number (${row.mobile || 'empty'})`);
          continue;
        }

        const phoneDigits = rawPhone.length > 10 ? rawPhone.slice(-10) : rawPhone;
        const formattedPhone = phoneDigits;

        // 1. Find or create customer
        let customer = await this.prisma.customer.findFirst({
          where: {
            OR: [
              { phoneNumber: formattedPhone },
              { phoneNumber: `+91${formattedPhone}` },
              { phoneNumber: `91${formattedPhone}` },
            ],
          },
        });

        const customerName = (row.customerName || 'Patient').trim();

        if (!customer) {
          const count = await this.prisma.customer.count();
          const timestamp = Date.now().toString().slice(-4);
          const customerCode = `MEL-CUST-${String(count + 1).padStart(4, '0')}-${timestamp}`;

          customer = await this.prisma.customer.create({
            data: {
              customerCode,
              fullName: customerName,
              phoneNumber: formattedPhone,
              alternatePhone: row.alternateMobile ? String(row.alternateMobile).trim() : null,
              address: row.address ? String(row.address).trim() : null,
              city: row.city ? String(row.city).trim() : null,
              state: row.state ? String(row.state).trim() : null,
              pincode: row.pincode ? String(row.pincode).trim() : null,
            },
          });
        } else {
          // Update customer address / details if currently empty
          await this.prisma.customer.update({
            where: { id: customer.id },
            data: {
              fullName: customer.fullName || customerName,
              alternatePhone: customer.alternatePhone || (row.alternateMobile ? String(row.alternateMobile).trim() : null),
              address: customer.address || (row.address ? String(row.address).trim() : null),
              city: customer.city || (row.city ? String(row.city).trim() : null),
              state: customer.state || (row.state ? String(row.state).trim() : null),
              pincode: customer.pincode || (row.pincode ? String(row.pincode).trim() : null),
            },
          });
        }

        // 2. Resolve Agent (creator) — ONLY SUPER_ADMIN / MANAGEMENT can assign arbitrary creator attribution
        const isPrivilegedImporter = isPrivilegedAdminOrManagement(user);
        let creatorId = user.id;
        if (row.agent && isPrivilegedImporter) {
          const agentQuery = String(row.agent).toLowerCase();
          const matchedUser = allUsers.find(
            (u) =>
              (u.employeeCode && agentQuery.includes(u.employeeCode.toLowerCase())) ||
              (u.firstName && agentQuery.includes(u.firstName.toLowerCase())) ||
              (u.lastName && agentQuery.includes(u.lastName.toLowerCase())),
          );
          if (matchedUser) {
            creatorId = matchedUser.id;
          }
        }

        // 3. Resolve Order ID
        let orderNumber = String(row.orderId || '').trim();
        if (orderNumber) {
          const existingOrd = await this.prisma.order.findUnique({
            where: { orderNumber },
          });
          if (existingOrd) {
            orderNumber = `${orderNumber}-${Date.now().toString().slice(-4)}`;
          }
        } else {
          orderNumber = await this.generateOrderNumber();
        }

        // 4. Resolve Order Date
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

        // 5. Resolve Payment Mode
        let paymentMode: PaymentMode = PaymentMode.CASH_ON_DELIVERY;
        const pModeStr = String(row.paymentMode || '').toUpperCase();
        if (
          (pModeStr.includes('INDIA') && pModeStr.includes('POST')) ||
          pModeStr === 'POST' ||
          pModeStr.includes('SPEED POST')
        ) {
          paymentMode = PaymentMode.INDIAN_POST;
        } else if (pModeStr.includes('NANDAN')) {
          paymentMode = PaymentMode.NANDAN_COURIER;
        } else if (pModeStr.includes('FACE') || pModeStr.includes('F2F')) {
          paymentMode = PaymentMode.FACE_TO_FACE;
        } else if (pModeStr.includes('HOLD')) {
          paymentMode = PaymentMode.HOLD;
        } else if (pModeStr.includes('ADVANCE')) {
          paymentMode = PaymentMode.ADVANCE_PAYMENT;
        } else if (pModeStr.includes('UPI')) {
          paymentMode = PaymentMode.UPI;
        } else if (pModeStr.includes('NET_BANKING') || pModeStr.includes('NET BANKING')) {
          paymentMode = PaymentMode.NET_BANKING;
        } else if (pModeStr.includes('CARD')) {
          paymentMode = PaymentMode.CARD;
        } else if (pModeStr.includes('ONLINE') || pModeStr.includes('PREPAID')) {
          paymentMode = PaymentMode.PREPAID;
        }

        // 6. Resolve Status — ONLY SUPER_ADMIN / MANAGEMENT can import non-DRAFT statuses (blocks approval bypass)
        let orderStatus: OrderStatus = isPrivilegedImporter
          ? OrderStatus.CONFIRMED
          : OrderStatus.DRAFT;
        if (isPrivilegedImporter) {
          const stStr = String(row.status || '').toUpperCase();
          if (stStr.includes('DELIVERED')) {
            orderStatus = OrderStatus.DELIVERED;
          } else if (stStr.includes('SHIP') || stStr.includes('TRANSIT')) {
            orderStatus = OrderStatus.SHIPPED;
          } else if (stStr.includes('DRAFT') || stStr.includes('PENDING')) {
            orderStatus = OrderStatus.DRAFT;
          } else if (stStr.includes('CANCEL') || stStr.includes('RTO')) {
            orderStatus = OrderStatus.CANCELLED;
          }
        }

        // 7. Resolve Products
        const orderItemsToCreate: Array<{ productId: string; quantity: number; unitPrice: number; totalPrice: number }> = [];
        const items = row.products && row.products.length > 0 ? row.products : [];

        let totalOrderAmount = Number(row.amount || 0);

        if (items.length > 0) {
          for (const it of items) {
            if (!it.name || !String(it.name).trim()) continue;
            const itNameLower = String(it.name).toLowerCase().trim();
            const qty = Math.max(1, Number(it.quantity) || 1);

            let matchedProduct = availableProducts.find(
              (p) =>
                p.name.toLowerCase() === itNameLower ||
                p.name.toLowerCase().includes(itNameLower) ||
                itNameLower.includes(p.name.toLowerCase()) ||
                (p.sku && p.sku.toLowerCase() === itNameLower),
            );

            if (!matchedProduct && availableProducts.length > 0) {
              matchedProduct = availableProducts[0];
            }

            if (matchedProduct) {
              const uPrice = Number(matchedProduct.sellingPrice || 500);
              orderItemsToCreate.push({
                productId: matchedProduct.id,
                quantity: qty,
                unitPrice: uPrice,
                totalPrice: uPrice * qty,
              });
            }
          }
        }

        if (orderItemsToCreate.length === 0 && availableProducts.length > 0) {
          const defaultProd = availableProducts[0];
          const uPrice = totalOrderAmount > 0 ? totalOrderAmount : Number(defaultProd.sellingPrice || 1000);
          orderItemsToCreate.push({
            productId: defaultProd.id,
            quantity: 1,
            unitPrice: uPrice,
            totalPrice: uPrice,
          });
        }

        if (totalOrderAmount <= 0) {
          totalOrderAmount = orderItemsToCreate.reduce((sum, it) => sum + it.totalPrice, 0);
        }

        const subtotal = totalOrderAmount;
        const taxAmount = 0;

        // 8. Create Order in Database
        const createdImportedOrder = await this.prisma.order.create({
          data: {
            orderNumber,
            customerId: customer.id,
            createdById: creatorId,
            status: orderStatus,
            paymentMode,
            paymentStatus: orderStatus === OrderStatus.DELIVERED ? PaymentStatus.PAID : PaymentStatus.PENDING,
            subtotal,
            taxAmount,
            totalAmount: totalOrderAmount,
            discountAmount: 0,
            notes: `[EXCEL IMPORT] Disease: ${row.disease || 'General'} | Source: ${row.sourceOfLead || 'Tele-Sales'}`,
            createdAt,
            items: {
              create: orderItemsToCreate.map((it) => ({
                productId: it.productId,
                quantity: it.quantity,
                unitPrice: it.unitPrice,
                totalPrice: it.totalPrice,
              })),
            },
          },
        });

        // If imported as DRAFT (awaiting approval), also ensure Lead + open ApprovalRequest so it appears in Pending Sheet
        if (
          orderStatus === OrderStatus.DRAFT &&
          typeof this.prisma.approvalRequest?.create === 'function'
        ) {
          let importLeadId = customer.convertedFromId || null;
          if (!importLeadId && typeof this.prisma.lead?.create === 'function') {
            const randSuffix = `${Date.now().toString().slice(-4)}${String(i).padStart(2, '0')}`;
            const createdLead = await this.prisma.lead.create({
              data: {
                leadCode: `MEL-LEAD-IMP-${randSuffix}-${Math.floor(Math.random() * 90 + 10)}`,
                customerName,
                phoneNumber: formattedPhone,
                alternatePhone: row.alternateMobile ? String(row.alternateMobile).trim() : null,
                address: row.address ? String(row.address).trim() : null,
                city: row.city ? String(row.city).trim() : null,
                state: row.state ? String(row.state).trim() : null,
                productInterest: row.disease || 'Ayurvedic Formulation',
                status: LeadStatus.APPROVAL_REQUESTED,
                assignedToId: creatorId,
                createdById: user.id,
                createdAt,
              },
            });
            importLeadId = createdLead.id;
            await this.prisma.customer
              .update({
                where: { id: customer.id },
                data: { convertedFromId: importLeadId },
              })
              .catch(() => {});
          }
          if (importLeadId) {
            const existingOpen =
              typeof this.prisma.approvalRequest?.findFirst === 'function'
                ? await this.prisma.approvalRequest.findFirst({
                    where: { leadId: importLeadId, decision: null },
                    select: { id: true },
                  })
                : null;
            if (!existingOpen) {
              await this.prisma.approvalRequest.create({
                data: {
                  leadId: importLeadId,
                  officerNotes: `Imported Order ${createdImportedOrder.orderNumber} (₹${totalOrderAmount})`,
                  createdAt,
                },
              });
            }
          }
        }

        importedCount++;
      } catch (err: any) {
        skippedCount++;
        errors.push(`Row ${i + 1}: ${err.message || 'Error importing order'}`);
      }
    }

    return {
      success: true,
      total: dto.orders.length,
      imported: importedCount,
      skipped: skippedCount,
      errors: errors.slice(0, 10),
    };
  }
}
