import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Camera } from './cameras/camera.entity';
import { CAMERA_REPOSITORY } from './cameras/camera.repository';
import { CamerasController } from './cameras/cameras.controller';
import { CamerasService } from './cameras/cameras.service';
import { ConnectionSecrets } from './cameras/connection';
import { DemoAccessGuard } from './common/demo-access.guard';
import { database } from './database';
import { ConnectionTestService } from './diagnostics/connection-test.service';
import { EventsController } from './events/events.controller';
import { EventsService } from './events/events.service';
import { CameraHealthChecker } from './health/camera-health';
import { HealthController } from './health/health.controller';
import { HealthService } from './health/health.service';
import { LocationsController } from './locations/locations.controller';
import { LocationsService } from './locations/locations.service';
import { RealtimeGateway } from './realtime/realtime.gateway';
import { MediaMTX } from './streams/mediamtx';
import { PathSyncService } from './streams/path-sync.service';

@Module({
  controllers: [CamerasController, EventsController, HealthController, LocationsController],
  providers: [
    { provide: DataSource, useValue: database },
    { provide: CAMERA_REPOSITORY, useFactory: (source: DataSource) => source.getRepository(Camera), inject: [DataSource] },
    DemoAccessGuard, ConnectionSecrets, CamerasService, ConnectionTestService,
    EventsService, CameraHealthChecker, HealthService, LocationsService,
    RealtimeGateway, MediaMTX, PathSyncService,
  ],
})
export class AppModule {}
