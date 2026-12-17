import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DemoAccessGuard } from '../common/demo-access.guard';
import { EventsQuery } from './events.dto';
import { EventsService } from './events.service';

@ApiTags('Sự kiện')
@Controller('events')
@UseGuards(DemoAccessGuard)
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  @ApiOperation({ summary: 'Liệt kê sự kiện camera' })
  list(@Query() input: EventsQuery) {
    return this.events.events(input.cameraId, input.type, input.page, input.pageSize);
  }
}
