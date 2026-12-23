import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { QueryFailedError } from 'typeorm';
import { database } from '../database';
import { readPassword, UserCliError } from './cli-password-input';
import { checkPasswordPolicy, hashPassword } from './password';

function inputs() {
  const [action, ...args] = process.argv.slice(2);
  if (action === 'list' && !args.length) return { action } as const;
  if (action !== 'create' && action !== 'reset-password') {
    throw new UserCliError('INVALID_ARGUMENTS', 'Lệnh quản lý tài khoản không hợp lệ.');
  }
  let values;
  try {
    values = parseArgs({
      args, options: {
        username: { type: 'string' },
        generate: { type: 'boolean' },
        ...(action === 'create' ? {
          role: { type: 'string' },
          'display-name': { type: 'string' },
          'session-hours': { type: 'string' },
        } as const : {}),
      },
    }).values;
  } catch {
    throw new UserCliError('INVALID_ARGUMENTS', 'Tham số không hợp lệ. Chỉ nhập mật khẩu qua đầu vào chuẩn hoặc dùng --generate.');
  }
  const username = (values.username as string | undefined)?.trim();
  if (!username || [...username].length > 64 || /\p{Cc}/u.test(username)) {
    throw new UserCliError('INVALID_USERNAME', 'Tên đăng nhập phải có từ 1 đến 64 ký tự và không chứa ký tự điều khiển.');
  }
  const generate = values.generate === true;
  if (action === 'reset-password') return { action, username, generate } as const;

  const role = values.role;
  if (role !== 'admin' && role !== 'operator' && role !== 'viewer') {
    throw new UserCliError('INVALID_ROLE', 'Hãy chọn vai trò quản trị viên, vận hành hoặc xem (admin, operator, viewer).');
  }
  const displayName = (values['display-name'] as string | undefined ?? username).trim();
  if (!displayName || [...displayName].length > 120 || /\p{Cc}/u.test(displayName)) {
    throw new UserCliError('INVALID_DISPLAY_NAME', 'Tên hiển thị phải có từ 1 đến 120 ký tự và không chứa ký tự điều khiển.');
  }
  const hours = values['session-hours'] as string | undefined;
  const sessionHours = hours === undefined ? null : Number(hours);
  if (hours !== undefined && (!/^\d{1,4}$/u.test(hours) || !sessionHours || sessionHours > 8760)) {
    throw new UserCliError('INVALID_SESSION_HOURS', 'Thời hạn phiên phải là số nguyên từ 1 đến 8760 giờ.');
  }
  return { action, username, generate, role, displayName, sessionHours } as const;
}

async function main() {
  const input = inputs();
  let passwordHash: string | undefined;
  let temporaryPassword: string | undefined;
  if (input.action !== 'list') {
    temporaryPassword = input.generate ? randomBytes(15).toString('base64url') : undefined;
    const password = temporaryPassword ?? await readPassword();
    const violation = checkPasswordPolicy(password, input.username);
    if (violation) throw new UserCliError(violation.code, violation.reason);
    passwordHash = await hashPassword(password);
  }

  database.setOptions({ migrationsRun: false });
  await database.initialize();
  try {
    if (input.action === 'list') {
      const rows = await database.query(`
        SELECT id, username, display_name, role, is_active, must_change_password, session_hours, last_login_at, created_at
        FROM users ORDER BY lower(username)
      `);
      console.log(JSON.stringify(rows, null, 2));
      return;
    }
    await database.transaction(async manager => {
      if (input.action === 'create') {
        const [{ id }] = await manager.query(`
          INSERT INTO users (username, display_name, password_hash, role, must_change_password, session_hours, password_changed_at)
          VALUES ($1, $2, $3, $4, $5, $6, now()) RETURNING id
        `, [input.username, input.displayName, passwordHash, input.role, input.generate, input.sessionHours]);
        await manager.query("INSERT INTO auth_events (user_id, type) VALUES ($1, 'user_created')", [id]);
      } else {
        const [user] = await manager.query(`
          WITH updated AS (
            UPDATE users SET password_hash = $1, must_change_password = $2, password_changed_at = now(),
              updated_at = now(), failed_count = 0, locked_until = NULL
            WHERE lower(username) = lower($3) RETURNING id
          ) SELECT id FROM updated
        `, [passwordHash, input.generate, input.username]);
        if (!user) throw new UserCliError('USER_NOT_FOUND', 'Không tìm thấy tài khoản.');
        await manager.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [user.id]);
        await manager.query("INSERT INTO auth_events (user_id, type) VALUES ($1, 'password_reset')", [user.id]);
      }
    });
  } finally {
    await database.destroy();
  }
  if (temporaryPassword) console.log(temporaryPassword);
  else console.log(input.action === 'create' ? 'Đã tạo tài khoản.' : 'Đã đặt lại mật khẩu và thu hồi các phiên.');
}

void main().catch(error => {
  if (error instanceof UserCliError) console.error(`${error.message} (${error.code})`);
  else if (error instanceof QueryFailedError && error.driverError?.code === '23505'
      && error.driverError?.constraint === 'users_username_lower_idx') {
    console.error('Tên đăng nhập đã tồn tại. (USERNAME_EXISTS)');
  } else console.error('Không thể quản lý tài khoản. Hãy kiểm tra PostgreSQL và chạy cập nhật cấu trúc dữ liệu. (USER_COMMAND_FAILED)');
  process.exitCode = 1;
});
