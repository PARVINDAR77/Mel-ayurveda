import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RecycleBinQueryDto } from './dto/recycle-bin-query.dto';
import { RoleType } from '@prisma/client';

export interface ArchiveRecordParams {
  entityType: 'EMPLOYEE' | 'PRODUCT' | 'LEAD' | 'ORDER' | 'DISEASE';
  entityId: string;
  itemIdentifier: string;
  displayName: string;
  category?: string;
  dataSnapshot: Record<string, any>;
  deleteReason?: string;
  actorId: string;
  actorCode: string;
}

@Injectable()
export class RecycleBinService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecycleBinService.name);
  private purgeTimerRef: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // Schedule daily 30-day retention expiry cleanup (every 24h)
    this.purgeTimerRef = setInterval(() => {
      this.purgeExpiredRecords().catch((err) =>
        this.logger.warn(`Scheduled recycle-bin expiry purge failed: ${err?.message}`),
      );
    }, 24 * 60 * 60 * 1000);
    if (typeof this.purgeTimerRef.unref === 'function') {
      this.purgeTimerRef.unref();
    }
  }

  onModuleDestroy() {
    if (this.purgeTimerRef) {
      clearInterval(this.purgeTimerRef);
      this.purgeTimerRef = null;
    }
  }

  private sanitizeSnapshotForResponse(snapshot: any): Record<string, any> {
    if (!snapshot || typeof snapshot !== 'object') return {};
    const { passwordHash: _redacted, ...rest } = snapshot as Record<string, any>;
    return rest;
  }

  /**
   * Archive an entity snapshot into the 30-Day Recovery Vault.
   * Accepts an optional Prisma transaction client (`tx`) so vault writes commit/rollback atomically with the caller.
   */
  async archiveRecord(params: ArchiveRecordParams, tx?: any) {
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 Calendar Days
    const db = tx?.recycleBinItem ? tx : this.prisma;

    const archived = await db.recycleBinItem.create({
      data: {
        entityType: params.entityType,
        entityId: params.entityId,
        itemIdentifier: params.itemIdentifier,
        displayName: params.displayName,
        category: params.category || null,
        dataSnapshot: params.dataSnapshot,
        deleteReason: params.deleteReason || 'Super Admin requested removal',
        deletedById: params.actorId,
        deletedByCode: params.actorCode,
        expiresAt,
        isRestored: false,
      },
    });

    this.logger.log(
      `Archived ${params.entityType} ${params.itemIdentifier} to Recycle Bin (Expires in 30 days: ${expiresAt.toISOString()})`,
    );
    return archived;
  }

  /**
   * Retrieve all items in the recovery vault with computed countdowns
   */
  async findAll(query: RecycleBinQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(query.limit) || 25));
    const skip = (page - 1) * limit;

    const nowDate = new Date();
    const where: any = {
      isRestored: false,
      expiresAt: { gt: nowDate },
    };

    if (query.entityType && query.entityType !== 'ALL') {
      where.entityType = query.entityType;
    }

    if (query.search?.trim()) {
      const s = query.search.trim();
      where.OR = [
        { itemIdentifier: { contains: s, mode: 'insensitive' } },
        { displayName: { contains: s, mode: 'insensitive' } },
        { category: { contains: s, mode: 'insensitive' } },
        { deletedByCode: { contains: s, mode: 'insensitive' } },
      ];
    }

    const [total, items] = await Promise.all([
      this.prisma.recycleBinItem.count({ where }),
      this.prisma.recycleBinItem.findMany({
        where,
        orderBy: { deletedAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    const now = Date.now();
    const enriched = items.map((item) => {
      const msLeft = item.expiresAt.getTime() - now;
      const daysRemaining = Math.max(0, Math.ceil(msLeft / (1000 * 60 * 60 * 24)));
      const isUrgent = daysRemaining <= 7;
      return {
        ...item,
        dataSnapshot: this.sanitizeSnapshotForResponse(item.dataSnapshot),
        daysRemaining,
        isUrgent,
      };
    });

    return {
      data: enriched,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  /**
   * Retrieve vault summary metrics
   */
  async getMetrics() {
    const now = new Date();
    const urgentThreshold = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [totalInVault, expiringSoon, restoredCount, countsByType] = await Promise.all([
      this.prisma.recycleBinItem.count({ where: { isRestored: false, expiresAt: { gt: now } } }),
      this.prisma.recycleBinItem.count({
        where: {
          isRestored: false,
          expiresAt: { gt: now, lte: urgentThreshold },
        },
      }),
      this.prisma.recycleBinItem.count({ where: { isRestored: true } }),
      this.prisma.recycleBinItem.groupBy({
        by: ['entityType'],
        where: { isRestored: false, expiresAt: { gt: now } },
        _count: { _all: true },
      }),
    ]);

    const entityTypeCounts: Record<string, number> = {
      EMPLOYEE: 0,
      PRODUCT: 0,
      LEAD: 0,
      ORDER: 0,
    };
    for (const c of countsByType) {
      entityTypeCounts[c.entityType] = c._count._all;
    }

    return {
      totalInVault,
      expiringSoon,
      restoredCount,
      retentionDays: 30,
      entityTypeCounts,
    };
  }

  /**
   * Get single item by ID with full snapshot
   */
  async findById(id: string) {
    const item = await this.prisma.recycleBinItem.findUnique({ where: { id } });
    if (!item) {
      throw new NotFoundException(`Recycle bin item ${id} not found`);
    }

    const now = Date.now();
    const daysRemaining = Math.max(0, Math.ceil((item.expiresAt.getTime() - now) / (1000 * 60 * 60 * 24)));

    return {
      ...item,
      dataSnapshot: this.sanitizeSnapshotForResponse(item.dataSnapshot),
      daysRemaining,
      isUrgent: daysRemaining <= 7,
    };
  }

  /**
   * Safely restore an archived record back into its live database table
   */
  async restoreRecord(id: string, actorId: string, actorCode: string) {
    const item = await this.prisma.recycleBinItem.findUnique({ where: { id } });
    if (!item) {
      throw new NotFoundException(`Recycle bin item ${id} not found`);
    }

    if (item.isRestored) {
      throw new BadRequestException(`Item ${item.itemIdentifier} has already been restored.`);
    }

    if (item.expiresAt <= new Date()) {
      throw new BadRequestException(`Item ${item.itemIdentifier} has expired past the 30-day retention window.`);
    }

    const snapshot = item.dataSnapshot as Record<string, any>;

    const restoredEntity = await this.prisma.$transaction(async (tx) => {
      // Atomic claim prevents concurrent double-restore races
      const claimed = await tx.recycleBinItem.updateMany({
        where: { id, isRestored: false },
        data: {
          isRestored: true,
          restoredAt: new Date(),
          restoredById: actorId,
          restoredByCode: actorCode,
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException(`Item ${item.itemIdentifier} has already been restored.`);
      }

      let createdOrRestored: any = null;

      if (item.entityType === 'EMPLOYEE') {
        const emailCollision = await tx.user.findUnique({
          where: { email: snapshot.email },
        });
        if (emailCollision) {
          throw new ConflictException(
            `Cannot restore employee: Email '${snapshot.email}' is currently in use by employee ${emailCollision.employeeCode}.`,
          );
        }

        const codeCollision = await tx.user.findUnique({
          where: { employeeCode: snapshot.employeeCode },
        });
        if (codeCollision) {
          throw new ConflictException(
            `Cannot restore employee: Employee code '${snapshot.employeeCode}' is currently active.`,
          );
        }

        createdOrRestored = await tx.user.create({
          data: {
            id: snapshot.id || item.entityId,
            employeeCode: snapshot.employeeCode,
            email: snapshot.email,
            passwordHash: snapshot.passwordHash || '$argon2id$v=19$m=65536,t=3,p=4$dummyhash',
            firstName: snapshot.firstName,
            lastName: snapshot.lastName,
            phoneNumber: snapshot.phoneNumber,
            role: snapshot.role as RoleType,
            extraPermissions: Array.isArray(snapshot.extraPermissions) ? snapshot.extraPermissions : [],
            isActive: false, // Restored in deactivated state for admin review
            isAcceptingLeads: false,
          },
          select: {
            id: true,
            employeeCode: true,
            email: true,
            firstName: true,
            lastName: true,
            phoneNumber: true,
            role: true,
            extraPermissions: true,
            isActive: true,
            isAcceptingLeads: true,
          },
        });
      } else if (item.entityType === 'PRODUCT') {
        const skuCollision = await tx.product.findUnique({
          where: { sku: snapshot.sku },
        });
        if (skuCollision) {
          throw new ConflictException(
            `Cannot restore formulation: SKU '${snapshot.sku}' already exists in catalog.`,
          );
        }

        // Verify category still exists; fallback to General Health Care to avoid FK P2003 crash
        let resolvedCategoryId = snapshot.categoryId;
        const catExists = resolvedCategoryId
          ? await tx.productCategory.findUnique({ where: { id: resolvedCategoryId }, select: { id: true } })
          : null;
        if (!catExists) {
          const fallbackCat = await tx.productCategory.upsert({
            where: { name: 'General Health Care' },
            update: {},
            create: { name: 'General Health Care', description: 'Restored formulations', isActive: true },
          });
          resolvedCategoryId = fallbackCat.id;
        }

        createdOrRestored = await tx.product.create({
          data: {
            id: snapshot.id || item.entityId,
            sku: snapshot.sku,
            name: snapshot.name,
            description: snapshot.description ?? undefined,
            imageUrl: snapshot.imageUrl ?? undefined,
            hsnCode: snapshot.hsnCode || '30049011',
            dosageForm: snapshot.dosageForm || 'Herbal Compound',
            dosageInstructions: snapshot.dosageInstructions || '1 dose daily',
            targetDisease: snapshot.targetDisease || 'General Wellness',
            ingredients: snapshot.ingredients || 'Ayurvedic Extracts',
            mrpPrice: snapshot.mrpPrice ?? snapshot.mrp ?? 0,
            sellingPrice: snapshot.sellingPrice ?? 0,
            gstRate: snapshot.gstRate !== undefined && snapshot.gstRate !== null ? snapshot.gstRate : 12.0,
            categoryId: resolvedCategoryId,
            isActive: true,
          },
        });

        // Recreate Inventory row so restored product works cleanly in Billing & Warehouse
        await tx.inventory.upsert({
          where: { productId: createdOrRestored.id },
          update: {},
          create: {
            productId: createdOrRestored.id,
            availableQuantity: Number(snapshot.availableQuantity ?? 0),
            reservedQuantity: 0,
            lowStockThreshold: Number(snapshot.lowStockThreshold ?? 20),
          },
        });
      } else if (item.entityType === 'LEAD') {
        const leadCodeCollision = await tx.lead.findUnique({
          where: { leadCode: snapshot.leadCode },
        });
        if (leadCodeCollision) {
          throw new ConflictException(`Cannot restore lead: Lead code '${snapshot.leadCode}' already exists.`);
        }

        // Verify optional FK references still exist to prevent P2003 crashes
        const validSource = snapshot.sourceId
          ? await tx.leadSource.findUnique({ where: { id: snapshot.sourceId }, select: { id: true } })
          : null;
        const validAssignee = snapshot.assignedToId
          ? await tx.user.findUnique({ where: { id: snapshot.assignedToId }, select: { id: true } })
          : null;
        const validCreator = snapshot.createdById
          ? await tx.user.findUnique({ where: { id: snapshot.createdById }, select: { id: true } })
          : null;

        createdOrRestored = await tx.lead.create({
          data: {
            id: snapshot.id || item.entityId,
            leadCode: snapshot.leadCode,
            customerName: snapshot.customerName,
            phoneNumber: snapshot.phoneNumber,
            alternatePhone: snapshot.alternatePhone ?? undefined,
            email: snapshot.email ?? undefined,
            city: snapshot.city ?? undefined,
            state: snapshot.state ?? undefined,
            address: snapshot.address ?? undefined,
            productInterest: snapshot.productInterest || snapshot.disease,
            notes: snapshot.notes ?? undefined,
            customerRequirements: snapshot.customerRequirements ?? undefined,
            sourceType: snapshot.sourceType ?? undefined,
            customSourceName: snapshot.customSourceName ?? undefined,
            campaignId: snapshot.campaignId ?? undefined,
            campaignName: snapshot.campaignName ?? undefined,
            adSetId: snapshot.adSetId ?? undefined,
            adId: snapshot.adId ?? undefined,
            costPerLead: snapshot.costPerLead ?? undefined,
            externalLeadId: snapshot.externalLeadId ?? undefined,
            rawPayload: snapshot.rawPayload ?? undefined,
            status: snapshot.status,
            priority: snapshot.priority,
            sourceId: validSource?.id ?? null,
            assignedToId: validAssignee?.id ?? null,
            createdById: validCreator?.id ?? null,
          },
        });
      } else {
        throw new BadRequestException(`Restoration for entity type '${item.entityType}' is not supported.`);
      }

      // Record immutable audit entry
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: `${item.entityType}_RESTORED`,
          entityType: item.entityType,
          entityId: item.entityId,
          newState: {
            itemIdentifier: item.itemIdentifier,
            displayName: item.displayName,
            restoredBy: actorCode,
          },
        },
      });

      return createdOrRestored;
    });

    this.logger.log(`Restored ${item.entityType} ${item.itemIdentifier} by admin ${actorCode}`);
    return {
      success: true,
      message: `${item.displayName} (${item.itemIdentifier}) has been successfully restored to the active database.`,
      entity: restoredEntity,
    };
  }

  /**
   * Super Admin Early Permanent Purge (ahead of 30-day window)
   */
  async permanentPurge(id: string, actorId: string, actorCode: string) {
    const item = await this.prisma.recycleBinItem.findUnique({ where: { id } });
    if (!item) {
      throw new NotFoundException(`Recycle bin item ${id} not found`);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: 'RECYCLE_BIN_PERMANENT_PURGE',
          entityType: item.entityType,
          entityId: item.entityId,
          oldState: {
            itemIdentifier: item.itemIdentifier,
            displayName: item.displayName,
            deletedAt: item.deletedAt,
            purgedBy: actorCode,
          },
        },
      });

      await tx.recycleBinItem.delete({ where: { id } });
    });

    this.logger.log(`Permanently purged ${item.entityType} ${item.itemIdentifier} by admin ${actorCode}`);
    return {
      success: true,
      message: `${item.displayName} (${item.itemIdentifier}) has been permanently purged from the vault.`,
    };
  }

  /**
   * Automated Daily 30-Day Retention Purge Worker
   * Runs nightly to delete snapshots older than 30 days
   */
  async purgeExpiredRecords() {
    const now = new Date();
    const expired = await this.prisma.recycleBinItem.findMany({
      where: {
        isRestored: false,
        expiresAt: { lte: now },
      },
      select: { id: true, itemIdentifier: true, entityType: true },
    });

    if (expired.length === 0) {
      return { purgedCount: 0, message: 'No expired items found exceeding 30-day window.' };
    }

    const { count } = await this.prisma.recycleBinItem.deleteMany({
      where: {
        id: { in: expired.map((e) => e.id) },
      },
    });

    this.logger.log(`Automated 30-day retention worker purged ${count} expired records from vault.`);
    return {
      purgedCount: count,
      message: `Successfully purged ${count} expired records exceeding 30-day retention window.`,
    };
  }
}
