import {
  Injectable,
  UnauthorizedException,
  Logger,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import * as crypto from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import {
  DisableMfaDto,
  EnableMfaDto,
  RegenerateBackupCodesDto,
  VerifyMfaLoginDto,
} from './dto/mfa.dto';
import { TestGeofenceDto, UpdateGeofenceConfigDto } from './dto/geofence-config.dto';
import { LoginResponseDto, UserSummaryDto } from './dto/auth-response.dto';
import { hashPassword, verifyPassword, generateSecureToken, hashToken } from '../../common/utils/password.util';
import { decryptSecret, encryptSecret } from '../../common/utils/crypto.util';
import {
  buildOtpAuthUri,
  findMatchingBackupCodeIndex,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  verifyTotpCode,
} from '../../common/utils/totp.util';
import {
  calculateHaversineDistanceMeters,
  evaluateGeofenceAccess,
  isValidCoordinate,
} from '../../common/utils/geofence.util';
import { RoleType } from '@prisma/client';
import { WafService } from '../waf/waf.service';

const HTTP_STATUS_LOCKED = 423;
const GEOFENCE_MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000; // 12h max non-sliding shift lifetime when geofence is enabled
const GEOFENCE_FAIL_WINDOW_MS = 15 * 60 * 1000;
const GEOFENCE_MAX_FAILS_PER_WINDOW = 12;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MFA_SETUP_TTL_MS = 10 * 60 * 1000;
const MFA_MAX_ATTEMPTS_PER_CHALLENGE = 5;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private dummyPasswordHashPromise: Promise<string> | null = null;
  private readonly geofenceFailures = new Map<string, { count: number; windowStart: number }>();
  private readonly mfaChallengeState = new Map<
    string,
    { attempts: number; consumed: boolean; expiresAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly wafService: WafService,
  ) {}

  private getMfaSigningKey(purpose: 'mfa_challenge' | 'mfa_setup'): Buffer {
    const rawSecret =
      this.configService.get<string>('JWT_ACCESS_SECRET') ||
      process.env.JWT_ACCESS_SECRET ||
      'melayurveda-dev-mfa-signing-secret-fallback';
    const derived = crypto.hkdfSync(
      'sha256',
      Buffer.from(rawSecret, 'utf8'),
      Buffer.from('melayurveda-mfa-token-salt-v1', 'utf8'),
      Buffer.from(`melayurveda:${purpose}`, 'utf8'),
      32,
    );
    return Buffer.from(derived);
  }

  private signMfaEnvelope(
    purpose: 'mfa_challenge' | 'mfa_setup',
    payload: Record<string, any>,
  ): string {
    const body = Buffer.from(JSON.stringify({ ...payload, purpose }), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.getMfaSigningKey(purpose))
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  private verifyMfaEnvelope<T extends Record<string, any>>(
    purpose: 'mfa_challenge' | 'mfa_setup',
    token: string,
  ): T {
    const parts = String(token || '').split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new UnauthorizedException('Invalid or expired verification session. Please start again.');
    }
    const [body, providedSig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.getMfaSigningKey(purpose))
      .update(body)
      .digest('base64url');

    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new UnauthorizedException('Invalid or tampered verification session. Please start again.');
    }

    let parsed: any;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      throw new UnauthorizedException('Malformed verification session.');
    }

    if (
      !parsed ||
      parsed.purpose !== purpose ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      throw new UnauthorizedException('Verification session has expired. Please sign in again.');
    }

    return parsed as T;
  }

  private pruneMfaChallengeState(): void {
    const now = Date.now();
    if (this.mfaChallengeState.size > 5000) {
      for (const [k, v] of this.mfaChallengeState.entries()) {
        if (v.expiresAt < now) this.mfaChallengeState.delete(k);
      }
    }
  }

  private maskEmail(email: string): string {
    const [local = '', domain = ''] = String(email || '').split('@');
    if (!domain) return '***';
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***@${domain}`;
  }

  private async runDummyPasswordVerify(plainText: string): Promise<void> {
    if (!this.dummyPasswordHashPromise) {
      this.dummyPasswordHashPromise = hashPassword(generateSecureToken(24));
    }
    const dummyHash = await this.dummyPasswordHashPromise;
    await verifyPassword(dummyHash, plainText || 'invalid_password_placeholder');
  }

  private recordGeofenceFailure(userId: string): boolean {
    const now = Date.now();
    if (this.geofenceFailures.size > 5000) {
      for (const [k, v] of this.geofenceFailures.entries()) {
        if (now - v.windowStart > GEOFENCE_FAIL_WINDOW_MS) {
          this.geofenceFailures.delete(k);
        }
      }
    }
    const entry = this.geofenceFailures.get(userId);
    if (!entry || now - entry.windowStart > GEOFENCE_FAIL_WINDOW_MS) {
      this.geofenceFailures.set(userId, { count: 1, windowStart: now });
      return false;
    }
    entry.count += 1;
    return entry.count > GEOFENCE_MAX_FAILS_PER_WINDOW;
  }

  /**
   * Progressive backoff calculation:
   * Cycle 0 -> 5 minutes (300s)
   * Cycle 1 -> 15 minutes (900s)
   * Cycle 2 -> 30 minutes (1800s)
   * Cycle 3 -> 60 minutes (3600s)
   * Cycle 4+ -> 24 hours (86400s)
   */
  getLockoutDurationMinutes(cycle: number): number {
    switch (cycle) {
      case 0:
        return 5;
      case 1:
        return 15;
      case 2:
        return 30;
      case 3:
        return 60;
      default:
        return 1440; // 24 hours
    }
  }

  private getRefreshDurationMs(): number {
    const raw = (this.configService.get<string>('JWT_REFRESH_EXPIRATION', '7d') || '7d').trim();
    const match = raw.match(/^(\d+)\s*([smhd])$/i);
    if (!match) return 7 * 24 * 60 * 60 * 1000;
    const n = Number(match[1]);
    const unit = match[2].toLowerCase();
    const mult = unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
    return Math.max(60_000, n * mult);
  }

  private getRefreshCookieOptions(maxAge?: number) {
    const isProduction = this.configService.get<string>('NODE_ENV') === 'production';
    const rawSecure = this.configService.get<string>('COOKIE_SECURE');
    const secure = rawSecure !== undefined ? rawSecure === 'true' : isProduction;
    const rawSameSite = (
      this.configService.get<string>('COOKIE_SAME_SITE') || (isProduction ? 'strict' : 'lax')
    ).toLowerCase();
    const sameSite: 'strict' | 'lax' | 'none' =
      rawSameSite === 'none' || rawSameSite === 'lax' || rawSameSite === 'strict'
        ? rawSameSite
        : isProduction
        ? 'strict'
        : 'lax';
    const apiPrefix = (this.configService.get<string>('API_PREFIX', '/api/v1') || '/api/v1').replace(/\/$/, '');
    return {
      httpOnly: true,
      secure,
      sameSite,
      path: `${apiPrefix}/auth`,
      ...(maxAge !== undefined ? { maxAge } : {}),
    };
  }

  /**
   * Primary authentication handler with Argon2id check, session tracking,
   * short-lived access token, and rotating refresh token.
   */
  async login(
    dto: LoginDto,
    ipAddress: string,
    userAgent: string,
    res: Response,
  ): Promise<LoginResponseDto> {
    const safeIp = String(ipAddress || '127.0.0.1').split(',')[0].trim().replace(/^::ffff:/, '').slice(0, 45) || '127.0.0.1';
    const safeUa = String(userAgent || 'Unknown Client').slice(0, 500);

    // WAF IP-Level Brute-Force Check:
    // - Permanent manual blacklists block immediately.
    // - Temporary AUTH_BRUTE_FORCE bans (30 failed logins in 2 min) are strictly login-only
    //   and ALWAYS bypassed for SUPER_ADMIN so staff typos on shared office Wi-Fi never lock out Admin!
    const ipBan = this.wafService.isIpBanned(safeIp);
    if (ipBan.isBanned && ipBan.banScope === 'MANUAL_BLACKLIST') {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'WafIpBanned',
          message: `Melayurveda WAF: Your IP [${safeIp}] is blocked: ${ipBan.reason}.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const normalizedEmail = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    const throwTemporaryIpBan = () => {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'WafIpBanned',
          message: `Melayurveda WAF: Your IP [${safeIp}] is temporarily banned: ${ipBan.reason}. Retry in ${ipBan.remainingSeconds || 0} seconds.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    };

    // SECURITY: Eliminate SUPER_ADMIN email oracle on temporary IP bans.
    // Only allow SUPER_ADMIN recovery through a temporary AUTH_BRUTE_FORCE ban AFTER verifying the real password!
    let passwordAlreadyVerified = false;
    if (ipBan.isBanned) {
      if (user && user.isActive && user.role === RoleType.SUPER_ADMIN) {
        const superAdminValid = await verifyPassword(user.passwordHash, dto.password);
        if (!superAdminValid) {
          throwTemporaryIpBan();
        }
        passwordAlreadyVerified = true;
        this.logger.warn(
          `SUPER_ADMIN ${user.employeeCode} authenticated through temporary AUTH_BRUTE_FORCE IP ban on [${safeIp}] for recovery login.`,
        );
      } else {
        await this.runDummyPasswordVerify(dto.password);
        throwTemporaryIpBan();
      }
    }

    if (!user || !user.isActive) {
      // Constant-cost dummy Argon2id check eliminates timing side-channels & account enumeration
      await this.runDummyPasswordVerify(dto.password);
      this.logger.warn(
        !user
          ? `Failed login attempt for nonexistent user: ${normalizedEmail} from ${safeIp}`
          : `Login rejected: inactive employee account ${user.employeeCode} from ${safeIp}`,
      );
      const wafBan = this.wafService.recordFailedAuth(safeIp, 'INVALID_CREDENTIALS');
      if (wafBan.isBanned) {
        throw new HttpException(
          'Melayurveda WAF: Too many failed login attempts from this network. Login from this IP is temporarily paused for 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    const now = new Date();

    // Check if account is currently locked out
    if (user.lockoutUntil && user.lockoutUntil > now) {
      const remainingMs = user.lockoutUntil.getTime() - now.getTime();
      const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
      const remainingMinutes = Math.ceil(remainingSeconds / 60);

      this.logger.warn(
        `Login blocked by lockout for ${user.employeeCode}: ${remainingSeconds}s remaining (Cycle ${user.lockoutCycle}) from ${safeIp}`,
      );

      throw new HttpException(
        {
          statusCode: HTTP_STATUS_LOCKED, // 423 Locked
          error: 'AccountLocked',
          message: `Account is temporarily locked due to repeated failed login attempts. Please wait ${remainingMinutes} minute(s) before trying again.`,
          lockoutUntil: user.lockoutUntil.toISOString(),
          remainingSeconds,
          lockoutCycle: user.lockoutCycle,
        },
        HTTP_STATUS_LOCKED,
      );
    }

    const isPasswordValid = passwordAlreadyVerified
      ? true
      : await verifyPassword(user.passwordHash, dto.password);
    if (!isPasswordValid) {
      // Decay old lockout cycles after 24h without failures to prevent permanent 24h lockout DoS
      const lastFailMs = user.lastFailedLoginAt ? new Date(user.lastFailedLoginAt).getTime() : 0;
      const effectiveCycle =
        lastFailMs > 0 && Date.now() - lastFailMs > 24 * 60 * 60 * 1000 ? 0 : user.lockoutCycle || 0;

      // Atomically increment failed attempts BEFORE WAF short-circuit so DB lockout is never skipped
      const updatedUser = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: { increment: 1 },
          lastFailedLoginAt: new Date(),
          ...(effectiveCycle !== (user.lockoutCycle || 0) ? { lockoutCycle: effectiveCycle } : {}),
        },
        select: { failedLoginAttempts: true, lockoutCycle: true },
      });

      const newFailedAttempts = updatedUser?.failedLoginAttempts ?? (user.failedLoginAttempts || 0) + 1;

      const wafBan = this.wafService.recordFailedAuth(safeIp, 'INVALID_PASSWORD');

      // Lockout threshold: 5 consecutive failed attempts
      if (newFailedAttempts >= 5) {
        const lockoutMinutes = this.getLockoutDurationMinutes(effectiveCycle);
        const lockoutUntil = new Date(Date.now() + lockoutMinutes * 60 * 1000);
        const newLockoutCycle = effectiveCycle + 1;

        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts: 0,
            lockoutUntil,
            lockoutCycle: newLockoutCycle,
            lastFailedLoginAt: new Date(),
          },
        });

        try {
          if (this.prisma.auditLog?.create) {
            await this.prisma.auditLog.create({
              data: {
                userId: user.id,
                action: 'ACCOUNT_LOCKED_TEMPORARY',
                entityType: 'User',
                entityId: user.id,
                ipAddress: safeIp,
                newState: {
                  lockoutMinutes,
                  lockoutCycle: newLockoutCycle,
                  lockoutUntil: lockoutUntil.toISOString(),
                  reason: '5 consecutive failed password attempts',
                },
              },
            });
          }
        } catch (auditErr: any) {
          this.logger.warn(`Could not write audit log for lockout: ${auditErr.message}`);
        }

        this.logger.warn(
          `User ${user.employeeCode} locked out for ${lockoutMinutes}m (Cycle ${newLockoutCycle}) after 5 failed attempts from ${safeIp}`,
        );

        throw new HttpException(
          {
            statusCode: HTTP_STATUS_LOCKED,
            error: 'AccountLocked',
            message: `Account temporarily locked due to 5 consecutive failed login attempts. Please try again in ${lockoutMinutes} minute(s).`,
            lockoutUntil: lockoutUntil.toISOString(),
            remainingSeconds: lockoutMinutes * 60,
            lockoutCycle: newLockoutCycle,
          },
          HTTP_STATUS_LOCKED,
        );
      }

      if (wafBan.isBanned && user.role !== RoleType.SUPER_ADMIN) {
        throw new HttpException(
          'Melayurveda WAF: Too many failed login attempts from this network. Login from this IP is temporarily paused for 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      this.logger.warn(
        `Failed password attempt ${newFailedAttempts}/5 for user ${user.employeeCode} from ${safeIp}`,
      );

      // SECURITY: Uniform 401 message prevents unauthenticated account enumeration
      throw new UnauthorizedException('Invalid email or password');
    }

    // Real-time Location-Based Login (Geofence) Check — strictly AFTER password succeeds so
    // geofence blocks NEVER increment failedLoginAttempts or trigger WAF IP bans.
    let geofenceAuditPayload: {
      action: 'LOGIN_GEOFENCE_ALLOWED' | 'LOGIN_GEOFENCE_BYPASSED';
      data: Record<string, any>;
    } | null = null;

    const geofenceConfig = this.prisma.loginGeofenceConfig?.findFirst
      ? await this.prisma.loginGeofenceConfig.findFirst({ orderBy: { updatedAt: 'desc' } })
      : null;

    if (geofenceConfig?.isEnabled) {
      const officeName = geofenceConfig.officeName || 'Melayurveda Head Office';
      const radiusMeters = geofenceConfig.radiusMeters || 100;
      const maxAccuracyMeters = geofenceConfig.maxAccuracyMeters || 0;
      const isBypassed = user.role === RoleType.SUPER_ADMIN || Boolean((user as any).geofenceExempt);

      if (isBypassed) {
        const optionalDistance =
          isValidCoordinate(geofenceConfig.latitude, geofenceConfig.longitude) &&
          isValidCoordinate(dto.latitude, dto.longitude)
            ? calculateHaversineDistanceMeters(
                geofenceConfig.latitude as number,
                geofenceConfig.longitude as number,
                dto.latitude as number,
                dto.longitude as number,
              )
            : null;

        geofenceAuditPayload = {
          action: 'LOGIN_GEOFENCE_BYPASSED',
          data: {
            employeeCode: user.employeeCode,
            role: user.role,
            reason: user.role === RoleType.SUPER_ADMIN ? 'SUPER_ADMIN_BYPASS' : 'EMPLOYEE_REMOTE_EXEMPT',
            officeName,
            radiusMeters,
            distanceMeters: optionalDistance,
            latitude: dto.latitude ?? null,
            longitude: dto.longitude ?? null,
            accuracyMeters: dto.accuracyMeters ?? null,
          },
        };
      } else if (!isValidCoordinate(geofenceConfig.latitude, geofenceConfig.longitude)) {
        // FAIL CLOSED for non-exempt staff when geofence is enabled with invalid/missing office coordinates
        this.logger.error(
          `Geofence is enabled but office coordinates are invalid/missing; blocking non-exempt user ${user.employeeCode}.`,
        );
        throw new HttpException(
          {
            statusCode: HttpStatus.FORBIDDEN,
            error: 'GeofenceConfigurationInvalid',
            message:
              'Location-based login is active, but office coordinates are not configured. Contact Super Admin.',
            officeName,
          },
          HttpStatus.FORBIDDEN,
        );
      } else {
        // Optional Trusted Office IP Enforcement (Option A): prevents remote browser GPS spoofing from outside office Wi-Fi
        const requireOfficeIp = Boolean((geofenceConfig as any).requireOfficeIp);
        if (
          requireOfficeIp &&
          typeof this.wafService.isIpWhitelisted === 'function' &&
          !this.wafService.isIpWhitelisted(safeIp)
        ) {
          try {
            if (this.prisma.auditLog?.create) {
              await this.prisma.auditLog.create({
                data: {
                  userId: user.id,
                  action: 'LOGIN_GEOFENCE_BLOCKED',
                  entityType: 'LoginGeofence',
                  entityId: geofenceConfig.id,
                  ipAddress: safeIp,
                  newState: {
                    employeeCode: user.employeeCode,
                    role: user.role,
                    verdict: 'UNTRUSTED_OFFICE_IP',
                    officeName,
                    requireOfficeIp: true,
                    sourceIp: safeIp,
                  },
                },
              });
            }
          } catch (auditErr: any) {
            this.logger.warn(`Could not write geofence IP block audit log: ${auditErr.message}`);
          }
          throw new HttpException(
            {
              statusCode: HttpStatus.FORBIDDEN,
              error: 'GeofenceUntrustedNetwork',
              message:
                'Login blocked: You must be connected to an authorized office network IP in addition to location verification.',
              officeName,
            },
            HttpStatus.FORBIDDEN,
          );
        }

        const evaluation = evaluateGeofenceAccess({
          officeLatitude: geofenceConfig.latitude as number,
          officeLongitude: geofenceConfig.longitude as number,
          radiusMeters,
          maxAccuracyMeters,
          userLatitude: dto.latitude,
          userLongitude: dto.longitude,
          userAccuracyMeters: dto.accuracyMeters,
        });

        if (!evaluation.allowed) {
          const exceededGeoLimit = this.recordGeofenceFailure(user.id);
          try {
            if (this.prisma.auditLog?.create) {
              await this.prisma.auditLog.create({
                data: {
                  userId: user.id,
                  action: 'LOGIN_GEOFENCE_BLOCKED',
                  entityType: 'LoginGeofence',
                  entityId: geofenceConfig.id,
                  ipAddress: safeIp,
                  newState: {
                    employeeCode: user.employeeCode,
                    role: user.role,
                    verdict: evaluation.verdict,
                    officeName,
                    radiusMeters: evaluation.radiusMeters,
                    distanceMeters: evaluation.distanceMeters,
                    accuracyMeters: evaluation.accuracyMeters,
                    maxAccuracyMeters: evaluation.maxAccuracyMeters,
                    latitude: dto.latitude ?? null,
                    longitude: dto.longitude ?? null,
                    locationError: dto.locationError || null,
                  },
                },
              });
            }
          } catch (auditErr: any) {
            this.logger.warn(`Could not write geofence block audit log: ${auditErr.message}`);
          }

          if (exceededGeoLimit) {
            throw new HttpException(
              {
                statusCode: HttpStatus.TOO_MANY_REQUESTS,
                error: 'GeofenceRateLimited',
                message:
                  'Too many failed location verification attempts. Please wait 15 minutes before trying again.',
              },
              HttpStatus.TOO_MANY_REQUESTS,
            );
          }

          if (evaluation.verdict === 'MISSING_LOCATION' || evaluation.verdict === 'INVALID_COORDINATES') {
            const locHint =
              dto.locationError === 'PERMISSION_DENIED'
                ? 'Location permission was denied in your browser. Please allow Location access in your browser address bar and try again.'
                : dto.locationError === 'TIMEOUT'
                ? 'Timed out while acquiring your GPS location. Please enable GPS/Location services and try again.'
                : 'Real-time GPS location access is required to log in. Please allow Location permission in your browser and try again.';

            this.logger.warn(
              `Geofence login blocked (${evaluation.verdict}) for ${user.employeeCode} from ${safeIp}`,
            );

            throw new HttpException(
              {
                statusCode: HttpStatus.FORBIDDEN,
                error: 'GeofenceLocationRequired',
                message: locHint,
                officeName,
                radiusMeters: evaluation.radiusMeters,
                locationError: dto.locationError || evaluation.verdict,
              },
              HttpStatus.FORBIDDEN,
            );
          }

          if (evaluation.verdict === 'LOW_ACCURACY') {
            this.logger.warn(
              `Geofence login blocked (LOW_ACCURACY: ±${evaluation.accuracyMeters ?? 'missing'}m > ${evaluation.maxAccuracyMeters}m) for ${user.employeeCode}`,
            );
            throw new HttpException(
              {
                statusCode: HttpStatus.FORBIDDEN,
                error: 'GeofenceLowAccuracy',
                message:
                  evaluation.accuracyMeters === null
                    ? `Precise device GPS accuracy telemetry is required (maximum allowed: ±${evaluation.maxAccuracyMeters}m). Please enable precise GPS/Location and retry.`
                    : `Your device GPS accuracy (±${Math.round(evaluation.accuracyMeters)}m) is too coarse (maximum allowed: ±${evaluation.maxAccuracyMeters}m). Please enable precise GPS/Location and retry.`,
                officeName,
                radiusMeters: evaluation.radiusMeters,
                accuracyMeters: evaluation.accuracyMeters,
                maxAccuracyMeters: evaluation.maxAccuracyMeters,
              },
              HttpStatus.FORBIDDEN,
            );
          }

          // SECURITY: Keep exact distanceMeters strictly in server logs/audit logs — NEVER return it in 403 body
          // so attackers cannot trilaterate secret office coordinates using 3 probe requests!
          this.logger.warn(
            `Geofence login blocked (OUTSIDE_RADIUS: ${evaluation.distanceMeters}m > ${evaluation.radiusMeters}m) for ${user.employeeCode} from ${safeIp}`,
          );

          throw new HttpException(
            {
              statusCode: HttpStatus.FORBIDDEN,
              error: 'GeofenceOutsideRadius',
              message: `Login blocked: You are outside the authorized ${officeName} zone (allowed radius: ${evaluation.radiusMeters}m).`,
              officeName,
              radiusMeters: evaluation.radiusMeters,
            },
            HttpStatus.FORBIDDEN,
          );
        }

        this.geofenceFailures.delete(user.id);
        geofenceAuditPayload = {
          action: 'LOGIN_GEOFENCE_ALLOWED',
          data: {
            employeeCode: user.employeeCode,
            role: user.role,
            officeName,
            radiusMeters: evaluation.radiusMeters,
            distanceMeters: evaluation.distanceMeters,
            accuracyMeters: evaluation.accuracyMeters,
            latitude: dto.latitude ?? null,
            longitude: dto.longitude ?? null,
          },
        };
      }
    }

    // Phase 4: Two-Factor Authentication (RFC 6238 TOTP) Challenge Step
    // When enabled on this account, withhold access & refresh tokens until Authenticator/Backup verification completes.
    if (Boolean((user as any).totpEnabled) && Boolean((user as any).totpSecretEncrypted)) {
      this.pruneMfaChallengeState();
      const jti = generateSecureToken(16);
      const expiresAt = Date.now() + MFA_CHALLENGE_TTL_MS;
      this.mfaChallengeState.set(jti, { attempts: 0, consumed: false, expiresAt });

      const mfaToken = this.signMfaEnvelope('mfa_challenge', {
        sub: user.id,
        tv: (user as any).tokenVersion ?? 0,
        jti,
        exp: expiresAt,
        geoAudit: geofenceAuditPayload,
        geoConfigId: geofenceConfig?.id || null,
      });

      this.logger.log(
        `Primary credentials verified for ${user.employeeCode}; awaiting TOTP 2FA verification from ${safeIp}`,
      );

      return {
        mfaRequired: true,
        mfaToken,
        expiresInSeconds: Math.floor(MFA_CHALLENGE_TTL_MS / 1000),
        maskedEmail: this.maskEmail(user.email),
      };
    }

    return this.issueAuthenticatedSession(
      user,
      safeIp,
      safeUa,
      res,
      geofenceAuditPayload,
      geofenceConfig?.id || null,
    );
  }

  private async issueAuthenticatedSession(
    user: any,
    safeIp: string,
    safeUa: string,
    res: Response,
    geofenceAuditPayload: {
      action: 'LOGIN_GEOFENCE_ALLOWED' | 'LOGIN_GEOFENCE_BYPASSED';
      data: Record<string, any>;
    } | null,
    geofenceConfigId: string | null,
  ): Promise<LoginResponseDto> {
    // Generate short-lived JWT Access Token (15m) with tokenVersion for instant revocation
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      employeeCode: user.employeeCode,
      tv: (user as any).tokenVersion ?? 0,
    };
    const accessToken = this.jwtService.sign(payload);

    // Generate secure random refresh token string and hash it
    const rawRefreshToken = generateSecureToken(48);
    const hashedRefresh = hashToken(rawRefreshToken);
    const refreshDurationMs = this.getRefreshDurationMs();
    const refreshExpiresAt = new Date(Date.now() + refreshDurationMs);
    const loginTimestamp = new Date();

    // Transactionally record refresh token, session, and reset lockout state
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: hashedRefresh,
          expiresAt: refreshExpiresAt,
        },
      });

      await tx.userSession.create({
        data: {
          userId: user.id,
          ipAddress: safeIp,
          userAgent: safeUa,
          isActive: true,
          lastActiveAt: loginTimestamp,
        },
      });

      await tx.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: loginTimestamp,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          lockoutCycle: 0,
        },
      });
    });

    // WAF: Reset failed login count on successful authentication
    this.wafService.recordSuccessfulAuth(safeIp);

    // Record geofence verification audit log if active
    if (geofenceAuditPayload && this.prisma.auditLog?.create && geofenceConfigId) {
      try {
        await this.prisma.auditLog.create({
          data: {
            userId: user.id,
            action: geofenceAuditPayload.action,
            entityType: 'LoginGeofence',
            entityId: geofenceConfigId,
            ipAddress: safeIp,
            newState: geofenceAuditPayload.data,
          },
        });
      } catch (auditErr: any) {
        this.logger.warn(`Could not write geofence success audit log: ${auditErr.message}`);
      }
    }

    // Set secure HttpOnly cookie for refresh token
    res.cookie('refreshToken', rawRefreshToken, this.getRefreshCookieOptions(refreshDurationMs));

    this.logger.log(`User ${user.employeeCode} (${user.role}) logged in successfully from ${safeIp}`);

    const userSummary: UserSummaryDto = {
      id: user.id,
      employeeCode: user.employeeCode,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phoneNumber: user.phoneNumber,
      role: user.role,
      extraPermissions: user.extraPermissions || [],
      isActive: user.isActive,
      isAcceptingLeads: user.isAcceptingLeads,
      lastLoginAt: loginTimestamp,
      totpEnabled: Boolean((user as any).totpEnabled),
    };

    return {
      accessToken,
      user: userSummary,
    };
  }

  /**
   * Step 2 of 2FA login: Verify Authenticator 6-digit TOTP code or one-time backup recovery code.
   */
  async completeMfaLogin(
    dto: VerifyMfaLoginDto,
    ipAddress: string,
    userAgent: string,
    res: Response,
  ): Promise<LoginResponseDto> {
    const safeIp =
      String(ipAddress || '127.0.0.1')
        .split(',')[0]
        .trim()
        .replace(/^::ffff:/, '')
        .slice(0, 45) || '127.0.0.1';
    const safeUa = String(userAgent || 'Unknown Client').slice(0, 500);

    const ipBan = this.wafService.isIpBanned(safeIp);
    if (ipBan.isBanned && ipBan.banScope === 'MANUAL_BLACKLIST') {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'WafIpBanned',
          message: `Melayurveda WAF: Your IP [${safeIp}] is blocked: ${ipBan.reason}.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const challenge = this.verifyMfaEnvelope<{
      sub: string;
      tv: number;
      jti: string;
      exp: number;
      geoAudit?: {
        action: 'LOGIN_GEOFENCE_ALLOWED' | 'LOGIN_GEOFENCE_BYPASSED';
        data: Record<string, any>;
      } | null;
      geoConfigId?: string | null;
    }>('mfa_challenge', dto.mfaToken);

    this.pruneMfaChallengeState();
    const state = this.mfaChallengeState.get(challenge.jti) || {
      attempts: 0,
      consumed: false,
      expiresAt: challenge.exp,
    };

    if (state.consumed || state.attempts >= MFA_MAX_ATTEMPTS_PER_CHALLENGE) {
      throw new UnauthorizedException(
        'This 2FA challenge has expired or reached maximum attempts. Please sign in again.',
      );
    }

    const user = await this.prisma.user.findUnique({ where: { id: challenge.sub } });
    if (
      !user ||
      !user.isActive ||
      !Boolean((user as any).totpEnabled) ||
      !(user as any).totpSecretEncrypted ||
      ((user as any).tokenVersion ?? 0) !== challenge.tv
    ) {
      throw new UnauthorizedException('Authentication session is no longer valid. Please sign in again.');
    }

    const now = new Date();
    if (user.lockoutUntil && user.lockoutUntil > now) {
      throw new HttpException(
        {
          statusCode: HTTP_STATUS_LOCKED,
          error: 'AccountLocked',
          message: 'Account is temporarily locked. Please wait before trying again.',
          lockoutUntil: user.lockoutUntil.toISOString(),
        },
        HTTP_STATUS_LOCKED,
      );
    }

    const rawSecret = decryptSecret((user as any).totpSecretEncrypted, 'totp-mfa');
    const totpCheck = verifyTotpCode(rawSecret, dto.code, {
      lastUsedStep: (user as any).totpLastUsedStep ?? null,
    });

    let usedMethod: 'TOTP' | 'BACKUP_CODE' | null = null;
    let remainingBackupHashes: string[] | null = null;

    if (totpCheck.valid && totpCheck.matchedStep !== null) {
      usedMethod = 'TOTP';
    } else {
      const existingHashes: string[] = Array.isArray((user as any).totpBackupCodesHash)
        ? (user as any).totpBackupCodesHash
        : [];
      const matchedIdx = findMatchingBackupCodeIndex(user.id, dto.code, existingHashes);
      if (matchedIdx !== -1) {
        usedMethod = 'BACKUP_CODE';
        remainingBackupHashes = existingHashes.filter((_, idx) => idx !== matchedIdx);
      }
    }

    if (!usedMethod) {
      state.attempts += 1;
      if (state.attempts >= MFA_MAX_ATTEMPTS_PER_CHALLENGE) {
        state.consumed = true;
      }
      this.mfaChallengeState.set(challenge.jti, state);
      this.wafService.recordFailedAuth(safeIp, 'MFA_INVALID_CODE');
      const remaining = Math.max(0, MFA_MAX_ATTEMPTS_PER_CHALLENGE - state.attempts);
      throw new UnauthorizedException(
        remaining > 0
          ? `Invalid 6-digit authenticator or backup code (${remaining} attempt${remaining === 1 ? '' : 's'} remaining for this challenge).`
          : 'Too many invalid 2FA attempts. Please sign in again.',
      );
    }

    // Consume challenge token strictly once (single-use)
    state.consumed = true;
    this.mfaChallengeState.set(challenge.jti, state);

    // Persist replay-protection step or consume one-time backup code before issuing session
    if (usedMethod === 'TOTP' && totpCheck.matchedStep !== null) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { totpLastUsedStep: totpCheck.matchedStep } as any,
      });
    } else if (usedMethod === 'BACKUP_CODE' && remainingBackupHashes !== null) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { totpBackupCodesHash: remainingBackupHashes } as any,
      });
    }

    try {
      if (this.prisma.auditLog?.create) {
        await this.prisma.auditLog.create({
          data: {
            userId: user.id,
            action: usedMethod === 'BACKUP_CODE' ? 'MFA_BACKUP_CODE_USED' : 'MFA_LOGIN_VERIFIED',
            entityType: 'User',
            entityId: user.id,
            ipAddress: safeIp,
            newState: {
              employeeCode: user.employeeCode,
              method: usedMethod,
              backupCodesRemaining:
                remainingBackupHashes !== null
                  ? remainingBackupHashes.length
                  : Array.isArray((user as any).totpBackupCodesHash)
                  ? (user as any).totpBackupCodesHash.length
                  : 0,
            },
          },
        });
      }
    } catch (auditErr: any) {
      this.logger.warn(`Could not write MFA login audit log: ${auditErr.message}`);
    }

    return this.issueAuthenticatedSession(
      user,
      safeIp,
      safeUa,
      res,
      challenge.geoAudit || null,
      challenge.geoConfigId || null,
    );
  }

  /**
   * Returns current 2FA enrollment state for the authenticated user.
   */
  async getMfaStatus(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');

    const backupHashes = Array.isArray((user as any).totpBackupCodesHash)
      ? (user as any).totpBackupCodesHash
      : [];

    return {
      totpEnabled: Boolean((user as any).totpEnabled),
      totpEnabledAt: (user as any).totpEnabledAt || null,
      backupCodesRemaining: backupHashes.length,
      role: user.role,
      recommended: user.role === RoleType.SUPER_ADMIN || user.role === RoleType.MANAGEMENT,
      email: user.email,
      employeeCode: user.employeeCode,
    };
  }

  /**
   * Generates a pending TOTP secret & otpauth URI for Authenticator app enrollment.
   * Does not modify the database until the user confirms with password + live 6-digit code.
   */
  async beginMfaSetup(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) throw new UnauthorizedException('User not found');

    if (Boolean((user as any).totpEnabled)) {
      throw new BadRequestException(
        'Two-factor authentication is already active on this account. Disable it first to re-enroll a new authenticator.',
      );
    }

    const secret = generateTotpSecret(20);
    const encryptedSecret = encryptSecret(secret, 'totp-mfa');
    const otpauthUri = buildOtpAuthUri(user.email, secret, 'Melayurveda CRM');
    const expiresAt = Date.now() + MFA_SETUP_TTL_MS;

    const setupToken = this.signMfaEnvelope('mfa_setup', {
      sub: user.id,
      tv: (user as any).tokenVersion ?? 0,
      sec: encryptedSecret,
      exp: expiresAt,
    });

    return {
      setupToken,
      secret,
      otpauthUri,
      issuer: 'Melayurveda CRM',
      accountName: user.email,
      expiresInSeconds: Math.floor(MFA_SETUP_TTL_MS / 1000),
    };
  }

  /**
   * Verifies password + live 6-digit Authenticator code to activate 2FA and return 8 one-time recovery codes.
   */
  async enableMfa(userId: string, dto: EnableMfaDto, ipAddress: string) {
    const setup = this.verifyMfaEnvelope<{
      sub: string;
      tv: number;
      sec: string;
      exp: number;
    }>('mfa_setup', dto.setupToken);

    if (setup.sub !== userId) {
      throw new UnauthorizedException('MFA setup session does not belong to the current user.');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || ((user as any).tokenVersion ?? 0) !== setup.tv) {
      throw new UnauthorizedException('User session is no longer valid.');
    }

    const passwordOk = await verifyPassword(user.passwordHash, dto.password);
    if (!passwordOk) {
      throw new UnauthorizedException('Current password is incorrect.');
    }

    const rawSecret = decryptSecret(setup.sec, 'totp-mfa');
    const verification = verifyTotpCode(rawSecret, dto.code);
    if (!verification.valid || verification.matchedStep === null) {
      throw new BadRequestException(
        'Invalid 6-digit code from your Authenticator app. Check your device clock and try the latest code.',
      );
    }

    const backupCodes = generateBackupCodes(8);
    const backupHashes = backupCodes.map((code) => hashBackupCode(user.id, code));
    const enabledAt = new Date();

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        totpEnabled: true,
        totpSecretEncrypted: setup.sec,
        totpBackupCodesHash: backupHashes,
        totpEnabledAt: enabledAt,
        totpLastUsedStep: verification.matchedStep,
      } as any,
    });

    try {
      if (this.prisma.auditLog?.create) {
        await this.prisma.auditLog.create({
          data: {
            userId: user.id,
            action: 'MFA_ENABLED',
            entityType: 'User',
            entityId: user.id,
            ipAddress: ipAddress || '127.0.0.1',
            newState: {
              employeeCode: user.employeeCode,
              role: user.role,
              backupCodesGenerated: backupCodes.length,
            },
          },
        });
      }
    } catch (auditErr: any) {
      this.logger.warn(`Could not write MFA_ENABLED audit log: ${auditErr.message}`);
    }

    this.logger.log(`TOTP 2FA enabled for ${user.employeeCode} (${user.role})`);

    return {
      enabled: true,
      totpEnabledAt: enabledAt,
      backupCodes,
      message:
        'Two-factor authentication is now active. Save your 8 one-time recovery codes in a secure place — they will not be shown again.',
    };
  }

  /**
   * Disables 2FA after re-authenticating with current password AND valid TOTP or backup recovery code.
   */
  async disableMfa(userId: string, dto: DisableMfaDto, ipAddress: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) throw new UnauthorizedException('User not found');

    if (!Boolean((user as any).totpEnabled) || !(user as any).totpSecretEncrypted) {
      throw new BadRequestException('Two-factor authentication is not currently enabled.');
    }

    const passwordOk = await verifyPassword(user.passwordHash, dto.password);
    if (!passwordOk) {
      throw new UnauthorizedException('Current password is incorrect.');
    }

    const rawSecret = decryptSecret((user as any).totpSecretEncrypted, 'totp-mfa');
    const totpOk = verifyTotpCode(rawSecret, dto.code, {
      lastUsedStep: (user as any).totpLastUsedStep ?? null,
    }).valid;
    const backupIdx = totpOk
      ? -1
      : findMatchingBackupCodeIndex(user.id, dto.code, (user as any).totpBackupCodesHash);

    if (!totpOk && backupIdx === -1) {
      throw new UnauthorizedException('Invalid 6-digit authenticator or backup recovery code.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        totpEnabled: false,
        totpSecretEncrypted: null,
        totpBackupCodesHash: [],
        totpEnabledAt: null,
        totpLastUsedStep: null,
      } as any,
    });

    try {
      if (this.prisma.auditLog?.create) {
        await this.prisma.auditLog.create({
          data: {
            userId: user.id,
            action: 'MFA_DISABLED',
            entityType: 'User',
            entityId: user.id,
            ipAddress: ipAddress || '127.0.0.1',
            newState: {
              employeeCode: user.employeeCode,
              role: user.role,
              disabledWithBackupCode: backupIdx !== -1,
            },
          },
        });
      }
    } catch (auditErr: any) {
      this.logger.warn(`Could not write MFA_DISABLED audit log: ${auditErr.message}`);
    }

    this.logger.warn(`TOTP 2FA disabled for ${user.employeeCode} (${user.role})`);

    return {
      enabled: false,
      message: 'Two-factor authentication has been disabled for your account.',
    };
  }

  /**
   * Regenerates 8 fresh one-time backup codes after confirming password + live 6-digit Authenticator code.
   */
  async regenerateMfaBackupCodes(
    userId: string,
    dto: RegenerateBackupCodesDto,
    ipAddress: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) throw new UnauthorizedException('User not found');

    if (!Boolean((user as any).totpEnabled) || !(user as any).totpSecretEncrypted) {
      throw new BadRequestException('Enable two-factor authentication before generating recovery codes.');
    }

    const passwordOk = await verifyPassword(user.passwordHash, dto.password);
    if (!passwordOk) {
      throw new UnauthorizedException('Current password is incorrect.');
    }

    const rawSecret = decryptSecret((user as any).totpSecretEncrypted, 'totp-mfa');
    const verification = verifyTotpCode(rawSecret, dto.code, {
      lastUsedStep: (user as any).totpLastUsedStep ?? null,
    });
    if (!verification.valid || verification.matchedStep === null) {
      throw new UnauthorizedException('Invalid 6-digit code from your Authenticator app.');
    }

    const backupCodes = generateBackupCodes(8);
    const backupHashes = backupCodes.map((code) => hashBackupCode(user.id, code));

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        totpBackupCodesHash: backupHashes,
        totpLastUsedStep: verification.matchedStep,
      } as any,
    });

    try {
      if (this.prisma.auditLog?.create) {
        await this.prisma.auditLog.create({
          data: {
            userId: user.id,
            action: 'MFA_BACKUP_CODES_REGENERATED',
            entityType: 'User',
            entityId: user.id,
            ipAddress: ipAddress || '127.0.0.1',
            newState: {
              employeeCode: user.employeeCode,
              backupCodesGenerated: backupCodes.length,
            },
          },
        });
      }
    } catch (auditErr: any) {
      this.logger.warn(`Could not write MFA_BACKUP_CODES_REGENERATED audit log: ${auditErr.message}`);
    }

    return {
      backupCodes,
      remainingCount: backupCodes.length,
      message: 'Generated 8 new one-time recovery codes. Previous unused codes are now invalid.',
    };
  }

  /**
   * Refresh Token Rotation with Atomic CAS Guard & Automatic Theft Detection
   */
  async refreshTokens(
    rawToken: string,
    ipAddress: string,
    userAgent: string,
    res: Response,
  ): Promise<{ accessToken: string }> {
    if (!rawToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const safeIp = String(ipAddress || '127.0.0.1').split(',')[0].trim().replace(/^::ffff:/, '').slice(0, 45) || '127.0.0.1';
    const safeUa = String(userAgent || 'Unknown Client').slice(0, 500);
    const hashedToken = hashToken(rawToken);
    const clearOpts = this.getRefreshCookieOptions();

    const tokenRecord = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashedToken },
      include: { user: true },
    });

    if (!tokenRecord) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // THEFT DETECTION: If a previously revoked token is reused, revoke ALL tokens, sessions & active JWTs immediately!
    if (tokenRecord.isRevoked) {
      this.logger.error(
        `SECURITY ALERT: Reused revoked refresh token detected for user ${tokenRecord.user.employeeCode}. Revoking all sessions!`,
      );
      await this.prisma.refreshToken.updateMany({
        where: { userId: tokenRecord.userId },
        data: { isRevoked: true },
      });
      if (this.prisma.user?.update) {
        await this.prisma.user
          .update({
            where: { id: tokenRecord.userId },
            data: { tokenVersion: { increment: 1 } } as any,
          })
          .catch(() => {});
      }
      if (this.prisma.userSession?.updateMany) {
        await this.prisma.userSession
          .updateMany({
            where: { userId: tokenRecord.userId, isActive: true },
            data: { isActive: false },
          })
          .catch(() => {});
      }
      res.clearCookie('refreshToken', clearOpts);
      throw new UnauthorizedException('Suspicious session activity detected. Please log in again.');
    }

    // Check expiration
    if (new Date() > tokenRecord.expiresAt) {
      throw new UnauthorizedException('Refresh token has expired. Please log in again.');
    }

    if (!tokenRecord.user.isActive) {
      throw new UnauthorizedException('Account is inactive.');
    }

    // GEOFENCE REFRESH ENFORCEMENT: prevent infinite remote sliding sessions when geofence is enabled
    const activeGeoConfig = this.prisma.loginGeofenceConfig?.findFirst
      ? await this.prisma.loginGeofenceConfig.findFirst({ orderBy: { updatedAt: 'desc' } })
      : null;

    if (activeGeoConfig?.isEnabled) {
      const isExemptFromGeo =
        tokenRecord.user.role === RoleType.SUPER_ADMIN ||
        Boolean((tokenRecord.user as any).geofenceExempt);

      if (!isExemptFromGeo) {
        if (
          Boolean((activeGeoConfig as any).requireOfficeIp) &&
          typeof this.wafService.isIpWhitelisted === 'function' &&
          !this.wafService.isIpWhitelisted(safeIp)
        ) {
          res.clearCookie('refreshToken', clearOpts);
          throw new UnauthorizedException(
            'Session refresh requires an authorized office network IP. Please sign in again from the office.',
          );
        }

        const lastLoginTs = tokenRecord.user.lastLoginAt
          ? new Date(tokenRecord.user.lastLoginAt).getTime()
          : 0;
        if (lastLoginTs > 0 && Date.now() - lastLoginTs > GEOFENCE_MAX_SESSION_AGE_MS) {
          await this.prisma.refreshToken
            .updateMany({ where: { id: tokenRecord.id }, data: { isRevoked: true } })
            .catch(() => {});
          res.clearCookie('refreshToken', clearOpts);
          throw new UnauthorizedException(
            'Office shift session expired (12h limit while geofence is active). Please sign in again to re-verify your location.',
          );
        }
      }
    }

    // ATOMIC ROTATION: Prevent concurrent token-cloning races using conditional updateMany
    const newRawRefreshToken = generateSecureToken(48);
    const newHashedToken = hashToken(newRawRefreshToken);
    const refreshDurationMs = this.getRefreshDurationMs();
    const newExpiresAt = new Date(Date.now() + refreshDurationMs);

    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: tokenRecord.id, isRevoked: false },
        data: { isRevoked: true },
      });
      if (revoked.count === 0) {
        throw new UnauthorizedException('Refresh token already rotated. Please retry or sign in again.');
      }
      await tx.refreshToken.create({
        data: {
          userId: tokenRecord.userId,
          tokenHash: newHashedToken,
          expiresAt: newExpiresAt,
        },
      });
      if (tx.userSession?.updateMany) {
        await tx.userSession
          .updateMany({
            where: { userId: tokenRecord.userId, isActive: true },
            data: { lastActiveAt: new Date(), ipAddress: safeIp, userAgent: safeUa },
          })
          .catch(() => {});
      }
    });

    // Issue new access token with current tokenVersion
    const payload = {
      sub: tokenRecord.user.id,
      email: tokenRecord.user.email,
      role: tokenRecord.user.role,
      employeeCode: tokenRecord.user.employeeCode,
      tv: (tokenRecord.user as any).tokenVersion ?? 0,
    };
    const newAccessToken = this.jwtService.sign(payload);

    // Update refresh token cookie
    res.cookie('refreshToken', newRawRefreshToken, this.getRefreshCookieOptions(refreshDurationMs));

    return { accessToken: newAccessToken };
  }

  /**
   * Explicit session logout, immediate JWT revocation via tokenVersion++, session deactivation, and cookie clearing
   */
  async logout(userId: string, rawToken: string | undefined, res: Response): Promise<{ message: string }> {
    if (rawToken) {
      const hashedToken = hashToken(rawToken);
      await this.prisma.refreshToken
        .update({
          where: { tokenHash: hashedToken },
          data: { isRevoked: true },
        })
        .catch(() => {});
    } else if (this.prisma.refreshToken?.updateMany) {
      await this.prisma.refreshToken
        .updateMany({
          where: { userId, isRevoked: false },
          data: { isRevoked: true },
        })
        .catch(() => {});
    }

    // Immediately invalidate all outstanding stateless JWT access tokens for this user
    if (this.prisma.user?.update) {
      await this.prisma.user
        .update({
          where: { id: userId },
          data: { tokenVersion: { increment: 1 } } as any,
        })
        .catch(() => {});
    }

    if (this.prisma.userSession?.updateMany) {
      await this.prisma.userSession
        .updateMany({
          where: { userId, isActive: true },
          data: { isActive: false },
        })
        .catch(() => {});
    }

    res.clearCookie('refreshToken', this.getRefreshCookieOptions());
    this.logger.log(`User ${userId} logged out (access tokens immediately revoked).`);
    return { message: 'Logged out successfully' };
  }

  /**
   * Retrieve current authenticated user profile
   */
  async getMe(userId: string): Promise<UserSummaryDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    return {
      id: user.id,
      employeeCode: user.employeeCode,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phoneNumber: user.phoneNumber,
      role: user.role,
      extraPermissions: user.extraPermissions || [],
      isActive: user.isActive,
      isAcceptingLeads: user.isAcceptingLeads,
      lastLoginAt: user.lastLoginAt,
      totpEnabled: Boolean((user as any).totpEnabled),
    };
  }

  /**
   * Public geofence status consumed by the Login page before sign-in.
   * Deliberately omits exact office latitude/longitude for privacy & security.
   */
  async getPublicGeofenceStatus() {
    const config = this.prisma.loginGeofenceConfig?.findFirst
      ? await this.prisma.loginGeofenceConfig.findFirst({ orderBy: { updatedAt: 'desc' } })
      : null;

    const configured = Boolean(
      config && isValidCoordinate(config.latitude, config.longitude),
    );
    const enabled = Boolean(config?.isEnabled && configured);

    return {
      enabled,
      officeName: config?.officeName || 'Melayurveda Head Office',
      radiusMeters: config?.radiusMeters || 100,
      requireOfficeIp: Boolean((config as any)?.requireOfficeIp),
    };
  }

  /**
   * Super Admin full geofence configuration, exempt employees, and recent audit activity
   */
  async getAdminGeofenceConfig() {
    let config = await this.prisma.loginGeofenceConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    if (!config) {
      config = await this.prisma.loginGeofenceConfig.create({
        data: {
          isEnabled: false,
          officeName: 'Melayurveda Head Office — Ahmedabad',
          latitude: null,
          longitude: null,
          radiusMeters: 100,
          maxAccuracyMeters: 0,
          requireOfficeIp: false,
        } as any,
      });
    }

    const [exemptEmployees, recentLogs] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          isActive: true,
          role: { not: RoleType.SUPER_ADMIN },
          geofenceExempt: true,
        },
        orderBy: { firstName: 'asc' },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
          geofenceExempt: true,
        },
      }),
      this.prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              'LOGIN_GEOFENCE_ALLOWED',
              'LOGIN_GEOFENCE_BYPASSED',
              'LOGIN_GEOFENCE_BLOCKED',
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: {
          user: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              role: true,
            },
          },
        },
      }),
    ]);

    return {
      config,
      exemptEmployees,
      recentLogs,
    };
  }

  /**
   * Super Admin update of location-based login toggle, coordinates, and radius
   */
  async updateGeofenceConfig(dto: UpdateGeofenceConfigDto, actorId: string) {
    const existing = await this.prisma.loginGeofenceConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    const nextLat = dto.latitude !== undefined ? dto.latitude : existing?.latitude ?? null;
    const nextLng = dto.longitude !== undefined ? dto.longitude : existing?.longitude ?? null;
    const nextOfficeName =
      dto.officeName?.trim() || existing?.officeName || 'Melayurveda Head Office — Ahmedabad';
    const nextRadius = dto.radiusMeters ?? existing?.radiusMeters ?? 100;
    const nextMaxAccuracy = dto.maxAccuracyMeters ?? existing?.maxAccuracyMeters ?? 0;
    const nextRequireOfficeIp =
      dto.requireOfficeIp !== undefined
        ? dto.requireOfficeIp
        : Boolean((existing as any)?.requireOfficeIp);

    if (dto.isEnabled && !isValidCoordinate(nextLat, nextLng)) {
      throw new BadRequestException(
        'Please set valid office Latitude and Longitude coordinates before enabling Location-Based Login.',
      );
    }

    if ((nextLat !== null || nextLng !== null) && !isValidCoordinate(nextLat, nextLng)) {
      throw new BadRequestException(
        'Both Latitude (-90 to 90) and Longitude (-180 to 180) must be valid numbers.',
      );
    }

    const saved = existing
      ? await this.prisma.loginGeofenceConfig.update({
          where: { id: existing.id },
          data: {
            isEnabled: dto.isEnabled,
            officeName: nextOfficeName,
            latitude: nextLat,
            longitude: nextLng,
            radiusMeters: nextRadius,
            maxAccuracyMeters: nextMaxAccuracy,
            requireOfficeIp: nextRequireOfficeIp,
            updatedById: actorId,
          } as any,
        })
      : await this.prisma.loginGeofenceConfig.create({
          data: {
            isEnabled: dto.isEnabled,
            officeName: nextOfficeName,
            latitude: nextLat,
            longitude: nextLng,
            radiusMeters: nextRadius,
            maxAccuracyMeters: nextMaxAccuracy,
            requireOfficeIp: nextRequireOfficeIp,
            updatedById: actorId,
          } as any,
        });

    try {
      if (this.prisma.auditLog?.create) {
        await this.prisma.auditLog.create({
          data: {
            userId: actorId,
            action: 'GEOFENCE_CONFIG_UPDATED',
            entityType: 'LoginGeofenceConfig',
            entityId: saved.id,
            oldState: existing ? (existing as any) : undefined,
            newState: saved as any,
          },
        });
      }
    } catch (auditErr: any) {
      this.logger.warn(`Could not audit geofence config update: ${auditErr.message}`);
    }

    this.logger.log(
      `Login geofence updated by ${actorId}: enabled=${saved.isEnabled}, office="${saved.officeName}", lat=${saved.latitude}, lng=${saved.longitude}, radius=${saved.radiusMeters}m`,
    );

    return saved;
  }

  /**
   * Live Super Admin distance tester against currently configured office coordinates
   */
  async testGeofenceLocation(dto: TestGeofenceDto) {
    const config = await this.prisma.loginGeofenceConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    if (!config || !isValidCoordinate(config.latitude, config.longitude)) {
      throw new BadRequestException(
        'Office latitude and longitude are not saved yet. Please save office coordinates first.',
      );
    }

    const evaluation = evaluateGeofenceAccess({
      officeLatitude: config.latitude as number,
      officeLongitude: config.longitude as number,
      radiusMeters: config.radiusMeters || 100,
      maxAccuracyMeters: config.maxAccuracyMeters || 0,
      userLatitude: dto.latitude,
      userLongitude: dto.longitude,
      userAccuracyMeters: dto.accuracyMeters,
    });

    return {
      configured: true,
      isEnabled: config.isEnabled,
      officeName: config.officeName,
      withinRadius: evaluation.allowed,
      verdict: evaluation.verdict,
      distanceMeters: evaluation.distanceMeters,
      radiusMeters: evaluation.radiusMeters,
      accuracyMeters: evaluation.accuracyMeters,
      maxAccuracyMeters: evaluation.maxAccuracyMeters,
    };
  }
}
