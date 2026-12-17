import type { EntityManager } from 'typeorm';

type AuthEvent = 'login_success' | 'login_failed' | 'login_locked' | 'logout' | 'password_changed';

export function writeAuthEvent(manager: EntityManager, type: AuthEvent, userId: string | null, ip: string | null,
  attemptedUsername: string | null = null) {
  return manager.query(
    'INSERT INTO auth_events (user_id, username_attempted, type, ip) VALUES ($1, $2, $3, $4)',
    [userId, attemptedUsername, type, ip],
  );
}
