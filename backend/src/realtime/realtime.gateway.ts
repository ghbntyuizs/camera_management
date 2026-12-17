import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace } from 'socket.io';
import type { CameraStatus } from '../health/camera-health-state';

export type CameraStatusNotice = { id: string; status: CameraStatus; last_seen_at: Date | null };

@WebSocketGateway({ namespace: '/realtime' })
export class RealtimeGateway {
  @WebSocketServer() private namespace?: Namespace;

  status({ id, status, last_seen_at }: CameraStatusNotice) {
    this.namespace?.emit('camera:status', { id, status, last_seen_at });
  }

  changed(event: 'added' | 'updated' | 'deleted', id: string) {
    this.namespace?.emit('camera:' + event, { id });
  }

  locationsChanged() {
    this.namespace?.emit('locations:changed');
  }
}
