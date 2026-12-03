import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { DispatchService } from './dispatch.service';

@Injectable()
export class CourierReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CourierReminderScheduler.name);
  private reminderInterval?: NodeJS.Timeout;

  constructor(private readonly dispatchService: DispatchService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;

    // Check every 15 seconds for exact-time scheduled Courier Tracking follow-ups
    this.reminderInterval = setInterval(() => {
      this.dispatchService
        .processDueCourierReminders()
        .catch((err) =>
          this.logger.debug(`Courier follow-up reminder check skipped: ${err?.message || err}`),
        );
    }, 15 * 1000);
  }

  onModuleDestroy() {
    if (this.reminderInterval) {
      clearInterval(this.reminderInterval);
    }
  }
}
