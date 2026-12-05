import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateAuditLogDto } from './dto/create-audit-log.dto';
import { AuditQueryDto } from './dto/audit-query.dto';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  private sanitizeJsonState(value: unknown): any {
    if (value === undefined || value === null) return undefined;
    try {
      const seen = new WeakSet();
      const serialized = JSON.stringify(value, (_key, val) => {
        if (typeof val === 'bigint') return val.toString();
        if (typeof val === 'object' && val !== null) {
          if (seen.has(val)) return '[Circular]';
          seen.add(val);
        }
        return val;
      });
      return serialized ? JSON.parse(serialized) : undefined;
    } catch {
      return { serializationError: true };
    }
  }

  /**
   * Append-only immutable audit log recording
   */
  async logAction(dto: CreateAuditLogDto) {
    return this.prisma.auditLog.create({
      data: {
        userId: dto.userId || null,
        action: String(dto.action || 'UNKNOWN').slice(0, 100),
        entityType: String(dto.entityType || 'System').slice(0, 100),
        entityId: String(dto.entityId || 'N/A').slice(0, 100),
        oldState: this.sanitizeJsonState(dto.oldState),
        newState: this.sanitizeJsonState(dto.newState),
        ipAddress: dto.ipAddress ? String(dto.ipAddress).slice(0, 45) : null,
        userAgent: dto.userAgent ? String(dto.userAgent).slice(0, 500) : null,
      },
    });
  }

  /**
   * Paginated audit logs query with multi-attribute filtering
   */
  async findAll(query: AuditQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(query.limit) || 25));
    const { userId, action, entityType, entityId, startDate, endDate } = query;
    const skip = (page - 1) * limit;

    const where: any = {};

    if (userId) where.userId = userId;
    if (action) where.action = { contains: action, mode: 'insensitive' };
    if (entityType) where.entityType = { equals: entityType, mode: 'insensitive' };
    if (entityId) where.entityId = entityId;

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = new Date(startDate);
      if (endDate) where.createdAt.lte = new Date(endDate);
    }

    const [data, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              role: true,
            },
          },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Get single detailed audit record
   */
  async findById(id: string) {
    const log = await this.prisma.auditLog.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            email: true,
            role: true,
          },
        },
      },
    });

    if (!log) {
      throw new NotFoundException(`Audit log record with ID ${id} not found`);
    }

    return log;
  }

  /**
   * Quick summary of recent audit statistics
   */
  async getSummary() {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const [totalLogs, logsToday, topActions] = await Promise.all([
      this.prisma.auditLog.count(),
      this.prisma.auditLog.count({ where: { createdAt: { gte: todayStart } } }),
      this.prisma.auditLog.groupBy({
        by: ['action'],
        _count: { action: true },
        orderBy: { _count: { action: 'desc' } },
        take: 5,
      }),
    ]);

    return {
      totalLogs,
      logsToday,
      topActions: topActions.map((item) => ({
        action: item.action,
        count: item._count.action,
      })),
    };
  }
}
