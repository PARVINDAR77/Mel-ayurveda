import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import type { Cluster } from 'node:cluster';
import * as clusterNamespace from 'node:cluster';
import { DelhiveryService } from './delhivery.service';
import { isAfterNinePmIst } from './utils/delhivery-status-mapper.util';

const cluster: Cluster =
  (clusterNamespace as any).default ?? (clusterNamespace as unknown as Cluster);

@Injectable()
export class DelhiverySyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DelhiverySyncScheduler.name);
  private startupSyncTimer?: NodeJS.Timeout;
  private trackingInterval?: NodeJS.Timeout;
  private ndrFlushInterval?: NodeJS.Timeout;
  private isTrackingSyncRunning = false;
  private isNdrFlushRunning = false;

  constructor(private readonly delhiveryService: DelhiveryService) {}

  private runTrackingSync(source: string) {
    if (this.isTrackingSyncRunning) {
      return;
    }
    this.isTrackingSyncRunning = true;
    this.delhiveryService
      .syncActiveShipments()
      .catch((err) => this.logger.debug(`${source} Delhivery sync skipped: ${err?.message || err}`))
      .finally(() => {
        this.isTrackingSyncRunning = false;
      });
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    // Run scheduled jobs only on worker #1 (or standalone non-clustered process)
    if (cluster.isWorker && cluster.worker && cluster.worker.id !== 1) return;

    // 0. Run an immediate reconciliation 15 seconds after server startup so any portal cancellations sync right away
    this.startupSyncTimer = setTimeout(() => {
      this.runTrackingSync('Startup');
    }, 15 * 1000);

    // 1. Reconcile active non-terminal shipments every 2 minutes (batched 50 AWBs/call)
    //    Ensures portal cancellations on one.delhivery.com (DTUP-210 / X-PNP / CN) reflect promptly across Billing, Dispatch & Sales
    this.trackingInterval = setInterval(
      () => {
        this.runTrackingSync('Scheduled');
      },
      2 * 60 * 1000,
    );

    // 2. Check every 10 minutes; when wall-clock time is past 9:05 PM IST, flush queued NDR actions
    this.ndrFlushInterval = setInterval(
      () => {
        if (!isAfterNinePmIst() || this.isNdrFlushRunning) return;
        this.isNdrFlushRunning = true;
        this.delhiveryService
          .flushQueuedNdrActions()
          .catch((err) => this.logger.debug(`Queued NDR flush skipped: ${err?.message || err}`))
          .finally(() => {
            this.isNdrFlushRunning = false;
          });
      },
      10 * 60 * 1000,
    );
  }

  onModuleDestroy() {
    if (this.startupSyncTimer) clearTimeout(this.startupSyncTimer);
    if (this.trackingInterval) clearInterval(this.trackingInterval);
    if (this.ndrFlushInterval) clearInterval(this.ndrFlushInterval);
  }
}
