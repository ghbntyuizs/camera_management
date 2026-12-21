import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { OriginGuard } from './auth/auth-http';
import { LoginLimiter } from './auth/login-limiter';
import { SessionsService } from './auth/sessions.service';
import { DataSource } from 'typeorm';
import { Camera } from './cameras/camera.entity';
import { CAMERA_REPOSITORY } from './cameras/camera.repository';
import { CamerasController } from './cameras/cameras.controller';
import { CamerasService } from './cameras/cameras.service';
import { ConnectionSecrets } from './cameras/connection';
import { AuthGuard } from './auth/auth.guard';
import { RolesGuard } from './auth/roles.guard';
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
  controllers: [CamerasController, EventsController, HealthController, LocationsController, AuthController],
  providers: [
    { provide: DataSource, useValue: database },
    { provide: CAMERA_REPOSITORY, useFactory: (source: DataSource) => source.getRepository(Camera), inject: [DataSource] },
    ConnectionSecrets, CamerasService, ConnectionTestService,
    EventsService, CameraHealthChecker, HealthService, LocationsService,
    RealtimeGateway, MediaMTX, PathSyncService,
    AuthService, LoginLimiter, SessionsService, AuthGuard,
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: OriginGuard },
  ],
})
export class AppModule {}
