import type { Camera } from '../cameras/camera.entity';
import type { ConnectionSecrets } from '../cameras/connection';
import type { MediaMTX } from '../streams/mediamtx';
import { allowedRtspHost } from '../diagnostics/rtsp-host';
import { diagnoseRtsp } from '../diagnostics/rtsp-diagnostics';

export function healthProbeMode(value = process.env.HEALTH_PROBE_MODE ?? 'direct') {
  if (value === 'direct' || value === 'mediamtx') return value;
  throw new Error('HEALTH_PROBE_MODE phải có giá trị direct hoặc mediamtx.');
}

export async function probeCameraHealth(
  camera: Camera,
  media: Pick<MediaMTX, 'checkManagedPath' | 'isManagedPathReady'>,
  secrets: Pick<ConnectionSecrets, 'source'>,
  mode: ReturnType<typeof healthProbeMode>,
  diagnose = diagnoseRtsp,
) {
  if (camera.rtsp_sub_url && await media.isManagedPathReady(camera.stream_path + '_sub')) {
    return { success: true, code: undefined };
  }
  let code = 'MEDIAMTX_FAILED';
  const checkSource = mode === 'direct' ? async () => {
    const hostname = new URL(camera.rtsp_main_url).hostname.replace(/^\[|\]$/g, '');
    if (!allowedRtspHost(hostname, camera.brand)) {
      code = 'RTSP_ERROR';
      return false;
    }
    const source = secrets.source(camera.rtsp_main_url, camera);
    const result = await diagnose(source, undefined, 8000);
    code = result.code;
    // A successful DESCRIBE with any video track shows the camera is alive.
    return result.success || result.code === 'UNSUPPORTED_CODEC';
  } : undefined;
  const success = await media.checkManagedPath(camera.stream_path + '_main', checkSource);
  return { success, code: success === false ? code : undefined };
}
