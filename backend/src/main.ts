import 'reflect-metadata';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { setTimeout } from 'node:timers/promises';
import './auth/password';
import { CamerasService } from './cameras/cameras.service';
import { CameraEncryptionError } from './cameras/connection';
import { createApp } from './common/create-app';
import { database } from './database';
import { CameraHealthChecker } from './health/camera-health';
import { PathSyncService } from './streams/path-sync.service';

async function main() {
  await database.initialize();
  const [users] = await database.query('SELECT EXISTS (SELECT 1 FROM users) AS present');
  if (!users.present) {
    Logger.warn('Chưa có tài khoản. Hãy tạo quản trị viên bằng lệnh docker compose exec backend npm run user:create -- --username admin --role admin', 'CameraHub');
  }
  const app = await createApp();
  app.enableShutdownHooks();
  await app.get(CamerasService).verifyStoredPasswords();
  const paths = app.get(PathSyncService);
  for (let attempt = 1; ; attempt++) {
    try {
      await paths.reconcile(true);
      break;
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException) || attempt === 10) throw error;
      await setTimeout(1000);
    }
  }
  await app.get(CameraHealthChecker).start();
  await app.listen(Number(process.env.PORT ?? 3000), process.env.BIND_HOST ?? '127.0.0.1');
  paths.startPeriodicReconcile();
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
