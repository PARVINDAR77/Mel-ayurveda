import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DelhiveryService } from '../delhivery/delhivery.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  OrderStatus,
  RoleType,
  NotificationType,
  InventoryTxType,
  GstCalculationMode,
  ShipmentStatus,
} from '@prisma/client';
import { GenerateInvoiceWithGstDto, UpdateGstConfigDto } from './dto/gst-config.dto';
import {
  calculateGstBreakdown,
  calculateMultiItemGstBreakdown,
  GstModeType,
} from './utils/gst-calculator.util';
import { syncLeadOnOrderRejection } from '../../common/utils/lead-order-sync.util';
import { getIstDayBounds } from '../../common/utils/ist-date.util';
import { isNonDelhiveryPaymentMode } from '../../common/utils/payment-mode.util';
import {
  reserveOrderInventoryIdempotent,
  restockOrderInventoryIdempotent,
} from './utils/inventory-guard.util';
import { canViewAllInvoices } from '../../common/utils/rbac.util';

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);
  private readonly companyHomeState = 'gujarat';

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly delhiveryService?: DelhiveryService,
  ) {}

  /**
   * Returns active BillingTaxConfig (creates singleton row if none exists; gracefully falls back in unit test mocks)
   */
  async getGstConfig() {
    if (!this.prisma.billingTaxConfig) {
      return {
        id: 'default-gst-config',
        gstMode: GstCalculationMode.EXCLUSIVE,
        defaultGstRate: 12,
        overrideProductGst: true,
        roundOffEnabled: false,
        companyState: 'Gujarat',
        companyGstin: '24AAUCM4880D1Z6',
      };
    }

    let config = await this.prisma.billingTaxConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    if (!config) {
      config = await this.prisma.billingTaxConfig.create({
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
      ...config,
      defaultGstRate: Number(config.defaultGstRate),
    };
  }

  private hasGstControlAccess(user: AuthenticatedUser): boolean {
    if (user.role === RoleType.SUPER_ADMIN || user.role === RoleType.MANAGEMENT) return true;
    const extras = (user as any)?.extraPermissions;
    return Array.isArray(extras) && extras.includes('GST_SETTINGS');
  }

  private isIntraStateCustomer(rawState: string | null | undefined, homeState: string): boolean {
    const cleanHome = (homeState || 'gujarat').trim().toLowerCase();
    const cleanState = (rawState || '').trim().toLowerCase();
    if (!cleanState) return true; // Default domestic home state consistently across generate & recalculate
    if (cleanState === cleanHome || cleanState.includes(cleanHome)) return true;
    if (cleanHome.includes('gujarat') && (cleanState === 'gj' || cleanState === '24')) return true;
    return false;
  }

  /**
   * Super Admin: Updates global GST Plus / Minus policy and optionally recalculates unbilled Billing Queue orders
   */
  async updateGstConfig(dto: UpdateGstConfigDto, user: AuthenticatedUser) {
    if (!this.hasGstControlAccess(user)) {
      throw new ForbiddenException('Only Super Admin, Management, or staff with GST_SETTINGS permission can modify enterprise GST settings.');
    }

    const effectiveRate = dto.gstMode === GstCalculationMode.EXEMPT ? 0 : Number(dto.defaultGstRate);
    const existing = await this.prisma.billingTaxConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    const applyQueue = dto.applyToPendingQueue !== false;

    const result = await this.prisma.$transaction(async (tx) => {
      const savedConfig = existing
        ? await tx.billingTaxConfig.update({
            where: { id: existing.id },
            data: {
              gstMode: dto.gstMode,
              defaultGstRate: effectiveRate,
              overrideProductGst: dto.overrideProductGst ?? existing.overrideProductGst,
              roundOffEnabled: dto.roundOffEnabled ?? existing.roundOffEnabled,
              companyState: dto.companyState?.trim() || existing.companyState,
              companyGstin: dto.companyGstin?.trim() || existing.companyGstin,
              updatedById: user.id,
            },
          })
        : await tx.billingTaxConfig.create({
            data: {
              gstMode: dto.gstMode,
              defaultGstRate: effectiveRate,
              overrideProductGst: dto.overrideProductGst ?? true,
              roundOffEnabled: dto.roundOffEnabled ?? true,
              companyState: dto.companyState?.trim() || 'Gujarat',
              companyGstin: dto.companyGstin?.trim() || '24AAUCM4880D1Z6',
              updatedById: user.id,
            },
          });

      let recalculatedQueueOrdersCount = 0;

      if (applyQueue) {
        const pendingOrders = await tx.order.findMany({
          where: {
            invoice: null,
            status: { in: [OrderStatus.DRAFT, OrderStatus.CONFIRMED, OrderStatus.PROCESSING] },
          },
          include: {
            customer: { select: { state: true } },
            items: { include: { product: { select: { gstRate: true } } } },
          },
        });

        const homeState = (savedConfig.companyState || 'Gujarat').trim().toLowerCase();

        for (const ord of pendingOrders) {
          const isIntraState = (ord.customer?.state || 'Gujarat').trim().toLowerCase().includes(homeState);
          const calc =
            ord.items && ord.items.length > 0
              ? calculateMultiItemGstBreakdown(
                  ord.items.map((it) => ({
                    quantity: it.quantity,
                    unitPrice: Number(it.unitPrice),
                    totalPrice: Number(it.totalPrice),
                    gstRate:
                      it.product?.gstRate !== undefined && it.product?.gstRate !== null
                        ? Number(it.product.gstRate)
                        : Number(savedConfig.defaultGstRate),
                  })),
                  {
                    discountAmount: Number(ord.discountAmount || 0),
                    gstMode: savedConfig.gstMode as GstModeType,
                    overrideGstRate: savedConfig.overrideProductGst
                      ? Number(savedConfig.defaultGstRate)
                      : undefined,
                    isIntraState,
                    roundOffEnabled: savedConfig.roundOffEnabled,
                  },
                )
              : calculateGstBreakdown({
                  agreedSubtotal: Number(ord.subtotal),
                  discountAmount: Number(ord.discountAmount || 0),
                  gstMode: savedConfig.gstMode as GstModeType,
                  gstRate: Number(savedConfig.defaultGstRate),
                  isIntraState,
                  roundOffEnabled: savedConfig.roundOffEnabled,
                });

          if ('items' in calc && Array.isArray(calc.items) && ord.items?.length) {
            for (let i = 0; i < ord.items.length; i++) {
              const lineCalc = calc.items[i];
              if (lineCalc) {
                await tx.orderItem.update({
                  where: { id: ord.items[i].id },
                  data: {
                    gstRate: lineCalc.gstRate,
                    taxableAmount: lineCalc.taxableAmount,
                    gstAmount: lineCalc.lineTaxAmount,
                  },
                });
              }
            }
          }

          await tx.order.update({
            where: { id: ord.id },
            data: {
              gstMode: savedConfig.gstMode,
              appliedGstRate: calc.effectiveGstRate,
              taxAmount: calc.totalTax,
              totalAmount: calc.grandTotal,
            },
          });
          recalculatedQueueOrdersCount += 1;
        }
      }

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'GST_CONFIG_UPDATED',
          entityType: 'BillingTaxConfig',
          entityId: savedConfig.id,
          oldState: existing ? (existing as any) : null,
          newState: {
            gstMode: savedConfig.gstMode,
            defaultGstRate: Number(savedConfig.defaultGstRate),
            overrideProductGst: savedConfig.overrideProductGst,
            roundOffEnabled: savedConfig.roundOffEnabled,
            recalculatedQueueOrdersCount,
            updatedBy: user.employeeCode,
          },
        },
      });

      return {
        config: {
          ...savedConfig,
          defaultGstRate: Number(savedConfig.defaultGstRate),
        },
        recalculatedQueueOrdersCount,
      };
    });

    return result;
  }

  /**
   * Generates sequential tax invoice number: MEL-INV-YYYY-XXXXX
   */
  async generateInvoiceNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `MEL-INV-${year}-`;
    const existing = await this.prisma.invoice.findMany({
      where: { invoiceNumber: { startsWith: prefix } },
      select: { invoiceNumber: true },
      orderBy: { issuedAt: 'desc' },
      take: 100,
    });

    let maxNumber = 100; // Baseline starting number
    for (const inv of existing) {
      const numPart = inv.invoiceNumber.replace(prefix, '');
      const parsed = parseInt(numPart, 10);
      if (!isNaN(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }

    const nextNumber = maxNumber + 1;
    return `${prefix}${String(nextNumber).padStart(5, '0')}`;
  }

  /**
   * Generates GST Tax Invoice with GST Plus (+) / GST Minus (-) and CGST/SGST vs IGST bifurcation
   */
  async generateInvoice(
    orderId: string,
    user: AuthenticatedUser,
    overrideDto?: GenerateInvoiceWithGstDto,
  ) {
    const hasManualOverride =
      overrideDto &&
      (overrideDto.gstMode !== undefined ||
        overrideDto.gstRate !== undefined ||
        (overrideDto.manualAdjustment !== undefined && Number(overrideDto.manualAdjustment) !== 0));

    if (hasManualOverride && !this.hasGstControlAccess(user)) {
      throw new ForbiddenException(
        'Only Super Admin, Management, or staff with GST_SETTINGS permission can manually override GST Plus/Minus mode or rate on bills.',
      );
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        invoice: true,
        items: {
          include: {
            product: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }

    if (order.status === OrderStatus.DRAFT) {
      throw new BadRequestException(
        'Cannot generate GST tax invoice for a DRAFT order. Order must be confirmed first.',
      );
    }

    if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.RETURNED) {
      throw new BadRequestException(`Cannot generate invoice for a ${order.status} order`);
    }

    if (order.invoice) {
      throw new ConflictException(
        `Invoice ${order.invoice.invoiceNumber} has already been issued for order ${order.orderNumber}`,
      );
    }

    const gstConfig = await this.getGstConfig();
    const homeState = (gstConfig.companyState || this.companyHomeState).trim().toLowerCase();
    const isIntraState = this.isIntraStateCustomer(order.customer?.state, homeState);

    const chosenMode: GstCalculationMode =
      overrideDto?.gstMode ??
      ((order as any).gstMode as GstCalculationMode | undefined) ??
      (gstConfig.gstMode as GstCalculationMode);

    const defaultRateFromConfigOrProduct =
      !gstConfig.overrideProductGst && order.items?.[0]?.product?.gstRate !== undefined
        ? Number(order.items[0].product.gstRate)
        : Number(gstConfig.defaultGstRate);

    const chosenRate =
      overrideDto?.gstRate !== undefined
        ? Number(overrideDto.gstRate)
        : (order as any).appliedGstRate !== undefined
        ? Number((order as any).appliedGstRate)
        : defaultRateFromConfigOrProduct;

    const chosenRoundOff =
      overrideDto?.roundOffEnabled !== undefined
        ? overrideDto.roundOffEnabled
        : Boolean(gstConfig.roundOffEnabled);

    const explicitOverrideRate =
      overrideDto?.gstRate !== undefined
        ? Number(overrideDto.gstRate)
        : gstConfig.overrideProductGst
        ? Number(gstConfig.defaultGstRate)
        : undefined;

    const calc =
      order.items && order.items.length > 0
        ? calculateMultiItemGstBreakdown(
            order.items.map((it) => ({
              quantity: it.quantity,
              unitPrice: Number(it.unitPrice),
              totalPrice: Number(it.totalPrice),
              mrpPrice: Number(it.product?.mrpPrice || it.unitPrice),
              gstRate:
                it.product?.gstRate !== undefined && it.product?.gstRate !== null
                  ? Number(it.product.gstRate)
                  : Number((it as any).gstRate ?? chosenRate),
            })),
            {
              discountAmount: Number((order as any).discountAmount || 0),
              gstMode: chosenMode as GstModeType,
              overrideGstRate: explicitOverrideRate,
              isIntraState,
              manualAdjustment: Number(overrideDto?.manualAdjustment || 0),
              roundOffEnabled: chosenRoundOff,
            },
          )
        : calculateGstBreakdown({
            agreedSubtotal: Number(order.subtotal),
            discountAmount: Number((order as any).discountAmount || 0),
            gstMode: chosenMode as GstModeType,
            gstRate: chosenRate,
            isIntraState,
            manualAdjustment: Number(overrideDto?.manualAdjustment || 0),
            roundOffEnabled: chosenRoundOff,
          });

    // Retry invoice creation up to 3 times if concurrent billing hits a P2002 invoiceNumber collision
    let createdInvoice: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const invoiceNumber = await this.generateInvoiceNumber();
      try {
        createdInvoice = await this.prisma.$transaction(async (tx) => {
          // 0. Sync per-line GST metadata on OrderItems if items exist
          if ('items' in calc && Array.isArray(calc.items) && order.items?.length && tx.orderItem?.update) {
            for (let i = 0; i < order.items.length; i++) {
              const lineCalc = calc.items[i];
              if (lineCalc) {
                await tx.orderItem.update({
                  where: { id: order.items[i].id },
                  data: {
                    gstRate: lineCalc.gstRate,
                    taxableAmount: lineCalc.taxableAmount,
                    gstAmount: lineCalc.lineTaxAmount,
                  },
                });
              }
            }
          }

          // 1. Create Invoice record with full GST Plus/Minus breakdown
          const invoice = await tx.invoice.create({
            data: {
              invoiceNumber,
              orderId: order.id,
              gstMode: chosenMode,
              gstRate: calc.effectiveGstRate,
              taxableAmount: calc.taxableAmount,
              cgstAmount: calc.cgstAmount,
              sgstAmount: calc.sgstAmount,
              igstAmount: calc.igstAmount,
              manualAdjustment: calc.manualAdjustment,
              roundOffAmount: calc.roundOffAmount,
              totalTax: calc.totalTax,
              grandTotal: calc.grandTotal,
            },
            include: {
              order: {
                include: {
                  customer: true,
                  items: {
                    include: { product: true },
                  },
                },
              },
            },
          });

          // 2. Sync order totals & advance CONFIRMED -> PROCESSING
          await tx.order.update({
            where: { id: order.id },
            data: {
              ...(order.status === OrderStatus.CONFIRMED ? { status: OrderStatus.PROCESSING } : {}),
              gstMode: chosenMode,
              appliedGstRate: calc.effectiveGstRate,
              taxAmount: calc.totalTax,
              totalAmount: calc.grandTotal,
            },
          });

          // 3. Atomically deduct available warehouse inventory (aggregates duplicate SKUs & prevents double deduction)
          await reserveOrderInventoryIdempotent(tx, {
            orderNumber: order.orderNumber,
            items: order.items || [],
            notes: `Billed & deducted for GST Invoice ${invoiceNumber} (Order ${order.orderNumber})`,
            defaultInitialAvailable: 0,
          });

          // 4. Record Audit Log
          await tx.auditLog.create({
            data: {
              userId: user.id,
              action: 'INVOICE_GENERATED',
              entityType: 'Invoice',
              entityId: invoice.id,
              newState: {
                invoiceNumber: invoice.invoiceNumber,
            orderNumber: order.orderNumber,
            gstMode: chosenMode,
            gstRate: calc.effectiveGstRate,
            taxableAmount: calc.taxableAmount,
            manualAdjustment: calc.manualAdjustment,
            taxBifurcation: isIntraState ? 'CGST+SGST' : 'IGST',
            grandTotal: invoice.grandTotal,
            issuedBy: user.employeeCode,
          },
        },
      });

      this.logger.log(
        `Invoice ${invoice.invoiceNumber} generated for order ${order.orderNumber} [${chosenMode} @ ${calc.effectiveGstRate}%]. Taxable: ₹${calc.taxableAmount}, Tax: ₹${calc.totalTax}, Grand Total: ₹${calc.grandTotal}`,
      );

          return invoice;
        });
        break;
      } catch (err: any) {
        const isNumberCollision =
          err?.code === 'P2002' &&
          JSON.stringify(err?.meta?.target || '').includes('invoiceNumber');
        if (!isNumberCollision || attempt === 2) {
          throw err;
        }
      }
    }

    // 5. Real-time alert to Super Admin and Operations Management
    try {
      await this.notificationsService.dispatchToRole(
        [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
        {
          title: `📦 Order ${order.orderNumber} Ready for Dispatch`,
          message: `Tax Invoice ${createdInvoice.invoiceNumber} generated for ${order.customer?.fullName || 'Patient'} (₹${createdInvoice.grandTotal}). Consignment released to Dispatch queue.`,
          type: NotificationType.DISPATCH_UPDATE,
          link: `/management/dispatch`,
        },
      );
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch invoice notification to management: ${notifErr}`);
    }

    // 6. Automatic Delhivery Manifestation & Label Attachment on Billing
    //    (Strictly skipped for Face to Face, Indian Post, and Nandan Courier — label & bill only)
    const nonDelhiveryMode = isNonDelhiveryPaymentMode(order.paymentMode);
    let autoShipment: any = null;
    let delhiveryWarning: string | undefined;
    if (this.delhiveryService && !nonDelhiveryMode) {
      const autoRes = await this.delhiveryService.tryAutoManifestAfterInvoice(order.id, user);
      autoShipment = autoRes?.shipment || null;
      delhiveryWarning = autoRes?.warning;
    }

    if (autoShipment && (createdInvoice as any).order) {
      (createdInvoice as any).order.shipment = autoShipment;
    }

    return {
      ...createdInvoice,
      ...(nonDelhiveryMode ? { nonDelhiveryMode: true } : {}),
      ...(autoShipment ? { shipment: autoShipment } : {}),
      ...(delhiveryWarning ? { delhiveryWarning } : {}),
    };
  }

  /**
   * Bulk Bill Generation + Auto Delhivery Shipping Label Attachment for Billing Queue
   */
  async generateBulkInvoices(orderIds: string[], user: AuthenticatedUser) {
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      throw new BadRequestException('Please select at least one order from the Billing Queue.');
    }

    const invoices: any[] = [];
    const failed: Array<{ orderId: string; error: string }> = [];

    for (const orderId of orderIds) {
      try {
        const inv = await this.generateInvoice(orderId, user);
        invoices.push(inv);
      } catch (err: any) {
        failed.push({
          orderId,
          error: err?.message || 'Failed to generate bill',
        });
      }
    }

    let batchLabels: any = null;
    if (this.delhiveryService && invoices.length > 0) {
      try {
        batchLabels = await this.delhiveryService.getBatchShippingLabels(
          { orderIds: invoices.map((i) => i.orderId), size: 'A4' },
          user,
        );
      } catch (err: any) {
        this.logger.warn(`Batch shipping label aggregation warning: ${err.message}`);
      }
    }

    return {
      totalRequested: orderIds.length,
      generatedCount: invoices.length,
      failedCount: failed.length,
      invoices,
      batchLabels,
      failed,
    };
  }

  /**
   * Super Admin: Recalculate / adjust GST Plus (+) or GST Minus (-) on an existing issued invoice
   */
  async recalculateInvoiceGst(
    invoiceId: string,
    dto: GenerateInvoiceWithGstDto,
    user: AuthenticatedUser,
  ) {
    if (!this.hasGstControlAccess(user)) {
      throw new ForbiddenException('Only Super Admin, Management, or staff with GST_SETTINGS permission can manually adjust GST on an issued bill.');
    }

    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        order: {
          include: {
            customer: true,
            items: { include: { product: true } },
          },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${invoiceId} not found`);
    }

    const lockedOrderStatuses: OrderStatus[] = [
      OrderStatus.CANCELLED,
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
      OrderStatus.RETURNED,
    ];
    if (invoice.order && lockedOrderStatuses.includes(invoice.order.status)) {
      throw new BadRequestException(
        `Cannot recalculate GST on an invoice whose order is already ${invoice.order.status}.`,
      );
    }

    const gstConfig = await this.getGstConfig();
    const homeState = (gstConfig.companyState || this.companyHomeState).trim().toLowerCase();
    const isIntraState = this.isIntraStateCustomer(invoice.order?.customer?.state, homeState);

    const targetMode: GstCalculationMode =
      dto.gstMode ?? invoice.gstMode ?? GstCalculationMode.INCLUSIVE;
    const targetRate =
      dto.gstRate !== undefined ? Number(dto.gstRate) : Number(invoice.gstRate ?? 12);
    const targetManualAdj =
      dto.manualAdjustment !== undefined
        ? Number(dto.manualAdjustment)
        : Number(invoice.manualAdjustment ?? 0);
    const targetRoundOff =
      dto.roundOffEnabled !== undefined ? dto.roundOffEnabled : Boolean(gstConfig.roundOffEnabled);

    const overrideRateForRecalc =
      dto.gstRate !== undefined
        ? targetRate
        : gstConfig.overrideProductGst
        ? Number(gstConfig.defaultGstRate)
        : undefined;

    const calc =
      invoice.order.items && invoice.order.items.length > 0
        ? calculateMultiItemGstBreakdown(
            invoice.order.items.map((it) => ({
              quantity: it.quantity,
              unitPrice: Number(it.unitPrice),
              totalPrice: Number(it.totalPrice),
              mrpPrice: Number(it.product?.mrpPrice || it.unitPrice),
              gstRate:
                it.product?.gstRate !== undefined && it.product?.gstRate !== null
                  ? Number(it.product.gstRate)
                  : targetRate,
            })),
            {
              discountAmount: Number(invoice.order.discountAmount || 0),
              gstMode: targetMode as GstModeType,
              overrideGstRate: overrideRateForRecalc,
              isIntraState,
              manualAdjustment: targetManualAdj,
              roundOffEnabled: targetRoundOff,
            },
          )
        : calculateGstBreakdown({
            agreedSubtotal: Number(invoice.order.subtotal),
            discountAmount: Number(invoice.order.discountAmount || 0),
            gstMode: targetMode as GstModeType,
            gstRate: targetRate,
            isIntraState,
            manualAdjustment: targetManualAdj,
            roundOffEnabled: targetRoundOff,
          });

    const updated = await this.prisma.$transaction(async (tx) => {
      if ('items' in calc && Array.isArray(calc.items) && invoice.order.items?.length && tx.orderItem?.update) {
        for (let i = 0; i < invoice.order.items.length; i++) {
          const lineCalc = calc.items[i];
          if (lineCalc) {
            await tx.orderItem.update({
              where: { id: invoice.order.items[i].id },
              data: {
                gstRate: lineCalc.gstRate,
                taxableAmount: lineCalc.taxableAmount,
                gstAmount: lineCalc.lineTaxAmount,
              },
            });
          }
        }
      }

      const updatedInv = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          gstMode: targetMode,
          gstRate: calc.effectiveGstRate,
          taxableAmount: calc.taxableAmount,
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          manualAdjustment: calc.manualAdjustment,
          roundOffAmount: calc.roundOffAmount,
          totalTax: calc.totalTax,
          grandTotal: calc.grandTotal,
        },
        include: {
          order: {
            include: {
              customer: true,
              items: { include: { product: true } },
            },
          },
        },
      });

      await tx.order.update({
        where: { id: invoice.orderId },
        data: {
          gstMode: targetMode,
          appliedGstRate: calc.effectiveGstRate,
          taxAmount: calc.totalTax,
          totalAmount: calc.grandTotal,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'INVOICE_GST_RECALCULATED',
          entityType: 'Invoice',
          entityId: invoice.id,
          oldState: {
            gstMode: invoice.gstMode,
            gstRate: Number(invoice.gstRate),
            taxableAmount: Number(invoice.taxableAmount),
            totalTax: Number(invoice.totalTax),
            grandTotal: Number(invoice.grandTotal),
          },
          newState: {
            gstMode: targetMode,
            gstRate: calc.effectiveGstRate,
            taxableAmount: calc.taxableAmount,
            manualAdjustment: calc.manualAdjustment,
            totalTax: calc.totalTax,
            grandTotal: calc.grandTotal,
            adjustedBy: user.employeeCode,
          },
        },
      });

      return updatedInv;
    });

    return updated;
  }

  /**
   * Retrieves all invoices
   */
  async findAll(
    page = 1,
    limit = 50,
    search?: string,
    date?: string,
    user?: AuthenticatedUser,
  ) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const skip = (safePage - 1) * safeLimit;
    const where: any = {};

    // Positive allowlist Anti-IDOR: Only SUPER_ADMIN, MANAGEMENT, BILLING_EXECUTIVE, or BILLING_INVOICING see all invoices
    if (user && !canViewAllInvoices(user)) {
      where.order = { createdById: user.id };
    }

    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: 'insensitive' } },
        { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
        { order: { customer: { fullName: { contains: q, mode: 'insensitive' } } } },
        { order: { customer: { phoneNumber: { contains: q } } } },
      ];
    }

    if (date && date.trim()) {
      const bounds = getIstDayBounds(date.trim());
      where.issuedAt = { gte: bounds.start, lte: bounds.end };
    }

    const [total, invoices] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ issuedAt: 'desc' }, { invoiceNumber: 'desc' }],
        include: {
          order: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              notes: true,
              subtotal: true,
              discountAmount: true,
              totalAmount: true,
              paymentMode: true,
              advancePayment: true,
              gstMode: true,
              appliedGstRate: true,
              customer: {
                select: {
                  customerCode: true,
                  fullName: true,
                  phoneNumber: true,
                  address: true,
                  city: true,
                  state: true,
                  pincode: true,
                },
              },
              shipment: {
                select: {
                  id: true,
                  courierPartner: true,
                  trackingAwb: true,
                  shippingMode: true,
                  delhiverySortCode: true,
                  delhiveryDestinationCenter: true,
                  delhiveryRawStatus: true,
                  delhiveryInstructions: true,
                  delhiveryNslCode: true,
                  labelPdfUrl: true,
                  status: true,
                },
              },
              items: {
                include: {
                  product: {
                    select: {
                      id: true,
                      name: true,
                      sku: true,
                      mrpPrice: true,
                      sellingPrice: true,
                      gstRate: true,
                      hsnCode: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    return {
      data: invoices,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  /**
   * Retrieves invoice by order ID
   */
  async findByOrderId(orderId: string, user?: AuthenticatedUser) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { orderId },
      include: {
        order: {
          include: {
            customer: true,
            shipment: true,
            items: {
              include: { product: true },
            },
          },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice for order ID ${orderId} not found`);
    }

    if (user && !canViewAllInvoices(user) && invoice.order?.createdById !== user.id) {
      throw new ForbiddenException('Access denied: You can only view invoices for your own orders');
    }

    return invoice;
  }

  /**
   * Retrieves single invoice by ID
   */
  async findById(id: string, user?: AuthenticatedUser) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        order: {
          include: {
            customer: true,
            shipment: true,
            items: {
              include: { product: true },
            },
          },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }

    if (user && !canViewAllInvoices(user) && invoice.order?.createdById !== user.id) {
      throw new ForbiddenException('Access denied: You can only view invoices for your own orders');
    }

    return invoice;
  }

  /**
   * Retrieves confirmed orders awaiting billing (Approved, but no invoice yet)
   */
  async getBillingQueue(
    page = 1,
    limit = 50,
    search?: string,
    date?: string,
    user?: AuthenticatedUser,
  ) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const skip = (safePage - 1) * safeLimit;
    const where: any = {
      status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING] },
      invoice: null,
      ...(user && !canViewAllInvoices(user) ? { createdById: user.id } : {}),
    };

    if (date && date.trim()) {
      const bounds = getIstDayBounds(date.trim());
      where.createdAt = {
        gte: bounds.start,
        lte: bounds.end,
      };
    }

    if (search && search.trim()) {
      const q = search.trim();
      const phoneDigits = q.replace(/\D/g, '').slice(-10);
      where.OR = [
        { orderNumber: { contains: q, mode: 'insensitive' } },
        { customer: { fullName: { contains: q, mode: 'insensitive' } } },
        { customer: { phoneNumber: { contains: q } } },
        { customer: { alternatePhone: { contains: q } } },
        { customer: { customerCode: { contains: q, mode: 'insensitive' } } },
        { notes: { contains: q, mode: 'insensitive' } },
        ...(phoneDigits ? [{ customer: { phoneNumber: { contains: phoneDigits } } }] : []),
      ];
    }

    const [total, orders] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }, { orderNumber: 'desc' }],
        include: {
          customer: {
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              phoneNumber: true,
              alternatePhone: true,
              address: true,
              city: true,
              state: true,
              pincode: true,
            },
          },
          items: {
            include: {
              product: {
                select: {
                  id: true,
                  name: true,
                  sku: true,
                  sellingPrice: true,
                  mrpPrice: true,
                  gstRate: true,
                  targetDisease: true,
                  dosageForm: true,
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
            },
          },
        },
      }),
    ]);

    return {
      data: orders,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  /**
   * Billing Desk Order Cancellation (Queue OR Billed/Manifested Pre-Pickup) with mandatory remark:
   * - Validates pre-pickup state (blocks if courier already picked up / in-transit / delivered)
   * - Automatically cancels live Delhivery AWB pre-pickup when present
   * - Marks Order & Shipment CANCELLED, records [BILLING CANCELLED by <EMP_CODE>]: <reason>
   * - Idempotently restores reserved warehouse stock back to available
   * - Notifies the exact Salesperson who booked the order + Super Admin & Management
   */
  async cancelOrderFromBilling(
    orderId: string,
    reason: string,
    user: AuthenticatedUser,
  ) {
    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 3) {
      throw new BadRequestException(
        'Please provide a cancellation reason / remark (at least 3 characters).',
      );
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { include: { product: { select: { id: true, name: true, sku: true } } } },
        customer: {
          include: {
            convertedFrom: { select: { id: true, assignedToId: true } },
          },
        },
        invoice: true,
        shipment: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }

    if (
      order.status === OrderStatus.CANCELLED ||
      order.shipment?.status === ShipmentStatus.CANCELLED
    ) {
      throw new BadRequestException(`Order ${order.orderNumber} is already cancelled.`);
    }

    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.RETURNED) {
      throw new BadRequestException(
        `Cannot cancel Order ${order.orderNumber} from Billing Desk because it is already ${order.status}.`,
      );
    }

    const prePickupStatuses: ShipmentStatus[] = [
      ShipmentStatus.MANIFESTED,
      ShipmentStatus.NOT_PICKED,
    ];

    if (order.shipment) {
      if (!prePickupStatuses.includes(order.shipment.status)) {
        throw new BadRequestException(
          `Cannot cancel Order ${order.orderNumber} from Billing Desk because consignment ${order.shipment.trackingAwb} is already ${order.shipment.status.replace(/_/g, ' ')}. Please manage it from Courier Tracking / RTO.`,
        );
      }
    } else if (order.status === OrderStatus.SHIPPED) {
      throw new BadRequestException(
        `Cannot cancel Order ${order.orderNumber} because it is already marked SHIPPED without a pre-pickup shipment record.`,
      );
    }

    // Cancel live Delhivery AWB pre-pickup first so ERP & one.delhivery.com stay 100% synchronized
    let delhiveryResult: {
      attempted: boolean;
      delhiveryCancelled: boolean;
      alreadyCancelled?: boolean;
      message: string;
      response?: any;
    } = {
      attempted: false,
      delhiveryCancelled: false,
      message: 'No Delhivery shipment manifested for this order.',
    };

    const isDelhiveryShipment =
      Boolean(order.shipment?.trackingAwb) &&
      (!order.shipment?.courierPartner ||
        order.shipment.courierPartner.toLowerCase().includes('delhivery'));

    if (order.shipment?.trackingAwb && isDelhiveryShipment && this.delhiveryService) {
      delhiveryResult = await this.delhiveryService.cancelPrePickupWaybillOnDelhivery(
        order.shipment.trackingAwb,
      );
    }

    const cancelRemarkLine = `[BILLING CANCELLED by ${user.employeeCode}]: ${cleanReason}`;
    const existingNotes = order.notes || '';
    const nextNotes = existingNotes.includes(cancelRemarkLine)
      ? existingNotes
      : [existingNotes, cancelRemarkLine].filter(Boolean).join('\n');

    const { cancelledOrder, restockedItems } = await this.prisma.$transaction(async (tx) => {
      // 1. Mark Shipment CANCELLED & store Billing remark when shipment exists
      if (order.shipment) {
        await tx.shipment.update({
          where: { id: order.shipment.id },
          data: {
            status: ShipmentStatus.CANCELLED,
            delhiveryRawStatus: 'Cancelled',
            delhiveryInstructions: `Cancelled by Billing (${user.employeeCode}): ${cleanReason}`,
          },
        });
      }

      // 2. Mark Order CANCELLED & persist structured remark in notes
      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.CANCELLED,
          notes: nextNotes,
        },
      });

      // 2b. Synchronize linked Lead status so Salesperson's "My Assigned Leads" reflects the Billing cancellation
      await syncLeadOnOrderRejection(tx, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderNotes: nextNotes,
        customerId: order.customerId,
        convertedFromId: order.customer?.convertedFromId || order.customer?.convertedFrom?.id || null,
        customerPhone: order.customer?.phoneNumber || null,
        changedById: user.id,
        reason: `Order ${order.orderNumber} cancelled at Billing Desk (${user.employeeCode}): ${cleanReason}`,
      });

      // 3. Idempotent Warehouse Stock Restoration:
      // - Unbilled CONFIRMED orders only restock if an ORDER_RESERVATION actually occurred (prevents phantom stock inflation!)
      // - Billed/Shipped orders restock idempotently (never double-restocks, truncates notes to 255 chars)
      const restocked =
        order.status !== OrderStatus.DRAFT && Array.isArray(order.items)
          ? await restockOrderInventoryIdempotent(tx, {
              orderNumber: order.orderNumber,
              items: order.items,
              notes: `Billing cancelled Order ${order.orderNumber} (${user.employeeCode}): ${cleanReason}`,
              txType: InventoryTxType.ORDER_CANCELLED,
              requirePriorReservation: !order.invoice && order.status === OrderStatus.CONFIRMED,
            })
          : [];

      // 4. Immutable Audit Log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'BILLING_ORDER_CANCELLED',
          entityType: 'Order',
          entityId: order.id,
          oldState: {
            orderStatus: order.status,
            shipmentStatus: order.shipment?.status || null,
            invoiceNumber: order.invoice?.invoiceNumber || null,
            trackingAwb: order.shipment?.trackingAwb || null,
          },
          newState: {
            orderNumber: order.orderNumber,
            orderStatus: OrderStatus.CANCELLED,
            shipmentStatus: order.shipment ? ShipmentStatus.CANCELLED : null,
            invoiceNumber: order.invoice?.invoiceNumber || null,
            trackingAwb: order.shipment?.trackingAwb || null,
            reason: cleanReason,
            cancelledBy: user.employeeCode,
            delhiveryCancelled: delhiveryResult.delhiveryCancelled,
            delhiveryMessage: delhiveryResult.message,
            restockedItems: restocked,
          },
        },
      });

      return { cancelledOrder: updatedOrder, restockedItems: restocked };
    });

    // 5. Real-time notifications to exact Salesperson + Admin / Courier Tracking
    try {
      const clientName = order.customer?.fullName || 'Customer';
      const awbSuffix = order.shipment?.trackingAwb
        ? ` (AWB: ${order.shipment.trackingAwb})`
        : '';

      const salesUserIds = new Set<string>();
      if (order.createdById) salesUserIds.add(order.createdById);
      if (order.customer?.convertedFrom?.assignedToId) {
        salesUserIds.add(order.customer.convertedFrom.assignedToId);
      }

      for (const salesUserId of salesUserIds) {
        await this.notificationsService.createNotification({
          userId: salesUserId,
          title: `❌ Order ${order.orderNumber} Cancelled by Billing`,
          message: `Order for ${clientName}${awbSuffix} was cancelled at Billing Desk (${user.employeeCode}). Reason: ${cleanReason}. Label voided & warehouse stock restored.`,
          type: NotificationType.WARNING,
          link: `/sales/orders?status=CANCELLED`,
        });
      }

      await this.notificationsService.dispatchToRole(
        [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
        {
          title: `❌ Billing Cancelled Order: ${order.orderNumber}`,
          message: `${clientName}${awbSuffix} cancelled by ${user.employeeCode}. Reason: ${cleanReason}. Removed from Dispatch & stock restored.`,
          type: NotificationType.WARNING,
          link: `/billing?tab=history`,
        },
      );
    } catch (notifErr) {
      this.logger.warn(
        `Failed dispatching billing cancellation alerts for ${order.orderNumber}: ${notifErr}`,
      );
    }

    this.logger.log(
      `Order ${order.orderNumber} cancelled from Billing Desk by ${user.employeeCode} (Delhivery cancelled: ${delhiveryResult.delhiveryCancelled}, Restocked SKUs: ${restockedItems.length}). Reason: ${cleanReason}`,
    );

    return {
      cancelled: true,
      orderId: cancelledOrder.id,
      orderNumber: order.orderNumber,
      invoiceNumber: order.invoice?.invoiceNumber || null,
      trackingAwb: order.shipment?.trackingAwb || null,
      reason: cleanReason,
      cancelledBy: user.employeeCode,
      delhiveryCancelled: delhiveryResult.delhiveryCancelled,
      delhiveryMessage: delhiveryResult.message,
      restockedItems,
    };
  }

  /**
   * KPI metrics for the Billing Workspace
   */
  async getBillingStats() {
    const { start: today } = getIstDayBounds();

    const [
      awaitingBillingCount,
      billedTodayCount,
      totalInvoicedRevenue,
      inventoryLevels,
      totalInvoicesCount,
      cancelledInvoicesCount,
      gstConfig,
    ] = await Promise.all([
      this.prisma.order.count({
        where: {
          status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING] },
          invoice: null,
        },
      }),
      this.prisma.invoice.count({
        where: {
          issuedAt: { gte: today },
          order: { status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] } },
        },
      }),
      this.prisma.invoice.aggregate({
        where: {
          order: { status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] } },
        },
        _sum: { grandTotal: true, totalTax: true },
      }),
      this.prisma.inventory.findMany({
        select: { availableQuantity: true, lowStockThreshold: true },
      }),
      this.prisma.invoice.count(),
      this.prisma.invoice.count({
        where: {
          order: { status: OrderStatus.CANCELLED },
        },
      }),
      this.getGstConfig(),
    ]);

    const lowStockAlerts = (inventoryLevels || []).filter(
      (i) => i.availableQuantity <= i.lowStockThreshold,
    ).length;
    const totalInventoryCount = (inventoryLevels || []).length;

    return {
      awaitingBillingCount,
      billedTodayCount,
      totalInvoicedRevenue: Number(totalInvoicedRevenue._sum.grandTotal || 0),
      totalCollectedGst: Number(totalInvoicedRevenue._sum.totalTax || 0),
      lowStockAlerts,
      totalInvoicesCount,
      cancelledInvoicesCount,
      totalInventoryCount,
      gstConfig,
    };
  }
}
