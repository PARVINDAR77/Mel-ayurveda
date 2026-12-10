import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateShipmentDto } from './dto/create-shipment.dto';
import { UpdateShipmentStatusDto } from './dto/update-shipment-status.dto';
import {
  LogOFDCallDto,
  EscalateToRtoDto,
  CreateShipmentRemarkDto,
  CompleteShipmentRemarkDto,
  SnoozeShipmentRemarkDto,
} from './dto/ofd-calling.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { syncLeadOnOrderRejection } from '../../common/utils/lead-order-sync.util';
import {
  getPaymentModeDisplayName,
  isNonDelhiveryPaymentMode,
} from '../../common/utils/payment-mode.util';
import { isCodPaymentMode } from '../../common/utils/payment-mode.util';
import {
  fulfillOrderInventoryIdempotent,
  restockOrderInventoryIdempotent,
} from './utils/inventory-guard.util';
import {
  InventoryTxType,
  OrderStatus,
  PaymentMode,
  PaymentStatus,
  ShipmentStatus,
  OFDCallStatus,
  ShipmentRemarkStatus,
  NotificationType,
  RoleType,
  ReturnStatus,
  ReturnReason,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Retrieves all confirmed & billed formulation orders awaiting courier dispatch
   * STRICT INVARIANT: Order MUST have an issued tax invoice before appearing in the dispatch queue
   */
  async getReadyOrders() {
    return this.prisma.order.findMany({
      where: {
        status: { in: [OrderStatus.PROCESSING, OrderStatus.CONFIRMED] },
        invoice: { isNot: null },
        shipment: null,
      },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }, { orderNumber: 'desc' }],
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            fullName: true,
            phoneNumber: true,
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
              },
            },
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
  }

  /**
   * List all shipments with order, customer, and invoice details
   */
  async findAll(page = 1, limit = 50, status?: ShipmentStatus, user?: AuthenticatedUser) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const skip = (safePage - 1) * safeLimit;
    const where: any = {};
    if (status) where.status = status;
    // Anti-IDOR: Salespersons only see shipments for orders they booked
    if (user?.role === RoleType.SALESPERSON) {
      where.order = { createdById: user.id };
    }

    const [total, data] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ createdAt: 'desc' }, { dispatchedAt: { sort: 'desc', nulls: 'last' } }],
        include: {
          order: {
            include: {
              customer: {
                select: {
                  id: true,
                  customerCode: true,
                  fullName: true,
                  phoneNumber: true,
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
                    },
                  },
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
          },
          scanEvents: {
            orderBy: { scanDateTime: 'desc' },
            take: 15,
          },
        },
      }),
    ]);

    return {
      data,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  /**
   * Assign courier partner, generate consignment record, and advance order to SHIPPED
   */
  async createShipment(
    orderId: string,
    dto: CreateShipmentDto,
    user: AuthenticatedUser,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        shipment: true,
        customer: {
          include: {
            convertedFrom: true,
          },
        },
        createdBy: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }

    if (order.status === OrderStatus.DRAFT) {
      throw new BadRequestException('Cannot dispatch a DRAFT order. Order must be confirmed first.');
    }

    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot dispatch a CANCELLED order');
    }

    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.RETURNED) {
      throw new BadRequestException(`Cannot dispatch a ${order.status} order`);
    }

    // Invariant: Tax Invoice must be generated in Billing before dispatch
    const orderInvoice = await this.prisma.invoice.findUnique({
      where: { orderId: order.id },
    });
    if (!orderInvoice) {
      throw new BadRequestException(
        'Cannot dispatch order. Tax invoice must be generated in the Billing section before courier consignment.',
      );
    }

    if (order.shipment) {
      throw new ConflictException(
        `Shipment already manifested for order ${order.orderNumber} with AWB ${order.shipment.trackingAwb}`,
      );
    }

    const existingAwb = await this.prisma.shipment.findUnique({
      where: { trackingAwb: dto.trackingAwb.trim() },
    });

    if (existingAwb) {
      throw new ConflictException(
        `Consignment with AWB "${dto.trackingAwb}" already exists in the system`,
      );
    }

    const cleanAwb = dto.trackingAwb.trim();
    const isNonDelhivery = isNonDelhiveryPaymentMode(order.paymentMode);
    const resolvedCourier =
      dto.courierPartner?.trim() ||
      (isNonDelhivery ? getPaymentModeDisplayName(order.paymentMode) : 'Delhivery');
    const resolvedTrackingUrl =
      dto.trackingUrl?.trim() ||
      (!isNonDelhivery && resolvedCourier.toLowerCase().includes('delhivery')
        ? `https://www.delhivery.com/track/package/${cleanAwb}`
        : null);

    const createdShipment = await this.prisma.$transaction(async (tx) => {
      // 1. Create Shipment
      const shipment = await tx.shipment.create({
        data: {
          orderId: order.id,
          courierPartner: resolvedCourier,
          trackingAwb: cleanAwb,
          trackingUrl: resolvedTrackingUrl,
          status: ShipmentStatus.MANIFESTED,
          dispatchedAt: new Date(),
        },
      });

      // 2. Advance Order status to SHIPPED
      await tx.order.update({
        where: { id: order.id },
        data: { status: OrderStatus.SHIPPED },
      });

      // 3. Record Audit Log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'ORDER_DISPATCHED',
          entityType: 'Shipment',
          entityId: shipment.id,
          newState: {
            orderNumber: order.orderNumber,
            courierPartner: shipment.courierPartner,
            trackingAwb: shipment.trackingAwb,
            dispatchedBy: user.employeeCode,
          },
        },
      });

      this.logger.log(
        `Order ${order.orderNumber} dispatched via ${shipment.courierPartner} (AWB: ${shipment.trackingAwb}) by ${user.employeeCode}`,
      );

      return shipment;
    });

    // 4. Send Real-Time Push Notification directly to the Salesperson who closed/booked this deal
    try {
      const salesUserIds = new Set<string>();
      if (order.createdById) {
        salesUserIds.add(order.createdById);
      }
      if (order.customer?.convertedFrom?.assignedToId) {
        salesUserIds.add(order.customer.convertedFrom.assignedToId);
      }
      if (order.customer?.convertedFrom?.createdById) {
        salesUserIds.add(order.customer.convertedFrom.createdById);
      }

      // Also look up any related lead matching the customer's phone number
      if (order.customer?.phoneNumber) {
        const phoneDigits = order.customer.phoneNumber.replace(/\D/g, '').slice(-10);
        const relatedLeads = await this.prisma.lead.findMany({
          where: {
            OR: [
              { phoneNumber: order.customer.phoneNumber },
              { phoneNumber: phoneDigits },
              { phoneNumber: `+91${phoneDigits}` },
            ],
          },
          select: { assignedToId: true, createdById: true },
        });
        for (const ld of relatedLeads) {
          if (ld.assignedToId) salesUserIds.add(ld.assignedToId);
          if (ld.createdById) salesUserIds.add(ld.createdById);
        }
      }

      const clientName = order.customer?.fullName || 'Patient';
      for (const salesUserId of salesUserIds) {
        await this.notificationsService.createNotification({
          userId: salesUserId,
          title: `📦 Order ${order.orderNumber} Dispatched!`,
          message: `Good news! Your patient ${clientName}'s Ayurvedic formulation parcel has been handed over to ${createdShipment.courierPartner} (AWB: ${createdShipment.trackingAwb}).`,
          type: NotificationType.DISPATCH_UPDATE,
          link: `/sales`,
        });
      }

      // Also notify all Salespersons if no specific creator was linked
      if (salesUserIds.size === 0) {
        await this.notificationsService.dispatchToRole(
          [RoleType.SALESPERSON],
          {
            title: `📦 Order ${order.orderNumber} Dispatched!`,
            message: `Ayurvedic formulation parcel for ${clientName} handed over to ${createdShipment.courierPartner} (AWB: ${createdShipment.trackingAwb}).`,
            type: NotificationType.DISPATCH_UPDATE,
            link: `/sales`,
          },
        );
      }

      // Also notify Super Admin & Management Operations
      await this.notificationsService.dispatchToRole(
        [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
        {
          title: `🚚 Order ${order.orderNumber} Dispatched`,
          message: `Consignment manifested via ${createdShipment.courierPartner} (AWB: ${createdShipment.trackingAwb}) by ${user.employeeCode}.`,
          type: NotificationType.INFO,
          link: `/management/dispatch`,
        },
      );
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch salesperson notifications: ${notifErr}`);
    }

    return createdShipment;
  }

  /**
   * Updates shipment status (e.g. IN_TRANSIT, DELIVERED, RTO) with inventory fulfillment/reversal
   */
  async updateStatus(
    shipmentId: string,
    dto: UpdateShipmentStatusDto,
    user: AuthenticatedUser,
  ) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        order: {
          include: {
            items: true,
            customer: {
              include: {
                convertedFrom: true,
              },
            },
          },
        },
      },
    });

    if (!shipment) {
      throw new NotFoundException(`Shipment with ID ${shipmentId} not found`);
    }

    const updatedShipment = await this.prisma.$transaction(async (tx) => {
      let deliveredAt = shipment.deliveredAt;

      // Handle delivery fulfillment (idempotent: never double-decrements reservedQuantity)
      if (dto.status === ShipmentStatus.DELIVERED) {
        deliveredAt = shipment.deliveredAt || new Date();

        await tx.order.update({
          where: { id: shipment.orderId },
          data: {
            status: OrderStatus.DELIVERED,
            paymentStatus:
              isCodPaymentMode(shipment.order.paymentMode)
                ? PaymentStatus.PAID
                : shipment.order.paymentStatus,
          },
        });

        await fulfillOrderInventoryIdempotent(tx, {
          orderNumber: shipment.order.orderNumber,
          items: shipment.order.items || [],
          notes: `Fulfilled for delivered Order ${shipment.order.orderNumber}`,
        });
      } else if (dto.status === ShipmentStatus.RTO) {
        await tx.order.update({
          where: { id: shipment.orderId },
          data: { status: OrderStatus.RETURNED },
        });

        await syncLeadOnOrderRejection(tx, {
          orderId: shipment.orderId,
          orderNumber: shipment.order.orderNumber,
          orderNotes: shipment.order.notes,
          customerId: shipment.order.customerId,
          convertedFromId: (shipment.order as any)?.customer?.convertedFromId || null,
          customerPhone: (shipment.order as any)?.customer?.phoneNumber || null,
          changedById: user.id,
          reason: `Order ${shipment.order.orderNumber} marked RTO / Returned in Courier Dispatch (${user.employeeCode})`,
        });

        const existingReturn = await tx.orderReturn.findFirst({
          where: { orderId: shipment.orderId },
        });

        // Idempotent restock prevents double-restocking when updateStatus(RTO) is repeated or combined with ReturnsService.resolveReturn
        const restocked = await restockOrderInventoryIdempotent(tx, {
          orderNumber: shipment.order.orderNumber,
          items: shipment.order.items || [],
          notes: `RTO return restocked for Order ${shipment.order.orderNumber}`,
          txType: InventoryTxType.ORDER_CANCELLED,
          requirePriorReservation: false,
        });

        if (!existingReturn) {
          const returnCode = await this.generateReturnCode();
          await tx.orderReturn.create({
            data: {
              returnCode,
              orderId: shipment.orderId,
              shipmentId: shipment.id,
              status: ReturnStatus.PENDING_CALL,
              returnReason: ReturnReason.CUSTOMER_REFUSED,
              customerRemarks: 'Courier reported RTO / Failed delivery attempt at destination.',
              handledById: user.id,
              isRestocked: restocked.length > 0,
              restockedAt: restocked.length > 0 ? new Date() : null,
            },
          });
        } else if (!existingReturn.isRestocked && restocked.length > 0) {
          await tx.orderReturn.update({
            where: { id: existingReturn.id },
            data: { isRestocked: true, restockedAt: new Date() },
          });
        }
      } else if (dto.status === ShipmentStatus.CANCELLED) {
        await tx.order.update({
          where: { id: shipment.orderId },
          data: { status: OrderStatus.CANCELLED },
        });
        await syncLeadOnOrderRejection(tx, {
          orderId: shipment.orderId,
          orderNumber: shipment.order.orderNumber,
          orderNotes: shipment.order.notes,
          customerId: shipment.order.customerId,
          convertedFromId: (shipment.order as any)?.customer?.convertedFromId || null,
          customerPhone: (shipment.order as any)?.customer?.phoneNumber || null,
          changedById: user.id,
          reason: `Order ${shipment.order.orderNumber} marked CANCELLED in Courier Dispatch (${user.employeeCode})`,
        });
        await restockOrderInventoryIdempotent(tx, {
          orderNumber: shipment.order.orderNumber,
          items: shipment.order.items || [],
          notes: `Dispatch cancelled Order ${shipment.order.orderNumber} (${user.employeeCode})`,
          txType: InventoryTxType.ORDER_CANCELLED,
          requirePriorReservation: false,
        });
      }

      // Update Shipment record
      const updated = await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: dto.status,
          deliveredAt,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'SHIPMENT_STATUS_UPDATED',
          entityType: 'Shipment',
          entityId: shipment.id,
          newState: {
            trackingAwb: shipment.trackingAwb,
            status: dto.status,
            updatedBy: user.employeeCode,
          },
        },
      });

      this.logger.log(
        `Shipment ${shipment.trackingAwb} updated to ${dto.status} by ${user.employeeCode}`,
      );

      return updated;
    });

    // Send status update notification to the salesperson
    try {
      const salesUserIds = new Set<string>();
      if (shipment.order.createdById) {
        salesUserIds.add(shipment.order.createdById);
      }
      if (shipment.order.customer?.convertedFrom?.assignedToId) {
        salesUserIds.add(shipment.order.customer.convertedFrom.assignedToId);
      }

      const isDelivered = dto.status === ShipmentStatus.DELIVERED;
      const isRTO = dto.status === ShipmentStatus.RTO;
      const clientName = shipment.order.customer?.fullName || 'Patient';

      for (const salesUserId of salesUserIds) {
        await this.notificationsService.createNotification({
          userId: salesUserId,
          title: isDelivered
            ? `🎉 Order ${shipment.order.orderNumber} Delivered!`
            : isRTO
              ? `⚠️ Order ${shipment.order.orderNumber} Returned (RTO)`
              : `🚚 Order ${shipment.order.orderNumber} Status: ${dto.status}`,
          message: isDelivered
            ? `Ayurvedic course successfully delivered to ${clientName}. Payment settled.`
            : isRTO
              ? `Parcel for ${clientName} returned by courier ${shipment.courierPartner}. Stock restored.`
              : `Courier updated consignment ${shipment.trackingAwb} to ${dto.status}.`,
          type: isDelivered ? NotificationType.SUCCESS : isRTO ? NotificationType.WARNING : NotificationType.DISPATCH_UPDATE,
          link: `/sales/calling`,
        });
      }
    } catch (notifErr) {
      this.logger.warn(`Failed to dispatch salesperson status notification: ${notifErr}`);
    }

    return updatedShipment;
  }

  /**
   * Retrieves shipment details for an order
   */
  async findByOrderId(orderId: string, user?: AuthenticatedUser) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { orderId },
      include: {
        order: {
          include: {
            customer: true,
            invoice: true,
          },
        },
      },
    });

    if (!shipment) {
      throw new NotFoundException(`Shipment for order ID ${orderId} not found`);
    }

    if (user?.role === RoleType.SALESPERSON && shipment.order?.createdById !== user.id) {
      throw new ForbiddenException('Access denied: You can only view shipments for your own orders');
    }

    return shipment;
  }

  /**
   * Helper to generate collision-resistant sequential return reference
   */
  private async generateReturnCode(): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `MEL-RET-${year}-`;
    const latest = await this.prisma.orderReturn.findMany({
      where: { returnCode: { startsWith: prefix } },
      select: { returnCode: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    let maxNum = 0;
    for (const r of latest || []) {
      const parsed = parseInt(String(r.returnCode || '').replace(prefix, ''), 10);
      if (!isNaN(parsed) && parsed > maxNum) maxNum = parsed;
    }
    const count = await this.prisma.orderReturn.count();
    const nextNum = Math.max(maxNum, count) + 1;
    return `${prefix}${String(nextNum).padStart(6, '0')}`;
  }

  /**
   * Retrieves shipments currently in OUT_FOR_DELIVERY or active doorstep calling stage
   */
  async getOfdQueue(
    page = 1,
    limit = 50,
    courierPartner?: string,
    ofdStatus?: string,
    search?: string,
    user?: AuthenticatedUser,
  ) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const skip = (safePage - 1) * safeLimit;
    // STRICT INVARIANT: Never show CANCELLED shipments or CANCELLED orders in OFD / NDR calling queues
    const where: any = {
      status: { not: ShipmentStatus.CANCELLED },
      order: {
        status: { not: OrderStatus.CANCELLED },
        ...(user?.role === RoleType.SALESPERSON ? { createdById: user.id } : {}),
      },
    };

    // Filter by courier partner if provided
    if (courierPartner && courierPartner !== 'ALL') {
      where.courierPartner = courierPartner;
    }

    // Filter by OFD status or default to active queue
    if (ofdStatus && ofdStatus !== 'ALL') {
      where.ofdCallStatus = ofdStatus as OFDCallStatus;
    }

    // Search by customer name, phone, order number, tracking AWB
    if (search && search.trim()) {
      const s = search.trim();
      where.OR = [
        { trackingAwb: { contains: s, mode: 'insensitive' } },
        { order: { orderNumber: { contains: s, mode: 'insensitive' } } },
        { order: { customer: { fullName: { contains: s, mode: 'insensitive' } } } },
        { order: { customer: { phoneNumber: { contains: s } } } },
      ];
    }

    const [total, data] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ ofdCallStatus: 'asc' }, { updatedAt: 'desc' }],
        include: {
          order: {
            include: {
              customer: {
                select: {
                  id: true,
                  customerCode: true,
                  fullName: true,
                  phoneNumber: true,
                  alternatePhone: true,
                  city: true,
                  state: true,
                  address: true,
                  pincode: true,
                },
              },
              items: {
                include: {
                  product: {
                    select: { id: true, name: true, sku: true, sellingPrice: true, targetDisease: true },
                  },
                },
              },
              createdBy: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
              invoice: {
                select: { id: true, invoiceNumber: true, grandTotal: true },
              },
            },
          },
          returns: {
            take: 1,
            orderBy: { createdAt: 'desc' },
          },
          remarks: {
            take: 5,
            orderBy: { createdAt: 'desc' },
            include: {
              createdBy: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          },
          scanEvents: {
            take: 3,
            orderBy: { scanDateTime: 'desc' },
          },
          ofdConfirmedBy: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
        },
      }),
    ]);

    return {
      data,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  /**
   * Retrieves summary metrics for the OFD Delivery Calling Desk
   */
  async getOfdStats() {
    const activeNonCancelled = {
      status: { not: ShipmentStatus.CANCELLED },
      order: { status: { not: OrderStatus.CANCELLED } },
    };

    const [totalOfd, confirmedDelivered, rescheduled, refused, allConfirmed] = await Promise.all([
      this.prisma.shipment.count({
        where: {
          ...activeNonCancelled,
          OR: [
            { status: ShipmentStatus.OUT_FOR_DELIVERY },
            { ofdCallStatus: { not: OFDCallStatus.PENDING_CALL } },
          ],
        },
      }),
      this.prisma.shipment.count({
        where: { ...activeNonCancelled, ofdCallStatus: OFDCallStatus.DELIVERED_CONFIRMED },
      }),
      this.prisma.shipment.count({
        where: { ...activeNonCancelled, ofdCallStatus: OFDCallStatus.RE_ATTEMPT_SCHEDULED },
      }),
      this.prisma.shipment.count({
        where: { ...activeNonCancelled, ofdCallStatus: OFDCallStatus.DOORSTEP_REFUSED },
      }),
      this.prisma.shipment.findMany({
        where: { ...activeNonCancelled, ofdCallStatus: OFDCallStatus.DELIVERED_CONFIRMED },
        select: { codAmountCollected: true, order: { select: { totalAmount: true } } },
      }),
    ]);

    const totalCodCollected = allConfirmed.reduce((sum, item) => {
      const amt = item.codAmountCollected ? Number(item.codAmountCollected) : Number(item.order?.totalAmount || 0);
      return sum + amt;
    }, 0);

    return {
      totalOfd,
      confirmedDelivered,
      rescheduled,
      refused,
      totalCodCollected,
      confirmationRate: totalOfd > 0 ? Math.round((confirmedDelivered / totalOfd) * 100) : 0,
    };
  }

  /**
   * Records a customer doorstep call disposition and executes state transitions
   */
  async logOfdCall(shipmentId: string, dto: LogOFDCallDto, user: AuthenticatedUser) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { order: { include: { items: true, customer: true } } },
    });

    if (!shipment) {
      throw new NotFoundException(`Shipment with ID ${shipmentId} not found`);
    }

    const isDelivered = dto.callOutcome === OFDCallStatus.DELIVERED_CONFIRMED;
    const isRefused = dto.callOutcome === OFDCallStatus.DOORSTEP_REFUSED;

    // RBAC + Anti-IDOR Guard: Salespersons cannot unilaterally mark shipments DELIVERED/PAID or escalate to RTO,
    // and can only log OFD notes on shipments for their own orders.
    if (user.role === RoleType.SALESPERSON) {
      if (shipment.order?.createdById !== user.id) {
        throw new ForbiddenException('Access denied: You can only log OFD calls for your own orders.');
      }
      if (isDelivered || isRefused) {
        throw new ForbiddenException(
          'Only Operations Management or Super Admin can confirm delivery or escalate parcels to RTO.',
        );
      }
    }

    let parsedRescheduleDate: Date | undefined;
    if (dto.rescheduleDate) {
      const dt = new Date(dto.rescheduleDate);
      if (Number.isNaN(dt.getTime())) {
        throw new BadRequestException('Invalid rescheduleDate timestamp format');
      }
      parsedRescheduleDate = dt;
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Update Shipment OFD fields without wiping existing notes/remarks when omitted
      const updatedShipment = await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          ofdCallStatus: dto.callOutcome,
          ofdCallAttempts: { increment: 1 },
          ofdLastCalledAt: now,
          ...(dto.callNotes !== undefined ? { ofdCallNotes: dto.callNotes } : {}),
          ...(dto.customerRemarks !== undefined ? { ofdCustomerReason: dto.customerRemarks } : {}),
          ...(parsedRescheduleDate !== undefined ? { ofdRescheduleDate: parsedRescheduleDate } : {}),
          ofdConfirmedById: user.id,
          ...(dto.codAmountCollected !== undefined
            ? { codAmountCollected: Number(dto.codAmountCollected) }
            : {}),
          status: isDelivered
            ? ShipmentStatus.DELIVERED
            : isRefused
            ? ShipmentStatus.RTO
            : shipment.status,
          deliveredAt: isDelivered ? shipment.deliveredAt || now : shipment.deliveredAt,
        },
      });

      // 2. If customer picked / parcel delivered: fulfill order & mark COD as paid (idempotently)
      if (isDelivered) {
        await tx.order.update({
          where: { id: shipment.orderId },
          data: {
            status: OrderStatus.DELIVERED,
            paymentStatus:
              isCodPaymentMode(shipment.order.paymentMode)
                ? PaymentStatus.PAID
                : shipment.order.paymentStatus,
          },
        });

        await fulfillOrderInventoryIdempotent(tx, {
          orderNumber: shipment.order.orderNumber,
          items: shipment.order.items || [],
          notes: `OFD Doorstep Verified Delivery. Customer ${shipment.order.customer?.fullName || ''} (Order ${shipment.order.orderNumber})`,
        });
      }

      // 3. If customer refused at doorstep: mark order RETURNED, sync Lead, and create OrderReturn ONLY if none exists
      if (isRefused) {
        await tx.order.update({
          where: { id: shipment.orderId },
          data: { status: OrderStatus.RETURNED },
        });

        await syncLeadOnOrderRejection(tx, {
          orderId: shipment.orderId,
          orderNumber: shipment.order.orderNumber,
          orderNotes: shipment.order.notes,
          customerId: shipment.order.customerId,
          convertedFromId: (shipment.order as any)?.customer?.convertedFromId || null,
          customerPhone: (shipment.order as any)?.customer?.phoneNumber || null,
          changedById: user.id,
          reason: `Order ${shipment.order.orderNumber} doorstep refused (RTO) via OFD desk (${user.employeeCode})`,
        });

        const existingReturn = await tx.orderReturn.findFirst({
          where: { orderId: shipment.orderId },
        });
        if (!existingReturn) {
          const returnCode = await this.generateReturnCode();
          await tx.orderReturn.create({
            data: {
              returnCode,
              orderId: shipment.orderId,
              shipmentId: shipment.id,
              status: ReturnStatus.CALL_CONNECTED,
              returnReason: dto.reasonCategory || ReturnReason.CUSTOMER_REFUSED,
              callOutcome: 'DOORSTEP_REFUSED',
              callNotes: dto.callNotes || 'Doorstep refusal confirmed via OFD calling.',
              customerRemarks: dto.customerRemarks || 'Customer refused parcel at delivery door.',
              handledById: user.id,
            },
          });
        }
      }

      // 4. Automatically record chronological ShipmentRemark if notes/remarks/followUpAt provided
      const combinedRemarkText = [dto.customerRemarks?.trim(), dto.callNotes?.trim()]
        .filter(Boolean)
        .join(' — ');
      const parsedFollowUpAt = dto.followUpAt ? new Date(dto.followUpAt) : null;
      const validFollowUpAt =
        parsedFollowUpAt && !Number.isNaN(parsedFollowUpAt.getTime()) ? parsedFollowUpAt : null;

      if ((combinedRemarkText || validFollowUpAt) && user?.id && user.id !== 'system') {
        await tx.shipmentRemark.create({
          data: {
            shipmentId: shipment.id,
            createdById: user.id,
            remark:
              combinedRemarkText ||
              `Scheduled callback follow-up (${dto.callOutcome.replace(/_/g, ' ')})`,
            callOutcome: dto.callOutcome,
            followUpAt: validFollowUpAt,
            status: validFollowUpAt
              ? ShipmentRemarkStatus.OPEN
              : ShipmentRemarkStatus.COMPLETED,
            completedAt: validFollowUpAt ? null : now,
          },
        });
      }

      return updatedShipment;
    });

    this.logger.log(
      `OFD Call logged for shipment ${shipment.trackingAwb}. Outcome: ${dto.callOutcome} by ${user.employeeCode}`,
    );

    return result;
  }

  /**
   * Direct delivery confirmation action from the OFD desk
   */
  async confirmOfdDelivery(shipmentId: string, codAmountCollected?: number, notes?: string, user?: AuthenticatedUser) {
    return this.logOfdCall(
      shipmentId,
      {
        callOutcome: OFDCallStatus.DELIVERED_CONFIRMED,
        codAmountCollected,
        customerRemarks: 'Parcel confirmed picked and received by customer.',
        callNotes: notes || 'Delivery confirmed via OFD calling desk.',
      },
      user || ({ id: 'system', employeeCode: 'SYSTEM' } as AuthenticatedUser),
    );
  }

  /**
   * Direct RTO escalation from OFD desk
   */
  async escalateToRto(shipmentId: string, dto: EscalateToRtoDto, user: AuthenticatedUser) {
    return this.logOfdCall(
      shipmentId,
      {
        callOutcome: OFDCallStatus.DOORSTEP_REFUSED,
        reasonCategory: dto.reason,
        customerRemarks: dto.customerRemarks,
        callNotes: dto.callNotes || 'Direct RTO escalation from OFD calling desk.',
      },
      user,
    );
  }

  // ==========================================
  // COURIER TRACKING: REMARKS & SCHEDULED FOLLOW-UPS
  // ==========================================

  private getRemarkInclude() {
    return {
      createdBy: {
        select: { id: true, employeeCode: true, firstName: true, lastName: true, isActive: true },
      },
      shipment: {
        include: {
          order: {
            include: {
              customer: {
                select: {
                  id: true,
                  customerCode: true,
                  fullName: true,
                  phoneNumber: true,
                  alternatePhone: true,
                  city: true,
                  state: true,
                  address: true,
                  pincode: true,
                },
              },
              invoice: {
                select: { id: true, invoiceNumber: true, grandTotal: true },
              },
            },
          },
        },
      },
    };
  }

  /**
   * Adds a written client call remark and optional scheduled follow-up date & time for a shipment
   */
  async createShipmentRemark(
    shipmentId: string,
    dto: CreateShipmentRemarkDto,
    user: AuthenticatedUser,
  ) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { order: { include: { customer: true } } },
    });

    if (!shipment) {
      throw new NotFoundException(`Shipment with ID ${shipmentId} not found`);
    }

    if (user.role === RoleType.SALESPERSON && shipment.order?.createdById !== user.id) {
      throw new ForbiddenException('Access denied: You can only add remarks for your own orders.');
    }

    const remarkText = (dto.remark || '').trim();
    if (!remarkText) {
      throw new BadRequestException('Remark text cannot be empty');
    }

    let followUpAt: Date | null = null;
    if (dto.followUpAt) {
      const parsed = new Date(dto.followUpAt);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException('Invalid follow-up date/time format');
      }
      followUpAt = parsed;
    }

    const now = new Date();
    const shouldLogCallAttempt = dto.logCallAttempt !== false;

    const created = await this.prisma.$transaction(async (tx) => {
      const remark = await tx.shipmentRemark.create({
        data: {
          shipmentId,
          createdById: user.id,
          remark: remarkText,
          callOutcome: dto.callOutcome || (followUpAt ? 'CALLBACK_SCHEDULED' : 'REMARK_ADDED'),
          followUpAt,
          status: followUpAt ? ShipmentRemarkStatus.OPEN : ShipmentRemarkStatus.COMPLETED,
          completedAt: followUpAt ? null : now,
        },
        include: this.getRemarkInclude(),
      });

      // Keep shipment latest remark summary & call count synchronized
      await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          ofdCallNotes: remarkText,
          ...(shouldLogCallAttempt
            ? {
                ofdCallAttempts: { increment: 1 },
                ofdLastCalledAt: now,
              }
            : {}),
        },
      });

      return remark;
    });

    this.logger.log(
      `Courier remark added on AWB ${shipment.trackingAwb} by ${user.employeeCode}${followUpAt ? ` (Follow-up scheduled: ${followUpAt.toISOString()})` : ''}`,
    );

    return created;
  }

  /**
   * Returns all chronological remarks for a specific shipment
   */
  async getShipmentRemarks(shipmentId: string, user?: AuthenticatedUser) {
    if (user?.role === RoleType.SALESPERSON) {
      const shipment = await this.prisma.shipment.findUnique({
        where: { id: shipmentId },
        select: { order: { select: { createdById: true } } },
      });
      if (!shipment) {
        throw new NotFoundException(`Shipment with ID ${shipmentId} not found`);
      }
      if (shipment.order?.createdById !== user.id) {
        throw new ForbiddenException('Access denied: You can only view remarks for your own orders.');
      }
    }

    return this.prisma.shipmentRemark.findMany({
      where: { shipmentId },
      orderBy: { createdAt: 'desc' },
      include: {
        createdBy: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
  }

  /**
   * Lists courier remarks and scheduled follow-ups across shipments with tab filters & search
   */
  async getCourierRemarks(filter = 'ALL', search?: string, limit = 100) {
    const now = new Date();
    // IST (+05:30) day boundaries
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const nowIst = new Date(now.getTime() + istOffsetMs);
    const startOfTodayUtc = new Date(
      Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate()) - istOffsetMs,
    );
    const endOfTodayUtc = new Date(startOfTodayUtc.getTime() + 24 * 60 * 60 * 1000 - 1);

    const where: any = {};
    const normalizedFilter = (filter || 'ALL').toUpperCase();

    if (normalizedFilter === 'DUE') {
      where.followUpAt = { lte: now };
      where.status = { in: [ShipmentRemarkStatus.OPEN, ShipmentRemarkStatus.REMINDER_SENT] };
    } else if (normalizedFilter === 'TODAY') {
      where.followUpAt = { gte: startOfTodayUtc, lte: endOfTodayUtc };
      where.status = { in: [ShipmentRemarkStatus.OPEN, ShipmentRemarkStatus.REMINDER_SENT] };
    } else if (normalizedFilter === 'UPCOMING') {
      where.followUpAt = { gt: now };
      where.status = ShipmentRemarkStatus.OPEN;
    } else if (normalizedFilter === 'OPEN_FOLLOWUPS') {
      where.followUpAt = { not: null };
      where.status = { in: [ShipmentRemarkStatus.OPEN, ShipmentRemarkStatus.REMINDER_SENT] };
    } else if (normalizedFilter === 'REMARKS_ONLY') {
      where.followUpAt = null;
    } else if (normalizedFilter === 'COMPLETED') {
      where.status = ShipmentRemarkStatus.COMPLETED;
    }

    if (search && search.trim()) {
      const s = search.trim();
      where.OR = [
        { remark: { contains: s, mode: 'insensitive' } },
        { shipment: { trackingAwb: { contains: s, mode: 'insensitive' } } },
        { shipment: { order: { orderNumber: { contains: s, mode: 'insensitive' } } } },
        { shipment: { order: { customer: { fullName: { contains: s, mode: 'insensitive' } } } } },
        { shipment: { order: { customer: { phoneNumber: { contains: s } } } } },
      ];
    }

    const orderBy =
      normalizedFilter === 'DUE' || normalizedFilter === 'TODAY' || normalizedFilter === 'UPCOMING' || normalizedFilter === 'OPEN_FOLLOWUPS'
        ? [{ followUpAt: 'asc' as const }, { createdAt: 'desc' as const }]
        : [{ createdAt: 'desc' as const }];

    const data = await this.prisma.shipmentRemark.findMany({
      where,
      take: Math.min(Number(limit) || 100, 200),
      orderBy,
      include: this.getRemarkInclude(),
    });

    return { data, total: data.length };
  }

  /**
   * Returns currently DUE / OVERDUE uncompleted courier follow-ups strictly scoped to the current user
   * (with fallback to orphaned reminders from deactivated creators for active MANAGEMENT staff).
   */
  async getDueCourierRemarks(user: AuthenticatedUser) {
    const now = new Date();
    const ownerWhere =
      user?.role === RoleType.MANAGEMENT
        ? {
            OR: [
              { createdById: user.id },
              { createdBy: { isActive: false } },
            ],
          }
        : { createdById: user.id };

    return this.prisma.shipmentRemark.findMany({
      where: {
        ...ownerWhere,
        followUpAt: { lte: now },
        status: { in: [ShipmentRemarkStatus.OPEN, ShipmentRemarkStatus.REMINDER_SENT] },
      },
      orderBy: { followUpAt: 'asc' },
      take: 20,
      include: this.getRemarkInclude(),
    });
  }

  /**
   * Summary KPI counters for Courier Tracking Dashboard & Remark/Follow-up page
   */
  async getCourierRemarkStats() {
    const now = new Date();
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const nowIst = new Date(now.getTime() + istOffsetMs);
    const startOfTodayUtc = new Date(
      Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate()) - istOffsetMs,
    );
    const endOfTodayUtc = new Date(startOfTodayUtc.getTime() + 24 * 60 * 60 * 1000 - 1);

    const [
      totalRemarks,
      dueNowCount,
      scheduledTodayCount,
      upcomingCount,
      openFollowUpsCount,
      completedCount,
    ] = await Promise.all([
      this.prisma.shipmentRemark.count(),
      this.prisma.shipmentRemark.count({
        where: {
          followUpAt: { lte: now },
          status: { in: [ShipmentRemarkStatus.OPEN, ShipmentRemarkStatus.REMINDER_SENT] },
        },
      }),
      this.prisma.shipmentRemark.count({
        where: {
          followUpAt: { gte: startOfTodayUtc, lte: endOfTodayUtc },
          status: { in: [ShipmentRemarkStatus.OPEN, ShipmentRemarkStatus.REMINDER_SENT] },
        },
      }),
      this.prisma.shipmentRemark.count({
        where: {
          followUpAt: { gt: now },
          status: ShipmentRemarkStatus.OPEN,
        },
      }),
      this.prisma.shipmentRemark.count({
        where: {
          followUpAt: { not: null },
          status: { in: [ShipmentRemarkStatus.OPEN, ShipmentRemarkStatus.REMINDER_SENT] },
        },
      }),
      this.prisma.shipmentRemark.count({
        where: { status: ShipmentRemarkStatus.COMPLETED },
      }),
    ]);

    return {
      totalRemarks,
      dueNowCount,
      scheduledTodayCount,
      upcomingCount,
      openFollowUpsCount,
      completedCount,
    };
  }

  /**
   * Marks a scheduled courier follow-up remark as completed
   */
  async completeCourierRemark(
    remarkId: string,
    dto: CompleteShipmentRemarkDto,
    user: AuthenticatedUser,
  ) {
    const existing = await this.prisma.shipmentRemark.findUnique({
      where: { id: remarkId },
    });

    if (!existing) {
      throw new NotFoundException(`Courier remark ${remarkId} not found`);
    }

    if (user.role === RoleType.SALESPERSON && existing.createdById !== user.id) {
      throw new ForbiddenException('Access denied: You can only complete your own courier follow-up reminders.');
    }

    const updatedRemarkText = dto?.resolutionNotes?.trim()
      ? `${existing.remark} [Done by ${user.employeeCode}: ${dto.resolutionNotes.trim()}]`
      : existing.remark;

    return this.prisma.shipmentRemark.update({
      where: { id: remarkId },
      data: {
        status: ShipmentRemarkStatus.COMPLETED,
        completedAt: new Date(),
        remark: updatedRemarkText,
      },
      include: this.getRemarkInclude(),
    });
  }

  /**
   * Snoozes or reschedules a courier follow-up reminder to a new exact date & time
   */
  async snoozeCourierRemark(
    remarkId: string,
    dto: SnoozeShipmentRemarkDto,
    user: AuthenticatedUser,
  ) {
    const existing = await this.prisma.shipmentRemark.findUnique({
      where: { id: remarkId },
    });

    if (!existing) {
      throw new NotFoundException(`Courier remark ${remarkId} not found`);
    }

    if (user.role === RoleType.SALESPERSON && existing.createdById !== user.id) {
      throw new ForbiddenException('Access denied: You can only reschedule your own courier follow-up reminders.');
    }

    let nextFollowUpAt: Date;
    if (dto?.followUpAt) {
      const parsed = new Date(dto.followUpAt);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException('Invalid reschedule date/time');
      }
      nextFollowUpAt = parsed;
    } else {
      const minutes = Math.max(1, Math.min(Number(dto?.snoozeMinutes) || 15, 10080));
      nextFollowUpAt = new Date(Date.now() + minutes * 60 * 1000);
    }

    this.logger.log(
      `Courier follow-up ${remarkId} rescheduled to ${nextFollowUpAt.toISOString()} by ${user.employeeCode}`,
    );

    return this.prisma.shipmentRemark.update({
      where: { id: remarkId },
      data: {
        followUpAt: nextFollowUpAt,
        status: ShipmentRemarkStatus.OPEN,
        reminderTriggeredAt: null,
        completedAt: null,
      },
      include: this.getRemarkInclude(),
    });
  }

  /**
   * Background scheduler tick: dispatches live SSE notifications the moment any scheduled follow-up hits its exact time
   */
  async processDueCourierReminders(): Promise<number> {
    const now = new Date();
    const dueList = await this.prisma.shipmentRemark.findMany({
      where: {
        status: ShipmentRemarkStatus.OPEN,
        followUpAt: { lte: now },
        reminderTriggeredAt: null,
      },
      orderBy: { followUpAt: 'asc' },
      take: 25,
      include: this.getRemarkInclude(),
    });

    if (dueList.length === 0) return 0;

    // Lazy fallback cache of active MANAGEMENT users ONLY if a remark creator was deactivated
    let fallbackManagementIds: string[] | null = null;

    let fired = 0;
    for (const item of dueList) {
      // Atomic claim prevents duplicate alerts across multi-node instances
      const claimed = await this.prisma.shipmentRemark.updateMany({
        where: {
          id: item.id,
          reminderTriggeredAt: null,
          status: ShipmentRemarkStatus.OPEN,
        },
        data: {
          status: ShipmentRemarkStatus.REMINDER_SENT,
          reminderTriggeredAt: now,
        },
      });

      if (claimed.count === 0) continue;

      const customerName = item.shipment?.order?.customer?.fullName || 'Customer';
      const phone = item.shipment?.order?.customer?.phoneNumber || '';
      const orderNumber = item.shipment?.order?.orderNumber || '';
      const awb = item.shipment?.trackingAwb || '';

      // Target strictly the staff member who scheduled the follow-up (never broadcast to SUPER_ADMIN or unrelated staff)
      let recipients: string[] = [];
      if (item.createdById && item.createdBy?.isActive !== false) {
        recipients = [item.createdById];
      } else {
        if (fallbackManagementIds === null) {
          const mgmtUsers = await this.prisma.user.findMany({
            where: { role: RoleType.MANAGEMENT, isActive: true },
            select: { id: true },
          });
          fallbackManagementIds = mgmtUsers.map((u) => u.id);
        }
        recipients = fallbackManagementIds;
      }

      if (recipients.length === 0) continue;

      try {
        await this.notificationsService.dispatchToUsers(recipients, {
          title: `⏰ Follow-Up Call Due: ${customerName} (${orderNumber || awb})`,
          message: `${phone ? `Ph: ${phone} • ` : ''}AWB: ${awb} • Remark: ${item.remark}`,
          type: NotificationType.URGENT,
          link: '/management/follow-ups',
        });
        fired += 1;
      } catch (err) {
        this.logger.warn(`Failed dispatching live courier follow-up notification for ${item.id}: ${err}`);
      }
    }

    return fired;
  }

  // ==========================================
  // COURIER TRACKING: 360° CLIENT HISTORY SEARCH
  // ==========================================

  /**
   * Unified search for Panel 05 (Courier Tracking) to look up complete client history
   * by AWB number, Order ID (or Invoice #), Mobile Number (or Customer Name).
   */
  async searchClientHistory(rawQuery?: string, rawType?: string) {
    const q = String(rawQuery || '').trim();
    const upperType = String(rawType || 'ALL').trim().toUpperCase();
    const searchType: 'ALL' | 'AWB' | 'ORDER' | 'PHONE' =
      upperType === 'AWB' || upperType === 'ORDER' || upperType === 'PHONE'
        ? upperType
        : 'ALL';

    if (q.length < 2) {
      return {
        query: q,
        searchType,
        totalMatches: 0,
        clients: [],
        unmatchedLeads: [],
      };
    }

    const digitsOnly = q.replace(/\D/g, '');
    const normalizedPhone =
      digitsOnly.length > 10 && digitsOnly.startsWith('91')
        ? digitsOnly.slice(-10)
        : digitsOnly;
    const lowerQ = q.toLowerCase();

    const customerOr: any[] = [];

    if (searchType === 'AWB' || searchType === 'ALL') {
      customerOr.push({
        orders: {
          some: {
            shipment: {
              trackingAwb: { contains: q, mode: 'insensitive' },
            },
          },
        },
      });
    }

    if (searchType === 'ORDER' || searchType === 'ALL') {
      customerOr.push({
        orders: {
          some: {
            orderNumber: { contains: q, mode: 'insensitive' },
          },
        },
      });
      customerOr.push({
        orders: {
          some: {
            invoice: {
              invoiceNumber: { contains: q, mode: 'insensitive' },
            },
          },
        },
      });
    }

    if (searchType === 'PHONE' || searchType === 'ALL') {
      customerOr.push({ phoneNumber: { contains: q, mode: 'insensitive' } });
      customerOr.push({ alternatePhone: { contains: q, mode: 'insensitive' } });
      if (normalizedPhone.length >= 4 && normalizedPhone !== q) {
        customerOr.push({ phoneNumber: { contains: normalizedPhone } });
        customerOr.push({ alternatePhone: { contains: normalizedPhone } });
      }
      customerOr.push({
        convertedFrom: {
          OR: [
            { phoneNumber: { contains: normalizedPhone.length >= 4 ? normalizedPhone : q } },
            { alternatePhone: { contains: normalizedPhone.length >= 4 ? normalizedPhone : q } },
          ],
        },
      });
    }

    if (searchType === 'ALL') {
      customerOr.push({ fullName: { contains: q, mode: 'insensitive' } });
      customerOr.push({ customerCode: { contains: q, mode: 'insensitive' } });
    }

    const matchedCustomers = await this.prisma.customer.findMany({
      where: { OR: customerOr },
      take: 15,
      orderBy: { updatedAt: 'desc' },
      include: {
        convertedFrom: {
          select: {
            id: true,
            leadCode: true,
            status: true,
            sourceType: true,
            productInterest: true,
            customerRequirements: true,
            notes: true,
            createdAt: true,
            assignedTo: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            },
            callLogs: {
              orderBy: { calledAt: 'desc' },
              take: 25,
              include: {
                caller: {
                  select: { id: true, employeeCode: true, firstName: true, lastName: true },
                },
              },
            },
            followUps: {
              orderBy: { scheduledTime: 'desc' },
              take: 10,
              include: {
                assignedTo: {
                  select: { id: true, employeeCode: true, firstName: true, lastName: true },
                },
              },
            },
          },
        },
        orders: {
          orderBy: { createdAt: 'desc' },
          include: {
            createdBy: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            },
            items: {
              include: {
                product: {
                  select: { id: true, sku: true, name: true, targetDisease: true, dosageForm: true },
                },
              },
            },
            invoice: {
              select: {
                id: true,
                invoiceNumber: true,
                grandTotal: true,
                totalTax: true,
                issuedAt: true,
              },
            },
            shipment: {
              include: {
                ofdConfirmedBy: {
                  select: { id: true, employeeCode: true, firstName: true, lastName: true },
                },
                scanEvents: {
                  orderBy: { scanDateTime: 'desc' },
                  take: 30,
                },
                remarks: {
                  orderBy: { createdAt: 'desc' },
                  take: 30,
                  include: {
                    createdBy: {
                      select: { id: true, employeeCode: true, firstName: true, lastName: true },
                    },
                  },
                },
              },
            },
            returns: {
              orderBy: { createdAt: 'desc' },
              include: {
                handledBy: {
                  select: { id: true, employeeCode: true, firstName: true, lastName: true },
                },
              },
            },
          },
        },
        followUps: {
          orderBy: { scheduledTime: 'desc' },
          take: 10,
          include: {
            assignedTo: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            },
            logs: {
              orderBy: { createdAt: 'desc' },
              take: 10,
              include: {
                caller: {
                  select: { id: true, employeeCode: true, firstName: true, lastName: true },
                },
              },
            },
          },
        },
      },
    });

    const clients = matchedCustomers.map((customer) => {
      let matchedBy: 'AWB' | 'ORDER_ID' | 'INVOICE' | 'MOBILE' | 'NAME' = 'NAME';
      let matchedOrderId: string | null = null;
      let matchedOrderNumber: string | null = null;
      let matchedAwb: string | null = null;

      // Determine exact match reason & tag matching order
      const awbOrder = customer.orders.find((o) =>
        (o.shipment?.trackingAwb || '').toLowerCase().includes(lowerQ),
      );
      const orderNumMatch = customer.orders.find((o) =>
        (o.orderNumber || '').toLowerCase().includes(lowerQ),
      );
      const invoiceMatch = customer.orders.find((o) =>
        (o.invoice?.invoiceNumber || '').toLowerCase().includes(lowerQ),
      );
      const phoneMatch =
        (customer.phoneNumber || '').toLowerCase().includes(lowerQ) ||
        (customer.alternatePhone || '').toLowerCase().includes(lowerQ) ||
        (normalizedPhone.length >= 4 &&
          ((customer.phoneNumber || '').includes(normalizedPhone) ||
            (customer.alternatePhone || '').includes(normalizedPhone)));

      if (searchType === 'AWB' || (awbOrder && searchType === 'ALL')) {
        matchedBy = 'AWB';
        matchedOrderId = awbOrder?.id || null;
        matchedOrderNumber = awbOrder?.orderNumber || null;
        matchedAwb = awbOrder?.shipment?.trackingAwb || null;
      } else if (searchType === 'ORDER' || ((orderNumMatch || invoiceMatch) && searchType === 'ALL')) {
        const ord = orderNumMatch || invoiceMatch;
        matchedBy = orderNumMatch ? 'ORDER_ID' : 'INVOICE';
        matchedOrderId = ord?.id || null;
        matchedOrderNumber = ord?.orderNumber || null;
        matchedAwb = ord?.shipment?.trackingAwb || null;
      } else if (searchType === 'PHONE' || phoneMatch) {
        matchedBy = 'MOBILE';
      } else {
        matchedBy = 'NAME';
      }

      let deliveredOrders = 0;
      let inTransitOrOfdOrders = 0;
      let rtoOrders = 0;
      let cancelledOrders = 0;
      let totalSpent = 0;
      let totalRemarks = 0;
      let openFollowUps = 0;

      const enrichedOrders = customer.orders.map((ord) => {
        const amt = Number(ord.totalAmount || 0);
        if (
          ord.status !== OrderStatus.CANCELLED &&
          ord.status !== OrderStatus.RETURNED &&
          ord.status !== OrderStatus.DRAFT
        ) {
          totalSpent += amt;
        }
        if (ord.status === OrderStatus.DELIVERED || ord.shipment?.status === ShipmentStatus.DELIVERED) {
          deliveredOrders += 1;
        } else if (ord.status === OrderStatus.CANCELLED || ord.shipment?.status === ShipmentStatus.CANCELLED) {
          cancelledOrders += 1;
        } else if (
          ord.status === OrderStatus.RETURNED ||
          ord.shipment?.status === ShipmentStatus.RTO ||
          ord.shipment?.status === ShipmentStatus.RTO_IN_TRANSIT ||
          (ord.returns && ord.returns.length > 0)
        ) {
          rtoOrders += 1;
        } else if (ord.shipment) {
          inTransitOrOfdOrders += 1;
        }

        const shipmentRemarks = ord.shipment?.remarks || [];
        totalRemarks += shipmentRemarks.length;
        openFollowUps += shipmentRemarks.filter(
          (r) => r.followUpAt && r.status !== ShipmentRemarkStatus.COMPLETED && r.status !== ShipmentRemarkStatus.DISMISSED,
        ).length;

        return {
          ...ord,
          totalAmount: amt,
          subtotal: Number(ord.subtotal || 0),
          taxAmount: Number(ord.taxAmount || 0),
          discountAmount: Number(ord.discountAmount || 0),
          isSearchMatch: Boolean(matchedOrderId && ord.id === matchedOrderId),
        };
      });

      // Bring the matched order to the very top if searched by AWB or Order ID
      enrichedOrders.sort((a, b) => {
        if (a.isSearchMatch && !b.isSearchMatch) return -1;
        if (!a.isSearchMatch && b.isSearchMatch) return 1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      return {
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
        matchContext: {
          matchedBy,
          matchedOrderId,
          matchedOrderNumber,
          matchedAwb,
        },
        summary: {
          totalOrders: customer.orders.length,
          deliveredOrders,
          inTransitOrOfdOrders,
          rtoOrders,
          cancelledOrders,
          totalSpent,
          totalRemarks,
          openFollowUps,
        },
        lead: customer.convertedFrom,
        orders: enrichedOrders,
        postSalesFollowUps: customer.followUps,
      };
    });

    // If searching by mobile or general query and few customers found, also look up unconverted leads
    let unmatchedLeads: any[] = [];
    if ((searchType === 'PHONE' || searchType === 'ALL') && clients.length < 5) {
      const leadOr: any[] = [
        { phoneNumber: { contains: normalizedPhone.length >= 4 ? normalizedPhone : q } },
        { alternatePhone: { contains: normalizedPhone.length >= 4 ? normalizedPhone : q } },
      ];
      if (searchType === 'ALL') {
        leadOr.push({ customerName: { contains: q, mode: 'insensitive' } });
        leadOr.push({ leadCode: { contains: q, mode: 'insensitive' } });
      }

      unmatchedLeads = await this.prisma.lead.findMany({
        where: {
          customer: null,
          OR: leadOr,
        },
        take: 5,
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          leadCode: true,
          customerName: true,
          phoneNumber: true,
          alternatePhone: true,
          city: true,
          state: true,
          address: true,
          status: true,
          productInterest: true,
          customerRequirements: true,
          createdAt: true,
          assignedTo: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          callLogs: {
            orderBy: { calledAt: 'desc' },
            take: 10,
            include: {
              caller: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          },
        },
      });
    }

    return {
      query: q,
      searchType,
      totalMatches: clients.length + unmatchedLeads.length,
      clients,
      unmatchedLeads,
    };
  }
}
