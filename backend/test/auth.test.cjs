const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LoginLimiter, recordFailure, retrySeconds } = require('../dist/auth/login-limiter');
const { allowedOrigin, sessionToken, sessionCookie } = require('../dist/auth/auth-http');
const { SessionsService, SessionGuard } = require('../dist/auth/sessions.service');

test('Giới hạn theo tên tăng dần, kể cả tên chưa có tài khoản', () => {
  const limiter = new LoginLimiter();
  const username = 'unknown';
  let now = 1000;
  const durations = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    const state = recordFailure(limiter.getUnknown(username, now), now);
    limiter.rememberUnknown(username, state, now);
    const retry = retrySeconds(state.lockedUntil, now);
    durations.push(retry);
    now += retry * 1000;
    assert.equal(retrySeconds(limiter.getUnknown(username, now).lockedUntil, now), 0);
  }
  assert.deepEqual(durations, [0, 0, 0, 0, 60, 120, 240, 480, 900, 900]);
  assert.equal(limiter.getUnknown(username, now + 86400_000).count, 0);
});

test('Origin phải đúng giao thức và cổng, hoặc nằm trong danh sách cho phép', () => {
  const permits = origin => allowedOrigin(origin, '127.0.0.1:5173', 'http', 'https://local.example');
  assert(permits(undefined));
  assert(permits('http://127.0.0.1:5173'));
  assert(permits('https://local.example'));
  for (const origin of ['null', 'http://127.0.0.1', 'https://127.0.0.1:5173', 'http://127.0.0.1:5173/path']) {
    assert(!permits(origin));
  }
});

test('Cookie phiên chỉ nhận đúng một token đúng định dạng', () => {
  const token = 'A'.repeat(43);
  assert.equal(sessionToken('theme=dark; camera_session=' + token), token);
  assert.equal(sessionToken('camera_session=bad'), undefined);
  assert.equal(sessionToken(`camera_session=${token}; camera_session=${token}`), undefined);
  assert.match(sessionCookie('', 0), /Max-Age=0; Path=\/; HttpOnly; SameSite=Strict/u);
});

test('Guard tra lại DB mỗi lần và từ chối phiên hết hạn hoặc thu hồi', async () => {
  const token = 'A'.repeat(43);
  let expiresAt = Infinity, revoked = false, reads = 0;
  const service = new SessionsService({
    async query(sql, [value]) {
      if (!sql.includes('SELECT')) return [];
      reads++;
      assert.match(sql, /s\.revoked_at IS NULL AND s\.expires_at > now\(\)/);
      assert(value !== token && /^[a-f0-9]{64}$/.test(value));
      return revoked || expiresAt <= Date.now() ? [] : [{ id: 'fixture' }];
    },
  });
  const guard = new SessionGuard(service);
  const request = { headers: { cookie: 'camera_session=' + token } };
  const context = { switchToHttp: () => ({ getRequest: () => request }) };
  assert(await guard.canActivate(context));
  revoked = true;
  await assert.rejects(() => guard.canActivate(context), { status: 401 });
  revoked = false;
  expiresAt = 0;
  await assert.rejects(() => guard.canActivate(context), { status: 401 });
  assert.equal(reads, 3);
});
