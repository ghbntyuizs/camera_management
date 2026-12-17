import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { CameraEventType } from './camera-events';

@Injectable()
export class EventsService {
  constructor(private readonly dataSource: DataSource) {}

  async summary() {
    const [summary] = await this.dataSource.query(`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE enabled AND status = 'online')::int AS online,
        count(*) FILTER (WHERE enabled AND status = 'offline')::int AS offline,
        count(*) FILTER (WHERE enabled AND status = 'connecting')::int AS connecting,
        count(*) FILTER (WHERE enabled AND status = 'unknown')::int AS unknown,
        count(*) FILTER (WHERE NOT enabled)::int AS disabled
      FROM cameras
    `);
    return summary;
  }

  async events(cameraId: string | undefined, type: CameraEventType | undefined, page: number, pageSize: number) {
    const filter = 'WHERE ($1::uuid IS NULL OR camera_id = $1 OR deleted_camera_id = $1) AND ($2::text IS NULL OR type = $2)';
    const params = [cameraId ?? null, type ?? null];
    return this.dataSource.transaction('REPEATABLE READ', async transaction => {
      const [{ total }] = await transaction.query('SELECT count(*)::int AS total FROM camera_events ' + filter, params);
      const items = await transaction.query(`
        SELECT id, coalesce(camera_id, deleted_camera_id) AS camera_id, type, message, created_at
        FROM camera_events ${filter} ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4
      `, [...params, pageSize, (page - 1) * pageSize]);
      return { items, total, page, pageSize };
    });
  }
}
