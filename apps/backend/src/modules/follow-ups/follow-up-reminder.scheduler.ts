import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { FollowUpsService } from './follow-ups.service';

@Injectable()
export class FollowUpReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FollowUpReminderScheduler.name);
  private reminderInterval?: NodeJS.Timeout;

  constructor(private readonly followUpsService: FollowUpsService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;

    // Check every 15 seconds for exact-time scheduled Sales & Resell Team follow-up reminders
    this.reminderInterval = setInterval(() => {
      this.followUpsService
        .processDueFollowUpReminders()
        .catch((err) =>
          this.logger.debug(`Sales follow-up reminder check skipped: ${err?.message || err}`),
        );
    }, 15 * 1000);
  }

  onModuleDestroy() {
    if (this.reminderInterval) {
      clearInterval(this.reminderInterval);
    }
  }
}
