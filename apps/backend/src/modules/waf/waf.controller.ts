import {
  Controller,
  Get,
  Post,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { Request } from 'express';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { WafService, WafMetrics } from './waf.service';
import { WAF_CONFIG } from './waf.constants';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RoleType } from '@prisma/client';

export class ManageIpDto {
  @IsString()
  @IsNotEmpty({ message: 'IP address is required' })
  @MaxLength(64)
  ip!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;
}

@ApiTags('Security & Firewall (WAF)')
@ApiBearerAuth()
@Roles(RoleType.SUPER_ADMIN)
@Controller('waf')
export class WafController {
  constructor(private readonly wafService: WafService) {}

  @Get('status')
  @ApiOperation({ summary: 'Get real-time Web Application Firewall (WAF) metrics, office whitelist, and active bans' })
  @ApiResponse({ status: 200, description: 'Live WAF telemetry retrieved' })
  getStatus(@Req() req: Request): WafMetrics & {
    currentClientIp: string;
    maxFailedLoginAttempts: number;
    failedLoginWindowSeconds: number;
    banDurationMinutes: number;
  } {
    return {
      ...this.wafService.getMetrics(),
      currentClientIp: this.wafService.getClientIp(req),
      maxFailedLoginAttempts: WAF_CONFIG.MAX_FAILED_LOGIN_ATTEMPTS,
      failedLoginWindowSeconds: Math.round(WAF_CONFIG.FAILED_LOGIN_WINDOW_MS / 1000),
      banDurationMinutes: Math.round(WAF_CONFIG.IP_BAN_DURATION_MS / 60000),
    };
  }

  @Post('unban')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Manually unban an IP address' })
  unban(
    @Body() dto: ManageIpDto,
    @CurrentUser('id') actorId: string,
  ): { success: boolean; message: string } {
    if (!dto.ip || !dto.ip.trim()) {
      throw new BadRequestException('IP address is required');
    }
    const cleanIp = dto.ip.trim();
    const removed = this.wafService.unbanIp(cleanIp, actorId);
    return {
      success: true,
      message: removed
        ? `IP [${cleanIp}] successfully unbanned and counters reset.`
        : `IP [${cleanIp}] was not in the active ban list.`,
    };
  }

  @Post('blacklist')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Permanently blacklist an IP address' })
  blacklist(
    @Body() dto: ManageIpDto,
    @CurrentUser('id') actorId: string,
  ): { success: boolean; message: string } {
    if (!dto.ip || !dto.ip.trim()) {
      throw new BadRequestException('IP address is required');
    }
    const cleanIp = dto.ip.trim();
    this.wafService.blacklistIp(cleanIp, dto.reason || 'Manually blacklisted by Super Admin', actorId);
    return {
      success: true,
      message: `IP [${cleanIp}] permanently blacklisted.`,
    };
  }

  @Post('whitelist')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add a trusted Office IP to the persistent whitelist' })
  whitelist(
    @Body() dto: ManageIpDto,
    @CurrentUser('id') actorId: string,
  ): { success: boolean; message: string } {
    if (!dto.ip || !dto.ip.trim()) {
      throw new BadRequestException('IP address is required');
    }
    const cleanIp = dto.ip.trim();
    this.wafService.whitelistIp(cleanIp, actorId);
    return {
      success: true,
      message: `Office IP [${cleanIp}] added to trusted whitelist.`,
    };
  }

  @Post('unwhitelist')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a custom IP from the trusted whitelist' })
  unwhitelist(
    @Body() dto: ManageIpDto,
    @CurrentUser('id') actorId: string,
  ): { success: boolean; message: string } {
    if (!dto.ip || !dto.ip.trim()) {
      throw new BadRequestException('IP address is required');
    }
    const cleanIp = dto.ip.trim();
    const res = this.wafService.unwhitelistIp(cleanIp, actorId);
    if (!res.removed && res.reason) {
      throw new BadRequestException(res.reason);
    }
    return {
      success: true,
      message: res.removed
        ? `IP [${cleanIp}] removed from trusted whitelist.`
        : `IP [${cleanIp}] was not in the whitelist.`,
    };
  }
}
