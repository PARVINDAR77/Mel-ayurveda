import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
  MessageEvent,
  OnModuleDestroy,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { NotificationQueryDto } from './dto/notification-query.dto';
import { NotificationType, RoleType, OrderStatus } from '@prisma/client';
import { Subject, Observable, merge, interval, from } from 'rxjs';
import { filter, map, switchMap, concatMap, takeUntil } from 'rxjs/operators';

const MAX_EMITTED_IDS_PER_STREAM = 500;
const SSE_TICKET_TTL_MS = 30_000;
const PANEL_ROOT_PATHS = new Set(['/admin', '/sales', '/approval', '/management', '/billing', '/pending']);

@Injectable()
export class NotificationsService implements OnModuleDestroy {
  private notificationEvents$ = new Subject<{ userId: string; notification: any }>();
  private shutdown$ = new Subject<void>();
  // Bounded nonce replay cache for single-use 30s SSE tickets
  private readonly usedStreamTickets = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  private getStreamTicketSecret(): string {
    return (
      process.env.JWT_ACCESS_SECRET ||
      'dev_jwt_access_secret_key_melayurveda_2026_super_secure'
    );
  }

  /**
   * Issues a short-lived (30s) single-use HMAC-signed ticket exclusively for opening the SSE stream.
   * Prevents exposing reusable Bearer JWT access tokens in browser URLs or proxy logs,
   * while remaining compatible with multi-worker cluster deployments.
   */
  async createStreamTicket(userId: string): Promise<{ ticket: string; expiresInSeconds: number }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true, tokenVersion: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is inactive or not found');
    }

    const payload = {
      uid: user.id,
      tv: (user as any).tokenVersion ?? 0,
      jti: crypto.randomBytes(12).toString('hex'),
      exp: Date.now() + SSE_TICKET_TTL_MS,
      scope: 'sse',
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.getStreamTicketSecret())
      .update(encoded)
      .digest('base64url');

    return {
      ticket: `${encoded}.${sig}`,
      expiresInSeconds: Math.floor(SSE_TICKET_TTL_MS / 1000),
    };
  }

  /**
   * Validates and consumes a short-lived SSE ticket, checking HMAC signature, expiry,
   * single-use nonce replay, account status, and current tokenVersion.
   */
  async consumeStreamTicket(ticket?: string): Promise<string> {
    if (!ticket || typeof ticket !== 'string' || !ticket.includes('.')) {
      throw new UnauthorizedException('Valid SSE stream ticket is required');
    }
    const [encoded, providedSig] = ticket.split('.');
    if (!encoded || !providedSig) {
      throw new UnauthorizedException('Malformed SSE stream ticket');
    }

    const expectedSig = crypto
      .createHmac('sha256', this.getStreamTicketSecret())
      .update(encoded)
      .digest('base64url');

    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid SSE stream ticket signature');
    }

    let parsed: { uid?: string; tv?: number; jti?: string; exp?: number; scope?: string };
    try {
      parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    } catch {
      throw new UnauthorizedException('Corrupted SSE stream ticket');
    }

    const now = Date.now();
    if (
      parsed.scope !== 'sse' ||
      !parsed.uid ||
      !parsed.jti ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < now
    ) {
      throw new UnauthorizedException('SSE stream ticket has expired');
    }

    // Prune expired entries and enforce single-use consumption
    for (const [k, exp] of this.usedStreamTickets.entries()) {
      if (exp < now) this.usedStreamTickets.delete(k);
    }
    if (this.usedStreamTickets.has(parsed.jti)) {
      throw new UnauthorizedException('SSE stream ticket has already been used');
    }
    if (this.usedStreamTickets.size >= 10000) {
      const oldest = this.usedStreamTickets.keys().next().value;
      if (oldest) this.usedStreamTickets.delete(oldest);
    }
    this.usedStreamTickets.set(parsed.jti, parsed.exp);

    const user = await this.prisma.user.findUnique({
      where: { id: parsed.uid },
      select: { id: true, isActive: true, tokenVersion: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is inactive');
    }
    if (parsed.tv !== ((user as any).tokenVersion ?? 0)) {
      throw new UnauthorizedException('Session has been revoked');
    }

    return user.id;
  }

  onModuleDestroy() {
    this.shutdown$.next();
    this.shutdown$.complete();
    this.notificationEvents$.complete();
  }

  /**
   * Real-time Server-Sent Events stream for connected user.
   * Bounded dedup memory, advancing checkpoint across local+remote events, and clean shutdown teardown.
   */
  getEventStream(userId: string): Observable<MessageEvent> {
    const streamStartTime = new Date();
    const emittedNotificationIds = new Set<string>();
    let lastCheckpoint = streamStartTime;

    const rememberId = (id: string, createdAt?: Date | string) => {
      if (emittedNotificationIds.size >= MAX_EMITTED_IDS_PER_STREAM) {
        const oldest = emittedNotificationIds.values().next().value;
        if (oldest) emittedNotificationIds.delete(oldest);
      }
      emittedNotificationIds.add(id);
      if (createdAt) {
        const dt = createdAt instanceof Date ? createdAt : new Date(createdAt);
        if (!isNaN(dt.getTime()) && dt > lastCheckpoint) {
          lastCheckpoint = dt;
        }
      }
    };

    // 1. In-process direct event stream (0ms local latency)
    const userStream$ = this.notificationEvents$.asObservable().pipe(
      filter((e) => e.userId === userId),
      map((e) => {
        if (e.notification?.id) {
          rememberId(e.notification.id, e.notification.createdAt);
        }
        return {
          data: {
            type: 'NOTIFICATION',
            payload: e.notification,
          },
        } as MessageEvent;
      }),
    );

    // 2. Cross-Node Multi-Instance Sync Stream (runs only when CLUSTER_MODE=true or multi-node enabled)
    const isMultiNode =
      process.env.CLUSTER_MODE === 'true' || process.env.SSE_DB_POLL_ENABLED === 'true';
    const pollMs = isMultiNode ? 5000 : 15000;

    const multiNodeSync$ = interval(pollMs).pipe(
      switchMap(async () => {
        try {
          const remoteEvents = await this.prisma.notification.findMany({
            where: {
              userId,
              createdAt: { gte: lastCheckpoint },
            },
            orderBy: { createdAt: 'asc' },
            take: 30,
          });

          const unstreamed: any[] = [];
          for (const n of remoteEvents) {
            if (n.createdAt > lastCheckpoint) {
              lastCheckpoint = n.createdAt;
            }
            if (!emittedNotificationIds.has(n.id)) {
              rememberId(n.id, n.createdAt);
              unstreamed.push(n);
            }
          }
          return unstreamed;
        } catch {
          return [];
        }
      }),
      concatMap((items) => from(items)),
      map(
        (n) =>
          ({
            data: {
              type: 'NOTIFICATION',
              payload: n,
            },
          }) as MessageEvent,
      ),
    );

    // 3. Heartbeat every 20 seconds to keep connection alive through reverse proxies
    const heartbeat$ = interval(20000).pipe(
      map(
        () =>
          ({
            data: {
              type: 'HEARTBEAT',
              timestamp: Date.now(),
            },
          }) as MessageEvent,
      ),
    );

    return merge(userStream$, multiNodeSync$, heartbeat$).pipe(takeUntil(this.shutdown$));
  }

  /**
   * Dispatch a notification to a specific user
   */
  async createNotification(dto: CreateNotificationDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${dto.userId} not found`);
    }

    const notification = await this.prisma.notification.create({
      data: {
        userId: dto.userId,
        title: dto.title,
        message: dto.message,
        type: dto.type,
        link: dto.link,
      },
    });

    // Push live event
    this.notificationEvents$.next({ userId: notification.userId, notification });

    return notification;
  }

  /**
   * Batch dispatch notification to multiple users
   */
  async dispatchToUsers(
    userIds: string[],
    data: { title: string; message: string; type: NotificationType; link?: string },
  ) {
    if (!userIds || userIds.length === 0) return [];
    const uniqueUserIds = [...new Set(userIds.filter(Boolean))];

    const createdNotifications = await this.prisma.$transaction(
      uniqueUserIds.map((userId) =>
        this.prisma.notification.create({
          data: {
            userId,
            title: data.title,
            message: data.message,
            type: data.type,
            link: data.link,
          },
        }),
      ),
    );

    for (const notif of createdNotifications) {
      this.notificationEvents$.next({ userId: notif.userId, notification: notif });
    }

    return createdNotifications;
  }

  /**
   * Broadcast notification to all active users with specific role(s)
   */
  async dispatchToRole(
    roles: RoleType[],
    data: { title: string; message: string; type: NotificationType; link?: string },
  ) {
    const users = await this.prisma.user.findMany({
      where: { role: { in: roles }, isActive: true },
      select: { id: true },
    });

    return this.dispatchToUsers(
      users.map((u) => u.id),
      data,
    );
  }

  /**
   * Get user's notifications with pagination & unread count
   */
  async getUserNotifications(userId: string, query: NotificationQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(query.limit) || 20));
    const { unreadOnly } = query;
    const skip = (page - 1) * limit;

    const where: any = { userId };
    if (unreadOnly) {
      where.isRead = false;
    }

    const [data, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: { userId, isRead: false },
      }),
    ]);

    return {
      data,
      meta: {
        total,
        unreadCount,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Get unread notification counts grouped by target path for sidebar red dots
   */
  async getUnreadSummary(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    const unreadNotifications = await this.prisma.notification.findMany({
      where: { userId, isRead: false },
      select: { id: true, link: true, type: true },
    });

    const byPath: Record<string, number> = {};
    for (const notif of unreadNotifications) {
      if (notif.link) {
        byPath[notif.link] = (byPath[notif.link] || 0) + 1;
      }
    }

    // Dynamic queue counters for Admin Control & Courier Tracking
    if (user && user.role === RoleType.SUPER_ADMIN) {
      const readyDispatchOrdersCount = await this.prisma.order.count({
        where: {
          status: { in: [OrderStatus.PROCESSING, OrderStatus.CONFIRMED] },
          invoice: { isNot: null },
          shipment: null,
        },
      });

      if (readyDispatchOrdersCount > 0) {
        byPath['/management/dispatch'] = Math.max(
          byPath['/management/dispatch'] || 0,
          readyDispatchOrdersCount,
        );
      }
    }

    if (user && (user.role === RoleType.SUPER_ADMIN || user.role === RoleType.MANAGEMENT)) {
      const courierDueWhere =
        user.role === RoleType.MANAGEMENT
          ? {
              OR: [{ createdById: userId }, { createdBy: { isActive: false } }],
              followUpAt: { lte: new Date() },
              status: { in: ['OPEN', 'REMINDER_SENT'] as any },
            }
          : {
              createdById: userId,
              followUpAt: { lte: new Date() },
              status: { in: ['OPEN', 'REMINDER_SENT'] as any },
            };

      const dueFollowUpsCount = await this.prisma.shipmentRemark.count({
        where: courierDueWhere,
      });

      if (dueFollowUpsCount > 0) {
        byPath['/management/follow-ups'] = Math.max(
          byPath['/management/follow-ups'] || 0,
          dueFollowUpsCount,
        );
      }
    }

    if (user && user.role === RoleType.SALESPERSON && this.prisma.followUp?.count) {
      const dueSalesFollowUps = await this.prisma.followUp.count({
        where: {
          assignedToId: userId,
          status: { in: ['SCHEDULED', 'OVERDUE'] as any },
          scheduledTime: { lte: new Date() },
        },
      });
      if (dueSalesFollowUps > 0) {
        byPath['/sales/follow-ups'] = Math.max(
          byPath['/sales/follow-ups'] || 0,
          dueSalesFollowUps,
        );
      }
    }

    if (user && user.role === RoleType.FOLLOWUP_EXECUTIVE && this.prisma.customerFollowUp?.count) {
      const dueCareFollowUps = await this.prisma.customerFollowUp.count({
        where: {
          assignedToId: userId,
          status: { in: ['PENDING', 'RESCHEDULED'] as any },
          scheduledTime: { lte: new Date() },
        },
      });
      if (dueCareFollowUps > 0) {
        byPath['/sales/customer-care'] = Math.max(
          byPath['/sales/customer-care'] || 0,
          dueCareFollowUps,
        );
      }
    }

    const totalUnread = Object.values(byPath).reduce((a, b) => a + b, 0);

    return {
      totalUnread: Math.max(unreadNotifications.length, totalUnread),
      byPath,
    };
  }

  /**
   * Mark all unread notifications matching a route path as read (clears section red dot)
   */
  async markPathAsRead(userId: string, path: string) {
    const cleanPath = String(path || '').trim();
    if (!cleanPath) return { updatedCount: 0 };

    // Prevent clicking a panel root dashboard (/sales, /admin, /approval, /management) from wiping unread badges on child sub-routes
    const linkFilter = PANEL_ROOT_PATHS.has(cleanPath)
      ? { equals: cleanPath }
      : { startsWith: cleanPath };

    const updateResult = await this.prisma.notification.updateMany({
      where: {
        userId,
        isRead: false,
        link: linkFilter,
      },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });

    return {
      path: cleanPath,
      updatedCount: updateResult.count,
    };
  }

  /**
   * Mark single notification as read with Anti-IDOR verification
   */
  async markAsRead(notificationId: string, userId: string) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });

    if (!notification) {
      throw new NotFoundException(`Notification with ID ${notificationId} not found`);
    }

    if (notification.userId !== userId) {
      throw new ForbiddenException('Anti-IDOR: You cannot access or modify notifications of another user');
    }

    if (notification.isRead) {
      return notification;
    }

    return this.prisma.notification.update({
      where: { id: notificationId },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });
  }

  /**
   * Mark all unread notifications of user as read
   */
  async markAllAsRead(userId: string) {
    const updateResult = await this.prisma.notification.updateMany({
      where: {
        userId,
        isRead: false,
      },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });

    return {
      message: 'All unread notifications marked as read',
      updatedCount: updateResult.count,
    };
  }

  /**
   * Delete notification with Anti-IDOR check
   */
  async deleteNotification(notificationId: string, userId: string) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });

    if (!notification) {
      throw new NotFoundException(`Notification with ID ${notificationId} not found`);
    }

    if (notification.userId !== userId) {
      throw new ForbiddenException('Anti-IDOR: You cannot delete notifications of another user');
    }

    await this.prisma.notification.delete({
      where: { id: notificationId },
    });

    return {
      message: 'Notification deleted successfully',
      id: notificationId,
    };
  }
}
