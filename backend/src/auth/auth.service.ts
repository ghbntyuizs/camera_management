import { BadRequestException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { writeAuthEvent } from './auth-events';
import { ipFailureLimit, ipWindowMs, LoginLimiter, recordFailure, retrySeconds } from './login-limiter';
import { checkPasswordPolicy, DUMMY_HASH, hashPassword, needsRehash, verifyPassword } from './password';
import { SessionsService, type PublicUser, type Session } from './sessions.service';

type UserRow = PublicUser & {
  password_hash: string; is_active: boolean; session_hours: number | null; failed_count: number; locked_until: Date | null;
};
type Failure = { retry: number };
const credentials = { code: 'INVALID_CREDENTIALS', safeMessage: 'Sai tài khoản hoặc mật khẩu.' };

export const passwordChangeRequired = {
  code: 'PASSWORD_CHANGE_REQUIRED', safeMessage: 'Bạn cần đổi mật khẩu trước khi tiếp tục.',
};

function publicUser(user: UserRow): PublicUser {
  const { id, username, display_name, role, must_change_password } = user;
  return { id, username, display_name, role, must_change_password };
}

@Injectable()
export class AuthService {
  constructor(private readonly db: DataSource, private readonly sessions: SessionsService, private readonly limiter: LoginLimiter) {}

  private async ipLock(manager: EntityManager, ip: string | null, now: number): Promise<number> {
    if (!ip) return 0;
    const [{ count, oldest }] = await manager.query(`
      SELECT count(*)::int AS count, min(created_at) AS oldest FROM (
        SELECT created_at FROM auth_events WHERE ip = $1::inet AND type = 'login_failed' AND created_at > $2
        ORDER BY created_at DESC LIMIT $3
      ) AS recent
    `, [ip, new Date(now - ipWindowMs), ipFailureLimit]);
    return count === ipFailureLimit ? retrySeconds(oldest.getTime() + ipWindowMs, now) : 0;
  }

  async login(name: string, password: string, ip: string | null, agent?: string) {
    const username = name.trim().toLowerCase();
    if ([...username].length > 64 || username.includes('\0')) throw new UnauthorizedException(credentials);
    const outcome = await this.db.transaction(async manager => {
      // Cùng một thứ tự khóa để các yêu cầu song song không vượt ngưỡng.
      if (ip) await manager.query('SELECT pg_advisory_xact_lock(83711, hashtext($1))', [ip]);
      await manager.query('SELECT pg_advisory_xact_lock(83712, hashtext($1))', [username]);
      const [user]: UserRow[] = await manager.query('SELECT * FROM users WHERE lower(username) = $1 FOR UPDATE', [username]);
      const now = Date.now();
      const state = user ? { count: user.failed_count, lockedUntil: user.locked_until?.getTime() ?? 0 }
        : this.limiter.getUnknown(username, now);
      const reject = async (retry: number): Promise<Failure> => {
        if (retry) await writeAuthEvent(manager, 'login_locked', user?.id ?? null, ip, username);
        return { retry };
      };
      const locked = Math.max(retrySeconds(state.lockedUntil, now), await this.ipLock(manager, ip, now));
      if (locked) return reject(locked);
      const matches = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
      if (!user || !matches || !user.is_active) {
        const at = Date.now();
        const next = recordFailure(state, at);
        if (user) await manager.query('UPDATE users SET failed_count = $2, locked_until = $3 WHERE id = $1',
          [user.id, next.count, next.lockedUntil ? new Date(next.lockedUntil) : null]);
        else this.limiter.rememberUnknown(username, next, at);
        await writeAuthEvent(manager, 'login_failed', user?.id ?? null, ip, username);
        return reject(Math.max(retrySeconds(next.lockedUntil, at), await this.ipLock(manager, ip, at)));
      }
      const encoded = needsRehash(user.password_hash) ? await hashPassword(password) : user.password_hash;
      await manager.query(
        'UPDATE users SET failed_count = 0, locked_until = NULL, last_login_at = now(), password_hash = $2 WHERE id = $1',
        [user.id, encoded],
      );
      const result = await this.sessions.create(manager, publicUser(user), user.session_hours, ip, agent);
      await writeAuthEvent(manager, 'login_success', user.id, ip);
      return result;
    });
    if ('retry' in outcome) {
      if (outcome.retry) throw new HttpException({ code: 'RATE_LIMITED', retryAfter: outcome.retry }, 429);
      throw new UnauthorizedException(credentials);
    }
    return outcome;
  }

  async logout(session: Session, ip: string | null) {
    await this.db.transaction(async manager => {
      await manager.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [session.id]);
      await writeAuthEvent(manager, 'logout', session.user.id, ip);
    });
  }

  async changePassword(session: Session, current: string, next: string, ip: string | null) {
    await this.db.transaction(async manager => {
      const [user]: UserRow[] = await manager.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [session.user.id]);
      if (!user?.is_active) throw new UnauthorizedException();
      const [active] = await manager.query(
        'SELECT id FROM sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()',
        [session.id, user.id],
      );
      if (!active) throw new UnauthorizedException();
      if (!await verifyPassword(current, user.password_hash)) {
        throw new BadRequestException({ code: 'WRONG_CURRENT_PASSWORD', safeMessage: 'Mật khẩu hiện tại không đúng.' });
      }
      const violation = checkPasswordPolicy(next, user.username);
      if (violation || next === current) {
        throw new BadRequestException({
          code: 'WEAK_PASSWORD', safeMessage: violation?.reason ?? 'Mật khẩu mới phải khác mật khẩu hiện tại.',
        });
      }
      await manager.query(`
        UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now(), updated_at = now()
        WHERE id = $1
      `, [user.id, await hashPassword(next)]);
      await manager.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
        [user.id, session.id]);
      await writeAuthEvent(manager, 'password_changed', user.id, ip);
    });
  }
}
