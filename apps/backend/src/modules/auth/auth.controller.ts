import {
  Controller,
  Post,
  Get,
  Put,
  Body,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import {
  DisableMfaDto,
  EnableMfaDto,
  RegenerateBackupCodesDto,
  VerifyMfaLoginDto,
} from './dto/mfa.dto';
import { TestGeofenceDto, UpdateGeofenceConfigDto } from './dto/geofence-config.dto';
import { LoginResponseDto, UserSummaryDto } from './dto/auth-response.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RoleType } from '@prisma/client';

@ApiTags('Authentication (Bundle 01)')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private extractSafeClientIp(req: Request): string {
    const raw = req.ip || req.socket?.remoteAddress || '127.0.0.1';
    return String(raw).split(',')[0].trim().replace(/^::ffff:/, '').slice(0, 45) || '127.0.0.1';
  }

  private extractSafeUserAgent(req: Request): string {
    return String(req.headers['user-agent'] || 'Unknown').slice(0, 500);
  }

  @Public()
  @Throttle({ default: { limit: 25, ttl: 60000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Employee login via email and password' })
  @ApiResponse({ status: 200, description: 'Authentication successful', type: LoginResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid credentials or account deactivated' })
  @ApiResponse({ status: 429, description: 'Too many authentication attempts. Throttled.' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponseDto> {
    const ipAddress = this.extractSafeClientIp(req);
    const userAgent = this.extractSafeUserAgent(req);
    return this.authService.login(dto, ipAddress, userAgent, res);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login/mfa')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete 2-step login by verifying Authenticator TOTP or backup recovery code' })
  @ApiResponse({ status: 200, description: 'MFA verified and authentication completed', type: LoginResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid or expired MFA challenge or code' })
  async verifyMfaLogin(
    @Body() dto: VerifyMfaLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponseDto> {
    const ipAddress = this.extractSafeClientIp(req);
    const userAgent = this.extractSafeUserAgent(req);
    return this.authService.completeMfaLogin(dto, ipAddress, userAgent, res);
  }

  @Get('mfa/status')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get Two-Factor Authentication (TOTP 2FA) enrollment status for current user' })
  async getMfaStatus(@CurrentUser('id') userId: string) {
    return this.authService.getMfaStatus(userId);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('mfa/setup')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate a fresh TOTP secret and otpauth URI for Authenticator app enrollment' })
  async beginMfaSetup(@CurrentUser('id') userId: string) {
    return this.authService.beginMfaSetup(userId);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('mfa/enable')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Confirm Authenticator code + password to activate 2FA and receive one-time recovery codes' })
  async enableMfa(
    @CurrentUser('id') userId: string,
    @Body() dto: EnableMfaDto,
    @Req() req: Request,
  ) {
    return this.authService.enableMfa(userId, dto, this.extractSafeClientIp(req));
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Disable 2FA after confirming current password and valid TOTP/backup code' })
  async disableMfa(
    @CurrentUser('id') userId: string,
    @Body() dto: DisableMfaDto,
    @Req() req: Request,
  ) {
    return this.authService.disableMfa(userId, dto, this.extractSafeClientIp(req));
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('mfa/backup-codes')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Regenerate 8 one-time recovery backup codes (replaces previous codes)' })
  async regenerateBackupCodes(
    @CurrentUser('id') userId: string,
    @Body() dto: RegenerateBackupCodesDto,
    @Req() req: Request,
  ) {
    return this.authService.regenerateMfaBackupCodes(userId, dto, this.extractSafeClientIp(req));
  }

  @Public()
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue new access token' })
  @ApiResponse({ status: 200, description: 'Token refreshed successfully' })
  @ApiResponse({ status: 401, description: 'Refresh token invalid, expired, or reused' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ accessToken: string }> {
    const rawRefreshToken = req.cookies?.refreshToken;
    const ipAddress = this.extractSafeClientIp(req);
    const userAgent = this.extractSafeUserAgent(req);
    return this.authService.refreshTokens(rawRefreshToken, ipAddress, userAgent, res);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Logout and revoke current refresh token session' })
  @ApiResponse({ status: 200, description: 'Logged out successfully' })
  async logout(
    @CurrentUser('id') userId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawRefreshToken = req.cookies?.refreshToken;
    return this.authService.logout(userId, rawRefreshToken, res);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get profile of current authenticated employee' })
  @ApiResponse({ status: 200, description: 'Profile retrieved', type: UserSummaryDto })
  async getMe(@CurrentUser('id') userId: string): Promise<UserSummaryDto> {
    return this.authService.getMe(userId);
  }

  @Public()
  @Get('geofence-status')
  @ApiOperation({ summary: 'Check whether real-time office location verification is enabled for login' })
  @ApiResponse({ status: 200, description: 'Public geofence toggle status (without office coordinates)' })
  async getPublicGeofenceStatus() {
    return this.authService.getPublicGeofenceStatus();
  }

  @Get('geofence-config')
  @Roles(RoleType.SUPER_ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Super Admin: Fetch full login geofence settings, exempt staff, and recent audit activity' })
  async getAdminGeofenceConfig() {
    return this.authService.getAdminGeofenceConfig();
  }

  @Put('geofence-config')
  @Roles(RoleType.SUPER_ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Super Admin: Toggle location-based login ON/OFF and update office latitude/longitude/radius' })
  async updateGeofenceConfig(
    @Body() dto: UpdateGeofenceConfigDto,
    @CurrentUser('id') actorId: string,
  ) {
    return this.authService.updateGeofenceConfig(dto, actorId);
  }

  @Post('geofence-config/test')
  @Roles(RoleType.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Super Admin: Test a live coordinate pair against the saved office geofence' })
  async testGeofenceLocation(@Body() dto: TestGeofenceDto) {
    return this.authService.testGeofenceLocation(dto);
  }
}
