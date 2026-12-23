import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const roles = ['viewer', 'operator', 'admin'];
const users = { admin: 'admin', operator: 'operator', viewer: 'viewer', forced: 'viewer', victim: 'viewer' };
const literal = value => "'" + value.replaceAll("'", "''") + "'";
export const canaryPassword = () => 'CANARY-' + randomBytes(20).toString('hex') + '@:/#%ệ';
export const cookieOf = response => response.headers.get('set-cookie')?.split(';', 1)[0];

export function testAuth({ args, env, root, backend = 'http://127.0.0.1:' + env.TEST_BACKEND_PORT, ip, audit }) {
  const address = new URL(backend);
  assert(address.protocol === 'http:' && address.hostname === '127.0.0.1' && address.port === String(env.TEST_BACKEND_PORT));
  const project = args[args.indexOf('-p') + 1];
  assert(args[0] === 'compose' && /^camera-(?:t87|l[0-9]+)-[a-f0-9]+$/.test(project) && args.includes('docker-compose.test.yml'),
    'Chỉ chạy helper trên project Compose thử nghiệm cô lập');
  assert(ip, 'Cần IP thử riêng cho từng nhóm');
  const passwords = new Map();
  const sessions = new Map();
  const inFlight = new Map();
  function attachAudit(observer) {
    audit = observer;
    for (const password of passwords.values()) audit.secret(password);
  }

  function docker(command, input) {
    try {
      return execFileSync('docker', [...args, ...command], {
        cwd: root, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000,
      }).trim();
    } catch {
      // Không chuyển stderr, tham số tiến trình hoặc nội dung CLI ra log.
      throw new Error('Lệnh Docker thử nghiệm thất bại: ' + command[0]);
    }
  }

  function sql(query) {
    return docker(['exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'camera', '-d', 'camera', '-c', query]);
  }
  function checkedName(name) {
    assert(/^test-[a-z0-9-]+$/.test(name) && name.length <= 64, 'Tên tài khoản thử phải có tiền tố test-');
    return literal(name);
  }
  function provision(name, role, { password = canaryPassword(), hours = '12', forced = false } = {}) {
    const where = checkedName(name);
    assert(roles.includes(role));
    assert(/^\d{1,4}$/.test(hours));
    audit?.secret(password);
    passwords.set(name, password);
    const exists = sql(`SELECT count(*) FROM users WHERE username=${where}`) === '1';
    const command = exists
      ? ['user:reset-password', '--', '--username', name]
      : ['user:create', '--', '--username', name, '--role', role, '--session-hours', hours];
    docker(['exec', '-T', 'backend', 'npm', 'run', ...command], password + '\n');
    sql(`UPDATE users SET role=${literal(role)}, session_hours=${Number(hours)}, is_active=true,
      must_change_password=${forced}, failed_count=0, locked_until=NULL WHERE username=${where}`);
    sessions.delete(name);
  }
  function setupTestUsers() {
    for (const [key, role] of Object.entries(users)) provision('test-' + key, role, { forced: key === 'forced' });
  }
  function cleanupTestUsers() {
    const owned = [...passwords.keys()].map(checkedName);
    if (owned.length) sql(`DELETE FROM users WHERE username IN (${owned.join(',')})`);
    sessions.clear();
    passwords.clear();
  }

  function request(path, init = {}) {
    assert(path.startsWith('/') && !path.startsWith('//'));
    const headers = new Headers(init.headers);
    if (!headers.has('X-Forwarded-For')) headers.set('X-Forwarded-For', typeof ip === 'function' ? ip() : ip);
    return fetch(backend + path, { signal: AbortSignal.timeout(15000), ...init, headers });
  }
  function login(name, password, headers) {
    return request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ username: name, password }) });
  }
  async function loginAs(role) {
    const name = 'test-' + role;
    assert(passwords.has(name), 'Chưa tạo tài khoản thử');
    const response = await login(name, passwords.get(name));
    if (response.ok) {
      const cookie = cookieOf(response);
      assert(cookie?.startsWith('camera_session='), 'Thiếu cookie phiên');
      sessions.set(name, cookie);
    }
    return response;
  }
  async function changePasswordAs(role) {
    const name = 'test-' + role;
    const next = canaryPassword();
    audit?.secret(next);
    const response = await fetchAs(role, '/auth/change-password', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ current_password: passwords.get(name), new_password: next }),
    });
    if (response.ok) passwords.set(name, next);
    return response;
  }
  async function loginForm(browser, until, role, { invalidPassword, keyboard = false } = {}) {
    const username = 'test-' + role;
    assert(passwords.has(username), 'Chưa tạo tài khoản thử');
    let forwarded;
    const stop = browser.observe((method, event) => {
      if (method !== 'Fetch.requestPaused') return;
      // Chuyển riêng yêu cầu của biểu mẫu vào API loopback để tránh dùng hạn mức nginx.
      forwarded = (async () => {
        try {
          const response = await request('/auth/login', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: event.request.postData,
          });
          const headers = [...response.headers].filter(([name]) => ['content-type', 'set-cookie'].includes(name));
          await browser.call('Fetch.fulfillRequest', { requestId: event.requestId, responseCode: response.status,
            responseHeaders: headers.map(([name, value]) => ({ name, value })),
            body: Buffer.from(await response.arrayBuffer()).toString('base64') });
          return response.status;
        } catch {
          return 0;
        }
      })();
    });
    try {
      await browser.call('Fetch.enable', { patterns: [{ urlPattern: '*/api/auth/login' }] });
      await until(() => browser.read(`location.hash === '#/login' &&
        !!document.querySelector('[data-testid=login-submit]:enabled')`).catch(() => false), 'form đăng nhập');
      const values = { 'login-username': username, 'login-password': invalidPassword ?? passwords.get(username) };
      if (keyboard) {
        for (const [id, value] of Object.entries(values)) {
          await browser.read(`(() => {
            const input = document.querySelector('[data-testid=${id}]');
            input.focus();
            input.select();
            return true;
          })()`);
          await browser.call('Input.insertText', { text: value });
        }
        assert(await browser.read(`(() => {
          const button = document.querySelector('[data-testid=login-submit]:enabled');
          if (!button?.form.checkValidity()) return false;
          button.form.requestSubmit(button);
          return true;
        })()`), 'Biểu mẫu đăng nhập chưa hợp lệ');
      } else {
        assert(await browser.read(`(() => {
          for (const [id, value] of Object.entries(${JSON.stringify(values)})) {
            const input = document.querySelector('[data-testid=' + id + ']');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
          return true;
        })()`), 'Không nhập được biểu mẫu');
        await browser.read("document.querySelector('[data-testid=login-submit]').click()");
      }
      await until(() => Boolean(forwarded), 'biểu mẫu gửi yêu cầu đăng nhập');
      assert.equal(await forwarded, invalidPassword ? 401 : 200, 'Đăng nhập từ Chromium thất bại');
    } finally {
      stop();
      await browser.call('Fetch.disable');
    }
  }
  async function sessionCookie(role) {
    assert(Object.hasOwn(users, role), 'Vai trò thử không hợp lệ');
    const name = 'test-' + role;
    const existing = sessions.get(name);
    if (existing) return existing;
    if (!inFlight.has(name)) {
      const pending = (async () => {
        const response = await loginAs(role);
        assert.equal(response.status, 200, 'Không đăng nhập được ' + name);
        await response.body?.cancel();
        return sessions.get(name);
      })().finally(() => inFlight.delete(name));
      inFlight.set(name, pending);
    }
    return inFlight.get(name);
  }
  async function fetchAs(role, path, init = {}) {
    const headers = new Headers(init.headers);
    const initial = await sessionCookie(role);
    headers.set('Cookie', initial);
    const response = await request(path, { ...init, headers });
    if (response.status !== 401) return response;
    await response.body?.cancel();
    if (sessions.get('test-' + role) === initial) sessions.delete('test-' + role);
    headers.set('Cookie', await sessionCookie(role));
    return request(path, { ...init, headers });
  }
  async function browserContext(browser, role) {
    const token = (await sessionCookie(role)).slice('camera_session='.length);
    const { success } = await browser.call('Network.setCookie', {
      name: 'camera_session', value: token, url: backend, path: '/', httpOnly: true, sameSite: 'Strict',
    });
    assert(success, 'Chromium không lưu được cookie phiên');
  }
  function forceExpire(token) {
    const hash = createHash('sha256').update(token.replace(/^camera_session=/, '')).digest('hex');
    return sql(`UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash='${hash}'
      AND user_id IN (SELECT id FROM users WHERE left(username,5)='test-')`);
  }
  function setRole(name, role) {
    assert(roles.includes(role));
    return sql(`UPDATE users SET role=${literal(role)} WHERE username=${checkedName(name)}`);
  }
  function disableUser(name) {
    return sql(`UPDATE users SET is_active=false WHERE username=${checkedName(name)}`);
  }
  async function restartBackend() {
    docker(['restart', 'backend']);
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await request('/health', { signal: AbortSignal.timeout(1500) }).then(r => r.ok).catch(() => false)) return;
      await sleep(500);
    }
    throw new Error('Backend thử nghiệm chưa sẵn sàng sau restart.');
  }
  return { attachAudit, setupTestUsers, cleanupTestUsers, provision, request, login, loginAs, changePasswordAs, loginForm, sessionCookie, fetchAs, browserContext, sql,
    forceExpire, setRole, disableUser, restartBackend };
}
