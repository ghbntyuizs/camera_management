import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/roles.decorator';
import { EventsQuery } from './events.dto';
import { EventsService } from './events.service';

@ApiTags('Sự kiện')
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  @Roles('viewer')
  @ApiOperation({ summary: 'Liệt kê sự kiện camera' })
  list(@Query() input: EventsQuery) {
    return this.events.events(input.cameraId, input.type, input.page, input.pageSize);
  }
}
