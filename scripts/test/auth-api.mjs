import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export async function authApi({ test, docker, args, env, root, base }) {
  const password = () => 'CANARY-' + randomBytes(16).toString('hex') + '@/:#%';
  const initial = password(), replacement = password(), wrong = password();
  const query = sql => docker('exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'camera', '-d', 'camera', '-c', sql);
  function create(name, hours = '1') {
    const result = spawnSync('docker', [...args, 'exec', '-T', 'backend', 'npm', 'run', 'user:create', '--',
      '--username', name, '--role', 'admin', '--session-hours', hours], {
      cwd: root, env, input: initial + '\n', encoding: 'utf8', timeout: 20000,
    });
    assert.equal(result.status, 0, 'Không tạo được tài khoản thử');
  }
  async function request(route, { method = 'GET', body, cookie, origin, expected, code, headers = {} } = {}) {
    const response = await fetch(base + '/api/auth/' + route, {
      method, headers: {
        ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}),
        ...(origin ? { origin } : {}), ...headers,
      }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000),
    });
    assert.equal(response.status, expected, route);
    const value = expected === 204 ? undefined : await response.json();
    if (code) assert.equal(value.code, code);
    return { response, value };
  }
  const login = (username, password, expected = 200, code, extra = {}) =>
    request('login', { method: 'POST', body: { username, password }, expected, code, ...extra });
  const cookieOf = response => response.headers.get('set-cookie')?.split(';', 1)[0];
  create('l2-admin');
  create('l2-inactive');
  query("UPDATE users SET is_active=false WHERE username='l2-inactive'");

  await test('L2 Sai mật khẩu, tên lạ, tài khoản tắt và CSRF', async () => {
    const cases = [['l2-admin', wrong], ['l2-unknown', wrong], ['l2-inactive', initial]];
    const times = [];
    for (const [username, secret] of cases) {
      const start = performance.now();
      const { value } = await login(username, secret, 401, 'INVALID_CREDENTIALS');
      times.push(Math.round(performance.now() - start));
      assert.equal(value.message, 'Sai tài khoản hoặc mật khẩu.');
    }
    assert(Math.max(...times) / Math.max(1, Math.min(...times)) < 10, 'Thời gian thử phải cùng bậc độ lớn');
    await login('l2-admin', initial, 403, 'FORBIDDEN', { origin: 'https://unrelated.invalid' });
    await login('l2-admin', initial, 400, 'JSON_REQUIRED', { headers: { 'content-type': 'text/plain' } });
    return '3 phản hồi 401 giống nhau · ' + times.join('/') + ' ms · Origin lạ 403';
  });

  await test('L2 Cookie, lưu hash và thu hồi phiên', async () => {
    const first = await login('  L2-ADMIN  ', initial, 200, undefined, { origin: base });
    const second = await login('l2-admin', initial);
    const a = cookieOf(first.response), b = cookieOf(second.response);
    assert(a && b && a !== b, 'Mỗi lần đăng nhập phải có token riêng');
    for (const flag of ['HttpOnly', 'SameSite=Strict', 'Path=/']) assert(first.response.headers.get('set-cookie').includes(flag));
    assert.deepEqual(Object.keys(first.value).sort(), ['expires_at', 'user']);
    assert.deepEqual(Object.keys(first.value.user).sort(), ['display_name', 'id', 'must_change_password', 'role', 'username']);
    const duration = Date.parse(first.value.expires_at) - Date.now();
    assert(duration > 3500000 && duration <= 3600000, 'Phiên phải dùng thời hạn riêng của tài khoản');
    const hash = createHash('sha256').update(a.slice('camera_session='.length)).digest('hex');
    assert(query(`SELECT count(*) FROM sessions WHERE token_hash='${hash}' AND ip IS NOT NULL`) === '1', 'DB phải lưu hash và IP');
    const oldSeen = query(`SELECT last_seen_at FROM sessions WHERE token_hash='${hash}'`);
    await request('me', { cookie: a, expected: 200 });
    assert(query(`SELECT last_seen_at FROM sessions WHERE token_hash='${hash}'`) === oldSeen);
    await request('verify', { cookie: a, expected: 204 });
    await request('change-password', { method: 'POST', cookie: a, body: { current_password: wrong, new_password: replacement },
      expected: 400, code: 'WRONG_CURRENT_PASSWORD' });
    await request('change-password', { method: 'POST', cookie: a, body: { current_password: initial, new_password: initial },
      expected: 400, code: 'WEAK_PASSWORD' });
    await request('change-password', { method: 'POST', cookie: a, body: { current_password: initial, new_password: replacement }, expected: 204 });
    await request('verify', { cookie: a, expected: 204 });
    await request('verify', { cookie: b, expected: 401, code: 'UNAUTHENTICATED' });
    const logout = await request('logout', { method: 'POST', cookie: a, expected: 204 });
    assert.match(logout.response.headers.get('set-cookie'), /Max-Age=0; Path=\/; HttpOnly; SameSite=Strict/);
    await request('verify', { cookie: a, expected: 401, code: 'UNAUTHENTICATED' });
    const third = cookieOf((await login('l2-admin', replacement)).response);
    const expired = createHash('sha256').update(third.slice('camera_session='.length)).digest('hex');
    query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token_hash='${expired}'`);
    await request('verify', { cookie: third, expected: 401 });
    assert(query("SELECT count(*) FROM auth_events WHERE type IN ('logout','password_changed')") === '2');
    return '2 token riêng · SHA-256 · cookie đúng cờ · phiên thu hồi và hết hạn trả 401';
  });

  await test('L2 Khóa lần thứ năm và tự mở khóa sau Retry-After', async () => {
    let retry = 0;
    for (let count = 2; count <= 5; count++) {
      const expected = count < 5 ? 401 : 429;
      const code = count < 5 ? 'INVALID_CREDENTIALS' : 'RATE_LIMITED';
      const known = await login('l2-admin', wrong, 401, 'INVALID_CREDENTIALS');
      const unknown = await login('l2-unknown', wrong, expected, code);
      if (count === 5) {
        assert(!known.response.headers.has('retry-after'));
        retry = Number(unknown.response.headers.get('retry-after'));
      }
    }
    const locked = await login('l2-admin', wrong, 429, 'RATE_LIMITED');
    retry = Math.max(retry, Number(locked.response.headers.get('retry-after')));
    assert(retry >= 59 && retry <= 60);
    await login('l2-admin', replacement, 429, 'RATE_LIMITED');
    await sleep(retry * 1000 + 250);
    await login('l2-admin', replacement);
    await login('l2-unknown', wrong, 429, 'RATE_LIMITED').then(({ response }) => {
      assert(Number(response.headers.get('retry-after')) >= 119);
    });
    return 'tên thật và tên lạ cùng khóa lần 5 · tự mở sau 60 giây · lần kế tiếp của tên lạ khóa 120 giây';
  });

  await test('L2 Giới hạn IP qua nginx và kiểm tra log', async () => {
    query("UPDATE auth_events SET created_at = now() - interval '11 minutes' WHERE type='login_failed'");
    for (let i = 1; i <= 20; i++) {
      await login('l2-ip-' + i, wrong, i === 20 ? 429 : 401, i === 20 ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
        { headers: { 'X-Forwarded-For': '198.51.100.' + i } });
    }
    const { response } = await login('l2-admin', replacement, 429, 'RATE_LIMITED');
    assert(Number(response.headers.get('retry-after')) > 0);
    assert(query("SELECT count(DISTINCT ip) FROM auth_events WHERE type='login_failed' AND created_at > now() - interval '10 minutes'") === '1');
    const log = docker('logs', '--no-color', 'backend', 'frontend', 'postgres');
    assert([initial, replacement, wrong].every(secret => !log.includes(secret)), 'Log chứa dữ liệu thử nhạy cảm');
    return '20 lần sai trong 10 phút · nginx ghi đè IP đầu vào · 0 mật khẩu thử trong log';
  });
}
