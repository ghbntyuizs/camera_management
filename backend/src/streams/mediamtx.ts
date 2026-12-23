import { ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Camera } from '../cameras/camera.entity';
import type { ConnectionSecrets } from '../cameras/connection';
import { matchesPath, type ConfiguredPath, type PathChange, type PathConfig } from './path-reconciliation';
import { supportsWebRtcVideo } from '../diagnostics/rtsp-sdp';
import type { MediaProbe } from '../diagnostics/rtsp-diagnostics';

const api = new URL(process.env.MEDIAMTX_API_URL ?? 'http://127.0.0.1:9997');
const hls = (process.env.PUBLIC_HLS_URL ?? 'http://127.0.0.1:8888').replace(/\/$/, '');
const webrtc = (process.env.PUBLIC_WEBRTC_URL ?? 'http://127.0.0.1:8889').replace(/\/$/, '');

function pullConfig(source: string, startTimeout = '10s'): PathConfig {
  return { source, sourceOnDemand: true, sourceOnDemandStartTimeout: startTimeout, rtspTransport: 'tcp' };
}

export class MediaMTX {
  private async request(path: string, method = 'GET', body?: unknown, allowMissing = false, deadline?: AbortSignal) {
    try {
      const response = await fetch(new URL('/v3/' + path, api), {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: deadline ? AbortSignal.any([deadline, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
      });
      if ((!response.ok && !(allowMissing && response.status === 404))) {
        await response.body?.cancel();
        throw new Error();
      }
      return response;
    } catch {
      throw new ServiceUnavailableException({ code: 'SERVICE_UNAVAILABLE', safeMessage: 'Không thể điều khiển MediaMTX hoặc MediaMTX từ chối cấu hình luồng.' });
    }
  }

  async configuredPaths(deadline?: AbortSignal): Promise<ConfiguredPath[]> {
    const paths: ConfiguredPath[] = [];
    let page = 0;
    let pageCount = 1;
    while (page < pageCount) {
      const response = await this.request('config/paths/list?itemsPerPage=100&page=' + page, 'GET', undefined, false, deadline);
      const result = await response.json() as { items: ConfiguredPath[]; pageCount: number };
      paths.push(...result.items);
      pageCount = result.pageCount;
      page++;
    }
    return paths;
  }

  desiredPaths(camera: Camera, secrets: ConnectionSecrets): [string, PathConfig][] {
    return [
      [camera.stream_path + '_main', pullConfig(secrets.source(camera.rtsp_main_url, camera))],
      [camera.stream_path + '_sub', pullConfig(secrets.source(camera.rtsp_sub_url ?? camera.rtsp_main_url, camera))],
    ];
  }

  async applyPathChange(change: PathChange, deadline?: AbortSignal): Promise<void> {
    const method = { delete: 'DELETE', add: 'POST', patch: 'PATCH' }[change.action];
    const response = await this.request(
      'config/paths/' + change.action + '/' + change.name, method,
      'config' in change ? change.config : undefined, change.action === 'delete', deadline,
    );
    await response.body?.cancel();
  }
  async ping() {
    const response = await this.request('paths/list?itemsPerPage=1');
    await response.body?.cancel();
  }

  async remove(path: string): Promise<void> {
    await this.applyPathChange({ action: 'delete', name: path });
  }

  private async set(path: string, config: PathConfig, force = false): Promise<void> {
    const response = await this.request('config/paths/get/' + path, 'GET', undefined, true);
    const exists = response.ok;
    if (exists) {
      const current = await response.json() as PathConfig;
      if (!force && matchesPath(current, config)) return;
    } else {
      await response.body?.cancel();
    }
    await this.applyPathChange({ action: exists ? 'patch' : 'add', name: path, config });
  }

  async sync(camera: Camera, secrets: ConnectionSecrets, enabled = camera.enabled, force = false): Promise<void> {
    const main = camera.stream_path + '_main';
    const sub = camera.stream_path + '_sub';
    if (!enabled) {
      await this.remove(main);
      await this.remove(sub);
      return;
    }
    for (const [name, config] of this.desiredPaths(camera, secrets)) await this.set(name, config, force);
  }

  async probe(source: string, deadline: AbortSignal, requireVideo = false): Promise<MediaProbe> {
    const path = 'probe_' + Date.now() + '_' + randomUUID().replaceAll('-', '');
    try {
      await this.applyPathChange({ action: 'add', name: path, config: pullConfig(source, '9s') }, deadline);
      const described = await this.describe(path, 10000, deadline);
      if (!described.success || !requireVideo) return described;
      return await this.waitForProbeVideo(path, deadline);
    } finally {
      await this.remove(path);
    }
  }

  private async waitForProbeVideo(path: string, deadline: AbortSignal): Promise<MediaProbe> {
    while (!deadline.aborted) {
      const response = await this.request('paths/get/' + path, 'GET', undefined, true, deadline);
      if (!response.ok) {
        await response.body?.cancel();
        return { success: false };
      }
      const state = await response.json() as {
        ready?: boolean;
        inboundBytes?: number;
        bytesReceived?: number;
        tracks?: string[];
        tracks2?: Array<{ codec: string; codecProps?: { width?: number; height?: number } }>;
      };
      const tracks = state.tracks2 ?? state.tracks?.map(codec => ({ codec, codecProps: undefined })) ?? [];
      const track = tracks.find(({ codec }) => supportsWebRtcVideo(codec));
      if (!state.ready || !track) return { success: false };
      if ((state.inboundBytes ?? state.bytesReceived ?? 0) > 0) {
        return { success: true, video: { codec: track.codec, width: track.codecProps?.width, height: track.codecProps?.height } };
      }
      await sleep(200, undefined, { signal: deadline });
    }
    return { success: false };
  }

  async isManagedPathReady(path: string): Promise<boolean> {
    const response = await this.request('paths/get/' + path, 'GET', undefined, true);
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    return (await response.json() as { ready?: boolean }).ready === true;
  }

  async checkManagedPath(path: string, checkSource?: () => Promise<boolean>): Promise<boolean | undefined> {
    const configured = async () => {
      const response = await this.request('config/paths/get/' + path, 'GET', undefined, true);
      await response.body?.cancel();
      return response.ok;
    };
    if (!await configured()) return undefined;
    if (await this.isManagedPathReady(path)) return true;
    if (await (checkSource ? checkSource() : this.describe(path, 8000).then(result => result.success))) return true;
    // A MediaMTX restart or path removal is not a camera failure.
    return await configured() ? false : undefined;
  }

  private describe(path: string, timeoutMs = 10000, signal?: AbortSignal): Promise<{ success: boolean; reason: string }> {
    const rtspPort = Number(process.env.MEDIAMTX_RTSP_PORT ?? 8554);
    return new Promise(resolve => {
      const socket = createConnection({ host: api.hostname, port: rtspPort });
      const finish = (success: boolean, reason: string) => {
        clearTimeout(deadline);
        signal?.removeEventListener('abort', timedOut);
        socket.destroy();
        resolve({ success, reason });
      };
      const timedOut = () => finish(false, 'Camera không cấp luồng trong thời gian chờ.');
      const deadline = setTimeout(timedOut, timeoutMs);
      let response = '';
      socket.on('connect', () => {
        socket.write(`DESCRIBE rtsp://${api.hostname}:${rtspPort}/${path} RTSP/1.0\r\nCSeq: 1\r\nAccept: application/sdp\r\n\r\n`);
      });
      socket.on('data', data => {
        response += data.toString('ascii');
        const status = /^RTSP\/1\.0 (\d{3})\b/.exec(response);
        if (!status && response.length < 1024) return;
        if (status?.[1] === '200') finish(true, 'Luồng RTSP đã sẵn sàng.');
        else finish(false, 'Không đọc được luồng RTSP từ camera.');
      });
      socket.on('error', () => finish(false, 'Không kết nối được tới cổng RTSP của MediaMTX.'));
      socket.on('end', () => finish(false, 'MediaMTX đóng yêu cầu RTSP trước khi luồng sẵn sàng.'));
      if (signal?.aborted) timedOut();
      else signal?.addEventListener('abort', timedOut, { once: true });
    });
  }

  streamInfo(camera: Camera) {
    const urls = (suffix: string) => {
      const path = camera.stream_path + suffix;
      return { path, webrtc_url: `${webrtc}/${path}/whep`, hls_url: `${hls}/${path}/index.m3u8` };
    };
    return {
      id: camera.id,
      has_sub_stream: Boolean(camera.rtsp_sub_url),
      main: urls('_main'),
      sub: camera.rtsp_sub_url ? urls('_sub') : urls('_main'),
    };
  }
}
