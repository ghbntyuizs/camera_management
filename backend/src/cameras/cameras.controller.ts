import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { DemoAccessGuard } from '../common/demo-access.guard';
import { ConnectionTestService } from '../diagnostics/connection-test.service';
import { EventsService } from '../events/events.service';
import { PathSyncService } from '../streams/path-sync.service';
import { CreateCameraInput, EnabledInput, TestConnectionInput, UpdateCameraInput } from './camera.dto';
import { CamerasService } from './cameras.service';

@ApiTags('Camera')
@Controller('cameras')
@UseGuards(DemoAccessGuard)
export class CamerasController {
  constructor(
    private readonly cameras: CamerasService,
    private readonly events: EventsService,
    private readonly diagnostics: ConnectionTestService,
    private readonly paths: PathSyncService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Liệt kê camera theo thứ tự hiển thị' })
  list() {
    return this.cameras.list();
  }

  @Get('summary')
  @ApiOperation({ summary: 'Tổng hợp trạng thái camera' })
  summary() {
    return this.events.summary();
  }

  @Post()
  @ApiOperation({ summary: 'Thêm camera và đăng ký luồng' })
  create(@Body() input: CreateCameraInput) {
    return this.cameras.create(input);
  }

  @Post('test-connection')
  @HttpCode(200)
  @ApiOperation({ summary: 'Kiểm tra kết nối nguồn RTSP' })
  test(@Body() input: TestConnectionInput) {
    return this.diagnostics.testConnection(input);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Xem thông tin camera' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  get(@Param('id') id: string) {
    return this.cameras.get(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cập nhật camera' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  update(@Param('id') id: string, @Body() input: UpdateCameraInput) {
    return this.cameras.update(id, input);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Xóa camera' })
  @HttpCode(204)
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  remove(@Param('id') id: string) {
    return this.cameras.remove(id);
  }

  @Patch(':id/enabled')
  @ApiOperation({ summary: 'Bật hoặc tắt camera' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  toggle(@Param('id') id: string, @Body() input: EnabledInput) {
    return this.cameras.update(id, input);
  }

  @Get(':id/stream-info')
  @ApiParam({ name: 'id', format: 'uuid', description: 'Mã camera' })
  @ApiOperation({ summary: 'Lấy URL WebRTC và HLS của camera đang bật' })
  async streamInfo(@Param('id') id: string) {
    return this.paths.streamInfo(await this.cameras.find(id));
  }
}
