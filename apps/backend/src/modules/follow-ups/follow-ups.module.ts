import { Module } from '@nestjs/common';
import { FollowUpsController } from './follow-ups.controller';
import { FollowUpsService } from './follow-ups.service';
import { FollowUpReminderScheduler } from './follow-up-reminder.scheduler';
import { PrismaModule } from '../../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [FollowUpsController],
  providers: [FollowUpsService, FollowUpReminderScheduler],
  exports: [FollowUpsService],
})
export class FollowUpsModule {}
