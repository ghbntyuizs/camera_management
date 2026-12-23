import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { authApi } from './auth-api.mjs';
import { canaryPassword } from './auth.mjs';
import { checkPermissions } from './group-g-permissions.mjs';
import { browserGroup } from './group-g-browser.mjs';

export async function groupG(context) {
  const { test, docker, auth, base } = context;
  const secrets = new Set(), responses = [], output = [];
  let httpCount = 0;
  const audit = {
    secret(value) {
      secrets.add(value);
      secrets.add(encodeURIComponent(value));
    },
    body(raw) { responses.push(raw); },
    async response(response) {
      httpCount++;
      const cookie = response.headers.get('set-cookie');
      const token = cookie?.match(/camera_session=([\w-]{43})(?:;|$)/)?.[1];
      if (token) audit.secret(token);
      // Cookie phiên chỉ xuất hiện ở header Set-Cookie cấp phiên.
      audit.body([...response.headers].filter(([key]) => key !== 'set-cookie').flat().join('\n'));
      audit.body(await response.clone().text());
    },
  };
  function scan(label, values) {
    const variants = [...secrets];
    assert(!values.some(value => variants.some(secret => value.includes(secret) ||
      value.includes(secret.replace(/%[A-F0-9]{2}/g, part => part.toLowerCase())))), 'Dữ liệu nhạy cảm trong ' + label);
  }
  auth.attachAudit(audit);
  const originalFetch = globalThis.fetch;
  const originals = { log: console.log, error: console.error };
  let leakedOutput = false;
  for (const level of ['log', 'error']) {
    console[level] = (...args) => {
      const line = args.join(' ');
      output.push(line);
      try { scan('đầu ra bộ test', [line]); } catch { leakedOutput = true; return; }
      originals[level](...args);
    };
  }
  globalThis.fetch = async (...args) => {
    const response = await originalFetch(...args);
    const target = new URL(args[0]);
    if (target.origin === base || target.port === String(context.env.TEST_BACKEND_PORT)) await audit.response(response);
    return response;
  };
  try {
    await authApi({ ...context, audit, group: true });
    await test('G8 Origin lạ không thể tạo camera', async () => {
      const name = 'test-g-csrf';
      const init = { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, enabled: false, rtsp_main_url: 'rtsp://example.invalid/live' }) };
      const rows = () => auth.sql("SELECT count(*) FROM cameras WHERE name='test-g-csrf'");
      try {
        const denied = await auth.fetchAs('operator', '/cameras', {
          ...init, headers: { ...init.headers, origin: 'https://foreign.invalid' },
        });
        assert.equal(denied.status, 403);
        assert.equal((await denied.json()).code, 'FORBIDDEN');
        assert.equal(rows(), '0');
        assert.equal((await auth.fetchAs('operator', '/cameras', init)).status, 201);
        assert.equal(rows(), '1');
      } finally {
        const id = auth.sql("SELECT id FROM cameras WHERE name='test-g-csrf'");
        if (id) assert.equal((await auth.fetchAs('admin', '/cameras/' + id, { method: 'DELETE' })).status, 204);
      }
      return 'Origin lạ trả 403, 0 bản ghi · không có Origin trả 201 · đã dọn fixture';
    });
    const permissionContext = { ...context, audit };
    await checkPermissions(permissionContext);
    await browserGroup(permissionContext);
    await test('G14 Độ trễ HTTP', async () => {
      const login = [], reads = [];
      async function measure(times, count, send, status) {
        for (let i = 0; i < count; i++) {
          const started = performance.now();
          const result = await send();
          assert.equal(result.status, status);
          await result.arrayBuffer();
          times.push(performance.now() - started);
        }
        times.sort((a, b) => a - b);
      }
      await measure(login, 10, () => auth.loginAs('operator'), 200);
      await measure(reads, 200, () => auth.fetchAs('viewer', '/cameras'), 200);
      const median = values => (values[values.length / 2 - 1] + values[values.length / 2]) / 2;
      return 'Đăng nhập n=10 trung vị ' + median(login).toFixed(1) + ' ms, p95 ' + login[9].toFixed(1) +
        ' ms · GET n=200 trung vị ' + median(reads).toFixed(1) + ' ms';
    });
    function checkLeaks() {
      assert(!leakedOutput);
      scan('phản hồi HTTP và Network', responses);
      scan('đầu ra bộ test', output);
      for (const service of ['backend', 'frontend', 'postgres', 'mediamtx']) scan('log ' + service, [docker('logs', '--no-color', service)]);
      scan('auth_events', [auth.sql('SELECT row_to_json(auth_events) FROM auth_events')]);
      scan('pg_dump', [docker('exec', '-T', 'postgres', 'pg_dump', '-U', 'camera', '-d', 'camera')]);
      scan('gói JavaScript', [docker('exec', '-T', 'frontend', 'sh', '-c', 'cat /usr/share/nginx/html/assets/*.js')]);
    }
    await test('G9 Rò rỉ thông tin xác thực', () => {
      checkLeaks();
      return httpCount + ' phản hồi HTTP · 4 log · auth_events · pg_dump · bundle JS · đầu ra · 0 khớp';
    });
    await test('G13 Giới hạn nginx và header bảo vệ', async () => {
      const home = await fetch(base);
      for (const [name, value] of Object.entries({
        'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
        'content-security-policy': "frame-ancestors 'none'",
      })) assert.equal(home.headers.get(name), value);
      const password = canaryPassword();
      audit.secret(password);
      const attempts = await Promise.all(Array.from({ length: 9 }, () => fetch(base + '/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'test-nginx', password }),
      })));
      const limited = attempts.filter(item => item.status === 429 && Number(item.headers.get('retry-after')) > 0);
      assert(limited.length > 0);
      for (const response of limited) assert.equal((await response.json()).code, 'RATE_LIMITED');
      await sleep(65000);
      checkLeaks();
      return limited.length + '/9 trả 429 JSON có Retry-After · 3 header · chờ 65 giây';
    });
  } finally {
    globalThis.fetch = originalFetch;
    Object.assign(console, originals);
  }
}
