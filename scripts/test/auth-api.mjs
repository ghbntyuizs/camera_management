import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { canaryPassword, cookieOf, testAuth } from './auth.mjs';

export async function authApi({ test, docker, args, env, root, audit, group = false }) {
  const initial = canaryPassword(), replacement = canaryPassword(), wrong = canaryPassword();
  const auth = testAuth({ args, env, root, ip: '198.51.100.34', audit });
  const query = auth.sql;
  for (const secret of [initial, replacement, wrong]) audit?.secret(secret);
  const base = 'http://127.0.0.1:' + env.TEST_BACKEND_PORT;
  try {
    async function request(route, { method = 'GET', body, cookie, origin, expected, code, headers = {} } = {}) {
      const response = await auth.request('/auth/' + route, {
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
    auth.provision('test-auth-fixture', 'admin', { password: initial, hours: '1' });
    auth.provision('test-inactive', 'viewer', { password: initial });
    auth.provision('test-victim', 'viewer', { password: initial });
    auth.disableUser('test-inactive');

    await test('G8/L2 Sai mật khẩu, tên lạ, tài khoản tắt và CSRF', async () => {
      const cases = [['test-auth-fixture', wrong], ['test-unknown', wrong], ['test-inactive', initial]];
      const times = [];
      for (const [username, secret] of cases) {
        const start = performance.now();
        const { value } = await login(username, secret, 401, 'INVALID_CREDENTIALS');
        times.push(Math.round(performance.now() - start));
        assert.equal(value.message, 'Sai tài khoản hoặc mật khẩu.');
      }
      assert(Math.max(...times) / Math.max(1, Math.min(...times)) < 10, 'Thời gian thử phải cùng bậc độ lớn');
      const before = query('SELECT count(*) FROM sessions');
      await login('test-auth-fixture', initial, 403, 'FORBIDDEN', { origin: 'https://unrelated.invalid' });
      await login('test-auth-fixture', initial, 400, 'JSON_REQUIRED', { headers: { 'content-type': 'text/plain' } });
      assert.equal(query('SELECT count(*) FROM sessions'), before);
      return '3 phản hồi 401 giống nhau · ' + times.join('/') + ' ms · Origin lạ 403';
    });

    await test('G4–G5/L2 Cookie, lưu hash và thu hồi phiên', async () => {
      const first = await login('  TEST-AUTH-FIXTURE  ', initial, 200, undefined, { origin: base });
      const second = await login('test-auth-fixture', initial);
      const a = cookieOf(first.response), b = cookieOf(second.response);
      assert(a && b && a !== b, 'Mỗi lần đăng nhập phải có token riêng');
      for (const flag of ['HttpOnly', 'SameSite=Strict', 'Path=/']) assert(first.response.headers.get('set-cookie').includes(flag));
      assert.deepEqual(Object.keys(first.value).sort(), ['expires_at', 'user']);
      assert.deepEqual(Object.keys(first.value.user).sort(), ['display_name', 'id', 'must_change_password', 'role', 'username']);
      if (group) {
        assert(/; Secure(?:;|$)/.test(first.response.headers.get('set-cookie')));
        assert(/Max-Age=3600(?:;|$)/.test(first.response.headers.get('set-cookie')));
      }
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
      const third = cookieOf((await login('test-auth-fixture', replacement)).response);
      const expired = createHash('sha256').update(third.slice('camera_session='.length)).digest('hex');
      query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token_hash='${expired}'`);
      await request('verify', { cookie: third, expected: 401 });
      const active = cookieOf((await login('test-auth-fixture', replacement)).response);
      auth.disableUser('test-auth-fixture');
      await request('verify', { cookie: active, expected: 401 });
      query("UPDATE users SET is_active=true WHERE username='test-auth-fixture'");
      return '2 token riêng · SHA-256 · cookie đúng cờ · phiên thu hồi và hết hạn trả 401';
    });

    await test('G3/L2 Khóa lần thứ năm và tự mở khóa sau Retry-After', async () => {
      let retry = 0;
      for (let count = 1; count <= 5; count++) {
        const expected = count < 5 ? 401 : 429;
        const code = count < 5 ? 'INVALID_CREDENTIALS' : 'RATE_LIMITED';
        const known = await login('test-victim', wrong, expected, code);
        const unknown = await login('test-unknown-lock', wrong, expected, code);
        if (count === 5) retry = Math.max(Number(known.response.headers.get('retry-after')), Number(unknown.response.headers.get('retry-after')));
      }
      assert(retry >= 59 && retry <= 60);
      await login('test-victim', initial, 429, 'RATE_LIMITED');
      if (group) query("UPDATE users SET locked_until=now()-interval '1 second' WHERE username='test-victim'");
      else await sleep(retry * 1000 + 250);
      await login('test-victim', initial);
      if (!group) await login('test-unknown-lock', wrong, 429, 'RATE_LIMITED').then(({ response }) => {
        assert(Number(response.headers.get('retry-after')) >= 119);
      });
      if (group) return 'Tên thật và tên lạ khóa lần 5 · Retry-After · SQL mở khóa thành công';
      return 'tên thật và tên lạ cùng khóa lần 5 · tự mở sau 60 giây · lần kế tiếp của tên lạ khóa 120 giây';
    });

    await test('G3/L2 Giới hạn IP trực tiếp và kiểm tra log', async () => {
      query("UPDATE auth_events SET created_at = now() - interval '11 minutes' WHERE type='login_failed' AND ip='198.51.100.34'");
      for (let i = 1; i <= 20; i++) {
        await login('test-ip-' + i, wrong, i === 20 ? 429 : 401, i === 20 ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS');
      }
      const { response } = await login('test-auth-fixture', replacement, 429, 'RATE_LIMITED');
      assert(Number(response.headers.get('retry-after')) > 0);
      assert(query("SELECT count(*) FROM auth_events WHERE type='login_failed' AND ip='198.51.100.34' AND created_at > now() - interval '10 minutes'") === '20');
      if (group) await login('test-auth-fixture', replacement, 200, undefined, { headers: { 'X-Forwarded-For': '198.51.100.35' } });
      const log = docker('logs', '--no-color', 'backend', 'frontend', 'postgres');
      assert([initial, replacement, wrong].every(secret => !log.includes(secret)), 'Log chứa dữ liệu thử nhạy cảm');
      return '20 lần sai trong 10 phút · cùng IP thử nghiệm · 0 mật khẩu thử trong log';
    });
  } finally { auth.cleanupTestUsers(); }
}
