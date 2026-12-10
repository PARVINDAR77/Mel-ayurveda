import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RoleType } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { MessagesService } from './messages.service';
import { MessageThreadQueryDto, SendMessageDto } from './dto/message.dto';

@ApiTags('Internal Team Messaging (Sales <-> Approval)')
@ApiBearerAuth()
@Roles(
  RoleType.SUPER_ADMIN,
  RoleType.SALESPERSON,
  RoleType.FOLLOWUP_EXECUTIVE,
  RoleType.APPROVAL_OFFICER,
  RoleType.PENDING_REVIEWER,
)
@Controller('messages')
export class MessagesController {
  constructor(private readonly messagesService: MessagesService) {}

  @Get('contacts')
  @ApiOperation({ summary: 'List eligible Sales/Approval messaging contacts with unread counts and latest preview' })
  @ApiResponse({ status: 200, description: 'Contacts returned' })
  async getContacts(@CurrentUser() user: AuthenticatedUser) {
    return this.messagesService.getContacts(user);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get unread internal message count for the current user' })
  async getUnreadCount(@CurrentUser() user: AuthenticatedUser) {
    return this.messagesService.getUnreadCount(user);
  }

  @Get('thread/:peerId')
  @ApiOperation({ summary: 'Fetch 1-to-1 message thread with an eligible Sales/Approval teammate and mark incoming read' })
  async getThread(
    @Param('peerId', ParseUUIDPipe) peerId: string,
    @Query() query: MessageThreadQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.messagesService.getThread(peerId, user, query.limit);
  }

  @Get('thread/:peerId/orders')
  @ApiOperation({ summary: 'Fetch recent orders linked to the conversation pair for 1-click order tagging' })
  async getThreadOrders(
    @Param('peerId', ParseUUIDPipe) peerId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.messagesService.getThreadOrders(peerId, user);
  }

  @Post()
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Send a real-time message to an eligible Sales/Approval teammate with optional order tag' })
  async sendMessage(
    @Body() dto: SendMessageDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.messagesService.sendMessage(dto, user);
  }

  @Patch('thread/:peerId/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark incoming messages in a conversation thread as read' })
  async markThreadAsRead(
    @Param('peerId', ParseUUIDPipe) peerId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.messagesService.markThreadAsRead(peerId, user);
  }
}
