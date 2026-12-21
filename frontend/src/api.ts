import { retrySeconds, type Role } from './auth-helpers';

export type Brand = 'tapo' | 'hikvision' | 'dahua' | 'imou' | 'other' | 'fake';
export type CameraStatus = 'unknown' | 'connecting' | 'online' | 'offline';
export type CameraSummary = Record<CameraStatus | 'disabled' | 'total', number>;

export interface Checkpoint {
  id: string;
  name: string;
  cameraCount: number;
}

export interface Target extends Checkpoint {
  checkpoints: Checkpoint[];
}

export interface Camera {
  id: string;
  name: string;
  location_group: string | null;
  checkpoint: string | null;
  enabled: boolean;
  has_sub_stream: boolean;
  brand: Brand;
  rtsp_main_url?: string;
  rtsp_sub_url?: string | null;
  username?: string | null;
  sort_order: number;
  status: CameraStatus;
  last_seen_at: string | null;
}

export const eventLabels = {
  online: 'Đã kết nối', offline: 'Mất kết nối', added: 'Đã thêm', updated: 'Đã sửa',
  deleted: 'Đã xóa', enabled: 'Đã bật', disabled: 'Đã tắt', sync_repaired: 'Đã khôi phục luồng',
};
export type CameraEventType = keyof typeof eventLabels;
export interface CameraEvent {
  id: string;
  camera_id: string;
  type: CameraEventType;
  message: string;
  created_at: string;
}

export interface CameraInput {
  name: string;
  location_group: string | null;
  checkpoint: string | null;
  brand: Brand;
  rtsp_main_url: string;
  rtsp_sub_url: string | null;
  username?: string | null;
  password: string;
}

export interface ConnectionResult {
  success: boolean;
  reason: string;
  code?: string;
  direct_code?: string;
  main?: ConnectionResult;
  sub?: ConnectionResult;
}
type ConnectionInput = Partial<Pick<CameraInput, 'rtsp_main_url' | 'rtsp_sub_url' | 'username' | 'password' | 'brand'>>
  & { camera_id?: string; stream?: 'main' | 'sub' };

export interface Stream {
  path: string;
  webrtc_url: string;
  hls_url: string;
}

export interface StreamInfo {
  main: Stream;
  sub: Stream;
}

export const sessionExpiredEvent = 'camera-session-expired';
export const expireSession = () => window.dispatchEvent(new Event(sessionExpiredEvent));

export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retryAfter = 0) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    signal: AbortSignal.timeout(20000),
    ...options,
  });
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login' && !options.signal?.aborted) expireSession();
    const body = await response.json().catch(() => null);
    const code = typeof body?.code === 'string' ? body.code : undefined;
    throw new ApiRequestError(typeof body?.message === 'string' && typeof body?.code === 'string'
      ? body.message : 'Không thể hoàn tất yêu cầu.', response.status, code,
      response.status === 429 ? retrySeconds(response.headers.get('Retry-After')) : 0);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export type AuthUser = { id: string; username: string; display_name: string; role: Role; must_change_password: boolean };
type AuthSession = { user: AuthUser; expires_at: string };
function authPost<T>(route: string, body?: object) {
  return request<T>('/auth/' + route, {
    method: 'POST',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
}
export const authApi = {
  me: (signal: AbortSignal) => request<AuthSession>('/auth/me', { signal, cache: 'no-store' }),
  login: (username: string, password: string) => authPost<AuthSession>('login', { username, password }),
  logout: () => authPost<void>('logout'),
  changePassword: (current_password: string, new_password: string) =>
    authPost<void>('change-password', { current_password, new_password }),
};

export function getCameras(signal: AbortSignal) {
  return request<Camera[]>('/cameras', { signal });
}

export function getCameraSummary(signal: AbortSignal) {
  return request<CameraSummary>('/cameras/summary', { signal });
}

export const getTargets = (signal: AbortSignal) => request<Target[]>('/targets', { signal });

export function writeLocation(method: 'POST' | 'PATCH' | 'DELETE', path: string, name?: string) {
  return request<{ id: string; name: string } | undefined>('/targets' + path, {
    method,
    headers: name === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: name === undefined ? undefined : JSON.stringify({ name }),
  });
}

export function getEvents(camera: string, type: string, page: number, signal: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (camera) params.set('cameraId', camera);
  if (type) params.set('type', type);
  return request<{ items: CameraEvent[]; total: number; pageSize: number }>('/events?' + params, { signal });
}

export function getStreamInfo(id: string, signal: AbortSignal) {
  return request<StreamInfo>('/cameras/' + encodeURIComponent(id) + '/stream-info', { signal });
}

function write<T>(path: string, method: string, body?: object, signal?: AbortSignal) {
  return request<T>('/cameras' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined, ...(signal ? { signal } : {}) });
}

export const saveCamera = (input: CameraInput, id?: string) =>
  write<Camera>(id ? '/' + encodeURIComponent(id) : '', id ? 'PATCH' : 'POST', input);
export const toggleCamera = (id: string, enabled: boolean) =>
  write<Camera>('/' + encodeURIComponent(id) + '/enabled', 'PATCH', { enabled });
export const deleteCamera = (id: string) => write<void>('/' + encodeURIComponent(id), 'DELETE');
export const checkCamera = (input: ConnectionInput) =>
  write<ConnectionResult>('/test-connection', 'POST', input, AbortSignal.timeout(30000));
