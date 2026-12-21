import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Roles, CurrentUser } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/sessions.service';
import { ConnectionTestService } from '../diagnostics/connection-test.service';
import { EventsService } from '../events/events.service';
import { PathSyncService } from '../streams/path-sync.service';
import { CreateCameraInput, EnabledInput, TestConnectionInput, UpdateCameraInput } from './camera.dto';
import { CamerasService } from './cameras.service';

@ApiTags('Camera')
@Controller('cameras')
export class CamerasController {
  constructor(
    private readonly cameras: CamerasService,
    private readonly events: EventsService,
    private readonly diagnostics: ConnectionTestService,
    private readonly paths: PathSyncService,
  ) {}

  @Get()
  @Roles('viewer')
  @ApiOperation({ summary: 'Liệt kê camera theo thứ tự hiển thị' })
  list(@CurrentUser() user: RequestUser) {
    return this.cameras.list(user.role);
  }

  @Get('summary')
  @Roles('viewer')
  @ApiOperation({ summary: 'Tổng hợp trạng thái camera' })
  summary() {
    return this.events.summary();
  }

  @Post()
  @Roles('operator')
  @ApiOperation({ summary: 'Thêm camera và đăng ký luồng' })
  create(@Body() input: CreateCameraInput, @CurrentUser() user: RequestUser) {
    return this.cameras.create(input, user.role);
  }

  @Post('test-connection')
  @Roles('operator')
  @HttpCode(200)
  @ApiOperation({ summary: 'Kiểm tra kết nối nguồn RTSP' })
  test(@Body() input: TestConnectionInput) {
    return this.diagnostics.testConnection(input);
  }

  @Get(':id')
  @Roles('viewer')
  @ApiOperation({ summary: 'Xem thông tin camera' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  get(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.cameras.get(id, user.role);
  }

  @Patch(':id')
  @Roles('operator')
  @ApiOperation({ summary: 'Cập nhật camera' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  update(@Param('id') id: string, @Body() input: UpdateCameraInput, @CurrentUser() user: RequestUser) {
    return this.cameras.update(id, input, user.role);
  }

  @Delete(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'Xóa camera' })
  @HttpCode(204)
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  remove(@Param('id') id: string) {
    return this.cameras.remove(id);
  }

  @Patch(':id/enabled')
  @Roles('operator')
  @ApiOperation({ summary: 'Bật hoặc tắt camera' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  toggle(@Param('id') id: string, @Body() input: EnabledInput, @CurrentUser() user: RequestUser) {
    return this.cameras.update(id, input, user.role);
  }

  @Get(':id/stream-info')
  @Roles('viewer')
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  @ApiOperation({ summary: 'Lấy URL WebRTC và HLS của camera đang bật' })
  async streamInfo(@Param('id') id: string) {
    return this.paths.streamInfo(await this.cameras.find(id));
  }
}
