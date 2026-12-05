import { Controller, Get, Post, Patch, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { DispatchService } from './dispatch.service';
import { CreateShipmentDto } from './dto/create-shipment.dto';
import { UpdateShipmentStatusDto } from './dto/update-shipment-status.dto';
import {
  LogOFDCallDto,
  EscalateToRtoDto,
  CreateShipmentRemarkDto,
  CompleteShipmentRemarkDto,
  SnoozeShipmentRemarkDto,
} from './dto/ofd-calling.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleType, ShipmentStatus } from '@prisma/client';

@ApiTags('Operations & Courier Dispatch (Bundle 13)')
@ApiBearerAuth()
@Controller('dispatch')
export class DispatchController {
  constructor(private readonly dispatchService: DispatchService) {}

  @Get()
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'List all consignment shipments with pagination' })
  @ApiResponse({ status: 200, description: 'Shipments list returned' })
  async findAll(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('status') status?: ShipmentStatus,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.dispatchService.findAll(Number(page) || 1, Number(limit) || 20, status, user);
  }

  @Get('ready-orders')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'List all confirmed formulation orders awaiting courier dispatch' })
  @ApiResponse({ status: 200, description: 'List of confirmed unmanifested orders' })
  async getReadyOrders() {
    return this.dispatchService.getReadyOrders();
  }

  @Get('client-history/search')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary:
      'Search complete client history across orders, shipments, Delhivery scans, remarks, RTOs, and call logs by AWB, Order ID, or Mobile Number',
  })
  @ApiResponse({ status: 200, description: 'Matching client history records returned' })
  async searchClientHistory(
    @Query('q') query?: string,
    @Query('type') type?: string,
  ) {
    return this.dispatchService.searchClientHistory(query, type);
  }

  @Post(':orderId')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Assign courier partner and AWB tracking number to dispatch order' })
  @ApiResponse({ status: 201, description: 'Shipment created and order marked SHIPPED' })
  async createShipment(
    @Param('orderId') orderId: string,
    @Body() dto: CreateShipmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.dispatchService.createShipment(orderId, dto, user);
  }

  @Patch(':id/status')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary:
      'Update shipment tracking status (MANIFESTED, IN_TRANSIT, DELIVERED, RTO) with inventory fulfillment',
  })
  @ApiResponse({ status: 200, description: 'Shipment status updated' })
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateShipmentStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.dispatchService.updateStatus(id, dto, user);
  }

  @Get('order/:orderId')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Retrieve consignment tracking details for an order' })
  @ApiResponse({ status: 200, description: 'Shipment returned' })
  async findByOrderId(
    @Param('orderId') orderId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.dispatchService.findByOrderId(orderId, user);
  }

  // ==========================================
  // OFD (OUT FOR DELIVERY) CALLING & CONFIRMATION
  // ==========================================

  @Get('ofd/queue')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'List shipments in OFD calling queue with filters' })
  @ApiResponse({ status: 200, description: 'OFD queue returned' })
  async getOfdQueue(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('courierPartner') courier?: string,
    @Query('ofdStatus') ofdStatus?: string,
    @Query('search') search?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.dispatchService.getOfdQueue(
      Number(page) || 1,
      Number(limit) || 50,
      courier,
      ofdStatus,
      search,
      user,
    );
  }

  @Get('ofd/stats')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Summary metrics for OFD delivery calling desk' })
  @ApiResponse({ status: 200, description: 'OFD stats returned' })
  async getOfdStats() {
    return this.dispatchService.getOfdStats();
  }

  @Post('ofd/:id/log-call')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Log doorstep customer call outcome and reasons' })
  @ApiResponse({ status: 200, description: 'OFD call logged and transitions applied' })
  async logOfdCall(
    @Param('id') id: string,
    @Body() dto: LogOFDCallDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.dispatchService.logOfdCall(id, dto, user);
  }

  @Post('ofd/:id/confirm-delivery')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Direct confirmation of delivered parcel with COD collection' })
  @ApiResponse({ status: 200, description: 'Delivery confirmed and stock fulfilled' })
  async confirmOfdDelivery(
    @Param('id') id: string,
    @Body('codAmountCollected') codAmount?: number,
    @Body('notes') notes?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.dispatchService.confirmOfdDelivery(id, codAmount, notes, user);
  }

  @Post('ofd/:id/escalate-to-rto')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Escalate doorstep refused parcel directly to Return & RTO desk' })
  @ApiResponse({ status: 200, description: 'Escalated to RTO queue' })
  async escalateToRto(
    @Param('id') id: string,
    @Body() dto: EscalateToRtoDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.dispatchService.escalateToRto(id, dto, user);
  }

  // ==========================================
  // COURIER TRACKING: REMARKS & SCHEDULED FOLLOW-UPS
  // ==========================================

  @Get('remarks')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'List courier tracking remarks and scheduled client follow-ups' })
  @ApiResponse({ status: 200, description: 'Courier remarks list returned' })
  async getCourierRemarks(
    @Query('filter') filter?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: number,
  ) {
    return this.dispatchService.getCourierRemarks(filter, search, Number(limit) || 100);
  }

  @Get('remarks/due')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'List currently due/overdue scheduled courier follow-up reminders owned by the current user for live popup' })
  @ApiResponse({ status: 200, description: 'Due follow-up reminders returned' })
  async getDueCourierRemarks(@CurrentUser() user: AuthenticatedUser) {
    return this.dispatchService.getDueCourierRemarks(user);
  }

  @Get('remarks/stats')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Summary counters for courier remarks and scheduled follow-ups' })
  @ApiResponse({ status: 200, description: 'Courier remark statistics returned' })
  async getCourierRemarkStats() {
    return this.dispatchService.getCourierRemarkStats();
  }

  @Get('ofd/:id/remarks')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Get chronological remark & follow-up history for a shipment' })
  @ApiResponse({ status: 200, description: 'Shipment remark history returned' })
  async getShipmentRemarks(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.dispatchService.getShipmentRemarks(id, user);
  }

  @Post('ofd/:id/remarks')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Add a written client call remark and optional scheduled follow-up popup reminder' })
  @ApiResponse({ status: 201, description: 'Remark created and follow-up scheduled' })
  async createShipmentRemark(
    @Param('id') id: string,
    @Body() dto: CreateShipmentRemarkDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.dispatchService.createShipmentRemark(id, dto, user);
  }

  @Patch('remarks/:remarkId/complete')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Mark a scheduled courier follow-up reminder as completed' })
  @ApiResponse({ status: 200, description: 'Remark marked completed' })
  async completeCourierRemark(
    @Param('remarkId') remarkId: string,
    @Body() dto: CompleteShipmentRemarkDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.dispatchService.completeCourierRemark(remarkId, dto, user);
  }

  @Patch('remarks/:remarkId/snooze')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Snooze or reschedule a courier follow-up reminder to a new date/time' })
  @ApiResponse({ status: 200, description: 'Remark follow-up rescheduled' })
  async snoozeCourierRemark(
    @Param('remarkId') remarkId: string,
    @Body() dto: SnoozeShipmentRemarkDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.dispatchService.snoozeCourierRemark(remarkId, dto, user);
  }
}
