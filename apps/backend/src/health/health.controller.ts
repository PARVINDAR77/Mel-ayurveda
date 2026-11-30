import { Controller, Get, Res, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Response } from 'express';
import { HealthService } from './health.service';
import { Public } from '../common/decorators/public.decorator';

@ApiTags('System Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'System and database health check' })
  @ApiResponse({ status: 200, description: 'Health check status returned successfully' })
  async checkHealth() {
    return this.healthService.getHealthStatus();
  }

  @Public()
  @Get('liveness')
  @ApiOperation({ summary: 'Kubernetes/Docker liveness probe' })
  @ApiResponse({ status: 200, description: 'Process is alive and responding' })
  getLiveness() {
    return this.healthService.getLiveness();
  }

  @Public()
  @Get('readiness')
  @ApiOperation({ summary: 'Kubernetes/ALB readiness probe validating database connectivity' })
  @ApiResponse({ status: 200, description: 'Application dependencies are healthy and ready' })
  @ApiResponse({ status: 503, description: 'Database unhealthy - load balancer should take node out of rotation' })
  async getReadiness(@Res({ passthrough: true }) res: Response) {
    const result = await this.healthService.getReadiness();
    if (result.status !== 'ready') {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
