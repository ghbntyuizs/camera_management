import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { DemoAccessGuard } from '../common/demo-access.guard';
import { LocationsService } from './locations.service';

class LocationName {
  @ApiProperty({ maxLength: 120, description: 'Tên mục tiêu hoặc checkpoint' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString({ message: 'Tên phải là chuỗi ký tự.', context: { label: 'tên mục tiêu hoặc checkpoint' } })
  @Length(1, 120, { message: 'Tên phải có từ 1 đến 120 ký tự.', context: { label: 'tên mục tiêu hoặc checkpoint' } })
  name!: string;
}

@ApiTags('Mục tiêu')
@Controller('targets')
@UseGuards(DemoAccessGuard)
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @ApiOperation({ summary: 'Liệt kê mục tiêu và checkpoint' })
  list() { return this.locations.list(); }

  @Post()
  @ApiOperation({ summary: 'Thêm mục tiêu' })
  create(@Body() body: LocationName) { return this.locations.createTarget(body.name); }

  @Patch(':targetId')
  @ApiOperation({ summary: 'Đổi tên mục tiêu' })
  rename(@Param('targetId', ParseUUIDPipe) targetId: string, @Body() body: LocationName) {
    return this.locations.updateTarget(targetId, body.name);
  }

  @Delete(':targetId')
  @ApiOperation({ summary: 'Xóa mục tiêu' })
  @HttpCode(204)
  remove(@Param('targetId', ParseUUIDPipe) targetId: string) { return this.locations.deleteTarget(targetId); }

  @Post(':targetId/checkpoints')
  @ApiOperation({ summary: 'Thêm checkpoint' })
  addCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Body() body: LocationName) {
    return this.locations.createCheckpoint(targetId, body.name);
  }

  @Patch(':targetId/checkpoints/:id')
  @ApiOperation({ summary: 'Đổi tên checkpoint' })
  renameCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: LocationName) {
    return this.locations.changeCheckpoint(targetId, id, body.name);
  }

  @Delete(':targetId/checkpoints/:id')
  @ApiOperation({ summary: 'Xóa checkpoint' })
  @HttpCode(204)
  removeCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.locations.changeCheckpoint(targetId, id);
  }
}
