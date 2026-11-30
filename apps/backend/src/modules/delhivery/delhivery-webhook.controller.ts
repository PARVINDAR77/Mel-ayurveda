import { Controller, Post, Body, Headers, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { DelhiveryService } from './delhivery.service';

@ApiTags('Delhivery Webhooks (Scan Push)')
@Controller('webhooks/delhivery')
export class DelhiveryWebhookController {
  constructor(private readonly delhiveryService: DelhiveryService) {}

  @Public()
  @Post('scan-push')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Real-time Delhivery Scan Push callback endpoint (authenticated via Webhook Secret)',
  })
  async receiveScanPush(
    @Headers() headers: Record<string, any>,
    @Body() payload: any,
  ) {
    return this.delhiveryService.handleIncomingWebhook(headers, payload);
  }
}
