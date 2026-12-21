import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { Roles } from '../auth/roles.decorator';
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
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @Roles('viewer')
  @ApiOperation({ summary: 'Liệt kê mục tiêu và checkpoint' })
  list() { return this.locations.list(); }

  @Post()
  @Roles('operator')
  @ApiOperation({ summary: 'Thêm mục tiêu' })
  create(@Body() body: LocationName) { return this.locations.createTarget(body.name); }

  @Patch(':targetId')
  @Roles('operator')
  @ApiOperation({ summary: 'Đổi tên mục tiêu' })
  rename(@Param('targetId', ParseUUIDPipe) targetId: string, @Body() body: LocationName) {
    return this.locations.updateTarget(targetId, body.name);
  }

  @Delete(':targetId')
  @Roles('admin')
  @ApiOperation({ summary: 'Xóa mục tiêu' })
  @HttpCode(204)
  remove(@Param('targetId', ParseUUIDPipe) targetId: string) { return this.locations.deleteTarget(targetId); }

  @Post(':targetId/checkpoints')
  @Roles('operator')
  @ApiOperation({ summary: 'Thêm checkpoint' })
  addCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Body() body: LocationName) {
    return this.locations.createCheckpoint(targetId, body.name);
  }

  @Patch(':targetId/checkpoints/:id')
  @Roles('operator')
  @ApiOperation({ summary: 'Đổi tên checkpoint' })
  renameCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: LocationName) {
    return this.locations.changeCheckpoint(targetId, id, body.name);
  }

  @Delete(':targetId/checkpoints/:id')
  @Roles('admin')
  @ApiOperation({ summary: 'Xóa checkpoint' })
  @HttpCode(204)
  removeCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.locations.changeCheckpoint(targetId, id);
  }
}
