import { lookup } from 'node:dns/promises';
import { createConnection, type Socket } from 'node:net';
import { blockedAddress } from './rtsp-host';
import { rtspAuthorization } from './rtsp-auth';
import { analyzeSdp } from './rtsp-sdp';

const reasons = {
  DNS_FAILED: 'Không phân giải được máy chủ. Kiểm tra tên máy chủ hoặc DNS.',
  HOST_TIMEOUT: 'Máy chủ không phản hồi. Kiểm tra IP, mạng nội bộ và cách ly thiết bị.',
  CONNECTION_REFUSED: 'Cổng RTSP từ chối kết nối. Kiểm tra số cổng và bật RTSP.',
  AUTH_REQUIRED: 'Camera yêu cầu xác thực. Nhập tên đăng nhập và mật khẩu RTSP.',
  AUTH_FAILED: 'Camera từ chối xác thực. Kiểm tra tài khoản RTSP và mật khẩu.',
  PATH_NOT_FOUND: 'Không tìm thấy luồng RTSP. Kiểm tra đường dẫn của luồng.',
  UNSUPPORTED_CODEC: 'Định dạng nén hình ảnh không phát được qua WebRTC. Chọn luồng H.264 trên camera.',
  NO_VIDEO_TRACK: 'Luồng RTSP thiếu kênh hình ảnh. Kiểm tra cấu hình luồng.',
  RTSP_ERROR: 'Phản hồi RTSP không hợp lệ. Kiểm tra thiết bị và URL RTSP.',
  MEDIAMTX_FAILED: 'Camera trả mô tả luồng hợp lệ nhưng MediaMTX không kéo được luồng. Kiểm tra MediaMTX và cấu hình RTSP.',
  OK: 'Kết nối RTSP thành công.',
};

type Code = keyof typeof reasons;
type Detail = { host: string; port: number; codec?: string; has_audio?: boolean; width?: number; height?: number; latency_ms?: number; rtsp_status?: number };
export type Diagnosis = {
  success: boolean; code: Code; reason: string; detail: Detail;
  direct_code?: Code;
  verified_by?: 'mediamtx';
};

export type MediaProbe = { success: boolean; video?: { codec: string; width?: number; height?: number } };

export async function confirmRtsp(
  direct: Diagnosis,
  addressValidated: boolean,
  probe: (requireVideo: boolean) => Promise<MediaProbe>,
): Promise<Diagnosis> {
  const fallback = addressValidated && ['CONNECTION_REFUSED', 'HOST_TIMEOUT', 'AUTH_FAILED'].includes(direct.code);
  if (!direct.success && !fallback) return direct;
  try {
    const result = await probe(fallback);
    if (fallback && result.success && result.video) {
      return {
        ...diagnosis('OK', { ...direct.detail, ...result.video }, 'MediaMTX nhận được luồng hình ảnh.'),
        direct_code: direct.code,
        verified_by: 'mediamtx',
      };
    }
    if (direct.success && result.success) return { ...direct, verified_by: 'mediamtx' };
  } catch {
    // The temporary path may fail even when the direct request succeeded.
  }
  return direct.success ? diagnosis('MEDIAMTX_FAILED', direct.detail) : direct;
}

export function diagnosis(code: Code, detail: Detail, reason = reasons[code]): Diagnosis {
  return { success: code === 'OK', code, reason, detail };
}

export function classifyNetworkError(code?: string): Code {
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'DNS_FAILED';
  if (code === 'ECONNREFUSED') return 'CONNECTION_REFUSED';
  if (['ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code ?? '')) return 'HOST_TIMEOUT';
  return 'RTSP_ERROR';
}

export function classifyRtspStatus(status: number, hasCredentials: boolean): Code {
  if (status === 200) return 'OK';
  if (status === 401) return hasCredentials ? 'AUTH_FAILED' : 'AUTH_REQUIRED';
  if (status === 404) return 'PATH_NOT_FOUND';
  return 'RTSP_ERROR';
}

const maxResponseBytes = 128 * 1024;

export function diagnoseRtsp(source: string, onAddressValidated?: () => void, timeoutMs = 5000): Promise<Diagnosis> {
  const url = new URL(source);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port || 554);
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  url.username = '';
  url.password = '';
  const uri = url.href;
  const started = performance.now();

  return new Promise(resolve => {
    let finished = false;
    let socket: Socket | undefined;
    const finish = (code: Code, extra: Partial<Detail> = {}, reason?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve(diagnosis(code, { host, port, latency_ms: Math.round(performance.now() - started), ...extra }, reason));
    };
    const timer = setTimeout(() => finish('HOST_TIMEOUT'), timeoutMs);

    const connect = async () => {
      const addresses = await lookup(host, { all: true });
      if (finished) return;
      if (!addresses.length) return finish('DNS_FAILED');
      if (addresses.some(({ address }) => blockedAddress(address))) {
        return finish('RTSP_ERROR', {}, 'Tên máy chủ trỏ đến địa chỉ nội bộ bị chặn.');
      }
      onAddressValidated?.();
      const target = addresses.find(({ family }) => family === 4) ?? addresses[0];
      socket = createConnection({ host: target.address, port, family: target.family });
      let buffer = Buffer.alloc(0);
      let cseq = 0;

      const describe = (authorization?: string) => {
        cseq++;
        const auth = authorization ? `Authorization: ${authorization}\r\n` : '';
        socket!.write(`DESCRIBE ${uri} RTSP/1.0\r\nCSeq: ${cseq}\r\nUser-Agent: CameraHub/1.0\r\nAccept: application/sdp\r\n${auth}\r\n`);
      };

      socket.on('connect', () => describe());
      socket.on('error', (error: NodeJS.ErrnoException) => finish(classifyNetworkError(error.code)));
      socket.on('end', () => finish('RTSP_ERROR'));
      socket.on('data', chunk => {
        if (finished) return;
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length > maxResponseBytes) return finish('RTSP_ERROR');
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd < 0) return;
        const [statusLine, ...headers] = buffer.subarray(0, headerEnd).toString('latin1').split('\r\n');
        const status = Number(/^RTSP\/1\.0 (\d{3})\b/.exec(statusLine)?.[1]);
        const length = Number(headers.find(line => /^content-length:/i.test(line))?.split(':')[1].trim() ?? 0);
        if (!Number.isInteger(status) || !Number.isSafeInteger(length) || length < 0 || length > maxResponseBytes) {
          return finish('RTSP_ERROR');
        }
        const responseEnd = headerEnd + 4 + length;
        if (buffer.length < responseEnd) return;
        const body = buffer.subarray(headerEnd + 4, responseEnd).toString('utf8');
        buffer = buffer.subarray(responseEnd);

        if (status === 401 && cseq === 1 && username) {
          const challenges = headers.filter(line => /^www-authenticate:/i.test(line))
            .map(line => line.slice(line.indexOf(':') + 1).trim());
          const auth = rtspAuthorization(challenges, username, password, uri);
          if (auth) return describe(auth);
        }
        const code = classifyRtspStatus(status, Boolean(username));
        if (code !== 'OK') {
          return finish(code, { rtsp_status: status }, code === 'RTSP_ERROR' ? `Camera trả mã RTSP ${status}. Kiểm tra dịch vụ RTSP.` : undefined);
        }
        const { code: videoCode, ...video } = analyzeSdp(body);
        finish(videoCode, video);
      });
    };

    void connect().catch((error: NodeJS.ErrnoException) => finish(classifyNetworkError(error.code)));
  });
}
