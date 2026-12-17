import type { DataSource, Repository } from 'typeorm';
import { Camera } from './camera.entity';

export function withCameraWriteLock<T>(database: DataSource, operation: (repository: Repository<Camera>) => Promise<T>): Promise<T> {
  return database.transaction(async transaction => {
    await transaction.query('SELECT pg_advisory_xact_lock(83710, 2)');
    return operation(transaction.getRepository(Camera));
  });
}
