import { ConflictException, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { DataSource, type Repository } from 'typeorm';
import { Camera } from '../cameras/camera.entity';
import { withCameraWriteLock } from '../cameras/camera-write-lock';
import { ConnectionSecrets } from '../cameras/connection';
import { addCameraEvent } from '../events/camera-events';
import { MediaMTX } from './mediamtx';
import { planPathChanges } from './path-reconciliation';

@Injectable()
export class PathSyncService implements OnModuleDestroy {
  private readonly logger = new Logger(PathSyncService.name);
  private reconcileTimer?: NodeJS.Timeout;
  private reconciling = false;

  constructor(private readonly dataSource: DataSource, private readonly media: MediaMTX, private readonly secrets: ConnectionSecrets) {}

  async reconcile(clearAbandonedProbes = false) {
    const failure = await withCameraWriteLock(this.dataSource, repository => this.reconcilePaths(repository, clearAbandonedProbes));
    if (failure) throw failure.error;
  }

  startPeriodicReconcile() {
    if (this.reconcileTimer) return;
    const seconds = Number(process.env.RECONCILE_INTERVAL_SEC ?? 20);
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 2147483) {
      throw new Error('RECONCILE_INTERVAL_SEC phải là số nguyên dương trong phạm vi cho phép.');
    }
    this.reconcileTimer = setInterval(() => void this.reconcilePeriodically(), seconds * 1000);
    this.reconcileTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.reconcileTimer);
  }

  private async reconcilePeriodically() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const failure = await this.dataSource.transaction(async transaction => {
        await transaction.query("SET LOCAL statement_timeout = '8s'");
        const [{ locked }] = await transaction.query('SELECT pg_try_advisory_xact_lock(83710, 2) AS locked');
        if (locked) return this.reconcilePaths(transaction.getRepository(Camera), false, AbortSignal.timeout(8000));
      });
      if (failure) throw failure.error;
    } catch {
      this.logger.warn('Không thể đồng bộ camera với MediaMTX. Sẽ thử lại ở chu kỳ sau.');
    } finally {
      this.reconciling = false;
    }
  }

  private async reconcilePaths(repository: Repository<Camera>, clearLegacyProbes: boolean, deadline?: AbortSignal) {
    let restored = 0;
    let failure: { error: unknown } | undefined;
    const cameras = await repository.findBy({ enabled: true });
    const ids = new Map(cameras.map(camera => [camera.stream_path, camera.id]));
    const repaired = new Set<string>();
    try {
      const desired = new Map(cameras.flatMap(camera => this.media.desiredPaths(camera, this.secrets)));
      const actual = await this.media.configuredPaths(deadline);
      for (const change of planPathChanges(desired, actual, Date.now(), clearLegacyProbes)) {
        await this.media.applyPathChange(change, deadline);
        if (change.action === 'add') restored++;
        if (change.action !== 'delete') {
          const id = ids.get(change.name.replace(/_(main|sub)$/, ''));
          if (id) repaired.add(id);
        }
      }
    } catch (error) {
      failure = { error };
    }
    for (const id of repaired) await addCameraEvent(repository.manager, id, 'sync_repaired');
    if (restored > 0) this.logger.log(`Đã khôi phục ${restored} đường dẫn luồng.`);
    return failure;
  }

  streamInfo(camera: Camera) {
    if (!camera.enabled) throw new ConflictException({ code: 'CAMERA_DISABLED', safeMessage: 'Camera đang tắt.' });
    return this.media.streamInfo(camera);
  }
}
