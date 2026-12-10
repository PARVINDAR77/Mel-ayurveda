import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { NotificationType, RoleType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { SendMessageDto } from './dto/message.dto';

const SALES_SIDE_ROLES: RoleType[] = [RoleType.SALESPERSON, RoleType.FOLLOWUP_EXECUTIVE];
const APPROVAL_SIDE_ROLES: RoleType[] = [RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER];

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Positive allowlist of roles a given authenticated user is permitted to message.
   * Keeps Salespersons isolated from messaging other Salespersons while enabling direct
   * Sales / Resell <-> Confirmation Team (Approval) + Super Admin communication.
   */
  getAllowedPeerRoles(user: AuthenticatedUser): RoleType[] {
    const extras = Array.isArray(user.extraPermissions) ? user.extraPermissions : [];

    if (user.role === RoleType.SUPER_ADMIN) {
      return [
        RoleType.SALESPERSON,
        RoleType.FOLLOWUP_EXECUTIVE,
        RoleType.APPROVAL_OFFICER,
        RoleType.PENDING_REVIEWER,
      ];
    }

    if (SALES_SIDE_ROLES.includes(user.role as RoleType)) {
      return [...APPROVAL_SIDE_ROLES, RoleType.SUPER_ADMIN];
    }

    if (APPROVAL_SIDE_ROLES.includes(user.role as RoleType)) {
      return [...SALES_SIDE_ROLES, RoleType.SUPER_ADMIN];
    }

    // Support staff explicitly granted SALES_LEADS or CLINICAL_APPROVAL custom rights
    const allowed = new Set<RoleType>();
    if (extras.includes('SALES_LEADS') || extras.includes('FOLLOWUP_CARE')) {
      APPROVAL_SIDE_ROLES.forEach((r) => allowed.add(r));
      allowed.add(RoleType.SUPER_ADMIN);
    }
    if (extras.includes('CLINICAL_APPROVAL')) {
      SALES_SIDE_ROLES.forEach((r) => allowed.add(r));
      allowed.add(RoleType.SUPER_ADMIN);
    }
    return Array.from(allowed);
  }

  getMessagesPathForRole(role: RoleType): string {
    if (role === RoleType.SUPER_ADMIN) return '/admin/messages';
    if (APPROVAL_SIDE_ROLES.includes(role)) return '/approval/messages';
    return '/sales/messages';
  }

  private assertCanMessagePeer(user: AuthenticatedUser, peer: { id: string; role: RoleType; isActive: boolean }) {
    if (peer.id === user.id) {
      throw new BadRequestException('You cannot send an internal message to yourself.');
    }
    if (!peer.isActive) {
      throw new BadRequestException('Recipient employee account is currently inactive.');
    }
    const allowedRoles = this.getAllowedPeerRoles(user);
    if (!allowedRoles.includes(peer.role)) {
      throw new ForbiddenException(
        'Access denied: Messaging is restricted strictly between Sales/Resell and Confirmation Team (Approval) + Super Admin.',
      );
    }
  }

  /**
   * Lists eligible messaging contacts with unread counters and last message preview.
   */
  async getContacts(user: AuthenticatedUser) {
    const allowedRoles = this.getAllowedPeerRoles(user);
    if (allowedRoles.length === 0) {
      return { contacts: [], totalUnread: 0 };
    }

    const [peers, recentMessages] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          id: { not: user.id },
          isActive: true,
          role: { in: allowedRoles },
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          role: true,
          lastLoginAt: true,
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      this.prisma.internalMessage.findMany({
        where: {
          OR: [{ senderId: user.id }, { recipientId: user.id }],
        },
        orderBy: { createdAt: 'desc' },
        take: 1000,
        select: {
          id: true,
          senderId: true,
          recipientId: true,
          body: true,
          isRead: true,
          createdAt: true,
          order: {
            select: { orderNumber: true },
          },
        },
      }),
    ]);

    const latestByPeer = new Map<
      string,
      {
        body: string;
        createdAt: Date;
        fromMe: boolean;
        orderNumber: string | null;
      }
    >();
    const unreadByPeer = new Map<string, number>();

    for (const msg of recentMessages) {
      const peerId = msg.senderId === user.id ? msg.recipientId : msg.senderId;
      if (!latestByPeer.has(peerId)) {
        latestByPeer.set(peerId, {
          body: msg.body,
          createdAt: msg.createdAt,
          fromMe: msg.senderId === user.id,
          orderNumber: msg.order?.orderNumber || null,
        });
      }
      if (msg.recipientId === user.id && !msg.isRead) {
        unreadByPeer.set(peerId, (unreadByPeer.get(peerId) || 0) + 1);
      }
    }

    let totalUnread = 0;
    const contacts = peers.map((peer) => {
      const latest = latestByPeer.get(peer.id) || null;
      const unreadCount = unreadByPeer.get(peer.id) || 0;
      totalUnread += unreadCount;
      return {
        id: peer.id,
        employeeCode: peer.employeeCode,
        firstName: peer.firstName,
        lastName: peer.lastName,
        fullName: `${peer.firstName} ${peer.lastName}`.trim(),
        role: peer.role,
        lastLoginAt: peer.lastLoginAt,
        unreadCount,
        lastMessage: latest
          ? {
              body: latest.body,
              createdAt: latest.createdAt,
              fromMe: latest.fromMe,
              orderNumber: latest.orderNumber,
            }
          : null,
      };
    });

    contacts.sort((a, b) => {
      if (b.unreadCount !== a.unreadCount) return b.unreadCount - a.unreadCount;
      const aTime = a.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt).getTime() : 0;
      const bTime = b.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt).getTime() : 0;
      if (bTime !== aTime) return bTime - aTime;
      return a.fullName.localeCompare(b.fullName);
    });

    return { contacts, totalUnread };
  }

  async getUnreadCount(user: AuthenticatedUser) {
    const count = await this.prisma.internalMessage.count({
      where: {
        recipientId: user.id,
        isRead: false,
      },
    });
    return { unreadCount: count };
  }

  /**
   * Loads chronological 1-to-1 conversation with an allowed peer and marks incoming messages read.
   */
  async getThread(peerId: string, user: AuthenticatedUser, limit = 80) {
    const peer = await this.prisma.user.findUnique({
      where: { id: peerId },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
      },
    });

    if (!peer) {
      throw new NotFoundException('Selected team member was not found.');
    }

    this.assertCanMessagePeer(user, peer);

    const safeLimit = Math.max(1, Math.min(150, Number(limit) || 80));

    // Mark unread messages sent by peer -> current user as read
    await this.prisma.internalMessage.updateMany({
      where: {
        senderId: peerId,
        recipientId: user.id,
        isRead: false,
      },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });

    const rawMessages = await this.prisma.internalMessage.findMany({
      where: {
        OR: [
          { senderId: user.id, recipientId: peerId },
          { senderId: peerId, recipientId: user.id },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
      include: {
        sender: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            role: true,
          },
        },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalAmount: true,
            paymentMode: true,
            advancePayment: true,
            customer: {
              select: {
                fullName: true,
                phoneNumber: true,
              },
            },
          },
        },
      },
    });

    return {
      peer: {
        id: peer.id,
        employeeCode: peer.employeeCode,
        firstName: peer.firstName,
        lastName: peer.lastName,
        fullName: `${peer.firstName} ${peer.lastName}`.trim(),
        role: peer.role,
        lastLoginAt: peer.lastLoginAt,
      },
      messages: rawMessages.reverse(),
    };
  }

  /**
   * Lists recent orders relevant to the conversation pair for 1-click order tagging.
   * Strictly scoped to the salesperson's own booked orders (zero cross-salesperson IDOR).
   */
  async getThreadOrders(peerId: string, user: AuthenticatedUser) {
    const peer = await this.prisma.user.findUnique({
      where: { id: peerId },
      select: { id: true, role: true, isActive: true },
    });
    if (!peer) {
      throw new NotFoundException('Selected team member was not found.');
    }
    this.assertCanMessagePeer(user, peer);

    const where: any = {};
    if (SALES_SIDE_ROLES.includes(user.role as RoleType)) {
      where.createdById = user.id;
    } else if (SALES_SIDE_ROLES.includes(peer.role)) {
      where.createdById = peer.id;
    }

    const orders = await this.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        orderNumber: true,
        status: true,
        totalAmount: true,
        paymentMode: true,
        advancePayment: true,
        createdAt: true,
        customer: {
          select: {
            fullName: true,
            phoneNumber: true,
          },
        },
      },
    });

    return { orders };
  }

  async markThreadAsRead(peerId: string, user: AuthenticatedUser) {
    const res = await this.prisma.internalMessage.updateMany({
      where: {
        senderId: peerId,
        recipientId: user.id,
        isRead: false,
      },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });
    return { markedRead: res.count };
  }

  /**
   * Sends a message to an authorized Sales/Approval teammate and dispatches an instant SSE notification.
   */
  async sendMessage(dto: SendMessageDto, user: AuthenticatedUser) {
    const cleanBody = String(dto.body || '').trim();
    if (!cleanBody) {
      throw new BadRequestException('Message text cannot be blank.');
    }

    const recipient = await this.prisma.user.findUnique({
      where: { id: dto.recipientId },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
      },
    });

    if (!recipient) {
      throw new NotFoundException('Recipient team member was not found.');
    }

    this.assertCanMessagePeer(user, recipient);

    // Optional order tagging with strict ownership verification for sales-side senders
    let verifiedOrderNumber: string | null = null;
    if (dto.orderId) {
      const order = await this.prisma.order.findUnique({
        where: { id: dto.orderId },
        select: { id: true, orderNumber: true, createdById: true },
      });
      if (!order) {
        throw new NotFoundException('Referenced order was not found.');
      }
      if (SALES_SIDE_ROLES.includes(user.role as RoleType) && order.createdById !== user.id) {
        throw new ForbiddenException(
          'Access denied: You can only tag your own booked orders in messages.',
        );
      }
      verifiedOrderNumber = order.orderNumber;
    }

    const message = await this.prisma.internalMessage.create({
      data: {
        senderId: user.id,
        recipientId: recipient.id,
        orderId: dto.orderId || null,
        body: cleanBody,
      },
      include: {
        sender: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            role: true,
          },
        },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalAmount: true,
            paymentMode: true,
            advancePayment: true,
            customer: {
              select: {
                fullName: true,
                phoneNumber: true,
              },
            },
          },
        },
      },
    });

    // Push instant real-time SSE notification + chime + sidebar badge to recipient
    try {
      const senderDisplayName = `${message.sender.firstName} ${message.sender.lastName}`.trim();
      const recipientPath = this.getMessagesPathForRole(recipient.role);
      const preview =
        cleanBody.length > 110 ? `${cleanBody.slice(0, 107)}...` : cleanBody;
      const orderPrefix = verifiedOrderNumber ? `[${verifiedOrderNumber}] ` : '';

      await this.notificationsService.createNotification({
        userId: recipient.id,
        title: `💬 Message from ${senderDisplayName} (${message.sender.employeeCode})`,
        message: `${orderPrefix}${preview}`,
        type: NotificationType.INFO,
        link: `${recipientPath}?with=${user.id}`,
      });
    } catch (err: any) {
      this.logger.warn(`Failed to dispatch SSE notification for message ${message.id}: ${err?.message || err}`);
    }

    return message;
  }
}
