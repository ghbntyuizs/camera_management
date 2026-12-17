import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

export const eventMessages = {
  online: 'Camera đã kết nối.',
  offline: 'Camera mất kết nối.',
  added: 'Đã thêm camera.',
  updated: 'Đã cập nhật camera.',
  deleted: 'Đã xóa camera.',
  enabled: 'Đã bật camera.',
  disabled: 'Đã tắt camera.',
  sync_repaired: 'Đã khôi phục cấu hình luồng.',
};
export type CameraEventType = keyof typeof eventMessages;

export async function addCameraEvent(manager: EntityManager, cameraId: string, type: CameraEventType) {
  await manager.query(
    'INSERT INTO camera_events (id, camera_id, deleted_camera_id, type, message) VALUES ($1,$2,$3,$4,$5)',
    [randomUUID(), type === 'deleted' ? null : cameraId, type === 'deleted' ? cameraId : null, type, eventMessages[type]],
  );
}
