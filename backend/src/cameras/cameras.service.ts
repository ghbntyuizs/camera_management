import type { Role } from '../auth/roles.decorator';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError, type Repository } from 'typeorm';
import { addCameraEvent } from '../events/camera-events';
import { CameraHealthChecker } from '../health/camera-health';
import { CameraStatus } from '../health/camera-health-state';
import { ensureCameraLocation } from '../locations/locations.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { MediaMTX } from '../streams/mediamtx';
import { Brand, Camera } from './camera.entity';
import type { CreateCameraInput, UpdateCameraInput } from './camera.dto';
import { CAMERA_REPOSITORY } from './camera.repository';
import { withCameraWriteLock } from './camera-write-lock';
import { ConnectionSecrets } from './connection';

export function present(camera: Camera, role: Role, lastSeen = camera.last_seen_at) {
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
    ...(role !== 'viewer' && {
      rtsp_main_url: mask(camera.rtsp_main_url), rtsp_sub_url: mask(camera.rtsp_sub_url),
      username: camera.username, stream_path: camera.stream_path,
    }),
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
export class CamerasService {
  private readonly logger = new Logger(CamerasService.name);

  constructor(
    private readonly dataSource: DataSource,
    @Inject(CAMERA_REPOSITORY) private readonly repository: Repository<Camera>,
    private readonly realtime: RealtimeGateway,
    private readonly secrets: ConnectionSecrets,
    private readonly media: MediaMTX,
    private readonly healthChecker: CameraHealthChecker,
  ) {}

  async verifyStoredPasswords() {
    const cameras = await this.repository.find({ select: { password_encrypted: true } });
    for (const { password_encrypted } of cameras) {
      if (password_encrypted !== null) this.secrets.verifyStoredPassword(password_encrypted);
    }
  }

  async list(role: Role) {
    const cameras = await this.repository.find({ order: { sort_order: 'ASC', name: 'ASC' } });
    return cameras.map(camera => present(camera, role, this.healthChecker.lastSeen(camera)));
  }

  async find(id: string, repository = this.repository, lock = false) {
    const camera = isUUID(id) ? await repository.findOne({
      where: { id }, lock: lock ? { mode: 'pessimistic_write' } : undefined,
    }) : null;
    if (!camera) throw new NotFoundException({ code: 'CAMERA_NOT_FOUND', safeMessage: 'Không tìm thấy camera.' });
    return camera;
  }

  async get(id: string, role: Role) {
    const camera = await this.find(id);
    return present(camera, role, this.healthChecker.lastSeen(camera));
  }

  async create(input: CreateCameraInput, role: Role) {
    if (input.checkpoint && !input.location_group) {
      throw new BadRequestException({ code: 'TARGET_REQUIRED', safeMessage: 'Chọn mục tiêu trước khi nhập checkpoint.' });
    }
    const result = await withCameraWriteLock(this.dataSource, async repository => {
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
      return present(camera, role);
    });
    this.realtime.changed('added', result.id);
    return result;
  }

  async update(id: string, input: UpdateCameraInput, role: Role) {
    const { result, changed, statusChanged } = await withCameraWriteLock(this.dataSource, async repository => {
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
        return { result: present(previous, role, this.healthChecker.lastSeen(previous)), changed: false };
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
      return { result: present(camera, role), changed: true, statusChanged: previous.status !== camera.status };
    });
    if (changed) this.realtime.changed('updated', id);
    if (statusChanged) this.realtime.status(result);
    return result;
  }

  async remove(id: string) {
    await withCameraWriteLock(this.dataSource, async repository => {
      const camera = await this.find(id, repository, true);
      await this.applyChange(async () => {
        await this.media.sync(camera, this.secrets, false);
        await repository.delete(id);
        await addCameraEvent(repository.manager, id, 'deleted');
      }, () => this.media.sync(camera, this.secrets));
    });
    this.realtime.changed('deleted', id);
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
