import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ApprovalsService } from './approvals.service';
import { DecideApprovalDto } from './dto/decide-approval.dto';
import { ApprovalQueueQueryDto, ApprovalQueueFilter } from './dto/approval-queue-query.dto';
import { SubmitApprovalDto } from './dto/submit-approval.dto';
import { ClientCancelFollowupDto } from './dto/client-cancel-followup.dto';
import { ImportPendingSheetDto } from './dto/import-pending-sheet.dto';
import { ReapproveFollowupDto } from './dto/reapprove-followup.dto';
import { MarkApprovalPendingDto } from './dto/mark-approval-pending.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleType } from '@prisma/client';

@ApiTags('Final Approval Engine (Bundle 10)')
@ApiBearerAuth()
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Post('submit')
  @Roles(RoleType.SALESPERSON, RoleType.SUPER_ADMIN, RoleType.PENDING_REVIEWER, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Submit an approved customer deal directly to Panel 04 Approval Officer queue' })
  @ApiResponse({ status: 201, description: 'Submitted to approval queue' })
  async submitApproval(
    @Body() dto: SubmitApprovalDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.submitApproval(dto, user);
  }

  @Post('import-sheet')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary:
      'Import an Excel/CSV sheet into Pending Sheet preserving exact Excel column headers & cell values',
  })
  @ApiResponse({ status: 201, description: 'Excel sheet imported into Pending Sheet queue' })
  async importPendingSheet(
    @Body() dto: ImportPendingSheetDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.importPendingSheet(dto, user);
  }

  @Get('queue')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.PENDING_REVIEWER, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Retrieve centralized commercial & medical approval queue' })
  @ApiResponse({ status: 200, description: 'Approval requests returned' })
  async getQueue(
    @Query() query: ApprovalQueueQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.getQueue(query, user);
  }

  @Get('history')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.PENDING_REVIEWER, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Retrieve resolved approval clearance history' })
  @ApiResponse({ status: 200, description: 'Approval decision history returned' })
  async getHistory(
    @Query() query: ApprovalQueueQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.getQueue(
      {
        ...query,
        filter: ApprovalQueueFilter.DECIDED,
      },
      user,
    );
  }

  @Get('metrics')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.PENDING_REVIEWER, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Retrieve approval panel KPI metrics (Total, New, Under-Review, Approved Today)' })
  @ApiResponse({ status: 200, description: 'Metrics returned' })
  async getMetrics() {
    return this.approvalsService.getMetrics();
  }

  @Get('cancellations-queue')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Retrieve verification-cancelled deals routed to sales follow-up' })
  @ApiResponse({ status: 200, description: 'Cancelled approval requests returned' })
  async getCancellationsQueue(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('reason') reason?: string,
  ) {
    return this.approvalsService.getCancellationsQueue({ page, limit, search, reason });
  }

  @Get('cancellations-metrics')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Retrieve verification-cancellation recovery metrics' })
  @ApiResponse({ status: 200, description: 'Cancellation metrics returned' })
  async getCancellationsMetrics() {
    return this.approvalsService.getCancellationsMetrics();
  }

  @Get('lead/:leadId')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.PENDING_REVIEWER, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Retrieve approval request history for a specific lead' })
  @ApiResponse({ status: 200, description: 'Lead approval history returned' })
  async getApprovalsForLead(
    @Param('leadId') leadId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.getApprovalsForLead(leadId, user);
  }

  @Get(':id')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.PENDING_REVIEWER, RoleType.SALESPERSON)
  @ApiOperation({ summary: 'Retrieve full verification dossier for medical/commercial inspection' })
  @ApiResponse({ status: 200, description: 'Approval dossier returned' })
  async getApprovalDossier(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.getApprovalDossier(id, user);
  }

  @Patch(':id/claim')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN)
  @ApiOperation({ summary: 'Claim an approval request to lock it against concurrency collisions' })
  @ApiResponse({ status: 200, description: 'Approval request claimed' })
  async claimApproval(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.claimApproval(id, user);
  }

  @Post(':id/decide')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN)
  @ApiOperation({
    summary:
      'Execute final sign-off decision: APPROVE (unlocks customer conversion), REJECT, or SEND_BACK',
  })
  @ApiResponse({ status: 200, description: 'Approval decision recorded' })
  async decideApproval(
    @Param('id') id: string,
    @Body() dto: DecideApprovalDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.decideApproval(id, dto, user);
  }

  @Post(':id/mark-pending')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary:
      'Keep lead & draft order inside Approval Pending Sheet, arm live callback reminder for Approval Officer, and notify particular Salesperson',
  })
  @ApiResponse({ status: 200, description: 'Approval marked pending and live callback scheduled' })
  async markPendingFollowup(
    @Param('id') id: string,
    @Body() dto: MarkApprovalPendingDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.markPendingFollowup(id, dto, user);
  }

  @Post(':id/client-cancel-followup')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Record customer cancellation during verification and route follow-up to sales',
  })
  @ApiResponse({ status: 200, description: 'Follow-up created and assigned to salesperson' })
  async clientCancelFollowup(
    @Param('id') id: string,
    @Body() dto: ClientCancelFollowupDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.clientCancelFollowup(id, dto, user);
  }

  @Post(':id/reapprove-followup')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary:
      'Re-approve a verification-cancelled/follow-up deal directly from Confirm Sheet, syncing all edited client/order details to Billing',
  })
  @ApiResponse({ status: 200, description: 'Order re-approved and released to Billing Queue' })
  async reapproveFromFollowUp(
    @Param('id') id: string,
    @Body() dto: ReapproveFollowupDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.reapproveFromFollowUp(id, dto, user);
  }

  @Post(':id/dismiss')
  @Roles(RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER, RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({
    summary: 'Dismiss/remove a ghost, duplicate, or historical row from the active Pending Sheet queue',
  })
  @ApiResponse({ status: 200, description: 'Row dismissed from Pending Sheet queue' })
  async dismissPendingRow(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalsService.dismissPendingRow(id, user);
  }
}
