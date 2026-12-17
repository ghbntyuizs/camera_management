import { BadRequestException, Injectable } from '@nestjs/common';
import type { TestConnectionInput } from '../cameras/camera.dto';
import { CamerasService } from '../cameras/cameras.service';
import { ConnectionSecrets } from '../cameras/connection';
import { MediaMTX } from '../streams/mediamtx';
import { confirmRtsp, diagnoseRtsp } from './rtsp-diagnostics';

@Injectable()
export class ConnectionTestService {
  constructor(
    private readonly cameras: CamerasService,
    private readonly secrets: ConnectionSecrets,
    private readonly media: MediaMTX,
  ) {}

  async testConnection(input: TestConnectionInput) {
    // Leave time for deleting the temporary path before returning the diagnostic.
    const deadline = AbortSignal.timeout(11500);
    const saved = input.camera_id ? await this.cameras.find(input.camera_id) : undefined;
    const brand = input.brand ?? saved?.brand;
    if (input.stream === 'sub') {
      const url = input.rtsp_sub_url === undefined ? saved?.rtsp_sub_url : input.rtsp_sub_url;
      if (!url) throw new BadRequestException({ code: 'SUB_STREAM_MISSING', safeMessage: 'Chưa có URL luồng nhẹ để kiểm tra.' });
      const connection = this.secrets.normalize({ ...input, rtsp_main_url: url, rtsp_sub_url: null }, saved, brand);
      return this.checkStream(this.secrets.source(connection.rtsp_main_url, connection), deadline);
    }
    const connection = this.secrets.normalize(input.stream === 'main' ? { ...input, rtsp_sub_url: null } : input, saved, brand);
    const mainCheck = this.checkStream(this.secrets.source(connection.rtsp_main_url, connection), deadline);
    if (!connection.rtsp_sub_url) return mainCheck;
    const [main, sub] = await Promise.all([
      mainCheck, this.checkStream(this.secrets.source(connection.rtsp_sub_url, connection), deadline),
    ]);
    const primary = !main.success ? main : !sub.success ? sub : main;
    return {
      ...primary,
      reason: !main.success ? 'Luồng nét: ' + main.reason : !sub.success ? 'Luồng nhẹ: ' + sub.reason : 'Cả hai luồng RTSP đều kết nối được.',
      main,
      sub,
    };
  }

  private async checkStream(source: string, deadline: AbortSignal) {
    let addressValidated = false;
    const direct = await diagnoseRtsp(source, () => { addressValidated = true; });
    return confirmRtsp(direct, addressValidated, requireVideo => this.media.probe(source, deadline, requireVideo));
  }
}
