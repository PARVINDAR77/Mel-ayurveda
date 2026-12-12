import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  DelhiveryClient,
  DelhiveryActiveCredentials,
  DelhiveryEnvironment,
  DelhiveryShipmentItemPayload,
} from './delhivery.client';
import {
  mapDelhiveryCompositeStatus,
  isAfterNinePmIst,
  isDelhiverySellerCancelCode,
  formatDelhiveryCancellationReason,
  sanitizeDelhiveryPhone,
  ACTIONABLE_FORWARD_NDR_NSL_CODES,
  ACTIONABLE_RVP_NDR_NSL_CODES,
} from './utils/delhivery-status-mapper.util';
import {
  UpdateDelhiveryConfigDto,
  CreateDelhiveryWarehouseDto,
  UpdateDelhiveryWarehouseDto,
  ManifestDelhiveryOrderDto,
  BulkManifestDelhiveryDto,
  ManifestReversePickupDto,
  EditDelhiveryShipmentDto,
  RaiseDelhiveryPickupDto,
  SubmitDelhiveryNdrDto,
} from './dto/delhivery.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { syncLeadOnOrderRejection } from '../../common/utils/lead-order-sync.util';
import { parseIstTimestamp } from '../../common/utils/ist-date.util';
import {
  computeLabelCollectibleAmount,
  isCodPaymentMode,
  isNonDelhiveryPaymentMode,
  getPaymentModeDisplayName,
} from '../../common/utils/payment-mode.util';
import {
  decryptSecret,
  encryptSecret,
  hasDedicatedEncryptionKey,
  isEncryptedSecret,
} from '../../common/utils/crypto.util';
import {
  fulfillOrderInventoryIdempotent,
  restockOrderInventoryIdempotent,
} from '../operations/utils/inventory-guard.util';
import {
  InventoryTxType,
  NotificationType,
  OFDCallStatus,
  OrderStatus,
  PaymentMode,
  PaymentStatus,
  ReturnReason,
  ReturnStatus,
  RoleType,
  ShipmentStatus,
} from '@prisma/client';

const INDIAN_STATE_CODE_MAP: Record<string, string> = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CG: 'Chhattisgarh',
  CH: 'Chandigarh',
  DD: 'Dadra and Nagar Haveli and Daman and Diu',
  DL: 'Delhi',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OD: 'Odisha',
  OR: 'Odisha',
  PB: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TG: 'Telangana',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  TS: 'Telangana',
  UK: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
};

@Injectable()
export class DelhiveryService implements OnModuleInit {
  private readonly logger = new Logger(DelhiveryService.name);

  // 30-minute bounded in-memory pincode serviceability cache
  private readonly pincodeCache = new Map<string, { expiresAt: number; data: any }>();
  // In-flight manifestation mutex per orderId to prevent duplicate live Delhivery AWBs on concurrent clicks
  private readonly manifestLocks = new Set<string>();
  // Bounded 5-minute cooldown map per IP for DELHIVERY_WEBHOOK_AUTH_WARNING DB log sampling
  private readonly webhookAuthWarnLastLogged = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly delhiveryClient: DelhiveryClient,
    private readonly notificationsService: NotificationsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.getOrCreateConfig();
    } catch (err: any) {
      this.logger.warn(`Startup Delhivery secret encryption check deferred: ${err?.message || err}`);
    }
  }

  private maskSecret(token?: string | null): string {
    if (!token) return '';
    if (token.length <= 8) return '••••••••';
    return `••••••••••••${token.slice(-6)}`;
  }

  private encryptDelhiverySecret(raw?: string | null): string | null {
    const trimmed = (raw || '').trim();
    if (!trimmed) return null;
    const encrypted = encryptSecret(trimmed, 'delhivery-secrets');
    // Self-verify decrypt round-trip before persisting so a live token can never be corrupted
    if (decryptSecret(encrypted, 'delhivery-secrets') !== trimmed) {
      throw new Error('AES-256-GCM round-trip verification failed for Delhivery secret');
    }
    return encrypted;
  }

  private decryptDelhiverySecret(stored?: string | null): string | null {
    if (!stored) return null;
    const decrypted = decryptSecret(stored, 'delhivery-secrets').trim();
    return decrypted || null;
  }

  /**
   * Retrieves or initializes the singleton DelhiveryConfig row.
   * Automatically upgrades any legacy plaintext DB secrets to AES-256-GCM at rest
   * and returns plaintext secrets strictly in-memory for runtime operations.
   */
  async getOrCreateConfig() {
    let config = await this.prisma.delhiveryConfig.findFirst({
      orderBy: { createdAt: 'asc' },
    });

    if (!config) {
      const envFromProcess =
        process.env.DELHIVERY_ENV === 'production' ? 'production' : 'staging';
      const generatedWebhookSecret = `dlv_wh_${crypto.randomBytes(20).toString('hex')}`;
      config = await this.prisma.delhiveryConfig.create({
        data: {
          environment: envFromProcess,
          stagingApiToken: this.encryptDelhiverySecret(process.env.DELHIVERY_STAGING_TOKEN || null),
          productionApiToken: this.encryptDelhiverySecret(process.env.DELHIVERY_API_TOKEN || null),
          clientName: process.env.DELHIVERY_CLIENT_NAME || '5e7e60-AMRITKALASHAYURVEDA-do',
          pickupWarehouseName:
            process.env.DELHIVERY_WAREHOUSE_NAME || 'Mel Ayurveda ( India ) Private Limited',
          originPincode: process.env.DELHIVERY_ORIGIN_PIN || '382345',
          returnAddress:
            'Shop 441, Maruti Plaza, Krishna Nagar, Opp. Vijay Park BRTS Stand, Ahmedabad, Gujarat - 382345',
          returnCity: 'Ahmedabad',
          returnState: 'Gujarat',
          returnPincode: '382345',
          returnPhone: '9974918282',
          webhookSecret: this.encryptDelhiverySecret(generatedWebhookSecret) as string,
        },
      });
    } else if (this.prisma.delhiveryConfig?.update) {
      // Seamless zero-downtime upgrade: encrypt legacy plaintext DB secrets in-place
      const migrationPatch: Record<string, string> = {};
      if (config.stagingApiToken && !isEncryptedSecret(config.stagingApiToken)) {
        const enc = this.encryptDelhiverySecret(config.stagingApiToken);
        if (enc) migrationPatch.stagingApiToken = enc;
      }
      if (config.productionApiToken && !isEncryptedSecret(config.productionApiToken)) {
        const enc = this.encryptDelhiverySecret(config.productionApiToken);
        if (enc) migrationPatch.productionApiToken = enc;
      }
      if (config.webhookSecret && !isEncryptedSecret(config.webhookSecret)) {
        const enc = this.encryptDelhiverySecret(config.webhookSecret);
        if (enc) migrationPatch.webhookSecret = enc;
      }
      if (Object.keys(migrationPatch).length > 0) {
        try {
          config = await this.prisma.delhiveryConfig.update({
            where: { id: config.id },
            data: migrationPatch,
          });
          this.logger.log(
            `Migrated ${Object.keys(migrationPatch).length} legacy plaintext Delhivery secret(s) to AES-256-GCM at rest.`,
          );
        } catch (err: any) {
          this.logger.warn(`Deferred in-place Delhivery secret encryption migration: ${err.message}`);
        }
      }
    }

    return {
      ...config,
      stagingApiToken: this.decryptDelhiverySecret(config.stagingApiToken),
      productionApiToken: this.decryptDelhiverySecret(config.productionApiToken),
      webhookSecret: this.decryptDelhiverySecret(config.webhookSecret) || '',
    };
  }

  async getActiveCredentials(): Promise<{
    creds: DelhiveryActiveCredentials;
    config: Awaited<ReturnType<DelhiveryService['getOrCreateConfig']>>;
  }> {
    const config = await this.getOrCreateConfig();
    const env: DelhiveryEnvironment =
      config.environment === 'production' ? 'production' : 'staging';
    const token =
      env === 'production'
        ? config.productionApiToken || process.env.DELHIVERY_API_TOKEN || ''
        : config.stagingApiToken || process.env.DELHIVERY_STAGING_TOKEN || '';

    return {
      config,
      creds: {
        environment: env,
        apiToken: token,
        pickupWarehouseName: config.pickupWarehouseName,
        clientName: config.clientName,
        originPincode: config.originPincode,
      },
    };
  }

  /**
   * Returns masked configuration safe for Frontend UI
   */
  async getPublicConfig(user?: AuthenticatedUser) {
    const config = await this.getOrCreateConfig();
    const [waybillPoolAvailable, activeShipmentsCount, openPickupsCount] = await Promise.all([
      this.prisma.delhiveryWaybillPool.count({
        where: { environment: config.environment, isConsumed: false },
      }),
      this.prisma.shipment.count({
        where: {
          courierPartner: { contains: 'Delhivery', mode: 'insensitive' },
          status: {
            notIn: [ShipmentStatus.DELIVERED, ShipmentStatus.RTO, ShipmentStatus.CANCELLED],
          },
        },
      }),
      this.prisma.delhiveryPickupRequest.count({
        where: { status: 'OPEN' },
      }),
    ]);

    const effectiveStagingToken =
      config.stagingApiToken?.trim() || process.env.DELHIVERY_STAGING_TOKEN?.trim() || '';
    const effectiveProductionToken =
      config.productionApiToken?.trim() || process.env.DELHIVERY_API_TOKEN?.trim() || '';
    const activeToken =
      config.environment === 'production' ? effectiveProductionToken : effectiveStagingToken;

    let lastWebhookAt: Date | null = null;
    let eventsLast24h = 0;
    try {
      if (this.prisma.auditLog?.findFirst && this.prisma.auditLog?.count) {
        const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const [latestWh, count24h] = await Promise.all([
          this.prisma.auditLog.findFirst({
            where: {
              entityType: 'DelhiveryWebhook',
              action: { in: ['DELHIVERY_SCAN_PUSH_RECEIVED', 'DELHIVERY_WEBHOOK_PING'] },
            },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true },
          }),
          this.prisma.auditLog.count({
            where: {
              entityType: 'DelhiveryWebhook',
              action: 'DELHIVERY_SCAN_PUSH_RECEIVED',
              createdAt: { gte: since24h },
            },
          }),
        ]);
        lastWebhookAt = latestWh?.createdAt || null;
        eventsLast24h = count24h || 0;
      }
    } catch {
      // Non-blocking telemetry
    }

    const canRevealWebhookSecret = !user || user.role === RoleType.SUPER_ADMIN;

    return {
      ...config,
      webhookSecret: canRevealWebhookSecret
        ? config.webhookSecret
        : this.maskSecret(config.webhookSecret),
      stagingApiToken: this.maskSecret(effectiveStagingToken || null),
      productionApiToken: this.maskSecret(effectiveProductionToken || null),
      hasStagingToken: Boolean(effectiveStagingToken),
      hasProductionToken: Boolean(effectiveProductionToken),
      isTokenConfigured: Boolean(activeToken),
      secretsEncryptedAtRest: true,
      hasDedicatedEncryptionKey: hasDedicatedEncryptionKey(),
      baseUrl: this.delhiveryClient.getBaseUrl(
        config.environment === 'production' ? 'production' : 'staging',
      ),
      metrics: {
        waybillPoolAvailable,
        activeShipmentsCount,
        openPickupsCount,
      },
      webhookTelemetry: {
        webhookActive: Boolean(config.isActive),
        lastWebhookAt,
        eventsLast24h,
        autoSyncIntervalSeconds: 120,
      },
    };
  }

  /**
   * Updates Delhivery configuration (Super Admin / Management)
   */
  async updateConfig(dto: UpdateDelhiveryConfigDto, user: AuthenticatedUser) {
    const existing = await this.getOrCreateConfig();
    const data: Record<string, any> = {
      updatedById: user.id,
    };

    if (dto.environment !== undefined) data.environment = dto.environment;
    if (
      dto.stagingApiToken !== undefined &&
      !dto.stagingApiToken.startsWith('••••')
    ) {
      data.stagingApiToken = this.encryptDelhiverySecret(dto.stagingApiToken);
    }
    if (
      dto.productionApiToken !== undefined &&
      !dto.productionApiToken.startsWith('••••')
    ) {
      data.productionApiToken = this.encryptDelhiverySecret(dto.productionApiToken);
    }
    if (dto.clientName !== undefined) data.clientName = dto.clientName.trim();
    if (dto.pickupWarehouseName !== undefined) {
      // Preserve exact interior spaces, only trim accidental leading/trailing whitespace
      data.pickupWarehouseName = dto.pickupWarehouseName.trim();
    }
    if (dto.originPincode !== undefined) data.originPincode = dto.originPincode.trim();
    if (dto.sellerName !== undefined) data.sellerName = dto.sellerName.trim();
    if (dto.sellerAddress !== undefined) data.sellerAddress = dto.sellerAddress.trim();
    if (dto.sellerGstin !== undefined) data.sellerGstin = dto.sellerGstin.trim();
    if (dto.returnAddress !== undefined) data.returnAddress = dto.returnAddress.trim();
    if (dto.returnCity !== undefined) data.returnCity = dto.returnCity.trim();
    if (dto.returnState !== undefined) data.returnState = dto.returnState.trim();
    if (dto.returnPincode !== undefined) data.returnPincode = dto.returnPincode.trim();
    if (dto.returnPhone !== undefined) data.returnPhone = dto.returnPhone.trim();
    if (dto.defaultShippingMode !== undefined) data.defaultShippingMode = dto.defaultShippingMode;
    if (dto.defaultWeightGrams !== undefined) data.defaultWeightGrams = dto.defaultWeightGrams;
    if (dto.defaultLengthCm !== undefined) data.defaultLengthCm = dto.defaultLengthCm;
    if (dto.defaultWidthCm !== undefined) data.defaultWidthCm = dto.defaultWidthCm;
    if (dto.defaultHeightCm !== undefined) data.defaultHeightCm = dto.defaultHeightCm;
    if (dto.autoManifestOnInvoice !== undefined)
      data.autoManifestOnInvoice = dto.autoManifestOnInvoice;
    if (dto.autoPickupEnabled !== undefined) data.autoPickupEnabled = dto.autoPickupEnabled;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.regenerateWebhookSecret) {
      const nextRawSecret = `dlv_wh_${crypto.randomBytes(20).toString('hex')}`;
      data.webhookSecret = this.encryptDelhiverySecret(nextRawSecret);
    }

    await this.prisma.delhiveryConfig.update({
      where: { id: existing.id },
      data,
    });

    this.pincodeCache.clear();

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'DELHIVERY_CONFIG_UPDATED',
        entityType: 'DelhiveryConfig',
        entityId: existing.id,
        newState: {
          environment: data.environment || existing.environment,
          pickupWarehouseName: data.pickupWarehouseName ?? existing.pickupWarehouseName,
          autoManifestOnInvoice: data.autoManifestOnInvoice ?? existing.autoManifestOnInvoice,
          updatedBy: user.employeeCode,
        },
      },
    });

    return this.getPublicConfig(user);
  }

  /**
   * Tests live connectivity with Delhivery API using origin pincode
   */
  async testConnection() {
    const { creds, config } = await this.getActiveCredentials();
    const testPin = config.originPincode || '382345';
    const startMs = Date.now();
    const pinResult = await this.delhiveryClient.checkPincodeServiceability(creds, testPin);
    const latencyMs = Date.now() - startMs;

    return {
      connected: true,
      environment: creds.environment,
      baseUrl: this.delhiveryClient.getBaseUrl(creds.environment),
      latencyMs,
      testedPincode: testPin,
      warehouseConfigured: Boolean(config.pickupWarehouseName?.trim()),
      pickupWarehouseName: config.pickupWarehouseName || null,
      pincodeResult: pinResult,
    };
  }

  // ===========================================================================
  // STEP 1: PINCODE SERVICEABILITY & EXPECTED TAT
  // ===========================================================================
  async checkPincode(pincode: string, mode?: 'Surface' | 'Express') {
    const cleanPin = String(pincode).replace(/\D/g, '').slice(0, 6);
    if (cleanPin.length !== 6) {
      throw new BadRequestException('Pincode must be a 6-digit number');
    }

    const { creds, config } = await this.getActiveCredentials();
    if (!creds.apiToken?.trim()) {
      return {
        configured: false,
        pincode: cleanPin,
        serviceable: null,
        message: 'Delhivery API token not configured yet',
      };
    }

    const cacheKey = `${creds.environment}:${cleanPin}:${mode || config.defaultShippingMode}`;
    const cached = this.pincodeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const [pinInfo, tatInfo] = await Promise.all([
      this.delhiveryClient.checkPincodeServiceability(creds, cleanPin),
      this.delhiveryClient.getExpectedTat(
        creds,
        config.originPincode || '382345',
        cleanPin,
        mode || (config.defaultShippingMode as 'Surface' | 'Express') || 'Surface',
      ),
    ]);

    const stateName = pinInfo.stateCode
      ? INDIAN_STATE_CODE_MAP[pinInfo.stateCode.toUpperCase()] || pinInfo.stateCode
      : null;

    const result = {
      configured: true,
      environment: creds.environment,
      ...pinInfo,
      stateName,
      tat: tatInfo,
    };

    if (this.pincodeCache.size >= 1000) {
      const oldestKey = this.pincodeCache.keys().next().value;
      if (oldestKey) this.pincodeCache.delete(oldestKey);
    }
    this.pincodeCache.set(cacheKey, {
      expiresAt: Date.now() + 30 * 60 * 1000,
      data: result,
    });

    return result;
  }

  // ===========================================================================
  // STEP 2 & 3: WAREHOUSE MANAGEMENT & WAYBILL POOL
  // ===========================================================================
  async createWarehouse(dto: CreateDelhiveryWarehouseDto, user: AuthenticatedUser) {
    const { creds, config } = await this.getActiveCredentials();
    const res = await this.delhiveryClient.createWarehouse(creds, {
      ...dto,
      registered_name: dto.registered_name || config.clientName || undefined,
    });

    // Automatically bind pickupWarehouseName if not yet set
    if (!config.pickupWarehouseName) {
      await this.prisma.delhiveryConfig.update({
        where: { id: config.id },
        data: {
          pickupWarehouseName: dto.name.trim(),
          originPincode: dto.pin.trim(),
          updatedById: user.id,
        },
      });
    }

    return res;
  }

  async updateWarehouse(dto: UpdateDelhiveryWarehouseDto) {
    const { creds } = await this.getActiveCredentials();
    return this.delhiveryClient.updateWarehouse(creds, dto);
  }

  async prefetchWaybills(count = 25) {
    const { creds } = await this.getActiveCredentials();
    const waybills = await this.delhiveryClient.fetchWaybills(creds, count);
    let inserted = 0;

    for (const wb of waybills) {
      try {
        await this.prisma.delhiveryWaybillPool.upsert({
          where: { waybill: wb },
          update: {},
          create: {
            waybill: wb,
            environment: creds.environment,
            isConsumed: false,
          },
        });
        inserted++;
      } catch {
        // Ignore duplicates
      }
    }

    const available = await this.prisma.delhiveryWaybillPool.count({
      where: { environment: creds.environment, isConsumed: false },
    });

    return {
      fetchedCount: waybills.length,
      storedCount: inserted,
      availableInPool: available,
    };
  }

  // ===========================================================================
  // STEP 4: SHIPPING COST ESTIMATOR (SURFACE VS EXPRESS)
  // ===========================================================================
  async estimateShippingCost(params: {
    destinationPin: string;
    weightGrams?: number;
    paymentMode?: string;
  }) {
    const { creds, config } = await this.getActiveCredentials();
    if (!creds.apiToken?.trim()) {
      return { configured: false, surface: null, express: null };
    }

    const cleanDest = String(params.destinationPin || '').replace(/\D/g, '').slice(0, 6);
    if (cleanDest.length !== 6) {
      throw new BadRequestException('Valid 6-digit destination pincode is required for rate check');
    }

    const pt: 'COD' | 'Pre-paid' =
      params.paymentMode === 'CASH_ON_DELIVERY' || params.paymentMode === 'COD'
        ? 'COD'
        : 'Pre-paid';
    const weight = params.weightGrams || config.defaultWeightGrams || 500;
    const originPin = config.originPincode || '382345';

    const [surface, express] = await Promise.all([
      this.delhiveryClient
        .calculateShippingCost(creds, {
          originPin,
          destinationPin: cleanDest,
          weightGrams: weight,
          mode: 'Surface',
          paymentType: pt,
        })
        .catch(() => null),
      this.delhiveryClient
        .calculateShippingCost(creds, {
          originPin,
          destinationPin: cleanDest,
          weightGrams: weight,
          mode: 'Express',
          paymentType: pt,
        })
        .catch(() => null),
    ]);

    return {
      configured: true,
      environment: creds.environment,
      note:
        creds.environment === 'staging'
          ? 'Note: Delhivery Staging environment returns ₹0 rate cards; switch to Production for live contract rates.'
          : undefined,
      originPin,
      destinationPin: cleanDest,
      weightGrams: weight,
      paymentType: pt,
      surface,
      express,
    };
  }

  // ===========================================================================
  // STEP 5: MANIFEST FORWARD SHIPMENT (1-CLICK, BULK & AUTO-MANIFEST)
  // ===========================================================================
  async manifestOrder(
    orderId: string,
    dto: ManifestDelhiveryOrderDto,
    user: AuthenticatedUser,
  ) {
    if (this.manifestLocks.has(orderId)) {
      throw new ConflictException(
        `Manifestation is already in progress for Order ${orderId}. Please wait a moment.`,
      );
    }
    this.manifestLocks.add(orderId);
    try {
      return await this.manifestOrderInternal(orderId, dto, user);
    } finally {
      this.manifestLocks.delete(orderId);
    }
  }

  private async manifestOrderInternal(
    orderId: string,
    dto: ManifestDelhiveryOrderDto,
    user: AuthenticatedUser,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { include: { convertedFrom: true } },
        invoice: true,
        shipment: true,
        items: { include: { product: true } },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }
    if (isNonDelhiveryPaymentMode(order.paymentMode)) {
      throw new BadRequestException(
        `Order ${order.orderNumber} uses ${getPaymentModeDisplayName(order.paymentMode)} dispatch. Delhivery AWB generation is disabled for Face to Face, Indian Post, and Nandan Courier orders — print the Shipping Label and GST Bill directly from Billing.`,
      );
    }

    const { creds, config } = await this.getActiveCredentials();
    const blockedManifestStatuses: OrderStatus[] = [
      OrderStatus.DRAFT,
      OrderStatus.CANCELLED,
      OrderStatus.RETURNED,
      OrderStatus.DELIVERED,
    ];
    if (blockedManifestStatuses.includes(order.status)) {
      throw new BadRequestException(
        `Cannot manifest Order ${order.orderNumber}: order is in ${order.status} status.`,
      );
    }
    if (!order.invoice) {
      throw new BadRequestException(
        `Cannot manifest Order ${order.orderNumber}: Official GST Tax Invoice must be generated first.`,
      );
    }
    if (order.shipment) {
      throw new ConflictException(
        `Order ${order.orderNumber} is already manifested with AWB ${order.shipment.trackingAwb}.`,
      );
    }

    const destPin = String(order.customer?.pincode || '').replace(/\D/g, '').slice(0, 6);
    if (destPin.length !== 6) {
      throw new BadRequestException(
        `Customer pincode "${order.customer?.pincode || 'empty'}" is missing or not a valid 6-digit pincode. Please update customer pincode before manifesting on Delhivery.`,
      );
    }

    const grandTotal = Number(order.invoice.grandTotal || order.totalAmount || 0);
    const labelCod = computeLabelCollectibleAmount(
      order.paymentMode,
      grandTotal,
      Number((order as any).advancePayment || 0),
    );
    const manifestTotalAmount =
      order.paymentMode === PaymentMode.ADVANCE_PAYMENT && labelCod.isCod
        ? labelCod.collectibleAmount
        : grandTotal;
    const shippingMode =
      dto.shippingMode || (config.defaultShippingMode as 'Surface' | 'Express') || 'Surface';
    const weightGrams = dto.weightGrams || config.defaultWeightGrams || 500;
    const lengthCm = dto.lengthCm || config.defaultLengthCm || 20;
    const widthCm = dto.widthCm || config.defaultWidthCm || 15;
    const heightCm = dto.heightCm || config.defaultHeightCm || 10;

    const totalQty = order.items.reduce((sum, it) => sum + (it.quantity || 1), 0);
    const productNames = order.items
      .map((it) => `${it.product?.name || 'Ayurvedic Formulation'} x${it.quantity}`)
      .join(', ');

    const shipmentPayload: DelhiveryShipmentItemPayload = {
      name: order.customer.fullName || 'Patient',
      add: order.customer.address || `${order.customer.city || ''}, ${order.customer.state || ''}`,
      pin: destPin,
      city: order.customer.city || 'Ahmedabad',
      state: order.customer.state || 'Gujarat',
      country: 'India',
      phone: order.customer.phoneNumber,
      order: order.orderNumber,
      payment_mode: labelCod.delhiveryPaymentMode,
      cod_amount: labelCod.isCod ? labelCod.collectibleAmount.toFixed(2) : 0,
      total_amount: manifestTotalAmount.toFixed(2),
      products_desc: productNames || 'Ayurvedic Wellness Formulations',
      hsn_code:
        order.items.find((it) => it.product?.hsnCode)?.product?.hsnCode || '30049011',
      seller_name: config.sellerName,
      seller_add: config.sellerAddress,
      seller_inv: order.invoice.invoiceNumber,
      quantity: String(totalQty || 1),
      waybill: dto.waybill?.trim() || '',
      weight: weightGrams,
      shipment_length: lengthCm,
      shipment_width: widthCm,
      shipment_height: heightCm,
      shipping_mode: shippingMode,
      address_type: 'home',
      fragile_shipment: Boolean(dto.fragileShipment),
      ewbn: dto.ewbn?.trim() || '',
      order_date: order.createdAt.toISOString().replace('T', ' ').slice(0, 19),
      return_name: config.sellerName,
      return_add: config.returnAddress || config.sellerAddress,
      return_city: config.returnCity || 'Ahmedabad',
      return_state: config.returnState || 'Gujarat',
      return_pin: config.returnPincode || config.originPincode || '382345',
      return_country: 'India',
      return_phone: config.returnPhone || '9974918282',
    };

    const cmuRes = await this.delhiveryClient.manifestShipments(
      creds,
      [shipmentPayload],
      config.pickupWarehouseName || '',
    );

    const pkg = Array.isArray(cmuRes?.packages) ? cmuRes.packages[0] : null;
    if (!cmuRes?.success || !pkg || String(pkg.status).toLowerCase() !== 'success' || !pkg.waybill) {
      const remarks = Array.isArray(pkg?.remarks)
        ? pkg.remarks.filter(Boolean).join('; ')
        : pkg?.remarks || cmuRes?.rmk || JSON.stringify(cmuRes).slice(0, 220);
      throw new BadRequestException(
        `Delhivery Manifestation Rejected for ${order.orderNumber}: ${remarks || 'Check warehouse name, wallet balance, or pincode serviceability'}`,
      );
    }

    const awb = String(pkg.waybill).trim();
    const trackingUrl = `https://www.delhivery.com/track/package/${awb}`;

    const createdShipment = await this.prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.create({
        data: {
          orderId: order.id,
          courierPartner: 'Delhivery',
          trackingAwb: awb,
          trackingUrl,
          status: ShipmentStatus.MANIFESTED,
          dispatchedAt: new Date(),
          shipmentDirection: 'FORWARD',
          shippingMode,
          weightGrams,
          lengthCm,
          widthCm,
          heightCm,
          delhiveryUploadWbn: cmuRes.upload_wbn || null,
          delhiverySortCode: pkg.sort_code || null,
          delhiveryStatusType: 'UD',
          delhiveryRawStatus: 'Manifested',
          delhiveryInstructions: 'Consignment manifested via Delhivery B2C API',
          lastScanAt: new Date(),
        },
      });

      await tx.shipmentScanEvent.create({
        data: {
          shipmentId: shipment.id,
          statusType: 'UD',
          status: 'Manifested',
          scannedLocation: config.pickupWarehouseName || 'Origin Warehouse',
          instructions: `Manifested on Delhivery (${shippingMode}, ${weightGrams}g)`,
          scanDateTime: new Date(),
          rawPayload: pkg,
        },
      });

      await tx.order.update({
        where: { id: order.id },
        data: { status: OrderStatus.SHIPPED },
      });

      if (dto.waybill) {
        await tx.delhiveryWaybillPool
          .updateMany({
            where: { waybill: awb },
            data: {
              isConsumed: true,
              consumedByOrderId: order.id,
              consumedAt: new Date(),
            },
          })
          .catch(() => {});
      }

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'DELHIVERY_SHIPMENT_MANIFESTED',
          entityType: 'Shipment',
          entityId: shipment.id,
          newState: {
            orderNumber: order.orderNumber,
            awb,
            uploadWbn: cmuRes.upload_wbn,
            shippingMode,
            weightGrams,
            environment: creds.environment,
          },
        },
      });

      return shipment;
    });

    // Enrich shipment immediately with Delhivery packing-slip sort code, destination center & PDF URL
    const enrichedShipment = await this.enrichShipmentWithPackingSlip(
      createdShipment,
      creds,
      destPin,
      order.customer.state || 'Gujarat',
    );

    // Notify Salesperson & Management asynchronously
    this.notifyOrderDispatched(order, enrichedShipment, user).catch((err) =>
      this.logger.warn(`Notification warning: ${err.message}`),
    );

    return enrichedShipment;
  }

  /**
   * Fetches Delhivery /api/p/packing_slip (and pincode hub fallback) immediately after manifestation
   * so Sort Code, Destination Center (e.g. Veraval_Vidhyutnagar_D (Gujarat)), and PDF link are ready on the bill.
   */
  private async enrichShipmentWithPackingSlip(
    shipment: any,
    creds: any,
    destPin?: string,
    destState?: string,
  ) {
    try {
      let sortCode = shipment.delhiverySortCode || null;
      let destinationCenter = shipment.delhiveryDestinationCenter || null;
      let labelPdfUrl = shipment.labelPdfUrl || null;
      let labelPayloadJson: any = shipment.labelPayloadJson || null;

      try {
        const slipRes = await this.delhiveryClient.generateShippingLabel(
          creds,
          shipment.trackingAwb,
          true,
          '4R',
        );
        const pkg = Array.isArray(slipRes?.packages) ? slipRes.packages[0] : null;
        if (pkg) {
          labelPayloadJson = pkg;
          if (pkg.pdf_download_link) labelPdfUrl = pkg.pdf_download_link;
          if (pkg.sort_code) sortCode = String(pkg.sort_code).trim();
          const rawCenter = pkg.destination || pkg.cn || pkg.dws || pkg.radd || null;
          if (rawCenter) {
            destinationCenter = String(rawCenter).trim();
          }
        }
      } catch (slipErr: any) {
        this.logger.debug(`Packing slip enrichment skipped for ${shipment.trackingAwb}: ${slipErr.message}`);
      }

      if (!destinationCenter && destPin) {
        try {
          const pinRes = await this.delhiveryClient.checkPincodeServiceability(creds, destPin);
          if (pinRes?.centerName) {
            destinationCenter = destState
              ? `${pinRes.centerName} (${destState})`
              : pinRes.centerName;
          }
        } catch {
          // Non-fatal
        }
      }

      if (
        sortCode !== shipment.delhiverySortCode ||
        destinationCenter !== shipment.delhiveryDestinationCenter ||
        labelPdfUrl !== shipment.labelPdfUrl ||
        labelPayloadJson
      ) {
        return await this.prisma.shipment.update({
          where: { id: shipment.id },
          data: {
            delhiverySortCode: sortCode,
            delhiveryDestinationCenter: destinationCenter,
            labelPdfUrl,
            ...(labelPayloadJson ? { labelPayloadJson } : {}),
          },
        });
      }
    } catch (err: any) {
      this.logger.warn(`Non-fatal label enrichment error for ${shipment.trackingAwb}: ${err.message}`);
    }
    return shipment;
  }

  async manifestBulkOrders(dto: BulkManifestDelhiveryDto, user: AuthenticatedUser) {
    const succeeded: Array<{ orderId: string; orderNumber?: string; awb: string }> = [];
    const failed: Array<{ orderId: string; error: string }> = [];

    for (const orderId of dto.orderIds) {
      try {
        const shipment = await this.manifestOrder(
          orderId,
          {
            shippingMode: dto.shippingMode,
            weightGrams: dto.weightGrams,
          },
          user,
        );
        succeeded.push({
          orderId,
          awb: shipment.trackingAwb,
        });
      } catch (err: any) {
        failed.push({
          orderId,
          error: err?.message || 'Manifestation failed',
        });
      }
    }

    return {
      totalRequested: dto.orderIds.length,
      succeededCount: succeeded.length,
      failedCount: failed.length,
      succeeded,
      failed,
    };
  }

  /**
   * Automatic Hook invoked by InvoicesService when a Billing Executive creates a bill.
   * Manifests on Delhivery API & attaches live AWB, Sort Code, Destination Center, and PDF URL.
   */
  async tryAutoManifestAfterInvoice(
    orderId: string,
    user: AuthenticatedUser,
  ): Promise<{ shipment: any | null; warning?: string; skippedNonDelhivery?: boolean }> {
    const orderMeta = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, orderNumber: true, paymentMode: true },
    });
    if (orderMeta && isNonDelhiveryPaymentMode(orderMeta.paymentMode)) {
      this.logger.log(
        `Skipping Delhivery AWB auto-manifest for Order ${orderMeta.orderNumber} (${getPaymentModeDisplayName(orderMeta.paymentMode)} — label & bill only).`,
      );
      return { shipment: null, skippedNonDelhivery: true };
    }

    const { creds, config } = await this.getActiveCredentials();
    if (!config.isActive || !config.autoManifestOnInvoice) {
      return { shipment: null };
    }

    if (!creds.apiToken?.trim()) {
      return {
        shipment: null,
        warning: 'Delhivery API token not configured yet — configure it in Delhivery API Automation to auto-generate live AWB labels.',
      };
    }

    try {
      const shipment = await this.manifestOrder(orderId, {}, user);
      return { shipment };
    } catch (err: any) {
      this.logger.warn(
        `Auto-manifest skipped for order ${orderId} (can be retried from Billing History or Dispatch): ${err.message}`,
      );
      return {
        shipment: null,
        warning: err?.message || 'Delhivery auto-manifest skipped',
      };
    }
  }

  // ===========================================================================
  // STEP 5 (REVERSE): MANIFEST RVP / REPLACEMENT SHIPMENT FROM RETURNS DESK
  // ===========================================================================
  async manifestReversePickup(
    returnId: string,
    dto: ManifestReversePickupDto,
    user: AuthenticatedUser,
  ) {
    const { creds, config } = await this.getActiveCredentials();

    const orderReturn = await this.prisma.orderReturn.findUnique({
      where: { id: returnId },
      include: {
        order: {
          include: {
            customer: true,
            items: { include: { product: true } },
            invoice: true,
          },
        },
        shipment: true,
      },
    });

    if (!orderReturn) {
      throw new NotFoundException(`Return record ${returnId} not found`);
    }

    const order = orderReturn.order;
    const custPin = String(order.customer?.pincode || '').replace(/\D/g, '').slice(0, 6);
    if (custPin.length !== 6) {
      throw new BadRequestException('Customer 6-digit pincode is required for Reverse Pickup.');
    }

    const mode = dto.mode || 'Pickup';
    const weightGrams = dto.weightGrams || config.defaultWeightGrams || 500;
    const productNames = order.items
      .map((it) => `${it.product?.name || 'Ayurvedic Formulation'} x${it.quantity}`)
      .join(', ');

    const rvpOrderRef = `${orderReturn.returnCode}`;

    const rvpPayload: DelhiveryShipmentItemPayload = {
      name: order.customer.fullName || 'Patient',
      add: order.customer.address || `${order.customer.city || ''}, ${order.customer.state || ''}`,
      pin: custPin,
      city: order.customer.city || '',
      state: order.customer.state || '',
      country: 'India',
      phone: order.customer.phoneNumber,
      order: rvpOrderRef,
      payment_mode: mode,
      cod_amount: 0,
      total_amount: Number(order.totalAmount || 0).toFixed(2),
      products_desc: productNames,
      hsn_code:
        order.items.find((it) => it.product?.hsnCode)?.product?.hsnCode || '30049011',
      quantity: String(order.items.reduce((s, i) => s + i.quantity, 0) || 1),
      weight: weightGrams,
      shipping_mode: 'Surface',
      return_name: config.sellerName,
      return_add: config.returnAddress || config.sellerAddress,
      return_city: config.returnCity || 'Ahmedabad',
      return_state: config.returnState || 'Gujarat',
      return_pin: config.returnPincode || config.originPincode || '382345',
      return_country: 'India',
      return_phone: config.returnPhone || '9974918282',
    };

    const cmuRes = await this.delhiveryClient.manifestShipments(
      creds,
      [rvpPayload],
      config.pickupWarehouseName || '',
    );

    const pkg = Array.isArray(cmuRes?.packages) ? cmuRes.packages[0] : null;
    if (!cmuRes?.success || !pkg || String(pkg.status).toLowerCase() !== 'success' || !pkg.waybill) {
      const remarks = Array.isArray(pkg?.remarks)
        ? pkg.remarks.filter(Boolean).join('; ')
        : pkg?.remarks || cmuRes?.rmk || 'Reverse pickup rejected by Delhivery';
      throw new BadRequestException(`Delhivery Reverse Pickup Failed: ${remarks}`);
    }

    const rvpAwb = String(pkg.waybill).trim();

    await this.prisma.orderReturn.update({
      where: { id: orderReturn.id },
      data: {
        status: ReturnStatus.RETURN_APPROVED,
        callNotes: `${orderReturn.callNotes ? orderReturn.callNotes + '\n' : ''}[DELHIVERY ${mode} AWB: ${rvpAwb}] Reverse pickup scheduled at customer doorstep.`,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'DELHIVERY_RVP_MANIFESTED',
        entityType: 'OrderReturn',
        entityId: orderReturn.id,
        newState: {
          returnCode: orderReturn.returnCode,
          rvpAwb,
          mode,
        },
      },
    });

    return {
      success: true,
      returnCode: orderReturn.returnCode,
      rvpAwb,
      mode,
      trackingUrl: `https://www.delhivery.com/track/package/${rvpAwb}`,
    };
  }

  // ===========================================================================
  // STEP 5B & 5C: EDIT & CANCEL SHIPMENT
  // ===========================================================================
  async editShipment(
    shipmentId: string,
    dto: EditDelhiveryShipmentDto,
    user: AuthenticatedUser,
  ) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { order: { include: { customer: true } } },
    });
    if (!shipment) throw new NotFoundException(`Shipment ${shipmentId} not found`);

    const editBlockedStatuses: ShipmentStatus[] = [
      ShipmentStatus.OUT_FOR_DELIVERY,
      ShipmentStatus.DELIVERED,
      ShipmentStatus.RTO,
      ShipmentStatus.CANCELLED,
      ShipmentStatus.LOST,
    ];
    if (editBlockedStatuses.includes(shipment.status)) {
      throw new BadRequestException(
        `Delhivery blocks edits once shipment is in ${shipment.status} status.`,
      );
    }

    const { creds } = await this.getActiveCredentials();
    const res = await this.delhiveryClient.editShipment(creds, {
      waybill: shipment.trackingAwb,
      name: dto.name,
      phone: dto.phone,
      add: dto.add,
      pt: dto.paymentType,
      cod: dto.codAmount,
      gm: dto.weightGrams,
    });

    if (res && (res.status === false || res.error)) {
      const errText = String(res.error || res.remark || res.rmk || res.message || 'Edit rejected by Delhivery');
      throw new BadRequestException(`Delhivery rejected shipment edit for AWB ${shipment.trackingAwb}: ${errText}`);
    }

    if (dto.add || dto.phone || dto.name) {
      await this.prisma.customer.update({
        where: { id: shipment.order.customerId },
        data: {
          ...(dto.name ? { fullName: dto.name.trim() } : {}),
          ...(dto.add ? { address: dto.add.trim() } : {}),
          ...(dto.phone ? { phoneNumber: sanitizeDelhiveryPhone(dto.phone) } : {}),
        },
      });
    }

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'DELHIVERY_SHIPMENT_EDITED',
        entityType: 'Shipment',
        entityId: shipment.id,
        newState: { waybill: shipment.trackingAwb, changes: dto as any, response: res },
      },
    });

    return { shipmentId: shipment.id, waybill: shipment.trackingAwb, delhiveryResponse: res };
  }

  /**
   * Cancels a pre-pickup live Delhivery waybill on Delhivery B2C API (/api/p/edit cancellation=true).
   * Used by Billing Desk cancellation so live AWBs are cancelled immediately on one.delhivery.com
   * before pickup, while blocking cancellation if Delhivery reports the parcel was already picked up.
   */
  async cancelPrePickupWaybillOnDelhivery(trackingAwb: string): Promise<{
    attempted: boolean;
    delhiveryCancelled: boolean;
    alreadyCancelled?: boolean;
    message: string;
    response?: any;
  }> {
    const cleanAwb = (trackingAwb || '').trim();
    if (!cleanAwb || !/^\d{10,20}$/.test(cleanAwb)) {
      return {
        attempted: false,
        delhiveryCancelled: false,
        message: 'Local/non-Delhivery AWB voided in ERP.',
      };
    }

    const { creds, config } = await this.getActiveCredentials();
    if (!config.isActive || !creds.apiToken?.trim()) {
      return {
        attempted: false,
        delhiveryCancelled: false,
        message: 'Delhivery live API token not active; order & label cancelled locally in ERP.',
      };
    }

    try {
      const res = await this.delhiveryClient.cancelShipment(creds, cleanAwb);

      const errText = String(
        res?.error || res?.remark || res?.rmk || res?.message || '',
      ).trim();
      const lower = errText.toLowerCase();

      if (res && res.status === false) {
        if (lower.includes('already') && lower.includes('cancel')) {
          return {
            attempted: true,
            delhiveryCancelled: true,
            alreadyCancelled: true,
            message: 'AWB was already cancelled on Delhivery portal.',
            response: res,
          };
        }
        if (
          lower.includes('picked') ||
          lower.includes('transit') ||
          lower.includes('dispatch') ||
          lower.includes('delivered') ||
          lower.includes('rto') ||
          lower.includes('cannot be cancel') ||
          lower.includes('not allowed')
        ) {
          throw new BadRequestException(
            `Cannot cancel from Billing Desk: Delhivery reports AWB ${cleanAwb} is already picked up or in transit (${errText}). Please sync tracking or handle via Courier Tracking RTO.`,
          );
        }
        throw new BadRequestException(
          `Delhivery rejected cancellation for AWB ${cleanAwb}: ${errText || 'Unknown Delhivery API error'}`,
        );
      }

      return {
        attempted: true,
        delhiveryCancelled: true,
        message: `Live Delhivery AWB ${cleanAwb} cancelled via Delhivery API.`,
        response: res,
      };
    } catch (err: any) {
      if (err instanceof BadRequestException) {
        throw err;
      }
      const msg = String(err?.message || err || '');
      const lower = msg.toLowerCase();
      if (lower.includes('already') && lower.includes('cancel')) {
        return {
          attempted: true,
          delhiveryCancelled: true,
          alreadyCancelled: true,
          message: 'AWB was already cancelled on Delhivery portal.',
        };
      }
      if (
        lower.includes('picked') ||
        lower.includes('transit') ||
        lower.includes('dispatch') ||
        lower.includes('delivered')
      ) {
        throw new BadRequestException(
          `Cannot cancel from Billing Desk: Delhivery reports AWB ${cleanAwb} has already left the warehouse (${msg}).`,
        );
      }
      throw new BadRequestException(
        `Could not cancel live Delhivery AWB ${cleanAwb} on Delhivery (${msg}). Please check Delhivery connectivity or retry.`,
      );
    }
  }

  async cancelShipment(shipmentId: string, user: AuthenticatedUser, reason?: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        order: {
          include: {
            items: true,
            customer: { include: { convertedFrom: true } },
          },
        },
      },
    });
    if (!shipment) throw new NotFoundException(`Shipment ${shipmentId} not found`);

    const cancelBlockedStatuses: ShipmentStatus[] = [
      ShipmentStatus.OUT_FOR_DELIVERY,
      ShipmentStatus.DELIVERED,
      ShipmentStatus.RTO,
      ShipmentStatus.RTO_IN_TRANSIT,
      ShipmentStatus.CANCELLED,
      ShipmentStatus.LOST,
    ];
    if (cancelBlockedStatuses.includes(shipment.status)) {
      throw new BadRequestException(`Cannot cancel shipment in ${shipment.status} state.`);
    }

    const { creds } = await this.getActiveCredentials();
    const res = await this.delhiveryClient.cancelShipment(creds, shipment.trackingAwb);

    if (res && res.status === false) {
      const errText = String(res.error || res.remark || res.rmk || res.message || '').trim();
      const lower = errText.toLowerCase();
      if (!(lower.includes('already') && lower.includes('cancel'))) {
        throw new BadRequestException(
          `Delhivery rejected cancellation for AWB ${shipment.trackingAwb}: ${errText || 'Unknown error'}`,
        );
      }
    }

    const isPrePickup =
      shipment.status === ShipmentStatus.MANIFESTED ||
      shipment.status === ShipmentStatus.NOT_PICKED;
    const cleanReason = reason?.trim();
    const instructionsText = isPrePickup
      ? cleanReason
        ? `Cancelled pre-pickup (${user.employeeCode}): ${cleanReason}`
        : 'Cancelled pre-pickup via Delhivery API'
      : cleanReason
      ? `Cancelled in-transit to RTO (${user.employeeCode}): ${cleanReason}`
      : 'Cancelled in-transit (converting to RTO)';

    await this.prisma.$transaction(async (tx) => {
      await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: isPrePickup ? ShipmentStatus.CANCELLED : ShipmentStatus.RTO_IN_TRANSIT,
          delhiveryRawStatus: isPrePickup ? 'Cancelled' : 'RTO Initiated',
          delhiveryInstructions: instructionsText,
        },
      });

      if (isPrePickup) {
        const cancelNote = cleanReason
          ? `[DELHIVERY CANCELLED] AWB ${shipment.trackingAwb} cancelled pre-pickup by ${user.employeeCode} — Reason: ${cleanReason}`
          : `[DELHIVERY CANCELLED] AWB ${shipment.trackingAwb} cancelled pre-pickup via Delhivery API by ${user.employeeCode}. Removed from dispatch & stock restored.`;
        const existingNotes = shipment.order.notes || '';
        const nextNotes = existingNotes.includes(cancelNote)
          ? existingNotes
          : [existingNotes, cancelNote].filter(Boolean).join('\n');

        await tx.order.update({
          where: { id: shipment.orderId },
          data: {
            status: OrderStatus.CANCELLED,
            notes: nextNotes,
          },
        });

        await syncLeadOnOrderRejection(tx, {
          orderId: shipment.orderId,
          orderNumber: shipment.order.orderNumber,
          orderNotes: nextNotes,
          customerId: shipment.order.customerId,
          convertedFromId:
            shipment.order.customer?.convertedFromId ||
            shipment.order.customer?.convertedFrom?.id ||
            null,
          customerPhone: shipment.order.customer?.phoneNumber || null,
          changedById: user.id,
          reason: `Order ${shipment.order.orderNumber} cancelled pre-pickup via Delhivery (${user.employeeCode})${cleanReason ? `: ${cleanReason}` : ''}`,
        });

        // Restore reserved stock back to available warehouse pool since box never left warehouse (idempotent + safe 255-char notes)
        await restockOrderInventoryIdempotent(tx, {
          orderNumber: shipment.order.orderNumber,
          items: shipment.order.items || [],
          notes: `Pre-pickup Delhivery shipment ${shipment.trackingAwb} cancelled for Order ${shipment.order.orderNumber}${cleanReason ? ` (${cleanReason})` : ''}`,
          txType: InventoryTxType.ORDER_CANCELLED,
          requirePriorReservation: false,
        });
      } else {
        // Post-pickup cancellation triggers in-transit RTO: sync Order/Lead and ensure an OrderReturn desk case exists
        await tx.order.update({
          where: { id: shipment.orderId },
          data: { status: OrderStatus.RETURNED },
        });

        await syncLeadOnOrderRejection(tx, {
          orderId: shipment.orderId,
          orderNumber: shipment.order.orderNumber,
          orderNotes: shipment.order.notes,
          customerId: shipment.order.customerId,
          convertedFromId:
            shipment.order.customer?.convertedFromId ||
            shipment.order.customer?.convertedFrom?.id ||
            null,
          customerPhone: shipment.order.customer?.phoneNumber || null,
          changedById: user.id,
          reason: `Order ${shipment.order.orderNumber} cancelled in-transit -> RTO via Delhivery (${user.employeeCode})${cleanReason ? `: ${cleanReason}` : ''}`,
        });

        const existingReturn = await tx.orderReturn.findFirst({
          where: { orderId: shipment.orderId },
        });
        if (!existingReturn) {
          const year = new Date().getFullYear();
          const count = await tx.orderReturn.count();
          const returnCode = `MEL-RET-${year}-${String(count + 1).padStart(6, '0')}`;
          await tx.orderReturn.create({
            data: {
              returnCode,
              orderId: shipment.orderId,
              shipmentId: shipment.id,
              status: ReturnStatus.PENDING_CALL,
              returnReason: ReturnReason.CUSTOMER_REFUSED,
              customerRemarks: instructionsText,
              handledById: user.id,
              isRestocked: false,
            },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'DELHIVERY_SHIPMENT_CANCELLED',
          entityType: 'Shipment',
          entityId: shipment.id,
          newState: { waybill: shipment.trackingAwb, isPrePickup, reason: cleanReason || null, response: res },
        },
      });
    });

    if (isPrePickup) {
      await this.notifyOrderCancelledOnDelhivery(
        shipment.order,
        shipment.trackingAwb,
        cleanReason || 'Cancelled pre-pickup via Delhivery API',
      );
    }

    return {
      cancelled: true,
      waybill: shipment.trackingAwb,
      newStatus: isPrePickup ? ShipmentStatus.CANCELLED : ShipmentStatus.RTO_IN_TRANSIT,
      reason: cleanReason || null,
      delhiveryResponse: res,
    };
  }

  // ===========================================================================
  // STEP 7: THERMAL 4R / A4 SHIPPING LABEL & EPOD
  // ===========================================================================
  async getShippingLabel(shipmentId: string, size: '4R' | 'A4' = '4R') {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        order: {
          include: {
            customer: true,
            invoice: true,
            items: { include: { product: true } },
          },
        },
      },
    });
    if (!shipment) throw new NotFoundException(`Shipment ${shipmentId} not found`);

    const { creds } = await this.getActiveCredentials();
    const res = await this.delhiveryClient.generateShippingLabel(
      creds,
      shipment.trackingAwb,
      true,
      size,
    );

    const pkg = Array.isArray(res?.packages) ? res.packages[0] : null;
    const pdfUrl = pkg?.pdf_download_link || null;
    const sortCode = pkg?.sort_code ? String(pkg.sort_code).trim() : shipment.delhiverySortCode;
    const destCenter =
      pkg?.destination || pkg?.cn || pkg?.dws || shipment.delhiveryDestinationCenter || null;

    if (
      (pdfUrl && pdfUrl !== shipment.labelPdfUrl) ||
      sortCode !== shipment.delhiverySortCode ||
      destCenter !== shipment.delhiveryDestinationCenter ||
      pkg
    ) {
      await this.prisma.shipment.update({
        where: { id: shipment.id },
        data: {
          ...(pdfUrl ? { labelPdfUrl: pdfUrl } : {}),
          ...(sortCode ? { delhiverySortCode: sortCode } : {}),
          ...(destCenter ? { delhiveryDestinationCenter: String(destCenter).trim() } : {}),
          ...(pkg ? { labelPayloadJson: pkg } : {}),
        },
      });
    }

    const config = await this.getOrCreateConfig();

    return {
      waybill: shipment.trackingAwb,
      pdfSize: size,
      pdfDownloadUrl: pdfUrl,
      packageData: pkg,
      orderNumber: shipment.order.orderNumber,
      sellerConfig: {
        sellerName: config.sellerName,
        sellerAddress: config.sellerAddress,
        sellerGstin: config.sellerGstin,
        sellerBrandLogoUrl: (config as any).sellerBrandLogoUrl || '/images/melayurveda-logo.png',
        returnAddress: config.returnAddress || config.sellerAddress,
        returnCity: config.returnCity || 'Ahmedabad',
        returnState: config.returnState || 'Gujarat',
        returnPincode: config.returnPincode || config.originPincode || '382345',
      },
    };
  }

  /**
   * Batch Shipping Label Generator (4-Up A4 Sheet or 4R Thermal) for Billing Desk.
   * Auto-manifests any billed order missing a Delhivery AWB, fetches official multi-waybill PDF URL,
   * and returns full structured label records matching the 4-per-A4 Delhivery label format.
   */
  async getBatchShippingLabels(
    params: {
      orderIds?: string[];
      shipmentIds?: string[];
      invoiceIds?: string[];
      size?: '4R' | 'A4';
    },
    user: AuthenticatedUser,
  ) {
    const config = await this.getOrCreateConfig();
    const size = params.size === '4R' ? '4R' : 'A4';

    const orderIdsSet = new Set<string>(params.orderIds || []);

    if (params.invoiceIds?.length) {
      const invs = await this.prisma.invoice.findMany({
        where: { id: { in: params.invoiceIds } },
        select: { orderId: true },
      });
      invs.forEach((i) => orderIdsSet.add(i.orderId));
    }

    if (params.shipmentIds?.length) {
      const shps = await this.prisma.shipment.findMany({
        where: { id: { in: params.shipmentIds } },
        select: { orderId: true },
      });
      shps.forEach((s) => orderIdsSet.add(s.orderId));
    }

    const targetOrderIds = Array.from(orderIdsSet);
    if (targetOrderIds.length === 0) {
      throw new BadRequestException('Please select at least one billed order to generate shipping labels.');
    }

    const orders = await this.prisma.order.findMany({
      where: { id: { in: targetOrderIds } },
      include: {
        customer: true,
        invoice: true,
        shipment: true,
        items: { include: { product: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const failed: Array<{ orderId: string; orderNumber: string; error: string }> = [];
    const labels: any[] = [];
    const liveWaybills: string[] = [];

    for (const order of orders) {
      if (
        order.status === OrderStatus.CANCELLED ||
        order.status === OrderStatus.RETURNED ||
        order.status === OrderStatus.DRAFT ||
        order.shipment?.status === ShipmentStatus.CANCELLED
      ) {
        failed.push({
          orderId: order.id,
          orderNumber: order.orderNumber,
          error: `Shipping label voided/blocked because order is ${order.status}.`,
        });
        continue;
      }

      const nonDelhivery = isNonDelhiveryPaymentMode(order.paymentMode);
      let shipment = order.shipment;

      if (!shipment && order.invoice && !nonDelhivery) {
        const autoRes = await this.tryAutoManifestAfterInvoice(order.id, user);
        if (autoRes.shipment) {
          shipment = autoRes.shipment;
        } else if (autoRes.warning) {
          failed.push({
            orderId: order.id,
            orderNumber: order.orderNumber,
            error: autoRes.warning,
          });
        }
      }

      if (shipment?.trackingAwb && !nonDelhivery) {
        liveWaybills.push(shipment.trackingAwb);
      }

      const batchGrandTotal = Number(order.invoice?.grandTotal || order.totalAmount || 0);
      const batchLabelCod = computeLabelCollectibleAmount(
        order.paymentMode,
        batchGrandTotal,
        Number((order as any).advancePayment || 0),
      );

      labels.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        invoiceNumber: order.invoice?.invoiceNumber || null,
        issuedAt: order.invoice?.issuedAt || order.createdAt,
        paymentMode: order.paymentMode,
        isNonDelhivery: nonDelhivery,
        collectibleAmount: batchLabelCod.collectibleAmount,
        orderTotal: batchGrandTotal,
        customer: {
          fullName: order.customer?.fullName || 'Patient',
          phoneNumber: order.customer?.phoneNumber || '',
          address: order.customer?.address || '',
          city: order.customer?.city || '',
          state: order.customer?.state || 'Gujarat',
          pincode: order.customer?.pincode || '',
        },
        shipment: shipment
          ? {
              id: shipment.id,
              trackingAwb: shipment.trackingAwb,
              shippingMode: shipment.shippingMode || 'Surface',
              sortCode: shipment.delhiverySortCode || null,
              destinationCenter: shipment.delhiveryDestinationCenter || null,
              labelPdfUrl: shipment.labelPdfUrl || null,
              courierPartner: shipment.courierPartner,
            }
          : null,
        items: order.items.map((it) => ({
          name: it.product?.name || 'Ayurvedic Formulation',
          sku: it.product?.sku || '',
          quantity: it.quantity,
          mrpPrice: Number(it.product?.mrpPrice || it.unitPrice || 0),
          unitPrice: Number(it.unitPrice || 0),
          totalPrice: Number(it.totalPrice || 0),
        })),
      });
    }

    // Fetch official multi-waybill Delhivery PDF link if live Delhivery token is active
    let officialBatchPdfUrl: string | null = null;
    const { creds: activeCreds } = await this.getActiveCredentials();

    if (liveWaybills.length > 0 && activeCreds.apiToken?.trim()) {
      try {
        const batchSlip = await this.delhiveryClient.generateShippingLabel(
          activeCreds,
          liveWaybills,
          true,
          size,
        );
        const pkgs = Array.isArray(batchSlip?.packages) ? batchSlip.packages : [];
        officialBatchPdfUrl =
          batchSlip?.pdf_download_link || pkgs.find((p: any) => p?.pdf_download_link)?.pdf_download_link || null;
      } catch (err: any) {
        this.logger.debug(`Official batch Delhivery PDF link unavailable: ${err.message}`);
      }
    }

    return {
      size,
      totalLabels: labels.length,
      officialBatchPdfUrl,
      sellerConfig: {
        sellerName: config.sellerName,
        sellerAddress: config.sellerAddress,
        sellerGstin: config.sellerGstin,
        sellerBrandLogoUrl: (config as any).sellerBrandLogoUrl || '/images/melayurveda-logo.png',
        returnAddress: config.returnAddress || config.sellerAddress,
        returnCity: config.returnCity || 'Ahmedabad',
        returnState: config.returnState || 'Gujarat',
        returnPincode: config.returnPincode || config.originPincode || '382345',
      },
      labels,
      failed,
    };
  }

  // ===========================================================================
  // STEP 8: RAISE WAREHOUSE PICKUP REQUEST (PUR)
  // ===========================================================================
  async raisePickupRequest(dto: RaiseDelhiveryPickupDto, user: AuthenticatedUser) {
    const { creds, config } = await this.getActiveCredentials();
    const warehouseName = (dto.warehouseName || config.pickupWarehouseName || '').trim();
    if (!warehouseName) {
      throw new BadRequestException(
        'Delhivery Pickup Warehouse Name is not configured. Please configure it in Delhivery Settings.',
      );
    }

    let expectedCount = dto.expectedPackageCount;
    if (!expectedCount) {
      const manifestedCount = await this.prisma.shipment.count({
        where: {
          courierPartner: { contains: 'Delhivery', mode: 'insensitive' },
          status: { in: [ShipmentStatus.MANIFESTED, ShipmentStatus.NOT_PICKED] },
        },
      });
      expectedCount = Math.max(1, manifestedCount);
    }

    const res = await this.delhiveryClient.raisePickupRequest(creds, {
      pickup_date: dto.pickupDate,
      pickup_time: dto.pickupTime.length === 5 ? `${dto.pickupTime}:00` : dto.pickupTime,
      pickup_location: warehouseName,
      expected_package_count: expectedCount,
    });

    if (!res || res.error || res.success === false || !res.pickup_id) {
      const errDetail =
        res?.error?.message ||
        res?.error ||
        res?.message ||
        res?.pr_exist ||
        'Delhivery did not return a valid pickup_id';
      throw new BadRequestException(
        `Delhivery Pickup Request rejected: ${typeof errDetail === 'string' ? errDetail : JSON.stringify(errDetail)}`,
      );
    }

    const pickupRecord = await this.prisma.delhiveryPickupRequest.create({
      data: {
        pickupId: res?.pickup_id ? String(res.pickup_id) : null,
        warehouseName,
        pickupDate: dto.pickupDate,
        pickupTime: dto.pickupTime,
        expectedPackageCount: expectedCount,
        status: 'OPEN',
        responsePayload: res,
        createdById: user.id,
      },
    });

    return pickupRecord;
  }

  async listPickupRequests() {
    return this.prisma.delhiveryPickupRequest.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
  }

  // ===========================================================================
  // STEP 9: NDR RE-ATTEMPT & POST-9PM IST QUEUEING
  // ===========================================================================
  async submitNdrAction(
    shipmentId: string,
    dto: SubmitDelhiveryNdrDto,
    user: AuthenticatedUser,
  ) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { order: { include: { customer: true } } },
    });
    if (!shipment) throw new NotFoundException(`Shipment ${shipmentId} not found`);

    const nsl = (shipment.delhiveryNslCode || '').toUpperCase();
    if (
      dto.action === 'RE-ATTEMPT' &&
      nsl &&
      !(ACTIONABLE_FORWARD_NDR_NSL_CODES as readonly string[]).includes(nsl)
    ) {
      throw new BadRequestException(
        `Current Delhivery NSL Code "${nsl}" is not eligible for automated RE-ATTEMPT. Allowed NSL codes: ${ACTIONABLE_FORWARD_NDR_NSL_CODES.join(', ')}`,
      );
    }

    if (
      dto.action === 'PICKUP_RESCHEDULE' &&
      nsl &&
      !(ACTIONABLE_RVP_NDR_NSL_CODES as readonly string[]).includes(nsl)
    ) {
      throw new BadRequestException(
        `Current NSL Code "${nsl}" is not eligible for PICKUP_RESCHEDULE. Allowed: ${ACTIONABLE_RVP_NDR_NSL_CODES.join(', ')}`,
      );
    }

    const { creds } = await this.getActiveCredentials();

    // 1. Apply consignee address/phone correction via Edit API first if requested
    if (dto.updatedAddress || dto.updatedPhone) {
      await this.editShipment(
        shipment.id,
        {
          add: dto.updatedAddress,
          phone: dto.updatedPhone,
        },
        user,
      );
    }

    // 2. Attempt immediate NDR submission; if Delhivery reports active open dispatch (daytime lock), queue for 9:10 PM IST!
    try {
      const res = await this.delhiveryClient.submitNdrActions(creds, [
        { waybill: shipment.trackingAwb, act: dto.action },
      ]);
      const uplId = res?.request_id || res?.upl_id || (typeof res === 'string' ? res : null);

      await this.prisma.shipment.update({
        where: { id: shipment.id },
        data: {
          pendingNdrAction: null,
          pendingNdrUplId: uplId ? String(uplId) : null,
          ofdCallStatus: OFDCallStatus.RE_ATTEMPT_SCHEDULED,
          ofdCallNotes: dto.remarks || `Delhivery NDR ${dto.action} submitted (UPL: ${uplId || 'OK'})`,
        },
      });

      return {
        queuedForTonight: false,
        submittedImmediately: true,
        uplId,
        delhiveryResponse: res,
      };
    } catch (err: any) {
      const msg = String(err?.message || '');
      const lowerMsg = msg.toLowerCase();
      const isAuthOrValidationError =
        lowerMsg.includes('http 401') ||
        lowerMsg.includes('http 403') ||
        lowerMsg.includes('unauthorized') ||
        lowerMsg.includes('invalid token') ||
        lowerMsg.includes('not configured') ||
        lowerMsg.includes('invalid waybill') ||
        lowerMsg.includes('not found');
      const isDispatchLockError =
        lowerMsg.includes('dispatch') ||
        lowerMsg.includes('open bag') ||
        lowerMsg.includes('after 9') ||
        lowerMsg.includes('cut-off');
      if (!isAuthOrValidationError && (isDispatchLockError || !isAfterNinePmIst())) {
        await this.prisma.shipment.update({
          where: { id: shipment.id },
          data: {
            pendingNdrAction: dto.action,
            ofdCallStatus: OFDCallStatus.RE_ATTEMPT_SCHEDULED,
            ofdCallNotes:
              dto.remarks ||
              `Queued Delhivery NDR ${dto.action} for automatic execution at 9:10 PM IST after hub dispatch closes.`,
          },
        });

        return {
          queuedForTonight: true,
          submittedImmediately: false,
          message:
            'Package is currently in an open hub dispatch. Action has been queued and will be submitted automatically after 9:00 PM IST.',
        };
      }
      throw err;
    }
  }

  /**
   * Flushes queued NDR actions after 9:00 PM IST
   */
  async flushQueuedNdrActions() {
    const queued = await this.prisma.shipment.findMany({
      where: {
        pendingNdrAction: { not: null },
        status: {
          notIn: [
            ShipmentStatus.DELIVERED,
            ShipmentStatus.RTO,
            ShipmentStatus.CANCELLED,
            ShipmentStatus.LOST,
          ],
        },
      },
      take: 500,
    });
    if (queued.length === 0) return { processed: 0 };

    const { creds } = await this.getActiveCredentials();
    if (!creds.apiToken?.trim()) return { processed: 0 };

    const actions = queued.map((s) => ({
      waybill: s.trackingAwb,
      act: (s.pendingNdrAction === 'PICKUP_RESCHEDULE'
        ? 'PICKUP_RESCHEDULE'
        : 'RE-ATTEMPT') as 'RE-ATTEMPT' | 'PICKUP_RESCHEDULE',
    }));

    const res = await this.delhiveryClient.submitNdrActions(creds, actions);
    const uplId = res?.request_id || res?.upl_id || null;

    await this.prisma.shipment.updateMany({
      where: { id: { in: queued.map((q) => q.id) } },
      data: {
        pendingNdrAction: null,
        pendingNdrUplId: uplId ? String(uplId) : null,
      },
    });

    this.logger.log(
      `Submitted ${queued.length} queued Delhivery NDR action(s) in batch (UPL: ${uplId || 'OK'})`,
    );
    return { processed: queued.length, uplId };
  }

  // Official Delhivery Scan Push Webhook IPs (from Delhivery Scan Push Requirement Document v2.0)
  private static readonly DELHIVERY_OFFICIAL_WEBHOOK_IPS = new Set<string>([
    // PROD IPs
    '13.229.195.68',
    '18.139.238.62',
    '52.76.70.1',
    '3.108.106.65',
    '13.127.20.101',
    '13.126.12.240',
    '35.154.161.83',
    '3.6.106.39',
    '18.61.175.16',
    // DEV / Staging IPs
    '18.136.12.154',
    '13.250.167.49',
    '52.220.126.238',
    '3.109.19.228',
    '3.7.116.186',
  ]);

  private isPrivateOrLoopbackIp(ip: string): boolean {
    if (!ip) return true; // Unit tests or local invocations without TCP socket peer
    const clean = ip.trim().replace(/^::ffff:/i, '');
    return (
      clean === '127.0.0.1' ||
      clean === '::1' ||
      clean === 'localhost' ||
      clean.startsWith('10.') ||
      clean.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
    );
  }

  private safeSecretEqual(candidate: string, expected: string): boolean {
    if (!candidate || !expected) return false;
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  /**
   * Extracts the trusted peer IP behind Nginx without trusting spoofable CF-Connecting-IP / XFF headers.
   */
  private extractTrustedSourceIp(headers: Record<string, any>, remoteIp?: string): string {
    const normalizeIp = (raw?: any): string =>
      String(raw || '')
        .trim()
        .replace(/^::ffff:/i, '');

    const normalizedRemote = normalizeIp(remoteIp);
    const fromTrustedProxy = this.isPrivateOrLoopbackIp(normalizedRemote);

    // If TCP peer is a direct public client (not behind local Nginx/Docker proxy), never trust forwarded headers
    if (!fromTrustedProxy) {
      return normalizedRemote;
    }

    // Only honor CF-Connecting-IP when explicitly configured behind Cloudflare Tunnel/Proxy
    if (
      process.env.TRUST_CLOUDFLARE_HEADERS === 'true' &&
      headers?.['cf-ray'] &&
      headers?.['cf-connecting-ip']
    ) {
      return normalizeIp(headers['cf-connecting-ip']);
    }

    // Nginx sets X-Real-IP to $remote_addr (true TCP peer)
    if (headers?.['x-real-ip']) {
      return normalizeIp(headers['x-real-ip']);
    }

    // Fallback to the LAST entry of X-Forwarded-For (appended by Nginx)
    if (typeof headers?.['x-forwarded-for'] === 'string' && headers['x-forwarded-for'].trim()) {
      const parts = headers['x-forwarded-for']
        .split(',')
        .map((p: string) => normalizeIp(p))
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }

    return normalizedRemote;
  }

  /**
   * Normalizes single or batch Delhivery webhook payloads (`{ Shipment }`, `{ ShipmentData: [...] }`, or `[...]`)
   */
  private extractWebhookShipmentNodes(payload: any): any[] {
    if (!payload) return [];
    if (Array.isArray(payload)) {
      return payload.map((item) => item?.Shipment || item?.shipment || item).filter(Boolean);
    }
    if (Array.isArray(payload.ShipmentData)) {
      return payload.ShipmentData.map((item: any) => item?.Shipment || item?.shipment || item).filter(Boolean);
    }
    if (Array.isArray(payload.shipments)) {
      return payload.shipments.map((item: any) => item?.Shipment || item?.shipment || item).filter(Boolean);
    }
    return [payload.Shipment || payload.shipment || payload];
  }

  /**
   * Extracts normalized Delhivery scan fields across PascalCase, camelCase, snake_case, and nested `Scans[]`
   * so portal cancellations (`DTUP-210`, `X-PNP`, `CN`) are never missed due to casing or payload nesting.
   */
  private extractNormalizedScanFields(shipmentNode: any) {
    const statusObj = shipmentNode?.Status || shipmentNode?.status || {};
    const scans = Array.isArray(shipmentNode?.Scans)
      ? shipmentNode.Scans
      : Array.isArray(shipmentNode?.scans)
      ? shipmentNode.scans
      : [];
    const scanDetails = scans
      .map((s: any) => s?.ScanDetail || s?.scanDetail || s)
      .filter(Boolean);
    const latestScan = scanDetails.length > 0 ? scanDetails[scanDetails.length - 1] : null;

    // Look for a definitive pre-pickup cancellation scan in `Scans[]` if shipment was never picked up
    const hasBeenPickedUp = Boolean(
      shipmentNode?.PickedupDate || shipmentNode?.OriginRecieveDate || shipmentNode?.OutDestinationDate,
    );
    const cancelScan = !hasBeenPickedUp
      ? [...scanDetails].reverse().find((sc: any) => {
          const scCode = String(sc?.StatusCode || sc?.statusCode || sc?.status_code || '').trim().toUpperCase();
          const scType = String(sc?.ScanType || sc?.scanType || '').trim().toUpperCase();
          const scInstr = String(sc?.Instructions || sc?.instructions || sc?.scanNslRemark || '')
            .trim()
            .toLowerCase();
          return (
            isDelhiverySellerCancelCode(scCode) ||
            scType === 'CN' ||
            scInstr.includes('seller cancelled') ||
            scInstr.includes('order cancelled by the seller') ||
            scInstr.includes('shipment not received from client')
          );
        })
      : null;

    const awb = String(
      shipmentNode?.AWB || shipmentNode?.awb || shipmentNode?.waybill || shipmentNode?.wbn || '',
    ).trim();
    const referenceNo = String(
      shipmentNode?.ReferenceNo ||
        shipmentNode?.referenceNo ||
        shipmentNode?.reference_no ||
        shipmentNode?.order ||
        '',
    ).trim();
    const sortCode =
      String(shipmentNode?.Sortcode || shipmentNode?.sortcode || shipmentNode?.sort_code || '').trim() ||
      null;

    const statusType = String(
      statusObj.StatusType ||
        statusObj.statusType ||
        statusObj.status_type ||
        latestScan?.ScanType ||
        cancelScan?.ScanType ||
        'UD',
    ).trim();
    const status = String(
      statusObj.Status || statusObj.status || latestScan?.Scan || cancelScan?.Scan || '',
    ).trim();
    const statusCode =
      statusObj.StatusCode ||
      statusObj.statusCode ||
      statusObj.status_code ||
      shipmentNode?.StatusCode ||
      shipmentNode?.statusCode ||
      latestScan?.StatusCode ||
      latestScan?.status_code ||
      cancelScan?.StatusCode ||
      null;
    const nslCode =
      shipmentNode?.NSLCode ||
      shipmentNode?.nslCode ||
      shipmentNode?.nsl_code ||
      statusObj.NSLCode ||
      statusObj.nslCode ||
      statusObj.nsl_code ||
      latestScan?.NSLCode ||
      latestScan?.StatusCode ||
      cancelScan?.StatusCode ||
      null;
    const scannedLocation =
      statusObj.StatusLocation ||
      statusObj.statusLocation ||
      statusObj.status_location ||
      latestScan?.ScannedLocation ||
      cancelScan?.ScannedLocation ||
      null;
    const instructions =
      statusObj.Instructions ||
      statusObj.instructions ||
      statusObj.scanNslRemark ||
      latestScan?.Instructions ||
      latestScan?.scanNslRemark ||
      cancelScan?.Instructions ||
      null;
    const rawDateTime =
      statusObj.StatusDateTime ||
      statusObj.statusDateTime ||
      statusObj.status_date_time ||
      latestScan?.ScanDateTime ||
      latestScan?.StatusDateTime ||
      cancelScan?.ScanDateTime ||
      null;

    return {
      awb,
      referenceNo,
      sortCode,
      statusType,
      status,
      statusCode: statusCode ? String(statusCode).trim() : null,
      nslCode: nslCode ? String(nslCode).trim() : null,
      scannedLocation: scannedLocation ? String(scannedLocation).trim() : null,
      instructions: instructions ? String(instructions).trim() : null,
      scanDateTime: parseIstTimestamp(rawDateTime),
      scans,
    };
  }

  // ===========================================================================
  // STEP 6: WEBHOOK SCAN PUSH & BATCH PULL TRACKING RECONCILIATION
  // ===========================================================================
  async handleIncomingWebhook(
    headers: Record<string, any>,
    payload: any,
    remoteIp?: string,
  ): Promise<{
    received: boolean;
    ping?: boolean;
    matched?: boolean;
    autoLinked?: boolean;
    orderNumber?: string | null;
    awb?: string;
    processedCount?: number;
    matchedCount?: number;
    authMethod: string;
    latencyMs: number;
    message?: string;
  }> {
    const startedAt = Date.now();
    const config = await this.getOrCreateConfig();
    const safeHeaders = headers || {};

    const designatedHeaderCandidates: string[] = [
      safeHeaders['x-delhivery-webhook-secret'],
      safeHeaders['x-webhook-secret'],
      safeHeaders['x-delhivery-token'],
      safeHeaders['x-api-key'],
      safeHeaders['authorization'],
    ]
      .filter((v) => typeof v === 'string' && v.trim().length > 0)
      .flatMap((v) => {
        const trimmed = String(v).trim();
        const stripped = trimmed.replace(/^(Bearer|Token)\s+/i, '').trim();
        return stripped !== trimmed ? [trimmed, stripped] : [trimmed];
      });

    const explicitProvidedSecret = designatedHeaderCandidates[0] || '';
    const expectedSecret = (config.webhookSecret || '').trim();

    // Constant-time comparison strictly on designated authentication headers (no arbitrary header substring matching)
    const hasMatchingSecret =
      Boolean(expectedSecret) &&
      designatedHeaderCandidates.some((candidate) =>
        this.safeSecretEqual(candidate, expectedSecret),
      );

    const sourceIp = this.extractTrustedSourceIp(safeHeaders, remoteIp);
    const isOfficialDelhiveryIp =
      Boolean(sourceIp) && DelhiveryService.DELHIVERY_OFFICIAL_WEBHOOK_IPS.has(sourceIp);

    // Fail-closed: require either constant-time secret match OR trusted official Delhivery PROD/DEV IP
    const isAuthorized = hasMatchingSecret || isOfficialDelhiveryIp;

    const authMethod = hasMatchingSecret
      ? 'WEBHOOK_SECRET'
      : isOfficialDelhiveryIp
      ? 'DELHIVERY_IP_WHITELIST'
      : 'REJECTED';

    const shipmentNodes = this.extractWebhookShipmentNodes(payload);
    const firstParsed =
      shipmentNodes.length > 0 ? this.extractNormalizedScanFields(shipmentNodes[0]) : null;

    if (!isAuthorized) {
      // Sample unauthorized webhook audit writes (max 1 row per sourceIp every 5 minutes) to prevent DB flooding
      const warnKey = sourceIp || 'unknown';
      const nowMs = Date.now();
      const lastLoggedAt = this.webhookAuthWarnLastLogged.get(warnKey) || 0;
      const shouldPersistWarn = nowMs - lastLoggedAt >= 5 * 60 * 1000;
      if (shouldPersistWarn) {
        if (this.webhookAuthWarnLastLogged.size >= 5000) {
          this.webhookAuthWarnLastLogged.clear();
        }
        this.webhookAuthWarnLastLogged.set(warnKey, nowMs);
        try {
          await this.prisma.auditLog.create({
            data: {
              action: 'DELHIVERY_WEBHOOK_AUTH_WARNING',
              entityType: 'DelhiveryWebhook',
              entityId: firstParsed?.awb || 'AUTH_CHECK',
              newState: {
                awb: firstParsed?.awb || null,
                status: firstParsed?.status || null,
                statusType: firstParsed?.statusType || 'UD',
                statusCode: firstParsed?.statusCode || null,
                scannedLocation: firstParsed?.scannedLocation || null,
                sourceIp: sourceIp || null,
                hasSecretHeader: Boolean(explicitProvidedSecret),
                headerKeys: Object.keys(safeHeaders).slice(0, 20),
                latencyMs: Date.now() - startedAt,
                error: `Unauthorized webhook source (IP: ${sourceIp || 'unknown'})`,
              },
            },
          });
        } catch {
          // Non-blocking audit log
        }
      }
      throw new UnauthorizedException('Invalid Delhivery webhook secret or source IP');
    }

    const validNodes = shipmentNodes
      .map((node) => ({ node, parsed: this.extractNormalizedScanFields(node) }))
      .filter((entry) => Boolean(entry.parsed.awb));

    // Health ping / empty verification payload from Delhivery -> respond 200 OK cleanly
    if (validNodes.length === 0) {
      const latencyMs = Date.now() - startedAt;
      try {
        await this.prisma.auditLog.create({
          data: {
            action: 'DELHIVERY_WEBHOOK_PING',
            entityType: 'DelhiveryWebhook',
            entityId: 'PING',
            newState: { ping: true, latencyMs, sourceIp: sourceIp || null, authMethod, status: '200 OK' },
          },
        });
      } catch {
        // Non-blocking
      }
      return {
        received: true,
        ping: true,
        authMethod,
        latencyMs,
        message: 'Delhivery Scan Push webhook endpoint is active and healthy',
      };
    }

    let lastResult: any = null;
    let lastParsed = validNodes[0].parsed;
    let matchedCount = 0;

    for (const { node, parsed } of validNodes) {
      lastParsed = parsed;
      const result = await this.applyShipmentScanUpdate({
        awb: parsed.awb,
        referenceNo: parsed.referenceNo || null,
        sortCode: parsed.sortCode,
        statusType: parsed.statusType,
        status: parsed.status,
        statusCode: parsed.statusCode,
        nslCode: parsed.nslCode,
        scannedLocation: parsed.scannedLocation,
        instructions: parsed.instructions,
        scanDateTime: parsed.scanDateTime,
        scansList: parsed.scans,
        rawPayload: validNodes.length === 1 ? payload : node,
      });
      lastResult = result;
      if (result?.matched) matchedCount++;

      try {
        await this.prisma.auditLog.create({
          data: {
            action: 'DELHIVERY_SCAN_PUSH_RECEIVED',
            entityType: 'DelhiveryWebhook',
            entityId: parsed.awb,
            newState: {
              awb: parsed.awb,
              referenceNo: parsed.referenceNo || null,
              sortCode: parsed.sortCode,
              status: parsed.status,
              statusType: parsed.statusType,
              statusCode: parsed.statusCode,
              nslCode: parsed.nslCode,
              scannedLocation: parsed.scannedLocation,
              instructions: parsed.instructions,
              matched: Boolean(result?.matched),
              autoLinked: Boolean(result?.autoLinked),
              newlyCancelled: Boolean(result?.newlyCancelled),
              shipmentId: result?.shipmentId || null,
              orderNumber: result?.orderNumber || null,
              sourceIp: sourceIp || null,
              authMethod,
              latencyMs: Date.now() - startedAt,
            },
          },
        });
      } catch {
        // Non-blocking audit log
      }
    }

    const latencyMs = Date.now() - startedAt;

    return {
      received: true,
      matched: validNodes.length === 1 ? Boolean(lastResult?.matched) : matchedCount > 0,
      autoLinked: Boolean(lastResult?.autoLinked),
      orderNumber: lastResult?.orderNumber || null,
      awb: lastParsed.awb,
      ...(validNodes.length > 1 ? { processedCount: validNodes.length, matchedCount } : {}),
      authMethod,
      latencyMs,
    };
  }

  /**
   * Lists the 50 most recent Delhivery Scan Push webhook receipts & live link status
   */
  async getRecentWebhookLogs() {
    const logs = await this.prisma.auditLog.findMany({
      where: { entityType: 'DelhiveryWebhook' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        action: true,
        entityId: true,
        newState: true,
        createdAt: true,
      },
    });

    // Cross-check current live Shipment links so recently linked AWBs reflect immediately
    const uniqueAwbs = Array.from(
      new Set(
        logs
          .map((l) => String(((l.newState || {}) as any).awb || l.entityId || '').trim())
          .filter((a) => a && a !== 'PING' && a !== 'AUTH_CHECK'),
      ),
    );

    const linkedMap = new Map<string, { shipmentId: string; orderNumber: string; customerName: string }>();
    if (uniqueAwbs.length > 0 && this.prisma.shipment?.findMany) {
      const linkedShipments = await this.prisma.shipment.findMany({
        where: { trackingAwb: { in: uniqueAwbs } },
        select: {
          id: true,
          trackingAwb: true,
          order: {
            select: {
              orderNumber: true,
              customer: { select: { fullName: true } },
            },
          },
        },
      });
      for (const s of linkedShipments) {
        linkedMap.set(s.trackingAwb, {
          shipmentId: s.id,
          orderNumber: s.order?.orderNumber || '',
          customerName: s.order?.customer?.fullName || '',
        });
      }
    }

    return logs.map((l) => {
      const state = (l.newState || {}) as Record<string, any>;
      const awb = String(state.awb || l.entityId || '').trim();
      const liveLink = linkedMap.get(awb);
      return {
        id: l.id,
        action: l.action,
        awb,
        referenceNo: state.referenceNo || null,
        sortCode: state.sortCode || null,
        status: state.status || (state.ping ? 'HEALTH_PING' : 'UNKNOWN'),
        statusType: state.statusType || null,
        statusCode: state.statusCode || null,
        nslCode: state.nslCode || null,
        scannedLocation: state.scannedLocation || null,
        instructions: state.instructions || null,
        matched: Boolean(liveLink || state.matched),
        autoLinked: Boolean(state.autoLinked),
        orderNumber: liveLink?.orderNumber || state.orderNumber || null,
        customerName: liveLink?.customerName || null,
        sourceIp: state.sourceIp || null,
        authMethod: state.authMethod || null,
        latencyMs: state.latencyMs ?? null,
        error: state.error || null,
        receivedAt: l.createdAt,
      };
    });
  }

  /**
   * Manually links an incoming unmatched Delhivery Webhook AWB to an existing ERP Order
   * and immediately replays its latest logged Delhivery scan status.
   */
  async linkWebhookAwbToOrder(awb: string, orderId: string, user: AuthenticatedUser) {
    const cleanAwb = String(awb || '').trim();
    if (!cleanAwb) {
      throw new BadRequestException('AWB number is required');
    }

    const existingShipmentByAwb = await this.prisma.shipment.findUnique({
      where: { trackingAwb: cleanAwb },
      include: { order: { select: { orderNumber: true } } },
    });
    if (existingShipmentByAwb) {
      throw new BadRequestException(
        `AWB ${cleanAwb} is already linked to Order ${existingShipmentByAwb.order?.orderNumber || existingShipmentByAwb.orderId}`,
      );
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { shipment: true, customer: { select: { fullName: true } } },
    });
    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }
    if (order.shipment) {
      throw new BadRequestException(
        `Order ${order.orderNumber} already has AWB ${order.shipment.trackingAwb} linked.`,
      );
    }

    // Check most recent webhook log for this AWB to replay its scan status
    const latestLog = await this.prisma.auditLog.findFirst({
      where: {
        entityType: 'DelhiveryWebhook',
        entityId: cleanAwb,
        action: 'DELHIVERY_SCAN_PUSH_RECEIVED',
      },
      orderBy: { createdAt: 'desc' },
    });
    const logState = (latestLog?.newState || {}) as Record<string, any>;

    const createdShipment = await this.prisma.$transaction(async (tx) => {
      const shp = await tx.shipment.create({
        data: {
          orderId: order.id,
          courierPartner: 'Delhivery',
          trackingAwb: cleanAwb,
          trackingUrl: `https://www.delhivery.com/track/package/${cleanAwb}`,
          delhiverySortCode: logState.sortCode || null,
          status: ShipmentStatus.MANIFESTED,
          dispatchedAt: latestLog?.createdAt || new Date(),
        },
      });

      if (order.status === OrderStatus.CONFIRMED || order.status === OrderStatus.PROCESSING) {
        await tx.order.update({
          where: { id: order.id },
          data: { status: OrderStatus.SHIPPED },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'DELHIVERY_WEBHOOK_AWB_LINKED',
          entityType: 'Shipment',
          entityId: shp.id,
          newState: {
            awb: cleanAwb,
            orderId: order.id,
            orderNumber: order.orderNumber,
            linkedBy: user.employeeCode,
          },
        },
      });

      return shp;
    });

    // Replay latest webhook scan so OFD / Delivered / RTO transitions trigger immediately
    if (latestLog && logState.status) {
      await this.applyShipmentScanUpdate({
        awb: cleanAwb,
        statusType: logState.statusType || 'UD',
        status: logState.status,
        statusCode: logState.statusCode || null,
        nslCode: logState.nslCode || null,
        scannedLocation: logState.scannedLocation || null,
        instructions: logState.instructions || null,
        scanDateTime: latestLog.createdAt,
        rawPayload: logState,
      });
    }

    return {
      success: true,
      shipmentId: createdShipment.id,
      awb: cleanAwb,
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customer?.fullName || '',
      replayedStatus: logState.status || 'MANIFESTED',
    };
  }

  /**
   * 1-click Live Webhook Self-Test for Super Admin / Management in /management/delhivery
   */
  async simulateTestWebhook() {
    const config = await this.getOrCreateConfig();
    const testAwb = `TEST-SCAN-${Date.now().toString().slice(-6)}`;
    const samplePayload = {
      Shipment: {
        Status: {
          Status: 'In Transit',
          StatusDateTime: new Date().toISOString(),
          StatusType: 'UD',
          StatusLocation: 'Ahmedabad_Hub (Gujarat)',
          Instructions: 'Live Webhook Diagnostic Self-Test (5e7e60-AMRITKALASHAYURVEDA-do)',
        },
        NSLCode: 'X-PPOM',
        Sortcode: 'AMD/NAR',
        ReferenceNo: 'WEBHOOK-SELF-TEST',
        AWB: testAwb,
      },
    };

    const res = await this.handleIncomingWebhook(
      { 'x-delhivery-webhook-secret': config.webhookSecret },
      samplePayload,
    );

    return {
      ok: true,
      httpStatus: 200,
      clientName: config.clientName,
      ...res,
    };
  }

  /**
   * Batch pulls tracking updates from Delhivery `/api/v1/packages/json/` (50 AWBs per request)
   */
  async syncActiveShipments(specificShipmentId?: string, user?: AuthenticatedUser) {
    const canBatchSync =
      !user ||
      user.role === RoleType.SUPER_ADMIN ||
      user.role === RoleType.MANAGEMENT ||
      user.role === RoleType.BILLING_EXECUTIVE ||
      Boolean(
        user.extraPermissions?.some((p) =>
          ['COURIER_DISPATCH', 'DELHIVERY_API', 'BILLING_INVOICING'].includes(p),
        ),
      );

    if (!specificShipmentId && !canBatchSync) {
      throw new ForbiddenException(
        'Access denied: Batch tracking sync is restricted to Management, Billing, or Dispatch personnel.',
      );
    }

    if (specificShipmentId && user && !canBatchSync) {
      const targetShipment = await this.prisma.shipment.findUnique({
        where: { id: specificShipmentId },
        include: { order: { select: { createdById: true } } },
      });
      if (!targetShipment) {
        throw new NotFoundException(`Shipment ${specificShipmentId} not found`);
      }
      if (targetShipment.order?.createdById !== user.id) {
        throw new ForbiddenException(
          'Access denied: You can only sync tracking for shipments belonging to your own orders.',
        );
      }
    }

    const { creds } = await this.getActiveCredentials();
    if (!creds.apiToken?.trim()) {
      return { synced: 0, message: 'Delhivery API token not configured' };
    }

    const baseWhere = specificShipmentId
      ? { id: specificShipmentId }
      : {
          courierPartner: { contains: 'Delhivery', mode: 'insensitive' as const },
          status: {
            notIn: [
              ShipmentStatus.DELIVERED,
              ShipmentStatus.RTO,
              ShipmentStatus.CANCELLED,
              ShipmentStatus.LOST,
            ],
          },
        };

    const shipments: any[] = [];
    const pageSize = 250;
    const maxPages = specificShipmentId ? 1 : 10; // Up to 2,500 active shipments per cycle

    for (let page = 0; page < maxPages; page++) {
      const batch = await this.prisma.shipment.findMany({
        where: baseWhere,
        skip: page * pageSize,
        take: pageSize,
        orderBy: { updatedAt: 'asc' },
      });
      if (!batch || batch.length === 0) break;
      shipments.push(...batch);
      if (batch.length < pageSize) break;
    }

    if (shipments.length === 0) {
      return { synced: 0, updated: 0 };
    }

    const shipmentDataList = await this.delhiveryClient.trackShipmentsByWaybills(
      creds,
      shipments.map((s) => s.trackingAwb),
    );

    let updated = 0;
    let cancelledCount = 0;
    for (const entry of shipmentDataList) {
      const shp = entry?.Shipment;
      if (!shp?.AWB) continue;

      const parsed = this.extractNormalizedScanFields(shp);

      const applyRes = await this.applyShipmentScanUpdate({
        awb: parsed.awb,
        referenceNo: parsed.referenceNo || null,
        sortCode: parsed.sortCode,
        statusType: parsed.statusType,
        status: parsed.status,
        statusCode: parsed.statusCode,
        nslCode: parsed.nslCode,
        scannedLocation: parsed.scannedLocation,
        instructions: parsed.instructions,
        scanDateTime: parsed.scanDateTime,
        attemptCount: Number(shp.DispatchCount || 0) || undefined,
        expectedDeliveryDate: shp.ExpectedDeliveryDate
          ? new Date(shp.ExpectedDeliveryDate)
          : undefined,
        scansList: parsed.scans,
        rawPayload: shp,
      });
      updated++;
      if (applyRes?.newlyCancelled) {
        cancelledCount++;
      }
    }

    return { synced: shipments.length, updated, cancelledCount };
  }

  /**
   * Core Idempotent State Machine Processor for both Webhook & Cron Pull
   */
  private async applyShipmentScanUpdate(input: {
    awb: string;
    referenceNo?: string | null;
    sortCode?: string | null;
    statusType: string;
    status: string;
    statusCode?: string | null;
    nslCode?: string | null;
    scannedLocation?: string | null;
    instructions?: string | null;
    scanDateTime: Date;
    attemptCount?: number;
    expectedDeliveryDate?: Date;
    scansList?: any[];
    rawPayload?: any;
  }) {
    let shipment = await this.prisma.shipment.findUnique({
      where: { trackingAwb: input.awb },
      include: {
        order: {
          include: {
            items: true,
            customer: { include: { convertedFrom: true } },
          },
        },
      },
    });

    let autoLinked = false;

    // Auto-link Delhivery One portal shipments to ERP Orders when ReferenceNo matches Order.orderNumber!
    if (
      !shipment &&
      input.referenceNo &&
      input.referenceNo !== 'WEBHOOK-SELF-TEST' &&
      this.prisma.order?.findFirst
    ) {
      const cleanRef = input.referenceNo.trim();
      const matchedOrder = await this.prisma.order.findFirst({
        where: {
          shipment: null,
          status: { notIn: [OrderStatus.CANCELLED] },
          OR: [
            { orderNumber: { equals: cleanRef, mode: 'insensitive' } },
            ...(cleanRef.length >= 4
              ? [{ orderNumber: { endsWith: `-${cleanRef}`, mode: 'insensitive' as const } }]
              : []),
          ],
        },
        include: {
          items: true,
          customer: { include: { convertedFrom: true } },
        },
      });

      if (matchedOrder && this.prisma.shipment?.create) {
        shipment = await this.prisma.shipment.create({
          data: {
            orderId: matchedOrder.id,
            courierPartner: 'Delhivery',
            trackingAwb: input.awb,
            trackingUrl: `https://www.delhivery.com/track/package/${input.awb}`,
            delhiverySortCode: input.sortCode || null,
            status: ShipmentStatus.MANIFESTED,
            dispatchedAt: input.scanDateTime || new Date(),
          },
          include: {
            order: {
              include: {
                items: true,
                customer: { include: { convertedFrom: true } },
              },
            },
          },
        });
        autoLinked = true;
        this.logger.log(
          `Auto-linked Delhivery Webhook AWB ${input.awb} to ERP Order ${matchedOrder.orderNumber} via ReferenceNo "${cleanRef}".`,
        );
      }
    }

    if (!shipment) {
      // Fallback: Check if this AWB belongs to a Reverse Pickup (RVP) OrderReturn recorded in callNotes
      const matchedRvpReturn = this.prisma.orderReturn?.findFirst
        ? await this.prisma.orderReturn.findFirst({
            where: { callNotes: { contains: input.awb } },
            include: {
              order: {
                include: {
                  items: true,
                  customer: { include: { convertedFrom: true } },
                },
              },
            },
          })
        : null;

      if (matchedRvpReturn && matchedRvpReturn.order) {
        const rvpMapped = mapDelhiveryCompositeStatus({
          statusType: input.statusType,
          status: input.status,
          statusCode: input.statusCode,
          nslCode: input.nslCode,
          instructions: input.instructions,
          attemptCount: input.attemptCount ?? 1,
          shipmentDirection: 'REVERSE_PICKUP',
        });

        if (rvpMapped.restockReturnedInventory && !matchedRvpReturn.isRestocked) {
          await this.prisma.$transaction(async (tx) => {
            await tx.order.update({
              where: { id: matchedRvpReturn.orderId },
              data: { status: OrderStatus.RETURNED },
            });
            await restockOrderInventoryIdempotent(tx, {
              orderNumber: matchedRvpReturn.order.orderNumber,
              items: matchedRvpReturn.order.items || [],
              notes: `Delhivery RVP DTO Received (${input.awb}) for Order ${matchedRvpReturn.order.orderNumber}`,
              txType: InventoryTxType.RESTOCK,
              requirePriorReservation: false,
            });
            await tx.orderReturn.update({
              where: { id: matchedRvpReturn.id },
              data: {
                status: ReturnStatus.RESTOCKED_AND_CLOSED,
                isRestocked: true,
                restockedAt: new Date(),
              },
            });
          });
        }

        return {
          matched: true,
          autoLinked: false,
          newlyCancelled: false,
          shipmentId: matchedRvpReturn.shipmentId || null,
          orderNumber: matchedRvpReturn.order.orderNumber,
        };
      }

      this.logger.debug(`Received Delhivery scan for unknown AWB ${input.awb}; logged cleanly.`);
      return { matched: false, autoLinked: false, orderNumber: null };
    }

    const previousShipmentStatus = shipment.status;
    const previousOrderStatus = shipment.order?.status;

    const mapped = mapDelhiveryCompositeStatus({
      statusType: input.statusType,
      status: input.status,
      statusCode: input.statusCode,
      nslCode: input.nslCode,
      instructions: input.instructions,
      attemptCount: input.attemptCount ?? (shipment.deliveryAttemptCount || 1),
      shipmentDirection: shipment.shipmentDirection,
    });

    const scanTime = isNaN(input.scanDateTime.getTime()) ? new Date() : input.scanDateTime;
    const terminalStatuses: ShipmentStatus[] = [
      ShipmentStatus.DELIVERED,
      ShipmentStatus.RTO,
      ShipmentStatus.CANCELLED,
    ];
    const isCurrentTerminal = terminalStatuses.includes(shipment.status);
    const isTargetTerminal = terminalStatuses.includes(mapped.shipmentStatus);
    const isReverseDtoArrival =
      mapped.journeyLabel === 'REVERSE' && mapped.restockReturnedInventory;
    const isStaleOutOfOrderScan =
      Boolean(shipment.lastScanAt) &&
      scanTime.getTime() < new Date(shipment.lastScanAt!).getTime() - 1000 &&
      !isTargetTerminal;
    // Prevent stale/delayed non-terminal scans from regressing a DELIVERED/RTO/CANCELLED shipment
    const shouldApplyStateTransition =
      isReverseDtoArrival ||
      (!isStaleOutOfOrderScan && (!isCurrentTerminal || isTargetTerminal));

    const isPortalCancellation =
      shouldApplyStateTransition && mapped.targetOrderStatus === OrderStatus.CANCELLED;
    const displayInstructions = isPortalCancellation
      ? formatDelhiveryCancellationReason({
          statusCode: input.statusCode,
          nslCode: input.nslCode,
          instructions: input.instructions,
          status: input.status,
        })
      : input.instructions || shipment.delhiveryInstructions;

    await this.prisma.$transaction(async (tx) => {
      // 1. Deduplicate and append scan event(s) (always record timeline history even for delayed scans)
      const existingScan = await tx.shipmentScanEvent.findFirst({
        where: {
          shipmentId: shipment.id,
          statusType: input.statusType,
          status: input.status,
          scanDateTime: scanTime,
        },
      });

      if (!existingScan) {
        await tx.shipmentScanEvent.create({
          data: {
            shipmentId: shipment.id,
            statusType: input.statusType,
            status: input.status,
            statusCode: input.statusCode || null,
            nslCode: input.nslCode || null,
            scannedLocation: input.scannedLocation || null,
            instructions: input.instructions || null,
            scanDateTime: scanTime,
            rawPayload: input.rawPayload || undefined,
          },
        });
      }

      if (!shouldApplyStateTransition) {
        return;
      }

      // 2. Update Shipment status & telemetry
      const deliveredAt =
        mapped.shipmentStatus === ShipmentStatus.DELIVERED && !shipment.deliveredAt
          ? scanTime
          : shipment.deliveredAt;

      const nextAttemptCount =
        mapped.shipmentStatus === ShipmentStatus.OUT_FOR_DELIVERY &&
        shipment.status !== ShipmentStatus.OUT_FOR_DELIVERY
          ? (shipment.deliveryAttemptCount || 0) + 1
          : input.attemptCount ?? shipment.deliveryAttemptCount;

      await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: mapped.shipmentStatus,
          deliveredAt,
          delhiveryStatusType: input.statusType,
          delhiveryRawStatus: input.status,
          delhiveryNslCode: input.nslCode || input.statusCode || shipment.delhiveryNslCode,
          delhiveryInstructions: displayInstructions,
          lastScanLocation: input.scannedLocation || shipment.lastScanLocation,
          lastScanAt: scanTime,
          deliveryAttemptCount: nextAttemptCount,
          ...(input.expectedDeliveryDate && !isNaN(input.expectedDeliveryDate.getTime())
            ? { expectedDeliveryDate: input.expectedDeliveryDate }
            : {}),
          // Reset OFD calling to PENDING_CALL when freshly entering OUT_FOR_DELIVERY or PENDING_NDR
          ...(mapped.triggerOfdQueue &&
          shipment.ofdCallStatus !== OFDCallStatus.DELIVERED_CONFIRMED
            ? { ofdCallStatus: OFDCallStatus.PENDING_CALL }
            : {}),
        },
      });

      // 2b. If newly auto-linked via webhook and order not yet SHIPPED/DELIVERED/RETURNED/CANCELLED, promote Order to SHIPPED
      if (
        autoLinked &&
        mapped.targetOrderStatus !== OrderStatus.DELIVERED &&
        mapped.targetOrderStatus !== OrderStatus.CANCELLED &&
        !mapped.openRtoReturnCase &&
        (shipment.order.status === OrderStatus.CONFIRMED ||
          shipment.order.status === OrderStatus.PROCESSING)
      ) {
        await tx.order.update({
          where: { id: shipment.orderId },
          data: { status: OrderStatus.SHIPPED },
        });
      }

      // 3. Forward Delivery Fulfillment (DL:Delivered) — Idempotent inventory guard!
      if (mapped.targetOrderStatus === OrderStatus.DELIVERED) {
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

        if (mapped.fulfillReservedInventory) {
          await fulfillOrderInventoryIdempotent(tx, {
            orderNumber: shipment.order.orderNumber,
            items: shipment.order.items || [],
            notes: `Delhivery Delivered (${input.awb}) for Order ${shipment.order.orderNumber}`,
          });
        }
      }

      // 4. RTO / Return Desk Case Creation (RT:* or DL:RTO)
      if (mapped.openRtoReturnCase) {
        await tx.order.update({
          where: { id: shipment.orderId },
          data: { status: OrderStatus.RETURNED },
        });

        await syncLeadOnOrderRejection(tx, {
          orderId: shipment.orderId,
          orderNumber: shipment.order.orderNumber,
          orderNotes: shipment.order.notes,
          customerId: shipment.order.customerId,
          convertedFromId:
            shipment.order.customer?.convertedFromId ||
            shipment.order.customer?.convertedFrom?.id ||
            null,
          customerPhone: shipment.order.customer?.phoneNumber || null,
          changedById: shipment.order.createdById || null,
          reason: `Order ${shipment.order.orderNumber} marked RTO / Returned on Delhivery (${input.awb})`,
        });

        let returnCase = await tx.orderReturn.findFirst({
          where: { orderId: shipment.orderId },
        });

        if (!returnCase) {
          const year = new Date().getFullYear();
          const count = await tx.orderReturn.count();
          const returnCode = `MEL-RET-${year}-${String(count + 1).padStart(6, '0')}`;

          returnCase = await tx.orderReturn.create({
            data: {
              returnCode,
              orderId: shipment.orderId,
              shipmentId: shipment.id,
              status: ReturnStatus.PENDING_CALL,
              returnReason: ReturnReason.CUSTOMER_REFUSED,
              customerRemarks: `Delhivery ${input.statusType}:${input.status} (${input.nslCode || 'RTO'}) — ${input.instructions || 'Returning to origin'}`,
              isRestocked: false,
            },
          });
        }

        // Physical warehouse restock ONLY when terminal DL:RTO arrives and not yet restocked!
        if (mapped.restockReturnedInventory && !returnCase.isRestocked) {
          await restockOrderInventoryIdempotent(tx, {
            orderNumber: shipment.order.orderNumber,
            items: shipment.order.items || [],
            notes: `Delhivery Physical RTO Received (${input.awb}) for Order ${shipment.order.orderNumber}`,
            txType: InventoryTxType.ORDER_CANCELLED,
            requirePriorReservation: false,
          });

          await tx.orderReturn.update({
            where: { id: returnCase.id },
            data: {
              isRestocked: true,
              restockedAt: new Date(),
            },
          });
        }
      } else if (mapped.journeyLabel === 'REVERSE' && mapped.restockReturnedInventory) {
        // 4b. Reverse Pickup Delivered To Origin (DL:DTO) — restock warehouse & mark order/return closed!
        await tx.order.update({
          where: { id: shipment.orderId },
          data: { status: OrderStatus.RETURNED },
        });

        await restockOrderInventoryIdempotent(tx, {
          orderNumber: shipment.order.orderNumber,
          items: shipment.order.items || [],
          notes: `Delhivery Reverse Pickup DTO (${input.awb}) for Order ${shipment.order.orderNumber}`,
          txType: InventoryTxType.RESTOCK,
          requirePriorReservation: false,
        });

        const existingReturn = await tx.orderReturn.findFirst({
          where: { orderId: shipment.orderId },
        });
        if (existingReturn && !existingReturn.isRestocked) {
          await tx.orderReturn.update({
            where: { id: existingReturn.id },
            data: {
              status: ReturnStatus.RESTOCKED_AND_CLOSED,
              isRestocked: true,
              restockedAt: new Date(),
            },
          });
        }
      }

      // 5. Delhivery Website / Seller Cancellation (DTUP-210 "Seller cancelled the order", X-PNP, or CN:Cancelled)
      if (
        mapped.targetOrderStatus === OrderStatus.CANCELLED &&
        shipment.order.status !== OrderStatus.DELIVERED
      ) {
        const cancelCode = input.statusCode || input.nslCode || input.statusType || 'CN';
        const cancelReasonText = displayInstructions || 'Cancelled on Delhivery portal';
        const cancelNote = `[DELHIVERY CANCELLED] AWB ${input.awb} cancelled on Delhivery (${cancelCode} — ${cancelReasonText}). Removed from dispatch & stock restored.`;
        const existingNotes = shipment.order.notes || '';
        const nextNotes = existingNotes.includes('[DELHIVERY CANCELLED]')
          ? existingNotes
          : [existingNotes, cancelNote].filter(Boolean).join('\n');

        await tx.order.update({
          where: { id: shipment.orderId },
          data: {
            status: OrderStatus.CANCELLED,
            notes: nextNotes,
          },
        });

        await syncLeadOnOrderRejection(tx, {
          orderId: shipment.orderId,
          orderNumber: shipment.order.orderNumber,
          orderNotes: nextNotes,
          customerId: shipment.order.customerId,
          convertedFromId:
            shipment.order.customer?.convertedFromId ||
            shipment.order.customer?.convertedFrom?.id ||
            null,
          customerPhone: shipment.order.customer?.phoneNumber || null,
          changedById: shipment.order.createdById || null,
          reason: `Order ${shipment.order.orderNumber} cancelled on Delhivery (${cancelCode} — ${cancelReasonText})`,
        });

        // Idempotent warehouse stock restoration (never double-restocks on repeat scans/webhooks)
        if (mapped.restockReturnedInventory && Array.isArray(shipment.order.items)) {
          await restockOrderInventoryIdempotent(tx, {
            orderNumber: shipment.order.orderNumber,
            items: shipment.order.items,
            notes: `Delhivery Cancelled (${input.awb}, ${cancelCode}) for Order ${shipment.order.orderNumber}`,
            txType: InventoryTxType.ORDER_CANCELLED,
            requirePriorReservation: false,
          });
        }
      }
    });

    // Notify the assigned Salesperson, Billing Desk, Admin Control & Courier Tracking once on new cancellation
    const wasNewlyCancelled =
      shouldApplyStateTransition &&
      mapped.targetOrderStatus === OrderStatus.CANCELLED &&
      (previousShipmentStatus !== ShipmentStatus.CANCELLED ||
        previousOrderStatus !== OrderStatus.CANCELLED);

    if (wasNewlyCancelled && shipment.order) {
      const reasonSummary = displayInstructions || 'Cancelled on Delhivery portal';
      await this.notifyOrderCancelledOnDelhivery(shipment.order, input.awb, reasonSummary);
    }

    return {
      matched: true,
      autoLinked,
      newlyCancelled: wasNewlyCancelled,
      shipmentId: shipment.id,
      orderNumber: shipment.order?.orderNumber || null,
    };
  }

  /**
   * Retrieves chronological scan events for a shipment
   */
  async getShipmentScanTimeline(shipmentId: string, user?: AuthenticatedUser) {
    if (user?.role === RoleType.SALESPERSON) {
      const shipment = await this.prisma.shipment.findUnique({
        where: { id: shipmentId },
        select: { order: { select: { createdById: true } } },
      });
      if (!shipment) {
        throw new NotFoundException(`Shipment ${shipmentId} not found`);
      }
      if (shipment.order?.createdById !== user.id) {
        throw new ForbiddenException(
          'Access denied: You can only view scan timelines for your own orders.',
        );
      }
    }

    return this.prisma.shipmentScanEvent.findMany({
      where: { shipmentId },
      orderBy: { scanDateTime: 'desc' },
    });
  }

  private async notifyOrderDispatched(order: any, shipment: any, user: AuthenticatedUser) {
    const clientName = order.customer?.fullName || 'Patient';
    if (order.createdById) {
      await this.notificationsService.createNotification({
        userId: order.createdById,
        title: `📦 Order ${order.orderNumber} Manifested on Delhivery!`,
        message: `Parcel for ${clientName} manifested on Delhivery (${shipment.shippingMode}) — Live AWB: ${shipment.trackingAwb}.`,
        type: NotificationType.DISPATCH_UPDATE,
        link: `/sales`,
      });
    }

    await this.notificationsService.dispatchToRole(
      [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
      {
        title: `🚚 Delhivery AWB ${shipment.trackingAwb} Created`,
        message: `Order ${order.orderNumber} (${clientName}) manifested on Delhivery by ${user.employeeCode}.`,
        type: NotificationType.INFO,
        link: `/management/dispatch`,
      },
    );
  }

  /**
   * Notifies the exact Salesperson who booked the order, plus Billing Desk, Admin Control, and Courier Tracking
   * whenever an order is cancelled on Delhivery's portal (one.delhivery.com) or via API.
   */
  private async notifyOrderCancelledOnDelhivery(
    order: any,
    trackingAwb: string,
    reason: string,
  ) {
    try {
      const clientName = order?.customer?.fullName || 'Customer';
      const orderNum = order?.orderNumber || trackingAwb;

      // 1. Notify that particular Salesperson (creator + lead owner)
      const salesUserIds = new Set<string>();
      if (order?.createdById) salesUserIds.add(order.createdById);
      if (order?.customer?.convertedFrom?.assignedToId) {
        salesUserIds.add(order.customer.convertedFrom.assignedToId);
      }

      for (const salesUserId of salesUserIds) {
        await this.notificationsService.createNotification({
          userId: salesUserId,
          title: `❌ Order ${orderNum} Cancelled on Delhivery`,
          message: `Parcel for ${clientName} (AWB: ${trackingAwb}) was cancelled on Delhivery (${reason}). Removed from dispatch & stock restored.`,
          type: NotificationType.WARNING,
          link: `/sales/orders?status=CANCELLED`,
        });
      }

      // 2. Notify Billing Desk so clerk does not print/pack voided shipping label
      await this.notificationsService.dispatchToRole([RoleType.BILLING_EXECUTIVE], {
        title: `❌ Delhivery Label Cancelled: ${orderNum}`,
        message: `AWB ${trackingAwb} (${clientName}) was cancelled on Delhivery (${reason}). Label voided & stock restored.`,
        type: NotificationType.WARNING,
        link: `/billing?tab=history`,
      });

      // 3. Notify Admin Control & Courier Tracking
      await this.notificationsService.dispatchToRole(
        [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
        {
          title: `❌ Shipment Cancelled on Delhivery: ${orderNum}`,
          message: `AWB ${trackingAwb} (${clientName}) cancelled on Delhivery (${reason}). Removed from Dispatch & OFD queues.`,
          type: NotificationType.WARNING,
          link: `/management/dispatch`,
        },
      );
    } catch (err) {
      this.logger.warn(`Failed dispatching Delhivery cancellation alerts: ${err}`);
    }
  }
}
