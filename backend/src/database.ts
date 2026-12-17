import 'reflect-metadata';
import { DataSource, SimpleConsoleLogger } from 'typeorm';
import { Camera } from './cameras/camera.entity';
import { CreateCameras1760000000000 } from './migrations/1760000000000-create-cameras';
import { AddCameraStatusAndEvents1760000001000 } from './migrations/1760000001000-add-camera-status-and-events';
import { PreserveDeletedCameraEvents1760000002000 } from './migrations/1760000002000-preserve-deleted-camera-events';
import { AddCameraCheckpoint1760000003000 } from './migrations/1760000003000-add-camera-checkpoint';
import { CreateCameraLocations1760000004000 } from './migrations/1760000004000-create-camera-locations';
import { CreateUsersAndSessions1760000005000 } from './migrations/1760000005000-create-users-and-sessions';

class MigrationLogger extends SimpleConsoleLogger {
  override logMigration() {
    // TypeORM includes raw database errors here. Entrypoints report a safe error instead.
  }
}

class CameraDataSource extends DataSource {
  override runMigrations(options?: Parameters<DataSource['runMigrations']>[0]) {
    return this.withMigrationLock(() => super.runMigrations(options));
  }

  override undoLastMigration(options?: Parameters<DataSource['undoLastMigration']>[0]) {
    return this.withMigrationLock(() => super.undoLastMigration(options));
  }

  private async withMigrationLock<T>(operation: () => Promise<T>): Promise<T> {
    const runner = this.createQueryRunner();
    try {
      await runner.query('SELECT pg_advisory_lock(83710, 3)');
      try {
        return await operation();
      } finally {
        await runner.query('SELECT pg_advisory_unlock(83710, 3)');
      }
    } finally {
      await runner.release();
    }
  }
}

export const database = new CameraDataSource({
  type: 'postgres',
  host: process.env.POSTGRES_HOST ?? '127.0.0.1',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  connectTimeoutMS: 2000,
  username: 'camera',
  database: 'camera',
  password: process.env.POSTGRES_PASSWORD ?? 'camera-demo',
  entities: [Camera],
  synchronize: false,
  migrations: [
    CreateCameras1760000000000,
    AddCameraStatusAndEvents1760000001000,
    PreserveDeletedCameraEvents1760000002000,
    AddCameraCheckpoint1760000003000,
    CreateCameraLocations1760000004000,
    CreateUsersAndSessions1760000005000,
  ],
  migrationsRun: true,
  migrationsTransactionMode: 'all',
  logger: new MigrationLogger(['schema']),
});
