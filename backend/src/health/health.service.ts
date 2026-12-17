import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { database } from '../database';
import { MediaMTX } from '../streams/mediamtx';

@Injectable()
export class HealthService {
  constructor(private readonly media: MediaMTX) {}

  async health() {
    try {
      await Promise.all([database.query('SELECT 1'), this.media.ping()]);
    } catch {
      throw new ServiceUnavailableException({ code: 'SERVICE_UNAVAILABLE', safeMessage: 'PostgreSQL hoặc MediaMTX đang không khả dụng.' });
    }
    return { status: 'ok' };
  }
}
