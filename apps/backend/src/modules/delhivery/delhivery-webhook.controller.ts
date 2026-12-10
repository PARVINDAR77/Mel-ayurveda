import { Controller, Post, Body, Headers, Req, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { DelhiveryService } from './delhivery.service';

@ApiTags('Delhivery Webhooks (Scan Push)')
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('webhooks/delhivery')
export class DelhiveryWebhookController {
  constructor(private readonly delhiveryService: DelhiveryService) {}

  @Public()
  @Post('scan-push')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Real-time Delhivery Scan Push callback endpoint (authenticated via Webhook Secret or Official Delhivery IP)',
  })
  async receiveScanPush(
    @Headers() headers: Record<string, any>,
    @Body() payload: any,
    @Req() req: Request,
  ) {
    return this.delhiveryService.handleIncomingWebhook(
      headers,
      payload,
      req?.socket?.remoteAddress || req?.ip,
    );
  }
}
