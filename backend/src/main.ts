import 'reflect-metadata';
import {
  ConsoleLogger, Controller, Delete,
  Get, HttpCode, Logger, Module, Param, Patch, Post, Body, Query, ServiceUnavailableException,
  UseGuards, ValidationPipe,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiOperation, ApiParam, ApiTags, DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { setTimeout } from 'node:timers/promises';
import { CreateCameraInput, EnabledInput, EventsQuery, TestConnectionInput, UpdateCameraInput } from './cameras/camera.dto';
import { CamerasService } from './cameras/cameras.service';
import { database } from './database';
import { ApiErrorFilter, validationException } from './common/api-error.filter';
import { CameraEncryptionError } from './cameras/connection';
import { DemoAccessGuard } from './common/demo-access.guard';
import { RealtimeGateway } from './realtime/realtime.gateway';
import { LocationsController, LocationsService } from './locations/locations.service';

@ApiTags('Camera')
@Controller('cameras')
@UseGuards(DemoAccessGuard)
class CamerasController {
  constructor(private readonly cameras: CamerasService) {}

  @Get()
  @ApiOperation({ summary: 'Liệt kê camera theo thứ tự hiển thị' })
  list() {
    return this.cameras.list();
  }

  @Get('summary')
  @ApiOperation({ summary: 'Tổng hợp trạng thái camera' })
  summary() {
    return this.cameras.summary();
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
    return this.cameras.testConnection(input);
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
  streamInfo(@Param('id') id: string) {
    return this.cameras.streamInfo(id);
  }
}

@ApiTags('Sự kiện')
@Controller('events')
@UseGuards(DemoAccessGuard)
class EventsController {
  constructor(private readonly cameras: CamerasService) {}

  @Get()
  @ApiOperation({ summary: 'Liệt kê sự kiện camera' })
  list(@Query() input: EventsQuery) {
    return this.cameras.events(input.cameraId, input.type, input.page, input.pageSize);
  }
}

@ApiTags('Tình trạng hệ thống')
@Controller('health')
class HealthController {
  constructor(private readonly cameras: CamerasService) {}

  @Get()
  @ApiOperation({ summary: 'Kiểm tra tình trạng PostgreSQL và MediaMTX' })
  health() {
    return this.cameras.health();
  }
}

@Module({
  controllers: [CamerasController, EventsController, HealthController, LocationsController],
  providers: [CamerasService, DemoAccessGuard, RealtimeGateway, LocationsService],
})
class AppModule {}

const startupLogContexts = new Set(['NestFactory', 'InstanceLoader', 'RoutesResolver', 'RouterExplorer', 'NestApplication']);

class CameraLogger extends ConsoleLogger {
  override log(message: unknown, ...params: unknown[]): void {
    if (!startupLogContexts.has(String(params.at(-1)))) super.log(message, ...params);
  }

  override error(message: unknown, ...params: unknown[]): void {
    // Lỗi khởi động được thông báo riêng để tránh in dữ liệu từ lỗi gốc.
    const context = params.at(-1);
    if (context !== 'ExceptionHandler' && context !== 'NestApplication') super.error(message, ...params);
  }
}

export async function createApp() {
  const app = await NestFactory.create(AppModule, {
    abortOnError: false,
    logger: new CameraLogger({ logLevels: ['log', 'warn', 'error'] }),
  });
  app.useGlobalFilters(new ApiErrorFilter());
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
    exceptionFactory: errors => validationException(errors),
  }));
  const swaggerConfig = new DocumentBuilder().setTitle('Giao diện lập trình của hệ thống giám sát camera').setVersion('0.1').build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swaggerConfig), {
    swaggerOptions: { persistAuthorization: false },
  });
  return app;
}

async function main() {
  await database.initialize();
  const app = await createApp();
  app.enableShutdownHooks();
  const cameras = app.get(CamerasService);
  await cameras.verifyStoredPasswords();
  for (let attempt = 1; ; attempt++) {
    try {
      await cameras.reconcile(true);
      break;
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException) || attempt === 10) throw error;
      await setTimeout(1000);
    }
  }
  await cameras.startHealthChecks();
  await app.listen(Number(process.env.PORT ?? 3000), process.env.BIND_HOST ?? '127.0.0.1');
  cameras.startPeriodicReconcile();
  Logger.log('Máy chủ giám sát camera đã sẵn sàng.', 'CameraHub');
}

if (require.main === module) {
  void main().catch(error => {
    console.error(error instanceof CameraEncryptionError
      ? `${error.message} (${error.code})`
      : 'Không thể khởi động máy chủ. Hãy kiểm tra PostgreSQL, CAMERA_ENCRYPTION_KEY và MediaMTX.');
    process.exit(1);
  });
}
