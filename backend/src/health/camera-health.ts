import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { DataSource, type Repository } from 'typeorm';
import { CAMERA_REPOSITORY } from '../cameras/camera.repository';
import { Camera } from '../cameras/camera.entity';
import { addCameraEvent } from '../events/camera-events';
import { assessHealth, CameraStatus, needsHealthCheck, type HealthState } from './camera-health-state';
import { MediaMTX } from '../streams/mediamtx';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ConnectionSecrets } from '../cameras/connection';
import { integerSetting } from '../common/config';
import { healthProbeMode, probeCameraHealth } from './camera-health-probe';

const seenWriteInterval = 300000;
const retentionInterval = 86400000;

type Job = { camera: Camera; dueAt: number; state: HealthState };

@Injectable()
export class CameraHealthChecker implements OnModuleDestroy {
  private readonly logger = new Logger(CameraHealthChecker.name);
  private readonly interval = integerSetting('HEALTH_CHECK_INTERVAL_SEC', 20) * 1000;
  private readonly threshold = integerSetting('OFFLINE_THRESHOLD_SEC', 30) * 1000;
  private readonly concurrency = integerSetting('HEALTH_CONCURRENCY', 3);
  private readonly mode = healthProbeMode();
  private readonly retention = integerSetting('EVENTS_RETENTION_DAYS', 90) * retentionInterval;
  private readonly jobs = new Map<string, Job>();
  private readonly active = new Set<string>();
  private timer?: NodeJS.Timeout;
  private retentionTimer?: NodeJS.Timeout;
  private scanning = false;
  private nextScan = 0;
  private nextDispatch = 0;

  constructor(
    private readonly dataSource: DataSource,
    @Inject(CAMERA_REPOSITORY) private readonly repository: Repository<Camera>,
    private readonly media: MediaMTX,
    private readonly secrets: ConnectionSecrets,
    private readonly realtime: RealtimeGateway,
  ) {}

  async start() {
    if (this.timer) return;
    await this.dataSource.query(`
      UPDATE cameras
      SET status = CASE WHEN enabled THEN 'connecting'::cameras_status_enum ELSE 'unknown'::cameras_status_enum END,
          last_status_change_at = now()
      WHERE (enabled AND status <> 'connecting') OR (NOT enabled AND status <> 'unknown')
    `);
    this.timer = setInterval(() => void this.tick(), 250).unref();
    this.retentionTimer = setInterval(() => void this.cleanEvents(), retentionInterval).unref();
    void this.cleanEvents();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    clearInterval(this.retentionTimer);
    this.timer = undefined;
  }

  lastSeen(camera: Camera): Date | null {
    const job = this.jobs.get(camera.id);
    const observed = camera.status === CameraStatus.Online && job?.state.status === CameraStatus.Online
      ? job.state.lastSeen : undefined;
    const stored = camera.last_seen_at?.getTime();
    const last = Math.max(observed ?? 0, stored ?? 0);
    return last ? new Date(last) : null;
  }

  private async cleanEvents() {
    try {
      await this.dataSource.query('DELETE FROM camera_events WHERE created_at < $1', [new Date(Date.now() - this.retention)]);
    } catch {
      this.logger.warn('Không thể dọn sự kiện camera đã hết hạn.');
    }
  }

  private async tick() {
    if (this.scanning || !this.timer) return;
    this.scanning = true;
    try {
      const now = Date.now();
      if (now >= this.nextScan) {
        this.nextScan = now + Math.min(this.interval, 2000);
        await this.refreshJobs(now);
      }
      if (!this.timer || this.active.size >= this.concurrency || now < this.nextDispatch) return;
      const job = [...this.jobs.values()]
        .filter(item => !this.active.has(item.camera.id) && needsHealthCheck(item.camera.enabled, item.dueAt, now))
        .sort((a, b) => a.dueAt - b.dueAt)[0];
      if (!job) return;
      const spacing = Math.min(2000, Math.max(250, Math.floor(this.interval / this.jobs.size)));
      this.nextDispatch = now + spacing;
      this.active.add(job.camera.id);
      void this.check(job, now);
    } catch {
      this.logger.warn('Chưa thể lấy danh sách camera để kiểm tra trạng thái.');
    } finally {
      this.scanning = false;
    }
  }

  private async refreshJobs(now: number) {
    const cameras = await this.repository.findBy({ enabled: true });
    const enabled = new Set(cameras.map(camera => camera.id));
    for (const id of this.jobs.keys()) if (!enabled.has(id)) this.jobs.delete(id);
    for (const camera of cameras) {
      const previous = this.jobs.get(camera.id);
      if (previous?.camera.updated_at.getTime() === camera.updated_at.getTime()) continue;
      this.jobs.set(camera.id, {
        camera, dueAt: now,
        state: { status: camera.status, failures: 0, retryStep: 0, lastSeen: this.lastSeen(camera)?.getTime() },
      });
    }
  }

  private async check(job: Job, startedAt: number) {
    const id = job.camera.id;
    try {
      const { success, code } = await probeCameraHealth(job.camera, this.media, this.secrets, this.mode);
      if (!this.timer || this.jobs.get(id) !== job) return;
      if (success === undefined) {
        job.dueAt = Date.now() + Math.min(5000, this.interval);
        return;
      }
      const now = Date.now();
      const result = assessHealth(job.state, success, now, startedAt, this.interval, this.threshold);
      const lastSaved = job.camera.last_seen_at?.getTime() ?? 0;
      const writeSeen = success && now - lastSaved >= seenWriteInterval;
      if (result.event || writeSeen) {
        const updated = await this.dataSource.transaction(async transaction => {
          const repository = transaction.getRepository(Camera);
          const camera = await repository.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
          if (!camera?.enabled || camera.updated_at.getTime() !== job.camera.updated_at.getTime() || camera.status !== job.state.status) return null;
          const lastSeenAt = result.state.lastSeen === undefined ? camera.last_seen_at : new Date(result.state.lastSeen);
          const changedAt = result.event ? new Date(now) : camera.last_status_change_at;
          await repository.update(id, {
            status: result.state.status, last_seen_at: lastSeenAt, last_status_change_at: changedAt,
            updated_at: () => '"updated_at"',
          });
          if (result.event) await addCameraEvent(transaction, id, result.event);
          return { ...camera, status: result.state.status, last_seen_at: lastSeenAt, last_status_change_at: changedAt };
        });
        if (!updated) {
          if (this.jobs.get(id) === job) this.jobs.delete(id);
          return;
        }
        job.camera = updated;
      }
      job.state = result.state;
      job.dueAt = now + result.nextDelay;
      if (result.event === 'offline') this.logger.warn(`Camera ${id} mất kết nối (${code}).`);
      if (result.event) this.realtime.status(job.camera);
    } catch {
      job.dueAt = Date.now() + Math.min(5000, this.interval);
      this.logger.warn('Tạm hoãn kiểm tra trạng thái camera.');
    } finally {
      this.active.delete(id);
    }
  }
}
