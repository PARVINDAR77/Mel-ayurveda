import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RoleType } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { DelhiveryService } from './delhivery.service';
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
  PrefetchWaybillsDto,
  CancelDelhiveryShipmentDto,
  LinkWebhookOrderDto,
  SyncTrackingDto,
  BatchShippingLabelsDto,
} from './dto/delhivery.dto';

@ApiTags('Delhivery One B2C Logistics Automation')
@ApiBearerAuth()
@Controller('delhivery')
export class DelhiveryController {
  constructor(private readonly delhiveryService: DelhiveryService) {}

  @Get('config')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'Retrieve Delhivery API configuration & live logistics telemetry' })
  async getConfig(@CurrentUser() user: AuthenticatedUser) {
    return this.delhiveryService.getPublicConfig(user);
  }

  @Put('config')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Update Delhivery Staging/Production tokens, warehouse & automation rules' })
  async updateConfig(
    @Body() dto: UpdateDelhiveryConfigDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.updateConfig(dto, user);
  }

  @Post('test-connection')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Test live connectivity & token validity with Delhivery One API' })
  async testConnection() {
    return this.delhiveryService.testConnection();
  }

  // Step 1: Pincode Serviceability & Expected TAT
  @Get('serviceability/:pincode')
  @Roles(
    RoleType.SUPER_ADMIN,
    RoleType.MANAGEMENT,
    RoleType.SALESPERSON,
    RoleType.APPROVAL_OFFICER,
    RoleType.BILLING_EXECUTIVE,
    RoleType.FOLLOWUP_EXECUTIVE,
  )
  @ApiOperation({ summary: 'Check Delhivery 6-digit pincode serviceability, COD flag & TAT' })
  async checkServiceability(
    @Param('pincode') pincode: string,
    @Query('mode') mode?: 'Surface' | 'Express',
  ) {
    return this.delhiveryService.checkPincode(pincode, mode);
  }

  // Step 2: Create & Update Pickup Warehouse
  @Post('warehouse')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Register a new pickup warehouse in Delhivery One' })
  async createWarehouse(
    @Body() dto: CreateDelhiveryWarehouseDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.createWarehouse(dto, user);
  }

  @Patch('warehouse')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Update existing Delhivery warehouse address/phone/pincode' })
  async updateWarehouse(@Body() dto: UpdateDelhiveryWarehouseDto) {
    return this.delhiveryService.updateWarehouse(dto);
  }

  // Step 3: Waybill Pool Pre-Fetch
  @Post('waybills/prefetch')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Pre-fetch waybills into ERP waybill pool' })
  async prefetchWaybills(@Body() dto: PrefetchWaybillsDto) {
    return this.delhiveryService.prefetchWaybills(dto.count || 25);
  }

  // Step 4: Shipping Rate Calculator
  @Get('rate-estimate')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'Estimate Delhivery Surface vs Express shipping & COD charges' })
  async estimateRate(
    @Query('destinationPin') destinationPin: string,
    @Query('weightGrams') weightGrams?: number,
    @Query('paymentMode') paymentMode?: string,
  ) {
    return this.delhiveryService.estimateShippingCost({
      destinationPin,
      weightGrams: weightGrams ? Number(weightGrams) : undefined,
      paymentMode,
    });
  }

  // Step 5: Forward Manifestation (Single & Bulk) + Reverse Pickup + Edit + Cancel
  @Post('manifest/:orderId')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'Manifest billed order on Delhivery B2C & assign real 13-digit AWB' })
  async manifestOrder(
    @Param('orderId') orderId: string,
    @Body() dto: ManifestDelhiveryOrderDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.manifestOrder(orderId, dto, user);
  }

  @Post('manifest-bulk')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'Bulk manifest multiple billed orders on Delhivery' })
  async manifestBulk(
    @Body() dto: BulkManifestDelhiveryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.manifestBulkOrders(dto, user);
  }

  @Post('manifest-rvp/:returnId')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Book Delhivery Reverse Pickup (RVP) or Replacement (REPL) for a return' })
  async manifestReversePickup(
    @Param('returnId') returnId: string,
    @Body() dto: ManifestReversePickupDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.manifestReversePickup(returnId, dto, user);
  }

  @Patch('shipment/:shipmentId/edit')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Edit in-transit Delhivery shipment consignee details or COD->Prepaid' })
  async editShipment(
    @Param('shipmentId') shipmentId: string,
    @Body() dto: EditDelhiveryShipmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.editShipment(shipmentId, dto, user);
  }

  @Post('shipment/:shipmentId/cancel')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Cancel Delhivery shipment pre-pickup or trigger in-transit RTO' })
  async cancelShipment(
    @Param('shipmentId') shipmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto?: CancelDelhiveryShipmentDto,
  ) {
    return this.delhiveryService.cancelShipment(shipmentId, user, dto?.reason);
  }

  // Step 6: Live Tracking Sync, Webhook Diagnostics & Timeline
  @Get('webhooks/logs')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'List 25 most recent Delhivery Scan Push webhook receipts and diagnostics' })
  async getWebhookLogs() {
    return this.delhiveryService.getRecentWebhookLogs();
  }

  @Post('webhooks/test')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Run a 1-click live Scan Push webhook self-test and return latency' })
  async testWebhook() {
    return this.delhiveryService.simulateTestWebhook();
  }

  @Post('webhooks/link-order')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Link an unmatched live Delhivery Webhook AWB to an ERP Order and replay its scan status' })
  async linkWebhookAwbToOrder(
    @Body() body: LinkWebhookOrderDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.linkWebhookAwbToOrder(body.awb, body.orderId, user);
  }

  @Post('sync-tracking')
  @Throttle({ default: { limit: 6, ttl: 60000 } })
  @Roles(
    RoleType.SUPER_ADMIN,
    RoleType.MANAGEMENT,
    RoleType.SALESPERSON,
    RoleType.BILLING_EXECUTIVE,
  )
  @ApiOperation({ summary: 'Pull latest Delhivery tracking scans (single shipment or privileged batch)' })
  async syncTracking(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto?: SyncTrackingDto,
  ) {
    return this.delhiveryService.syncActiveShipments(dto?.shipmentId, user);
  }

  @Get('shipment/:shipmentId/scans')
  @Roles(
    RoleType.SUPER_ADMIN,
    RoleType.MANAGEMENT,
    RoleType.SALESPERSON,
    RoleType.BILLING_EXECUTIVE,
  )
  @ApiOperation({ summary: 'Retrieve chronological Delhivery hub scan timeline for a shipment' })
  async getScanTimeline(
    @Param('shipmentId') shipmentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.getShipmentScanTimeline(shipmentId, user);
  }

  // Step 7: Thermal 4R / A4 Shipping Label PDF (Single & Batch 4-Up A4)
  @Get('shipment/:shipmentId/label')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'Generate Delhivery 4R thermal or A4 PDF shipping label' })
  async getShippingLabel(
    @Param('shipmentId') shipmentId: string,
    @Query('size') size?: '4R' | 'A4',
  ) {
    return this.delhiveryService.getShippingLabel(shipmentId, size === 'A4' ? 'A4' : '4R');
  }

  @Post('labels/batch')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({
    summary: 'Generate batch 4-Up A4 / 4R Delhivery shipping labels for selected billed orders/invoices',
  })
  async getBatchShippingLabels(
    @Body() body: BatchShippingLabelsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.getBatchShippingLabels(body, user);
  }

  // Step 8: Warehouse Pickup Request (PUR)
  @Post('pickup-request')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Schedule Delhivery warehouse Pickup Request (PUR)' })
  async raisePickupRequest(
    @Body() dto: RaiseDelhiveryPickupDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.raisePickupRequest(dto, user);
  }

  @Get('pickup-requests')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'List recent Delhivery warehouse Pickup Requests' })
  async listPickupRequests() {
    return this.delhiveryService.listPickupRequests();
  }

  // Step 9: NDR Action (RE-ATTEMPT / PICKUP_RESCHEDULE)
  @Post('shipment/:shipmentId/ndr-action')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Trigger Delhivery NDR RE-ATTEMPT or PICKUP_RESCHEDULE' })
  async submitNdrAction(
    @Param('shipmentId') shipmentId: string,
    @Body() dto: SubmitDelhiveryNdrDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delhiveryService.submitNdrAction(shipmentId, dto, user);
  }
}
