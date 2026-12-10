import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  Sse,
  MessageEvent,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { RoleType } from '@prisma/client';
import { NotificationsService } from './notifications.service';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { NotificationQueryDto } from './dto/notification-query.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';

@ApiTags('In-App Notifications Bus (Bundle 15)')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post('stream-ticket')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Issue a 30-second single-use ticket for establishing the SSE notifications stream' })
  @ApiResponse({ status: 200, description: 'Short-lived SSE ticket issued' })
  async issueStreamTicket(@CurrentUser() user: any) {
    return this.notificationsService.createStreamTicket(user.id);
  }

  @Public()
  @Sse('stream')
  @ApiOperation({ summary: 'Real-time Server-Sent Events stream authenticated via short-lived single-use ticket' })
  async streamNotifications(@Query('ticket') ticket?: string): Promise<Observable<MessageEvent>> {
    const userId = await this.notificationsService.consumeStreamTicket(ticket);
    return this.notificationsService.getEventStream(userId);
  }

  @Get('unread-summary')
  @ApiOperation({ summary: 'Get unread counts grouped by route/section path for badges' })
  @ApiResponse({ status: 200, description: 'Unread summary by path' })
  async getUnreadSummary(@CurrentUser() user: any) {
    return this.notificationsService.getUnreadSummary(user.id);
  }

  @Patch('mark-path-read')
  @ApiOperation({ summary: 'Mark all unread notifications matching a route path as read' })
  @ApiResponse({ status: 200, description: 'Notifications for path marked as read' })
  async markPathAsRead(@CurrentUser() user: any, @Body('path') path: string) {
    return this.notificationsService.markPathAsRead(user.id, path);
  }

  @Get()
  @ApiOperation({ summary: 'Get current user notifications with unread count and pagination' })
  @ApiResponse({ status: 200, description: 'Notifications retrieved' })
  async getMyNotifications(
    @CurrentUser() user: any,
    @Query() query: NotificationQueryDto,
  ) {
    return this.notificationsService.getUserNotifications(user.id, query);
  }

  @Post()
  @Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
  @ApiOperation({ summary: 'Dispatch a new notification to a user (Admin/Management only)' })
  @ApiResponse({ status: 201, description: 'Notification dispatched' })
  async createNotification(@Body() dto: CreateNotificationDto) {
    return this.notificationsService.createNotification(dto);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark single notification as read (Anti-IDOR protected)' })
  @ApiResponse({ status: 200, description: 'Notification marked as read' })
  @ApiResponse({ status: 403, description: 'Forbidden if modifying another user notification' })
  async markAsRead(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    return this.notificationsService.markAsRead(id, user.id);
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all unread notifications of current user as read' })
  @ApiResponse({ status: 200, description: 'All notifications marked as read' })
  async markAllAsRead(@CurrentUser() user: any) {
    return this.notificationsService.markAllAsRead(user.id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a notification (Anti-IDOR protected)' })
  @ApiResponse({ status: 200, description: 'Notification deleted' })
  async deleteNotification(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    return this.notificationsService.deleteNotification(id, user.id);
  }
}
