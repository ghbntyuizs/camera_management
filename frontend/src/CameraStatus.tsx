import type { Camera } from './api';

export function StatusLabel({ camera }: { camera: Camera }) {
  const status = camera.enabled ? camera.status : 'disabled';
  const labels = {
    online: 'Đang trực tuyến', offline: 'Mất kết nối', connecting: 'Đang kết nối',
    disabled: 'Đã tắt', unknown: 'Chưa xác định',
  };
  return <span className="camera-status" data-status={status}><i aria-hidden="true" />{labels[status]}</span>;
}

export function lastSeenLabel(value: string | null, now: number) {
  if (!value) return 'chưa ghi nhận';
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60000));
  return minutes === 0 ? 'chưa đầy một phút trước' : `${minutes} phút trước`;
}
