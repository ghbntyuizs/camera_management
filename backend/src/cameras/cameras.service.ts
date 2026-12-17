import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { QueryFailedError, type Repository } from 'typeorm';
import { Brand, Camera } from './camera.entity';
import type { CreateCameraInput, TestConnectionInput, UpdateCameraInput } from './camera.dto';
import { ConnectionSecrets } from './connection';
import { database } from '../database';
import { MediaMTX } from '../streams/mediamtx';
import { planPathChanges } from '../streams/path-reconciliation';
import { confirmRtsp, diagnoseRtsp } from '../diagnostics/rtsp-diagnostics';
import { CameraHealthChecker } from '../health/camera-health';
import { CameraStatus } from '../health/camera-health-state';
import { addCameraEvent, type CameraEventType } from '../events/camera-events';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ensureCameraLocation } from '../locations/locations.service';

function present(camera: Camera, lastSeen = camera.last_seen_at) {
  const mask = (url: string | null) => {
    if (!url || !camera.username) return url;
    return url.replace('rtsp://', 'rtsp://' + encodeURIComponent(camera.username) + ':****@');
  };
  return {
    id: camera.id,
    name: camera.name,
    location_group: camera.location_group,
    checkpoint: camera.checkpoint,
    brand: camera.brand,
    rtsp_main_url: mask(camera.rtsp_main_url),
    rtsp_sub_url: mask(camera.rtsp_sub_url),
    username: camera.username,
    stream_path: camera.stream_path,
    has_sub_stream: Boolean(camera.rtsp_sub_url),
    enabled: camera.enabled,
    sort_order: camera.sort_order,
    created_at: camera.created_at,
    updated_at: camera.updated_at,
    status: camera.status,
    last_seen_at: lastSeen,
    last_status_change_at: camera.last_status_change_at,
  };
}

@Injectable()
export class CamerasService implements OnModuleDestroy {
  private readonly secrets = new ConnectionSecrets();
  private readonly media = new MediaMTX();
  private readonly healthChecker: CameraHealthChecker;
  private readonly logger = new Logger(CamerasService.name);
  private readonly repository = database.getRepository(Camera);
  private reconcileTimer?: NodeJS.Timeout;
  private reconciling = false;

  constructor(private readonly realtime: RealtimeGateway) {
    this.healthChecker = new CameraHealthChecker(this.media, this.secrets, camera => realtime.status(camera));
  }

  private serialized<T>(operation: (repository: Repository<Camera>) => Promise<T>): Promise<T> {
    return database.transaction(async transaction => {
      await transaction.query('SELECT pg_advisory_xact_lock(83710, 2)');
      return operation(transaction.getRepository(Camera));
    });
  }

  async reconcile(clearAbandonedProbes = false) {
    const failure = await this.serialized(repository => this.reconcilePaths(repository, clearAbandonedProbes));
    if (failure) throw failure.error;
  }

  async verifyStoredPasswords() {
    const cameras = await this.repository.find({ select: { password_encrypted: true } });
    for (const { password_encrypted } of cameras) {
      if (password_encrypted !== null) this.secrets.verifyStoredPassword(password_encrypted);
    }
  }

  startHealthChecks() {
    return this.healthChecker.start();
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
    this.healthChecker.stop();
  }

  private async reconcilePeriodically() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const failure = await database.transaction(async transaction => {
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

  async list() {
    const cameras = await this.repository.find({ order: { sort_order: 'ASC', name: 'ASC' } });
    return cameras.map(camera => present(camera, this.healthChecker.lastSeen(camera)));
  }

  async summary() {
    const [summary] = await database.query(`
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
    return database.transaction('REPEATABLE READ', async transaction => {
      const [{ total }] = await transaction.query('SELECT count(*)::int AS total FROM camera_events ' + filter, params);
      const items = await transaction.query(`
        SELECT id, coalesce(camera_id, deleted_camera_id) AS camera_id, type, message, created_at
        FROM camera_events ${filter} ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4
      `, [...params, pageSize, (page - 1) * pageSize]);
      return { items, total, page, pageSize };
    });
  }

  private async find(id: string, repository = this.repository, lock = false) {
    const camera = isUUID(id) ? await repository.findOne({
      where: { id }, lock: lock ? { mode: 'pessimistic_write' } : undefined,
    }) : null;
    if (!camera) throw new NotFoundException({ code: 'CAMERA_NOT_FOUND', safeMessage: 'Không tìm thấy camera.' });
    return camera;
  }

  async get(id: string) {
    const camera = await this.find(id);
    return present(camera, this.healthChecker.lastSeen(camera));
  }

  async create(input: CreateCameraInput) {
    if (input.checkpoint && !input.location_group) {
      throw new BadRequestException({ code: 'TARGET_REQUIRED', safeMessage: 'Chọn mục tiêu trước khi nhập checkpoint.' });
    }
    const result = await this.serialized(async repository => {
      await this.requireUniqueName(repository, input.name);
      const id = randomUUID();
      const camera = repository.create({
        ...this.secrets.normalize(input, undefined, input.brand),
        id,
        name: input.name,
        location_group: input.location_group || null,
        checkpoint: input.checkpoint || null,
        brand: input.brand ?? Brand.Other,
        enabled: input.enabled ?? true,
        status: input.enabled === false ? CameraStatus.Unknown : CameraStatus.Connecting,
        last_status_change_at: input.enabled === false ? null : new Date(),
        sort_order: input.sort_order ?? 0,
        stream_path: 'camera_' + id.replaceAll('-', ''),
      });
      await ensureCameraLocation(repository.manager, camera.location_group, camera.checkpoint);
      await this.save(repository, camera);
      if (camera.enabled) {
        await this.applyChange(
          async () => {
            await this.media.sync(camera, this.secrets);
            await addCameraEvent(repository.manager, id, 'added');
          },
          () => this.media.sync(camera, this.secrets, false),
        );
      } else await addCameraEvent(repository.manager, id, 'added');
      return present(camera);
    });
    this.realtime.changed('added', result.id);
    return result;
  }

  async update(id: string, input: UpdateCameraInput) {
    const { result, changed, statusChanged } = await this.serialized(async repository => {
      const previous = await this.find(id, repository, true);
      const target = input.location_group === undefined ? previous.location_group : input.location_group || null;
      if (input.checkpoint && !target) {
        throw new BadRequestException({ code: 'TARGET_REQUIRED', safeMessage: 'Chọn mục tiêu trước khi nhập checkpoint.' });
      }
      if (input.name !== undefined) await this.requireUniqueName(repository, input.name, id);
      const connection = this.secrets.normalize(input, previous, input.brand ?? previous.brand);
      const camera = repository.create({
        ...previous,
        ...connection,
        name: input.name ?? previous.name,
        location_group: target,
        checkpoint: !target ? null : input.checkpoint === undefined ? previous.checkpoint : input.checkpoint || null,
        brand: input.brand ?? previous.brand,
        enabled: input.enabled ?? previous.enabled,
        sort_order: input.sort_order ?? previous.sort_order,
      });
      const sourceChanged = Object.keys(connection).some(key => {
        const field = key as keyof typeof connection;
        return connection[field] !== previous[field];
      });
      const enabledChanged = camera.enabled !== previous.enabled;
      const metadataChanged = camera.name !== previous.name || camera.location_group !== previous.location_group
        || camera.checkpoint !== previous.checkpoint
        || camera.brand !== previous.brand || camera.sort_order !== previous.sort_order;
      if (!sourceChanged && !enabledChanged && !metadataChanged) {
        return { result: present(previous, this.healthChecker.lastSeen(previous)), changed: false };
      }
      if (enabledChanged || (camera.enabled && sourceChanged)) {
        const status = camera.enabled ? CameraStatus.Connecting : CameraStatus.Unknown;
        if (status !== previous.status) {
          camera.status = status;
          camera.last_seen_at = this.healthChecker.lastSeen(previous);
          camera.last_status_change_at = new Date();
        }
      }
      if (camera.location_group !== previous.location_group || camera.checkpoint !== previous.checkpoint) {
        await ensureCameraLocation(repository.manager, camera.location_group, camera.checkpoint);
      }
      await this.save(repository, camera);
      const recordEvents = async () => {
        if (sourceChanged || metadataChanged) await addCameraEvent(repository.manager, id, 'updated');
        if (enabledChanged) await addCameraEvent(repository.manager, id, camera.enabled ? 'enabled' : 'disabled');
      };
      if (enabledChanged || (camera.enabled && sourceChanged)) {
        await this.applyChange(
          async () => {
            await this.media.sync(camera, this.secrets, camera.enabled, sourceChanged);
            await recordEvents();
          },
          () => this.media.sync(previous, this.secrets, previous.enabled, sourceChanged),
        );
      } else await recordEvents();
      return { result: present(camera), changed: true, statusChanged: previous.status !== camera.status };
    });
    if (changed) this.realtime.changed('updated', id);
    if (statusChanged) this.realtime.status(result);
    return result;
  }

  async remove(id: string) {
    await this.serialized(async repository => {
      const camera = await this.find(id, repository, true);
      await this.applyChange(async () => {
        await this.media.sync(camera, this.secrets, false);
        await repository.delete(id);
        await addCameraEvent(repository.manager, id, 'deleted');
      }, () => this.media.sync(camera, this.secrets));
    });
    this.realtime.changed('deleted', id);
  }

  async streamInfo(id: string) {
    const camera = await this.find(id);
    if (!camera.enabled) throw new ConflictException({ code: 'CAMERA_DISABLED', safeMessage: 'Camera đang tắt.' });
    return this.media.streamInfo(camera);
  }

  async testConnection(input: TestConnectionInput) {
    // Leave time for deleting the temporary path before returning the diagnostic.
    const deadline = AbortSignal.timeout(11500);
    const saved = input.camera_id ? await this.find(input.camera_id) : undefined;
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

  async health() {
    try {
      await Promise.all([database.query('SELECT 1'), this.media.ping()]);
    } catch {
      throw new ServiceUnavailableException({ code: 'SERVICE_UNAVAILABLE', safeMessage: 'PostgreSQL hoặc MediaMTX đang không khả dụng.' });
    }
    return { status: 'ok' };
  }

  private async requireUniqueName(repository: Repository<Camera>, name: string, id?: string) {
    const match = await repository.findOneBy({ name });
    if (match && match.id !== id) throw new ConflictException({ code: 'CAMERA_NAME_EXISTS', safeMessage: 'Tên camera đã tồn tại.' });
  }

  private async save(repository: Repository<Camera>, camera: Camera) {
    try {
      await repository.save(camera);
    } catch (error) {
      if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23505') {
        throw new ConflictException({ code: 'CAMERA_NAME_EXISTS', safeMessage: 'Tên camera đã tồn tại.' });
      }
      throw error;
    }
  }

  private async applyChange(change: () => Promise<void>, restore: () => Promise<void>) {
    try {
      await change();
    } catch (error) {
      try {
        await restore();
      } catch {
        this.logger.error('Không thể hoàn tác cấu hình luồng. Hãy khởi động lại máy chủ để đồng bộ.');
      }
      throw error;
    }
  }
}
