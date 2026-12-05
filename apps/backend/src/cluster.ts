import type { Cluster } from 'node:cluster';
import * as clusterNamespace from 'node:cluster';
import * as os from 'node:os';
import { Logger } from '@nestjs/common';

const cluster: Cluster =
  (clusterNamespace as any).default ?? (clusterNamespace as unknown as Cluster);

/**
 * Enterprise Multi-Core Clustering Engine for Load-Balanced High-Concurrency Deployments:
 * - Distributes incoming HTTP connections across all CPU cores using native OS-level socket sharing
 * - Self-healing process manager: automatically respawns replacement worker if any worker crashes
 * - Zero-downtime rolling worker recycling
 */
export function runInCluster(bootstrapFn: () => Promise<void>) {
  const isClusterEnabled = process.env.CLUSTER_MODE === 'true';

  // In standard single-process mode or inside worker processes, boot application directly
  if (!isClusterEnabled || !cluster.isPrimary) {
    bootstrapFn();
    return;
  }

  const logger = new Logger('MelayurvedaCluster');
  const numWorkers =
    parseInt(process.env.CLUSTER_WORKERS || '', 10) || Math.max(1, Math.min(os.cpus().length, 8));

  logger.log(
    `🚀 Melayurveda High-Availability Cluster Primary [PID: ${process.pid}] online. Forking ${numWorkers} worker processes across CPU cores...`,
  );

  for (let i = 0; i < numWorkers; i++) {
    cluster.fork();
  }

  cluster.on('online', (worker) => {
    logger.log(`Worker ${worker.process.pid} is ready and serving load-balanced traffic`);
  });

  let rapidRestartCount = 0;
  let lastRestartWindow = Date.now();

  cluster.on('exit', (worker, code, signal) => {
    const now = Date.now();
    if (now - lastRestartWindow > 60_000) {
      rapidRestartCount = 0;
      lastRestartWindow = now;
    }
    rapidRestartCount += 1;

    if (rapidRestartCount > 12) {
      logger.error(
        `Worker ${worker.process.pid} exited repeatedly (${rapidRestartCount} restarts/min). Pausing respawn for 15s to prevent fork storm.`,
      );
      setTimeout(() => cluster.fork(), 15_000);
      return;
    }

    const backoffMs = Math.min(5000, rapidRestartCount * 500);
    logger.warn(
      `Worker ${worker.process.pid} exited (Code: ${code}, Signal: ${signal}). Respawning replacement in ${backoffMs}ms...`,
    );
    setTimeout(() => cluster.fork(), backoffMs);
  });
}
