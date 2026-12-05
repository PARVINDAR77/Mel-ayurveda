import { Body, Controller, Get, Patch, Post, Put, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { InvoicesService } from './invoices.service';
import {
  CancelBillingOrderDto,
  GenerateInvoiceWithGstDto,
  UpdateGstConfigDto,
} from './dto/gst-config.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleType } from '@prisma/client';

@ApiTags('Operations & GST Invoicing (Bundle 13)')
@ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  @Get('gst-config')
  @Roles(
    RoleType.SUPER_ADMIN,
    RoleType.MANAGEMENT,
    RoleType.BILLING_EXECUTIVE,
    RoleType.SALESPERSON,
    RoleType.APPROVAL_OFFICER,
    RoleType.FOLLOWUP_EXECUTIVE,
  )
  @ApiOperation({ summary: 'Retrieve active enterprise GST configuration (Plus / Minus / Rate)' })
  @ApiResponse({ status: 200, description: 'Active GST configuration returned' })
  async getGstConfig() {
    return this.invoicesService.getGstConfig();
  }

  @Put('gst-config')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary: 'Super Admin / Management: Manually set GST Plus (+ Exclusive) / GST Minus (- Inclusive) mode & rate',
  })
  @ApiResponse({ status: 200, description: 'GST configuration updated' })
  async updateGstConfig(
    @Body() dto: UpdateGstConfigDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.invoicesService.updateGstConfig(dto, user);
  }

  @Get('billing-queue')
  @Roles(
    RoleType.SUPER_ADMIN,
    RoleType.MANAGEMENT,
    RoleType.BILLING_EXECUTIVE,
    RoleType.SALESPERSON,
    RoleType.APPROVAL_OFFICER,
    RoleType.FOLLOWUP_EXECUTIVE,
  )
  @ApiOperation({ summary: 'Retrieve confirmed formulation orders awaiting GST tax billing' })
  @ApiResponse({ status: 200, description: 'Billing queue returned' })
  async getBillingQueue(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('date') date?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.invoicesService.getBillingQueue(
      Number(page) || 1,
      Number(limit) || 50,
      search,
      date,
      user,
    );
  }

  @Get('billing-stats')
  @Roles(
    RoleType.SUPER_ADMIN,
    RoleType.MANAGEMENT,
    RoleType.BILLING_EXECUTIVE,
    RoleType.SALESPERSON,
    RoleType.APPROVAL_OFFICER,
    RoleType.FOLLOWUP_EXECUTIVE,
  )
  @ApiOperation({ summary: 'KPI metrics for the Billing Workspace' })
  @ApiResponse({ status: 200, description: 'Billing KPI metrics returned' })
  async getBillingStats() {
    return this.invoicesService.getBillingStats();
  }

  @Post('generate-bulk')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({
    summary:
      'Bulk generate GST tax invoices + auto-manifest on Delhivery and return batch 4-Up A4 shipping labels',
  })
  @ApiResponse({ status: 201, description: 'Bulk invoices & shipping labels generated' })
  async generateBulkInvoices(
    @Body('orderIds') orderIds: string[],
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.invoicesService.generateBulkInvoices(orderIds, user);
  }

  @Post('generate/:orderId')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({
    summary:
      'Generate compliant GST tax invoice with GST Plus/Minus and automatic CGST/SGST vs IGST calculation',
  })
  @ApiResponse({ status: 201, description: 'GST invoice generated' })
  async generateInvoice(
    @Param('orderId') orderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto?: GenerateInvoiceWithGstDto,
  ) {
    return this.invoicesService.generateInvoice(orderId, user, dto);
  }

  @Patch(':id/recalculate-gst')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary: 'Super Admin / Management: Manually adjust GST Plus/Minus, GST %, or +/- rupee tax on an issued bill',
  })
  @ApiResponse({ status: 200, description: 'Invoice GST recalculated and updated' })
  async recalculateInvoiceGst(
    @Param('id') id: string,
    @Body() dto: GenerateInvoiceWithGstDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.invoicesService.recalculateInvoiceGst(id, dto, user);
  }

  @Post('orders/:orderId/cancel')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({
    summary:
      'Billing Desk: Cancel a pre-pickup order (Queue or Billed/Manifested) with mandatory remark, live Delhivery AWB cancellation & stock restoration',
  })
  @ApiResponse({ status: 201, description: 'Order cancelled, Delhivery AWB voided, and warehouse stock restored' })
  async cancelOrderFromBilling(
    @Param('orderId') orderId: string,
    @Body() dto: CancelBillingOrderDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.invoicesService.cancelOrderFromBilling(orderId, dto.reason, user);
  }

  @Get()
  @Roles(
    RoleType.SUPER_ADMIN,
    RoleType.MANAGEMENT,
    RoleType.BILLING_EXECUTIVE,
    RoleType.SALESPERSON,
    RoleType.APPROVAL_OFFICER,
    RoleType.FOLLOWUP_EXECUTIVE,
  )
  @ApiOperation({ summary: 'List all generated GST tax invoices' })
  @ApiResponse({ status: 200, description: 'Invoices list returned' })
  async findAll(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('date') date?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.invoicesService.findAll(Number(page) || 1, Number(limit) || 50, search, date, user);
  }

  @Get('order/:orderId')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'Retrieve invoice for a specific order' })
  @ApiResponse({ status: 200, description: 'Invoice returned' })
  async findByOrderId(
    @Param('orderId') orderId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.invoicesService.findByOrderId(orderId, user);
  }

  @Get(':id')
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON, RoleType.BILLING_EXECUTIVE)
  @ApiOperation({ summary: 'Retrieve invoice by ID' })
  @ApiResponse({ status: 200, description: 'Invoice returned' })
  async findById(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.invoicesService.findById(id, user);
  }
}
