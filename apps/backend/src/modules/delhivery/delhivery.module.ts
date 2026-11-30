import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DelhiveryClient } from './delhivery.client';
import { DelhiveryService } from './delhivery.service';
import { DelhiveryController } from './delhivery.controller';
import { DelhiveryWebhookController } from './delhivery-webhook.controller';
import { DelhiverySyncScheduler } from './delhivery-sync.scheduler';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [DelhiveryController, DelhiveryWebhookController],
  providers: [DelhiveryClient, DelhiveryService, DelhiverySyncScheduler],
  exports: [DelhiveryService, DelhiveryClient],
})
export class DelhiveryModule {}
