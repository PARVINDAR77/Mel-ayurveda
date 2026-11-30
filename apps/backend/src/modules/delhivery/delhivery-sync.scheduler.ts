import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { DelhiveryService } from './delhivery.service';
import { isAfterNinePmIst } from './utils/delhivery-status-mapper.util';

@Injectable()
export class DelhiverySyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DelhiverySyncScheduler.name);
  private trackingInterval?: NodeJS.Timeout;
  private ndrFlushInterval?: NodeJS.Timeout;

  constructor(private readonly delhiveryService: DelhiveryService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;

    // 1. Reconcile active non-terminal shipments every 15 minutes (batched 50 AWBs/call)
    this.trackingInterval = setInterval(
      () => {
        this.delhiveryService
          .syncActiveShipments()
          .catch((err) => this.logger.debug(`Scheduled Delhivery sync skipped: ${err.message}`));
      },
      15 * 60 * 1000,
    );

    // 2. Check every 10 minutes; when wall-clock time is past 9:05 PM IST, flush queued NDR actions
    this.ndrFlushInterval = setInterval(
      () => {
        if (isAfterNinePmIst()) {
          this.delhiveryService
            .flushQueuedNdrActions()
            .catch((err) => this.logger.debug(`Queued NDR flush skipped: ${err.message}`));
        }
      },
      10 * 60 * 1000,
    );
  }

  onModuleDestroy() {
    if (this.trackingInterval) clearInterval(this.trackingInterval);
    if (this.ndrFlushInterval) clearInterval(this.ndrFlushInterval);
  }
}
