import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { canaryPassword } from './auth.mjs';

export async function authData({ test, docker, api, args, env, root, until }) {
  const query = sql => docker('exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'camera', '-d', 'camera', '-c', sql);
  const schema = () => {
    const dump = docker('exec', '-T', 'postgres', 'pg_dump', '--schema-only', '--no-owner', '--no-privileges',
      '-U', 'camera', '-d', 'camera');
    return createHash('sha256').update(dump.split(/\r?\n/).filter(line => !/^\\(?:un)?restrict\s/.test(line)).join('\n')).digest('hex');
  };
  const cli = (arguments_, input) => spawnSync('docker', [...args, 'exec', '-T', 'backend', 'npm', 'run', ...arguments_], {
    cwd: root, env, input, encoding: 'utf8', timeout: 15000,
  });
  const logs = () => docker('logs', '--no-color', 'backend', 'frontend', 'postgres', 'mediamtx');
  const canary = canaryPassword();
  const tokenHash = createHash('sha256').update(randomBytes(32)).digest('hex');
  const admin = 'test-l1-admin';
  const create = ['user:create', '--', '--username', admin, '--role', 'admin', '--display-name', 'Quản trị thử', '--session-hours', '24'];

  await test('L1 Migration lên, xuống và chạy lặp', async () => {
    assert.equal(await api('/health').then(value => value.status), 'ok');
    const docs = await fetch('http://127.0.0.1:' + env.TEST_BACKEND_PORT + '/api/docs-json', {
      signal: AbortSignal.timeout(6000),
    });
    assert.equal(docs.status, 404);
    assert(logs().includes('Chưa có tài khoản.'), 'Thiếu cảnh báo khi bảng tài khoản trống');
    assert.equal(query("SELECT array_to_string(enum_range(NULL::users_role_enum), ',')"), 'admin,operator,viewer');
    const before = schema();
    docker('exec', '-T', 'backend', 'npm', 'run', 'migration:revert');
    assert.equal(query(`SELECT num_nonnulls(to_regclass('users'), to_regclass('sessions'),
      to_regclass('auth_events'), to_regtype('users_role_enum'))`), '0');
    assert.notEqual(schema(), before);
    docker('exec', '-T', 'backend', 'npm', 'run', 'migration:run');
    assert.equal(schema(), before);
    docker('exec', '-T', 'backend', 'npm', 'run', 'migration:run');
    assert.equal(schema(), before);
    assert.equal(query("SELECT count(*) FROM migrations WHERE timestamp = 1760000005000"), '1');
    return 'up → down xóa 3 bảng và enum → up → chạy lặp · SHA-256 ' + before.slice(0, 12) + ' giữ nguyên';
  });

  await test('L1 Tạo admin qua stdin và kiểm tra dòng lệnh', async () => {
    const child = spawn('docker', [...args, 'exec', '-T', 'backend', 'npm', 'run', ...create], {
      cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal: AbortSignal.timeout(20000),
    });
    child.stdin.on('error', () => {});
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const closed = new Promise(resolve => {
      child.once('error', () => resolve(-1));
      child.once('close', resolve);
    });
    let observed = '';
    try {
      await until(() => {
        observed = docker('top', 'backend');
        return observed.includes('dist/auth/user-cli.js create');
      }, 'Tiến trình tạo tài khoản chờ đầu vào', 8000);
      assert(!observed.includes(canary), 'Tiến trình chứa mật khẩu');
      child.stdin.write(canary);
      assert(!docker('top', 'backend').includes(canary), 'Tiến trình chứa mật khẩu sau khi nhận đầu vào');
      child.stdin.end('\n');
      assert.equal(await closed, 0, 'CLI tạo admin thất bại');
    } finally {
      child.stdin.end();
      if (child.exitCode === null) child.kill();
    }
    assert(!output.includes(canary), 'CLI đã in mật khẩu nhập từ stdin');
    assert.equal(query(`SELECT role || ',' || session_hours || ',' || must_change_password
      FROM users WHERE username = '${admin}' AND password_hash LIKE 'scrypt$32768$8$1$%'`), 'admin,24,false');
    const duplicate = cli([...create.slice(0, 3), admin.toUpperCase(), ...create.slice(4)], canary + '\n');
    assert(duplicate.status !== 0 && duplicate.stderr.includes('USERNAME_EXISTS'), 'Tên trùng khác hoa thường chưa bị chặn');
    const invalid = cli([...create, '--password', 'dummy-option']);
    assert(invalid.status !== 0 && invalid.stderr.includes('INVALID_ARGUMENTS'), 'CLI chưa từ chối tham số mật khẩu');
    const list = cli(['user:list']);
    assert(list.status === 0 && list.stdout.includes(admin) && !/password_hash|scrypt\$/u.test(list.stdout), 'Danh sách tài khoản chưa an toàn');
    assert(!logs().includes(canary), 'Tìm thấy mật khẩu thử trong log');
    return 'admin · CLI không hiện mật khẩu · 0 kết quả trong ps và log · trùng tên bị chặn';
  });

  await test('L1 Đặt lại bằng mật khẩu tự sinh, thu hồi phiên và ghi sự kiện', () => {
    query(`INSERT INTO sessions(user_id, token_hash, expires_at)
      SELECT id, '${tokenHash}', now() + interval '1 hour' FROM users WHERE username = '${admin}'`);
    const command = cli(['user:reset-password', '--', '--username', admin.toUpperCase(), '--generate']);
    assert.equal(command.status, 0, 'CLI đặt lại mật khẩu thất bại');
    const matches = command.stdout.split(/\r?\n/u).filter(line => /^[A-Za-z0-9_-]{20}$/u.test(line));
    assert(matches.length === 1 && !command.stderr.includes(matches[0]), 'Mật khẩu tự sinh phải được in đúng một lần');
    assert(!logs().includes(matches[0]), 'Tìm thấy mật khẩu tự sinh trong log');
    assert.equal(query(`SELECT must_change_password AND password_changed_at IS NOT NULL
      AND (SELECT count(*) FROM sessions WHERE user_id = users.id AND revoked_at IS NOT NULL) = 1
      AND NOT EXISTS (SELECT 1 FROM sessions WHERE user_id = users.id AND revoked_at IS NULL)
      FROM users WHERE username = '${admin}'`), 't');
    assert.equal(query(`SELECT count(*) FROM auth_events e JOIN users u ON e.user_id = u.id
      WHERE u.username = '${admin}' AND e.type = 'password_reset'`), '1');
    return '20 ký tự · in một lần · yêu cầu đổi mật khẩu · đã thu hồi phiên · 1 sự kiện';
  });

  await test('L1 Terminal ẩn mật khẩu và hỏi lại để xác nhận', async () => {
    const child = spawn('docker', [...args, 'exec', '-T', 'backend', 'script', '-qec',
      'npm run user:create -- --username test-l1-tty --role viewer', '/dev/null'], {
      cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal: AbortSignal.timeout(20000),
    });
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let output = '';
    let responses = 0;
    child.stderr.on('data', chunk => { output += chunk; });
    child.stdout.on('data', chunk => {
      output += chunk;
      if (responses === 0 && output.includes('Nhập mật khẩu.')) {
        responses++;
        child.stdin.write(canary + '\r');
      }
      if (responses === 1 && output.includes('Nhập lại mật khẩu.')) {
        responses++;
        child.stdin.write(canary + '\r');
      }
      if (responses === 2 && output.includes('Đã tạo tài khoản.') && !child.stdin.writableEnded) child.stdin.end();
    });
    const status = await new Promise(resolve => {
      child.once('error', () => resolve(-1));
      child.once('close', resolve);
    });
    child.stdin.end();
    assert.equal(responses, 2, 'TTY phải hỏi và xác nhận mật khẩu');
    assert.equal(status, 0, 'CLI trên TTY thất bại');
    assert(!output.includes(canary), 'TTY đã hiện mật khẩu');
    assert.equal(query("SELECT count(*) FROM users WHERE username = 'test-l1-tty' AND role = 'viewer'"), '1');
    return '2 lần hỏi · 0 mật khẩu hiện trên terminal · tài khoản đã được tạo';
  });
}
