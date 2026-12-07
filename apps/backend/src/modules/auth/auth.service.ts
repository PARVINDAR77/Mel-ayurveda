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
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { TestGeofenceDto, UpdateGeofenceConfigDto } from './dto/geofence-config.dto';
import { LoginResponseDto, UserSummaryDto } from './dto/auth-response.dto';
import { verifyPassword, generateSecureToken, hashToken } from '../../common/utils/password.util';
import {
  calculateHaversineDistanceMeters,
  evaluateGeofenceAccess,
  isValidCoordinate,
} from '../../common/utils/geofence.util';
import { RoleType } from '@prisma/client';
import { WafService } from '../waf/waf.service';

const HTTP_STATUS_LOCKED = 423;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly wafService: WafService,
  ) {}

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

    if (ipBan.isBanned) {
      if (user?.role === RoleType.SUPER_ADMIN) {
        this.logger.warn(
          `SUPER_ADMIN ${user.employeeCode} bypassing temporary AUTH_BRUTE_FORCE IP ban on [${safeIp}] for recovery login.`,
        );
      } else {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            error: 'WafIpBanned',
            message: `Melayurveda WAF: Your IP [${safeIp}] is temporarily banned: ${ipBan.reason}. Retry in ${ipBan.remainingSeconds || 0} seconds.`,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    if (!user) {
      this.logger.warn(`Failed login attempt for nonexistent user: ${normalizedEmail} from ${safeIp}`);
      const wafBan = this.wafService.recordFailedAuth(safeIp, 'INVALID_CREDENTIALS');
      if (wafBan.isBanned) {
        throw new HttpException(
          'Melayurveda WAF: Too many failed login attempts from this network. Login from this IP is temporarily paused for 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.isActive) {
      this.logger.warn(`Login rejected: inactive employee account ${user.employeeCode}`);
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

    const isPasswordValid = await verifyPassword(user.passwordHash, dto.password);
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

      const remainingAttempts = Math.max(0, 5 - newFailedAttempts);
      this.logger.warn(
        `Failed password attempt ${newFailedAttempts}/5 for user ${user.employeeCode} from ${safeIp}`,
      );

      throw new HttpException(
        {
          statusCode: HttpStatus.UNAUTHORIZED,
          error: 'InvalidCredentials',
          message: `Invalid email or password. You have ${remainingAttempts} attempt(s) remaining before temporary lockout.`,
          remainingAttempts,
          failedAttempts: newFailedAttempts,
        },
        HttpStatus.UNAUTHORIZED,
      );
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
        this.logger.warn(
          `Geofence is enabled but office coordinates are invalid/missing; allowing ${user.employeeCode} fail-safe login.`,
        );
      } else {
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
              `Geofence login blocked (LOW_ACCURACY: ±${evaluation.accuracyMeters}m > ${evaluation.maxAccuracyMeters}m) for ${user.employeeCode}`,
            );
            throw new HttpException(
              {
                statusCode: HttpStatus.FORBIDDEN,
                error: 'GeofenceLowAccuracy',
                message: `Your device GPS accuracy (±${Math.round(evaluation.accuracyMeters || 0)}m) is too coarse (maximum allowed: ±${evaluation.maxAccuracyMeters}m). Please enable precise GPS/Location and retry.`,
                officeName,
                radiusMeters: evaluation.radiusMeters,
                distanceMeters: evaluation.distanceMeters,
                accuracyMeters: evaluation.accuracyMeters,
                maxAccuracyMeters: evaluation.maxAccuracyMeters,
              },
              HttpStatus.FORBIDDEN,
            );
          }

          const distLabel =
            evaluation.distanceMeters !== null
              ? evaluation.distanceMeters >= 1000
                ? `${(evaluation.distanceMeters / 1000).toFixed(2)} km (${Math.round(evaluation.distanceMeters)}m)`
                : `${Math.round(evaluation.distanceMeters)}m`
              : 'unknown distance';

          this.logger.warn(
            `Geofence login blocked (OUTSIDE_RADIUS: ${evaluation.distanceMeters}m > ${evaluation.radiusMeters}m) for ${user.employeeCode} from ${safeIp}`,
          );

          throw new HttpException(
            {
              statusCode: HttpStatus.FORBIDDEN,
              error: 'GeofenceOutsideRadius',
              message: `Login blocked: You are ${distLabel} away from ${officeName} (allowed radius: ${evaluation.radiusMeters}m).`,
              officeName,
              distanceMeters: evaluation.distanceMeters,
              radiusMeters: evaluation.radiusMeters,
              accuracyMeters: evaluation.accuracyMeters,
            },
            HttpStatus.FORBIDDEN,
          );
        }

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

    // Generate short-lived JWT Access Token (15m)
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      employeeCode: user.employeeCode,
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
    if (geofenceAuditPayload && this.prisma.auditLog?.create && geofenceConfig) {
      try {
        await this.prisma.auditLog.create({
          data: {
            userId: user.id,
            action: geofenceAuditPayload.action,
            entityType: 'LoginGeofence',
            entityId: geofenceConfig.id,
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
    };

    return {
      accessToken,
      user: userSummary,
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

    // THEFT DETECTION: If a previously revoked token is reused, revoke ALL tokens & active sessions for this user!
    if (tokenRecord.isRevoked) {
      this.logger.error(
        `SECURITY ALERT: Reused revoked refresh token detected for user ${tokenRecord.user.employeeCode}. Revoking all sessions!`,
      );
      await this.prisma.refreshToken.updateMany({
        where: { userId: tokenRecord.userId },
        data: { isRevoked: true },
      });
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

    // Issue new access token
    const payload = {
      sub: tokenRecord.user.id,
      email: tokenRecord.user.email,
      role: tokenRecord.user.role,
      employeeCode: tokenRecord.user.employeeCode,
    };
    const newAccessToken = this.jwtService.sign(payload);

    // Update refresh token cookie
    res.cookie('refreshToken', newRawRefreshToken, this.getRefreshCookieOptions(refreshDurationMs));

    return { accessToken: newAccessToken };
  }

  /**
   * Explicit session logout, session deactivation, and cookie clearing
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
    this.logger.log(`User ${userId} logged out.`);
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
        },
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
            updatedById: actorId,
          },
        })
      : await this.prisma.loginGeofenceConfig.create({
          data: {
            isEnabled: dto.isEnabled,
            officeName: nextOfficeName,
            latitude: nextLat,
            longitude: nextLng,
            radiusMeters: nextRadius,
            maxAccuracyMeters: nextMaxAccuracy,
            updatedById: actorId,
          },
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
