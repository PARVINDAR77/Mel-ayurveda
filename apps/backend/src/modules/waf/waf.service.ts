import { Injectable, Logger, Optional, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Request } from 'express';
import {
  WAF_CONFIG,
  KNOWN_BAD_BOT_PATTERNS,
  BROWSER_WHITELIST_PATTERNS,
  SQL_INJECTION_PATTERNS,
  XSS_PATTERNS,
  DIRECTORY_TRAVERSAL_PATTERNS,
} from './waf.constants';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';

export type WafBanScope = 'AUTH_BRUTE_FORCE' | 'MANUAL_BLACKLIST';

export interface BannedIpRecord {
  ip: string;
  bannedAt: Date;
  expiresAt: Date;
  reason: string;
  banScope: WafBanScope;
}

export interface WafMetrics {
  totalInspected: number;
  totalBotsBlocked: number;
  totalSqliBlocked: number;
  totalXssBlocked: number;
  totalTraversalBlocked: number;
  totalBruteForceBanned: number;
  activeBannedIpsCount: number;
  activeBannedIps: BannedIpRecord[];
  whitelistedIps: string[];
  blacklistedIps: string[];
}

const MAX_TRACKED_IPS = 10000;
const IMMUTABLE_LOOPBACK_IPS = new Set<string>(['127.0.0.1', '::1', 'localhost']);

@Injectable()
export class WafService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('MelayurvedaWAF');

  // Bounded in-memory sliding window for failed auth attempts: IP -> { count, firstAttempt }
  private readonly failedLogins = new Map<string, { count: number; firstAttemptTime: number }>();

  // Bounded in-memory banned IPs: IP -> BannedIpRecord
  private readonly bannedIps = new Map<string, BannedIpRecord>();

  // Track recent manual unbans so cluster DB sync does not immediately re-ban unbanned IPs
  private readonly unbannedAt = new Map<string, number>();

  // Permanent blacklist & whitelist (loopback only honored when directly connected, NEVER via spoofed headers)
  private readonly ipBlacklist = new Set<string>();
  private readonly envWhitelistedIps = new Set<string>(
    (process.env.WAF_WHITELIST_IPS || '')
      .split(',')
      .map((s) => s.trim().replace(/^::ffff:/, ''))
      .filter(Boolean),
  );
  private readonly ipWhitelist = new Set<string>([
    ...IMMUTABLE_LOOPBACK_IPS,
    ...this.envWhitelistedIps,
  ]);

  private syncIntervalRef: NodeJS.Timeout | null = null;

  // Counters
  private metrics = {
    totalInspected: 0,
    totalBotsBlocked: 0,
    totalSqliBlocked: 0,
    totalXssBlocked: 0,
    totalTraversalBlocked: 0,
    totalBruteForceBanned: 0,
  };

  constructor(
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  async onModuleInit() {
    await this.syncClusterBansFromDatabase();
    // Re-sync active cluster bans and prune stale entries every 60 seconds
    this.syncIntervalRef = setInterval(() => {
      this.pruneMemoryMaps();
      this.syncClusterBansFromDatabase().catch(() => {});
    }, 60000);
    if (typeof this.syncIntervalRef.unref === 'function') {
      this.syncIntervalRef.unref();
    }
  }

  onModuleDestroy() {
    if (this.syncIntervalRef) {
      clearInterval(this.syncIntervalRef);
      this.syncIntervalRef = null;
    }
  }

  private pruneMemoryMaps(): void {
    const now = Date.now();
    for (const [ip, rec] of this.failedLogins.entries()) {
      if (now - rec.firstAttemptTime > WAF_CONFIG.FAILED_LOGIN_WINDOW_MS) {
        this.failedLogins.delete(ip);
      }
    }
    for (const [ip, ban] of this.bannedIps.entries()) {
      if (ban.expiresAt.getTime() <= now && !this.ipBlacklist.has(ip)) {
        this.bannedIps.delete(ip);
      }
    }
    for (const [ip, ts] of this.unbannedAt.entries()) {
      if (now - ts > WAF_CONFIG.IP_BAN_DURATION_MS * 2) {
        this.unbannedAt.delete(ip);
      }
    }
  }

  private isTrustedProxyPeer(remoteIp: string): boolean {
    const clean = remoteIp.replace(/^::ffff:/, '').trim();
    return (
      clean === '127.0.0.1' ||
      clean === '::1' ||
      clean.startsWith('10.') ||
      clean.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
    );
  }

  /**
   * Multi-Node Cluster Synchronization:
   * Synchronizes active WAF bans, manual unbans, and persisted Office IP Whitelist from PostgreSQL across nodes.
   */
  async syncClusterBansFromDatabase(): Promise<void> {
    if (!this.prisma?.auditLog?.findMany) return;
    try {
      const windowStart = new Date(Date.now() - WAF_CONFIG.IP_BAN_DURATION_MS);
      const [activeAuditBans, recentUnbans, whitelistEvents, permanentBlacklistHistory] = await Promise.all([
        this.prisma.auditLog.findMany({
          where: {
            action: 'WAF_IP_BANNED',
            entityType: 'SECURITY_FIREWALL',
            createdAt: { gte: windowStart },
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
        this.prisma.auditLog.findMany({
          where: {
            action: 'WAF_IP_UNBANNED',
            entityType: 'SECURITY_FIREWALL',
            createdAt: { gte: windowStart },
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
        this.prisma.auditLog.findMany({
          where: {
            action: { in: ['WAF_IP_WHITELISTED', 'WAF_IP_UNWHITELISTED'] },
            entityType: 'SECURITY_FIREWALL',
          },
          orderBy: { createdAt: 'asc' },
          take: 500,
        }),
        // Chronological replay of permanent MANUAL_BLACKLIST bans + unbans WITHOUT 15m window cutoff
        this.prisma.auditLog.findMany({
          where: {
            action: { in: ['WAF_IP_BANNED', 'WAF_IP_UNBANNED'] },
            entityType: 'SECURITY_FIREWALL',
          },
          orderBy: { createdAt: 'asc' },
          take: 1000,
        }),
      ]);

      // Replay persisted Office IP whitelist chronologically (loopback + env-pinned IPs remain protected)
      const persistedWhitelist = new Set<string>([
        ...IMMUTABLE_LOOPBACK_IPS,
        ...this.envWhitelistedIps,
      ]);
      for (const evt of whitelistEvents) {
        const targetIp = String(evt.entityId || '').trim().replace(/^::ffff:/, '');
        if (!targetIp) continue;
        if (evt.action === 'WAF_IP_WHITELISTED') {
          persistedWhitelist.add(targetIp);
        } else if (
          evt.action === 'WAF_IP_UNWHITELISTED' &&
          !IMMUTABLE_LOOPBACK_IPS.has(targetIp) &&
          !this.envWhitelistedIps.has(targetIp)
        ) {
          persistedWhitelist.delete(targetIp);
        }
      }
      this.ipWhitelist.clear();
      for (const ip of persistedWhitelist) {
        this.ipWhitelist.add(ip);
        this.bannedIps.delete(ip);
        this.ipBlacklist.delete(ip);
        this.failedLogins.delete(ip);
      }

      // Replay permanent MANUAL_BLACKLIST history chronologically so permanent blacklists NEVER vanish after 15 minutes
      const now = Date.now();
      let newBansCount = 0;
      const replayedBlacklist = new Map<string, BannedIpRecord>();
      for (const evt of permanentBlacklistHistory || []) {
        const targetIp = String(evt.entityId || '').trim().replace(/^::ffff:/, '');
        if (!targetIp || this.ipWhitelist.has(targetIp)) continue;
        if (evt.action === 'WAF_IP_UNBANNED') {
          replayedBlacklist.delete(targetIp);
        } else if (evt.action === 'WAF_IP_BANNED') {
          const state = evt.newState as any;
          if (state?.banScope === 'MANUAL_BLACKLIST') {
            const expiresAt = state?.expiresAt
              ? new Date(state.expiresAt)
              : new Date(now + 100 * 365 * 24 * 60 * 60 * 1000);
            if (expiresAt.getTime() > now) {
              replayedBlacklist.set(targetIp, {
                ip: targetIp,
                bannedAt: evt.createdAt,
                expiresAt,
                reason: state?.reason || 'Permanently Blacklisted by Administrator',
                banScope: 'MANUAL_BLACKLIST',
              });
            }
          }
        }
      }

      for (const [ip, rec] of replayedBlacklist.entries()) {
        const localUnbanTs = this.unbannedAt.get(ip) || 0;
        if (localUnbanTs >= rec.bannedAt.getTime()) continue;
        if (!this.ipBlacklist.has(ip)) {
          newBansCount++;
        }
        this.ipBlacklist.add(ip);
        this.bannedIps.set(ip, rec);
      }

      for (const unban of recentUnbans) {
        const prevTs = this.unbannedAt.get(unban.entityId) || 0;
        const ts = unban.createdAt.getTime();
        if (ts > prevTs) {
          this.unbannedAt.set(unban.entityId, ts);
        }
      }

      for (const log of activeAuditBans) {
        const state = log.newState as any;
        const ip = log.entityId;
        const unbanTs = this.unbannedAt.get(ip) || 0;
        if (unbanTs >= log.createdAt.getTime()) {
          this.bannedIps.delete(ip);
          continue;
        }
        const expiresAt = state?.expiresAt
          ? new Date(state.expiresAt)
          : new Date(log.createdAt.getTime() + WAF_CONFIG.IP_BAN_DURATION_MS);
        const banScope: WafBanScope =
          state?.banScope === 'MANUAL_BLACKLIST' ? 'MANUAL_BLACKLIST' : 'AUTH_BRUTE_FORCE';

        if (expiresAt.getTime() > now && !this.ipWhitelist.has(ip) && !this.bannedIps.has(ip)) {
          this.bannedIps.set(ip, {
            ip,
            bannedAt: log.createdAt,
            expiresAt,
            reason: state?.reason || 'Cluster-wide synchronized ban',
            banScope,
          });
          if (banScope === 'MANUAL_BLACKLIST') {
            this.ipBlacklist.add(ip);
          }
          newBansCount++;
        }
      }

      if (newBansCount > 0) {
        this.logger.log(`Synchronized ${newBansCount} active WAF IP ban(s) across load-balanced cluster.`);
      }
    } catch (err: any) {
      this.logger.warn(`Could not sync cluster bans from database: ${err.message}`);
    }
  }

  /**
   * Resolves genuine client IP safely without trusting spoofable client-injected headers.
   * Only trusts reverse-proxy headers when the direct TCP peer is a private/loopback proxy.
   */
  getClientIp(req: Request): string {
    const rawRemote = (req.socket?.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '').trim();

    if (this.isTrustedProxyPeer(rawRemote)) {
      if (process.env.TRUST_CLOUDFLARE_HEADERS === 'true') {
        const cfIp = req.headers['cf-connecting-ip'];
        if (typeof cfIp === 'string' && cfIp.trim()) {
          return cfIp.trim().replace(/^::ffff:/, '').slice(0, 45);
        }
      }

      const realIp = req.headers['x-real-ip'];
      if (typeof realIp === 'string' && realIp.trim()) {
        return realIp.trim().replace(/^::ffff:/, '').slice(0, 45);
      }

      if (req.ip) {
        return String(req.ip).replace(/^::ffff:/, '').slice(0, 45);
      }

      const forwarded = req.headers['x-forwarded-for'];
      if (typeof forwarded === 'string' && forwarded.trim()) {
        // Rightmost entry appended by our trusted Nginx proxy (not client-spoofed leftmost entry)
        const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
        if (parts.length > 0) {
          return parts[parts.length - 1].replace(/^::ffff:/, '').slice(0, 45);
        }
      }
    }

    return rawRemote.slice(0, 45) || '127.0.0.1';
  }

  /**
   * Returns true if the normalized client IP is on the trusted Office IP Whitelist.
   */
  isIpWhitelisted(ip: string): boolean {
    const cleanIp = String(ip || '').trim().replace(/^::ffff:/, '');
    return Boolean(cleanIp) && this.ipWhitelist.has(cleanIp);
  }

  /**
   * Checks if an IP is currently banned or blacklisted
   */
  isIpBanned(ip: string): {
    isBanned: boolean;
    remainingSeconds?: number;
    reason?: string;
    banScope?: WafBanScope;
  } {
    if (this.ipWhitelist.has(ip)) {
      return { isBanned: false };
    }

    if (this.ipBlacklist.has(ip)) {
      return {
        isBanned: true,
        reason: 'Permanently Blacklisted by Administrator',
        banScope: 'MANUAL_BLACKLIST',
      };
    }

    const ban = this.bannedIps.get(ip);
    if (!ban) return { isBanned: false };

    const now = Date.now();
    if (ban.expiresAt.getTime() <= now) {
      this.bannedIps.delete(ip);
      return { isBanned: false };
    }

    const remainingSeconds = Math.max(1, Math.ceil((ban.expiresAt.getTime() - now) / 1000));
    return {
      isBanned: true,
      remainingSeconds,
      reason: ban.reason,
      banScope: ban.banScope || 'AUTH_BRUTE_FORCE',
    };
  }

  /**
   * Records a failed authentication attempt. When threshold is met, bans the IP.
   */
  recordFailedAuth(ip: string, reason: string = 'Invalid credentials'): { isBanned: boolean; remainingAttempts: number } {
    if (this.ipWhitelist.has(ip)) {
      return { isBanned: false, remainingAttempts: WAF_CONFIG.MAX_FAILED_LOGIN_ATTEMPTS };
    }

    if (this.failedLogins.size >= MAX_TRACKED_IPS) {
      this.pruneMemoryMaps();
      if (this.failedLogins.size >= MAX_TRACKED_IPS) {
        const oldestKey = this.failedLogins.keys().next().value;
        if (oldestKey) this.failedLogins.delete(oldestKey);
      }
    }

    const now = Date.now();
    let record = this.failedLogins.get(ip);

    if (!record || now - record.firstAttemptTime > WAF_CONFIG.FAILED_LOGIN_WINDOW_MS) {
      record = { count: 1, firstAttemptTime: now };
      this.failedLogins.set(ip, record);
      return { isBanned: false, remainingAttempts: WAF_CONFIG.MAX_FAILED_LOGIN_ATTEMPTS - 1 };
    }

    record.count += 1;

    if (record.count >= WAF_CONFIG.MAX_FAILED_LOGIN_ATTEMPTS) {
      const expiresAt = new Date(now + WAF_CONFIG.IP_BAN_DURATION_MS);
      const banReason = `Exceeded ${WAF_CONFIG.MAX_FAILED_LOGIN_ATTEMPTS} failed login attempts (${reason})`;
      this.bannedIps.set(ip, {
        ip,
        bannedAt: new Date(now),
        expiresAt,
        reason: banReason,
        banScope: 'AUTH_BRUTE_FORCE',
      });

      this.failedLogins.delete(ip);
      this.metrics.totalBruteForceBanned += 1;

      this.logger.warn(
        `🚨 Melayurveda WAF: IP [${ip}] temporarily rate-banned on /auth/login for 15 minutes (${WAF_CONFIG.MAX_FAILED_LOGIN_ATTEMPTS} failed auth attempts).`,
      );

      if (this.auditService) {
        this.auditService
          .logAction({
            action: 'WAF_IP_BANNED',
            entityType: 'SECURITY_FIREWALL',
            entityId: ip,
            newState: { ip, reason: banReason, banScope: 'AUTH_BRUTE_FORCE', banMinutes: 15, expiresAt },
            ipAddress: ip,
          })
          .catch((err) => this.logger.error(`Failed to record WAF audit: ${err.message}`));
      }

      return { isBanned: true, remainingAttempts: 0 };
    }

    const remaining = Math.max(0, WAF_CONFIG.MAX_FAILED_LOGIN_ATTEMPTS - record.count);
    return { isBanned: false, remainingAttempts: remaining };
  }

  /**
   * Resets failed login counters upon successful authentication
   */
  recordSuccessfulAuth(ip: string): void {
    this.failedLogins.delete(ip);
  }

  private safeDecodeUri(raw: string): string {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  /**
   * Deeply inspects an incoming request against all attack signatures
   */
  inspectRequest(req: Request): { allowed: boolean; reason?: string; category?: string } {
    this.metrics.totalInspected += 1;
    const ip = this.getClientIp(req);

    // Whitelist bypass (only for genuinely resolved IP; spoofed headers cannot reach loopback)
    if (this.ipWhitelist.has(ip)) {
      return { allowed: true };
    }

    // 1. Global IP Blacklist check ONLY (permanent manual blacklists block every route).
    // Temporary AUTH_BRUTE_FORCE bans are strictly scoped to POST /api/v1/auth/login inside AuthService
    // so already-logged-in office staff, /auth/geofence-status, and SUPER_ADMIN recovery are NEVER blocked!
    const banCheck = this.isIpBanned(ip);
    if (banCheck.isBanned && banCheck.banScope === 'MANUAL_BLACKLIST') {
      return {
        allowed: false,
        category: 'IP_BANNED',
        reason: `Your IP [${ip}] is blocked: ${banCheck.reason}.`,
      };
    }

    const userAgent = (req.headers['user-agent'] as string) || '';
    const cleanPath = (req.path || (req.originalUrl || req.url || '').split('?')[0] || '').toLowerCase();
    const isAuthenticatedServerWebhook = cleanPath.startsWith('/api/v1/webhooks/delhivery/');

    // 2. Automated Bot / CLI Scraper check — check KNOWN_BAD_BOT_PATTERNS BEFORE browser whitelist!
    if (!isAuthenticatedServerWebhook && userAgent) {
      const isBadBot = KNOWN_BAD_BOT_PATTERNS.some((p) => p.test(userAgent));
      const isLegitBrowser = BROWSER_WHITELIST_PATTERNS.some((p) => p.test(userAgent));
      if (isBadBot && !isLegitBrowser) {
        this.metrics.totalBotsBlocked += 1;
        this.logger.warn(`🛡️ Melayurveda WAF: Blocked automated bot [${userAgent}] from IP [${ip}] on ${req.method} ${cleanPath}`);
        return {
          allowed: false,
          category: 'BOT',
          reason: 'Automated crawler or unauthorized script client blocked by Melayurveda WAF.',
        };
      }
      // Explicitly block known vulnerability scanners even if they spoof Mozilla/Chrome in User-Agent
      if (/sqlmap|nikto|masscan|zgrab|dirbuster|acunetix|netsparker/i.test(userAgent)) {
        this.metrics.totalBotsBlocked += 1;
        this.logger.warn(`🛡️ Melayurveda WAF: Blocked security scanner [${userAgent}] from IP [${ip}] on ${req.method} ${cleanPath}`);
        return {
          allowed: false,
          category: 'BOT',
          reason: 'Automated scanner blocked by Melayurveda WAF.',
        };
      }
    }

    // 3. Payload inspection (query, body, params)
    const payloadStrings: string[] = [];

    if (req.query && typeof req.query === 'object') {
      this.extractStrings(req.query, payloadStrings);
    }

    if (req.body && typeof req.body === 'object') {
      this.extractStrings(req.body, payloadStrings);
    }

    // Safe URL decoding — never crash with URIError on malformed percent-encoding (e.g. "100%")
    payloadStrings.push(this.safeDecodeUri(req.originalUrl || req.url || ''));

    for (const val of payloadStrings) {
      for (const pattern of SQL_INJECTION_PATTERNS) {
        if (pattern.test(val)) {
          this.metrics.totalSqliBlocked += 1;
          this.logger.warn(`🛡️ Melayurveda WAF: SQLi signature matched from IP [${ip}] on ${req.method} ${cleanPath}`);
          return {
            allowed: false,
            category: 'SQLI',
            reason: 'Malicious SQL injection pattern detected and blocked by Melayurveda WAF.',
          };
        }
      }

      for (const pattern of XSS_PATTERNS) {
        if (pattern.test(val)) {
          this.metrics.totalXssBlocked += 1;
          this.logger.warn(`🛡️ Melayurveda WAF: XSS signature matched from IP [${ip}] on ${req.method} ${cleanPath}`);
          return {
            allowed: false,
            category: 'XSS',
            reason: 'Malicious script injection (XSS) detected and blocked by Melayurveda WAF.',
          };
        }
      }

      for (const pattern of DIRECTORY_TRAVERSAL_PATTERNS) {
        if (pattern.test(val)) {
          this.metrics.totalTraversalBlocked += 1;
          this.logger.warn(`🛡️ Melayurveda WAF: Directory traversal matched from IP [${ip}] on ${req.method} ${cleanPath}`);
          return {
            allowed: false,
            category: 'TRAVERSAL',
            reason: 'Directory traversal pattern detected and blocked by Melayurveda WAF.',
          };
        }
      }
    }

    return { allowed: true };
  }

  /**
   * Helper to recursively extract all string fields from an object for deep inspection
   */
  private extractStrings(obj: any, results: string[], depth = 0): void {
    if (!obj || depth > 8 || results.length > 2000) return;
    if (typeof obj === 'string') {
      results.push(obj);
      return;
    }
    if (Array.isArray(obj)) {
      for (const item of obj) {
        this.extractStrings(item, results, depth + 1);
      }
      return;
    }
    if (typeof obj === 'object') {
      for (const key of Object.keys(obj)) {
        results.push(key);
        this.extractStrings(obj[key], results, depth + 1);
      }
    }
  }

  /**
   * Manually unbans an IP address (clears temporary ban AND permanent blacklist, and broadcasts unban across cluster)
   */
  unbanIp(ip: string, actorId?: string): boolean {
    const cleanIp = String(ip || '').trim().replace(/^::ffff:/, '');
    const removedBan = this.bannedIps.delete(cleanIp);
    const removedBlacklist = this.ipBlacklist.delete(cleanIp);
    const existed = removedBan || removedBlacklist;
    this.failedLogins.delete(cleanIp);
    this.unbannedAt.set(cleanIp, Date.now());
    if (this.auditService) {
      this.auditService
        .logAction({
          userId: actorId,
          action: 'WAF_IP_UNBANNED',
          entityType: 'SECURITY_FIREWALL',
          entityId: cleanIp,
          newState: { ip: cleanIp, unbannedAt: new Date().toISOString() },
          ipAddress: cleanIp,
        })
        .catch(() => {});
    }
    return existed;
  }

  /**
   * Adds an IP to the permanent blacklist (blocks globally across all routes)
   */
  blacklistIp(ip: string, reason = 'Manually blacklisted', actorId?: string): void {
    const cleanIp = String(ip || '').trim().replace(/^::ffff:/, '');
    const expiresAt = new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000);
    this.ipWhitelist.delete(cleanIp);
    this.ipBlacklist.add(cleanIp);
    this.bannedIps.set(cleanIp, {
      ip: cleanIp,
      bannedAt: new Date(),
      expiresAt,
      reason,
      banScope: 'MANUAL_BLACKLIST',
    });
    if (this.auditService) {
      this.auditService
        .logAction({
          userId: actorId,
          action: 'WAF_IP_BANNED',
          entityType: 'SECURITY_FIREWALL',
          entityId: cleanIp,
          newState: { ip: cleanIp, reason, banScope: 'MANUAL_BLACKLIST', expiresAt },
          ipAddress: cleanIp,
        })
        .catch(() => {});
    }
  }

  /**
   * Adds a trusted Office IP to the persistent whitelist (survives restarts & syncs across cluster)
   */
  whitelistIp(ip: string, actorId?: string): void {
    const cleanIp = String(ip || '').trim().replace(/^::ffff:/, '');
    if (!cleanIp) return;
    this.ipWhitelist.add(cleanIp);
    this.bannedIps.delete(cleanIp);
    this.ipBlacklist.delete(cleanIp);
    this.failedLogins.delete(cleanIp);
    this.unbannedAt.set(cleanIp, Date.now());
    if (this.auditService) {
      this.auditService
        .logAction({
          userId: actorId,
          action: 'WAF_IP_WHITELISTED',
          entityType: 'SECURITY_FIREWALL',
          entityId: cleanIp,
          newState: { ip: cleanIp, whitelistedAt: new Date().toISOString() },
          ipAddress: cleanIp,
        })
        .catch(() => {});
    }
  }

  /**
   * Removes a custom Office IP from the whitelist (immutable loopback IPs cannot be removed)
   */
  unwhitelistIp(ip: string, actorId?: string): { removed: boolean; reason?: string } {
    const cleanIp = String(ip || '').trim().replace(/^::ffff:/, '');
    if (!cleanIp) return { removed: false, reason: 'IP address is required' };
    if (IMMUTABLE_LOOPBACK_IPS.has(cleanIp)) {
      return { removed: false, reason: 'System loopback IP cannot be removed from whitelist' };
    }
    if (this.envWhitelistedIps.has(cleanIp)) {
      return { removed: false, reason: 'IP is pinned via WAF_WHITELIST_IPS environment variable' };
    }
    const existed = this.ipWhitelist.delete(cleanIp);
    if (this.auditService) {
      this.auditService
        .logAction({
          userId: actorId,
          action: 'WAF_IP_UNWHITELISTED',
          entityType: 'SECURITY_FIREWALL',
          entityId: cleanIp,
          newState: { ip: cleanIp, removedAt: new Date().toISOString() },
          ipAddress: cleanIp,
        })
        .catch(() => {});
    }
    return { removed: existed };
  }

  /**
   * Returns live WAF metrics
   */
  getMetrics(): WafMetrics {
    const activeBanned: BannedIpRecord[] = [];
    const now = Date.now();
    for (const [ip, record] of this.bannedIps.entries()) {
      if (record.expiresAt.getTime() > now) {
        activeBanned.push(record);
      }
    }

    return {
      ...this.metrics,
      activeBannedIpsCount: activeBanned.length,
      activeBannedIps: activeBanned,
      whitelistedIps: Array.from(this.ipWhitelist),
      blacklistedIps: Array.from(this.ipBlacklist),
    };
  }
}
