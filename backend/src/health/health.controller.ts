import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { HealthService } from './health.service';

@ApiTags('Tình trạng hệ thống')
@Controller('health')
export class HealthController {
  constructor(private readonly service: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Kiểm tra tình trạng PostgreSQL và MediaMTX' })
  health() {
    return this.service.health();
  }
}
