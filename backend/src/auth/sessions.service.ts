import { CanActivate, ExecutionContext, Injectable, Logger, OnModuleDestroy, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { sessionToken, type RequestInfo } from './auth-http';

export type PublicUser = {
  id: string; username: string; display_name: string; role: 'admin' | 'operator' | 'viewer'; must_change_password: boolean;
};
export type Session = { id: string; expires_at: Date; user: PublicUser };
export type SessionRequest = RequestInfo & { session: Session };
const daily = 86400_000;

function positiveSetting(name: string, fallback: number, maximum: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > maximum) throw new Error(`Giá trị không hợp lệ cho ${name}.`);
  return value;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class SessionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionsService.name);
  private readonly hours = positiveSetting('AUTH_SESSION_HOURS', 12, 8760);
  private readonly retention = positiveSetting('AUTH_EVENTS_RETENTION_DAYS', 180, 36500);
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: DataSource) {}

  async create(manager: EntityManager, user: PublicUser, hours: number | null, ip: string | null, agent?: string) {
    const token = randomBytes(32).toString('base64url');
    const [{ expires_at }] = await manager.query(`
      INSERT INTO sessions (user_id, token_hash, expires_at, last_seen_at, ip, user_agent)
      VALUES ($1, $2, now() + $3 * interval '1 hour', now(), $4, $5) RETURNING expires_at
    `, [user.id, hashToken(token), hours ?? this.hours, ip, agent ? [...agent].slice(0, 255).join('') : null]);
    return { token, user, expires_at: expires_at as Date };
  }

  async find(token: string): Promise<Session | undefined> {
    const [session] = await this.db.query(`
      SELECT s.id, s.expires_at, json_build_object('id', u.id, 'username', u.username,
        'display_name', u.display_name, 'role', u.role, 'must_change_password', u.must_change_password) AS "user"
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.is_active
    `, [hashToken(token)]);
    if (!session) return;
    await this.db.query(`
      UPDATE sessions SET last_seen_at = now()
      WHERE id = $1 AND revoked_at IS NULL AND expires_at > now()
        AND (last_seen_at IS NULL OR last_seen_at <= now() - interval '5 minutes')
    `, [session.id]);
    return session;
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.clean(), daily).unref();
    if (this.db.isInitialized) void this.clean();
  }

  onModuleDestroy() { clearInterval(this.timer); }

  private async clean() {
    try {
      await this.db.query("DELETE FROM sessions WHERE expires_at < now() - interval '7 days'");
      await this.db.query("DELETE FROM auth_events WHERE created_at < now() - $1 * interval '1 day'", [this.retention]);
    } catch {
      this.logger.warn('Không thể dọn phiên và sự kiện xác thực đã hết hạn.');
    }
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly sessions: SessionsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const token = sessionToken(request.headers.cookie);
    const session = token && await this.sessions.find(token);
    if (!session) throw new UnauthorizedException();
    request.session = session;
    return true;
  }
}
