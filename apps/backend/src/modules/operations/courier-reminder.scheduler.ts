import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import cluster from 'cluster';
import { DispatchService } from './dispatch.service';

@Injectable()
export class CourierReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CourierReminderScheduler.name);
  private reminderInterval?: NodeJS.Timeout;
  private isRunning = false;

  constructor(private readonly dispatchService: DispatchService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    // Run scheduled polling only on worker #1 (or standalone non-clustered process)
    if (cluster.isWorker && cluster.worker && cluster.worker.id !== 1) return;

    // Check every 15 seconds for exact-time scheduled Courier Tracking follow-ups
    this.reminderInterval = setInterval(() => {
      if (this.isRunning) return;
      this.isRunning = true;
      this.dispatchService
        .processDueCourierReminders()
        .catch((err) =>
          this.logger.debug(`Courier follow-up reminder check skipped: ${err?.message || err}`),
        )
        .finally(() => {
          this.isRunning = false;
        });
    }, 15 * 1000);
  }

  onModuleDestroy() {
    if (this.reminderInterval) {
      clearInterval(this.reminderInterval);
    }
  }
}
