import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer, type OnGatewayInit } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { allowedOrigin, sessionToken } from '../auth/auth-http';
import { SessionsService } from '../auth/sessions.service';
import type { CameraStatus } from '../health/camera-health-state';

export type CameraStatusNotice = { id: string; status: CameraStatus; last_seen_at: Date | null };

@WebSocketGateway({ namespace: '/realtime' })
export class RealtimeGateway implements OnGatewayInit, OnModuleDestroy {
  @WebSocketServer() private namespace?: Namespace;
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly sessionsBySocket = new WeakMap<Socket, string>();
  private timer?: NodeJS.Timeout;
  private checking?: Promise<Socket[]>;
  private stopped = false;
  private delivery = Promise.resolve();

  constructor(private readonly sessions: SessionsService) {}

  afterInit(namespace: Namespace) {
    namespace.use((socket, next) => {
      void this.authenticate(socket).then(
        allowed => allowed ? next() : next(new Error('unauthorized')),
        () => next(new Error('unauthorized')),
      );
    });
    this.timer = setInterval(() => void this.validSockets(), 5000).unref();
  }

  onModuleDestroy() {
    this.stopped = true;
    clearInterval(this.timer);
  }

  private async authenticate(socket: Socket): Promise<boolean> {
    const { headers } = socket.handshake;
    const protocol = headers['x-forwarded-proto'] === 'https' || socket.handshake.secure ? 'https' : 'http';
    if (!allowedOrigin(headers.origin, headers.host, protocol, process.env.AUTH_ALLOWED_ORIGINS ?? '')) return false;
    const token = sessionToken(headers.cookie);
    if (!token) return false;
    const session = await this.sessions.find(token);
    if (!session || session.user.must_change_password) return false;
    this.sessionsBySocket.set(socket, session.id);
    return true;
  }

  private validSockets(): Promise<Socket[]> {
    if (this.checking) return this.checking;
    const snapshot = [...(this.namespace?.sockets.values() ?? [])];
    if (!snapshot.length || this.stopped) return Promise.resolve([]);
    const ids = [...new Set(snapshot.flatMap(socket => this.sessionsBySocket.get(socket) ?? []))];
    this.checking = this.sessions.activeRealtimeIds(ids).then(active => {
      if (this.stopped) return [];
      return snapshot.filter(socket => {
        const id = this.sessionsBySocket.get(socket);
        if (id && active.has(id)) return socket.connected;
        // Đóng transport để lần kết nối lại đi qua middleware và nhận connect_error.
        if (socket.connected) socket.conn.close();
        return false;
      });
    }).catch(() => {
      this.logger.warn('Không thể kiểm tra phiên cho kết nối thời gian thực.');
      return [];
    }).finally(() => { this.checking = undefined; });
    return this.checking;
  }

  private emit(event: string, ...data: unknown[]) {
    if (!this.namespace?.sockets.size || this.stopped) return;
    this.delivery = this.delivery.then(async () => {
      const sockets = await this.validSockets();
      for (const socket of sockets) if (socket.connected && !this.stopped) socket.emit(event, ...data);
    });
  }

  status({ id, status, last_seen_at }: CameraStatusNotice) {
    this.emit('camera:status', { id, status, last_seen_at });
  }

  changed(event: 'added' | 'updated' | 'deleted', id: string) {
    this.emit('camera:' + event, { id });
  }

  locationsChanged() {
    this.emit('locations:changed');
  }
}
