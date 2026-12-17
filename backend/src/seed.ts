import { Brand, Camera } from './cameras/camera.entity';
import { ConnectionSecrets } from './cameras/connection';
import { MediaMTX } from './streams/mediamtx';
import { PathSyncService } from './streams/path-sync.service';
import { database } from './database';
import { CameraStatus } from './health/camera-health-state';
import { addCameraEvent } from './events/camera-events';
import { In } from 'typeorm';
import { ensureCameraLocation } from './locations/locations.service';

const targets = [
  { name: 'Công ty Dược', checkpoints: ['Cổng chính', 'Sảnh tiếp tân', 'Kho dược', 'Bãi xe', 'Lối xuất hàng'] },
  { name: 'Công ty Nội thất', checkpoints: ['Cổng chính', 'Showroom', 'Xưởng sản xuất', 'Kho nội thất', 'Bãi xe'] },
];

async function seed() {
  const service = new PathSyncService(database, new MediaMTX(), new ConnectionSecrets());
  await database.initialize();
  try {
    const source = new URL(process.env.FAKE_RTSP_BASE_URL ?? 'rtsp://mediamtx:8554/');
    await database.transaction(async transaction => {
      await transaction.query('SELECT pg_advisory_xact_lock(83710, 2)');
      const repository = transaction.getRepository(Camera);
      const cameras = Array.from({ length: 10 }, (_, offset) => {
        const index = offset + 1;
        const suffix = String(index).padStart(12, '0');
        const id = 'ca000000-0000-4000-8000-' + suffix;
        const target = targets[Math.floor(offset / 5)];
        return repository.create({
          id,
          name: 'Camera giả ' + index,
          location_group: target.name,
          checkpoint: target.checkpoints[offset % 5],
          brand: Brand.Fake,
          rtsp_main_url: new URL('cam' + index + '_main', source).href,
          rtsp_sub_url: new URL('cam' + index + '_sub', source).href,
          username: null,
          password_encrypted: null,
          stream_path: 'camera_' + id.replaceAll('-', ''),
          enabled: true,
          status: CameraStatus.Connecting,
          last_status_change_at: new Date(),
          sort_order: index,
        });
      });
      const existing = await repository.find({ select: { id: true }, where: { id: In(cameras.map(camera => camera.id)) } });
      const ids = new Set(existing.map(camera => camera.id));
      const pending = cameras.filter(camera => !ids.has(camera.id));
      if (!pending.length) return;
      for (const camera of pending) await ensureCameraLocation(transaction, camera.location_group, camera.checkpoint);
      const inserted = await repository.createQueryBuilder().insert().values(pending).orIgnore().returning('id').execute();
      for (const { id } of inserted.raw as { id: string }[]) await addCameraEvent(transaction, id, 'added');
    });
    await service.reconcile();
    console.log('Đã tạo dữ liệu camera mẫu.');
  } finally {
    await database.destroy();
  }
}

void seed().catch(() => {
  console.error('Không thể tạo dữ liệu mẫu. Hãy kiểm tra PostgreSQL, CAMERA_ENCRYPTION_KEY và MediaMTX.');
  process.exitCode = 1;
});
