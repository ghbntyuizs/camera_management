import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { ApiRequestError, expireSession, getCameras, getCameraSummary, getTargets, type Camera, type CameraSummary, type Target } from './api';

type Snapshot = { cameras: Camera[]; summary: CameraSummary; targets: Target[]; revision: number };
type Toast = { id: number; message: string };

export function useCameras() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState<string>();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const refresh = useRef(() => {});

  useEffect(() => {
    const lifetime = new AbortController();
    const settled = new Map<string, 'online' | 'offline'>();
    let running = false;
    let pending = false;
    let revision = 0;
    let toastId = 0;
    let delay = 1000;
    let timer: number | undefined;
    let socketRetry: number | undefined;
    const toastTimers = new Set<number>();

    function statusToasts(cameras: Camera[]) {
      const known = new Set<string>();
      for (const camera of cameras) {
        if (!camera.enabled) continue;
        known.add(camera.id);
        if (camera.status !== 'online' && camera.status !== 'offline') continue;
        const previous = settled.get(camera.id);
        settled.set(camera.id, camera.status);
        if (!revision || previous === camera.status || (!previous && camera.status === 'online')) continue;
        const message = camera.status === 'offline'
          ? `Camera ${camera.name} mất kết nối` : `Camera ${camera.name} đã kết nối lại`;
        const id = ++toastId;
        setToasts(current => [...current.slice(-5), { id, message }]);
        const timeout = window.setTimeout(() => {
          setToasts(current => current.filter(toast => toast.id !== id));
          toastTimers.delete(timeout);
        }, 8000);
        toastTimers.add(timeout);
      }
      for (const id of settled.keys()) if (!known.has(id)) settled.delete(id);
    }

    async function load() {
      if (lifetime.signal.aborted) return;
      if (running) {
        pending = true;
        return;
      }
      running = true;
      window.clearTimeout(timer);
      try {
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]);
        const [cameras, summary, targets] = await Promise.all([getCameras(signal), getCameraSummary(signal), getTargets(signal)]);
        if (lifetime.signal.aborted) return;
        statusToasts(cameras);
        setSnapshot({ cameras, summary, targets, revision: ++revision });
        setError(undefined);
        delay = 1000;
        timer = window.setTimeout(load, 15000);
      } catch (error) {
        if (lifetime.signal.aborted) return;
        setError(error instanceof ApiRequestError && error.status === 403
          ? error.message : 'Chưa đồng bộ được dữ liệu camera. Đang tự thử lại…');
        timer = window.setTimeout(load, delay);
        delay = Math.min(delay * 2, 8000);
      } finally {
        running = false;
        if (pending) {
          pending = false;
          void load();
        }
      }
    }

    const socket = io('/realtime', { reconnectionDelay: 1000, reconnectionDelayMax: 8000, timeout: 5000 });
    socket.on('connect', () => {
      window.clearTimeout(socketRetry);
      socketRetry = undefined;
    });
    socket.on('connect_error', error => {
      if (lifetime.signal.aborted) return;
      if (error.message === 'unauthorized') expireSession();
      if (error.message === 'unavailable' && socketRetry === undefined) {
        socketRetry = window.setTimeout(() => {
          socketRetry = undefined;
          if (!lifetime.signal.aborted) socket.connect();
        }, 2000);
      }
    });
    // Đợi bắt tay lại để socket bị thu hồi báo unauthorized trước một lần gọi API do chính việc ngắt socket.
    for (const event of ['connect', 'camera:status', 'camera:added', 'camera:updated', 'camera:deleted', 'locations:changed']) {
      socket.on(event, load);
    }
    refresh.current = load;
    void load();
    return () => {
      lifetime.abort();
      socket.disconnect();
      window.clearTimeout(timer);
      window.clearTimeout(socketRetry);
      for (const timeout of toastTimers) window.clearTimeout(timeout);
    };
  }, []);

  return { snapshot, error, toasts, reload: () => refresh.current() };
}
