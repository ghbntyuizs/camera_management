import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reservePorts, startBrowser } from '../../scripts/test/browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const project = 'camera-l5-' + randomBytes(4).toString('hex');
const temp = mkdtempSync(join(tmpdir(), 'camera-l5-compose-'));
const override = join(temp, 'frontend.yml');
// Dùng bản Vite đã dựng để tránh tải dependency frontend lần nữa bên trong Docker.
writeFileSync(override, `services:
  frontend:
    build: !reset null
    image: camera-frontend:latest
    volumes:
      - ./frontend/dist:/usr/share/nginx/html:ro
      - ./frontend/nginx.conf:/etc/nginx/conf.d/default.conf:ro
`);
const args = ['compose', '-p', project, '-f', 'docker-compose.yml', '-f', 'docker-compose.test.yml', '-f', override];
const ports = await reservePorts(7);
const env = { ...process.env,
  CAMERA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
};
for (const [index, name] of ['WEBRTC','HLS','ICE','BACKEND','FRONTEND','RTSP','CONTROL'].entries()) env['TEST_' + name + '_PORT'] = String(ports.numbers[index]);
await ports.release();
const secret = 'CANARY-' + randomBytes(16).toString('hex') + '@/:#%';
function docker(command, input) {
  try {
    return execFileSync('docker', [...args, ...command], { cwd: root, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 180000 }).trim();
  } catch (error) {
    const details = String(error.stderr ?? '').trim().split(/\r?\n/).at(-1) ?? '';
    const safe = [secret, env.POSTGRES_PASSWORD, env.CAMERA_ENCRYPTION_KEY]
      .reduce((line, value) => line.replaceAll(value, '<ẩn>'), details);
    throw new Error('Docker ' + command[0] + ' thất bại (' + error.status + ') · ' + safe);
  }
}
async function until(condition, label, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await condition()) return;
    await delay(250);
  }
  throw new Error(label);
}
const base = 'http://127.0.0.1:' + env.TEST_FRONTEND_PORT;
const control = 'http://127.0.0.1:' + env.TEST_CONTROL_PORT;
let browser;
try {
  docker(['up', '-d', 'postgres']);
  await until(() => {
    try { docker(['exec','-T','postgres','pg_isready','-h','127.0.0.1','-U','camera','-d','camera']); return true; }
    catch { return false; }
  }, 'PostgreSQL chưa sẵn sàng', 100000);
  docker(['up', '-d', '--build', '--wait', '--wait-timeout', '100', 'frontend', 'fake-cameras']);
  docker(['exec','-T','backend','npm','run','seed']);
  docker(['exec','-T','backend','npm','run','user:create','--','--username','l5-operator','--role','operator'], secret + '\n');
  docker(['exec','-T','backend','npm','run','user:create','--','--username','l5-viewer','--role','viewer'], secret + '\n');
  console.log('Docker cô lập đã khởi động và seed.');
  const response = await fetch(base);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'same-origin');
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");

  browser = await startBrowser(base, until, '#/');
  const read = expression => browser.read(expression).catch(() => false);
  const logout = () => read(`document.querySelector('[data-testid="auth-user-menu"]').click();
    document.querySelector('[data-testid="auth-user-menu"]').ariaExpanded`);
  async function login(username = 'l5-operator') {
    await until(() => read('location.hash === "#/login" && !!document.getElementById("login-username")'), 'Chưa chuyển về đăng nhập');
    assert(await read(`(() => {
      for (const [id,value] of Object.entries(${JSON.stringify({'login-username':username,'login-password':secret})})) {
        const input=document.getElementById(id);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      document.querySelector('[data-testid=login-submit]').click(); return true;
    })()`));
  }
  await login();
  await until(() => read('location.hash === "#/" && !!document.querySelector(".camera-grid")'), 'Lưới không mở sau đăng nhập', 55000);
  await until(async () => (await browser.moving()).webrtc > 0, 'Chưa có hình WebRTC', 50000);
  const fixtureId = await read(`fetch('/api/cameras', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Camera dữ liệu thử L5', enabled: false,
      rtsp_main_url: 'rtsp://example.invalid/live', rtsp_sub_url: 'rtsp://example.invalid/sub', username: 'camera-fixture-account' })
  }).then(async response => response.ok ? (await response.json()).id : null)`);
  assert(fixtureId, 'Không tạo được camera thử có tài khoản nguồn');
  const active = async () => (await (await fetch(control + '/v3/paths/list?itemsPerPage=100')).json()).items
    .filter(path => path.name.startsWith('camera_')).reduce((count, path) => count + path.readers.length, 0);
  assert(await active() > 0);
  await logout();
  await until(() => read('!!document.querySelector("[data-testid=auth-logout]")'), 'Menu chưa mở');
  await read('document.querySelector("[data-testid=auth-logout]").click(); true');
  await until(() => read('location.hash === "#/login" && !document.querySelector("video")'), 'Lưới chưa đóng');
  await until(async () => await active() === 0, 'MediaMTX còn reader sau đăng xuất', 30000);
  console.log('Đăng nhập có hình WebRTC, đăng xuất còn 0 reader.');

  await browser.navigate('#/manage');
  const tracked = new Map();
  const bodies = new Map();
  let connectedAt, unauthorizedAt, api401At;
  function socketPacket(packet) {
    if (packet.includes('40/realtime,')) connectedAt ??= Date.now();
    if (packet.includes('44/realtime,{"message":"unauthorized"}')) unauthorizedAt ??= Date.now();
  }
  await browser.call('Network.enable');
  const unobserve = browser.observe((method, params) => {
    if (method === 'Network.webSocketFrameReceived') socketPacket(params.response.payloadData);
    if (method === 'Network.responseReceived') {
      const url = new URL(params.response.url);
      if (url.origin !== base) return;
      if (params.response.status === 401 && url.pathname.startsWith('/api/')) api401At ??= Date.now();
      if (params.response.status === 200 && (/^\/api\/cameras(?:\/|$)/u.test(url.pathname) || url.pathname === '/socket.io/')) {
        tracked.set(params.requestId, url.pathname);
      }
    }
    if (method !== 'Network.loadingFinished' || !tracked.has(params.requestId)) return;
    const path = tracked.get(params.requestId);
    tracked.delete(params.requestId);
    void browser.call('Network.getResponseBody', { requestId: params.requestId }).then(result => {
      const body = result.base64Encoded ? Buffer.from(result.body, 'base64').toString() : result.body;
      if (path === '/socket.io/') socketPacket(body);
      else bodies.set(path, JSON.parse(body));
    }).catch(() => {});
  });
  await login('l5-viewer');
  await until(() => read('location.hash === "#/manage" && !!document.querySelector(".camera-table")'), 'Chưa mở Danh sách viewer');
  assert(await read('!document.querySelector(".camera-toggle,.danger-icon") && !document.querySelector(\'a[href="#/targets"]\')'));
  const detail = '/api/cameras/' + fixtureId;
  const seedId = bodies.get('/api/cameras')?.find(camera => camera.enabled)?.id
    ?? await read('fetch("/api/cameras").then(response => response.json()).then(rows => rows.find(row => row.enabled).id)');
  assert(seedId);
  const stream = '/api/cameras/' + seedId + '/stream-info';
  await read(`Promise.all([${JSON.stringify(detail)}, ${JSON.stringify(stream)}].map(path => fetch(path).then(res => res.json()))).then(() => true)`);
  await until(() => connectedAt && ['/api/cameras', detail, stream].every(path => bodies.has(path)), 'Thiếu dữ liệu Network hoặc bắt tay socket viewer');
  const forbidden = new Set(['rtsp_main_url', 'rtsp_sub_url', 'username', 'stream_path']);
  function safe(value) {
    if (typeof value === 'string') return !value.includes('rtsp://') && !value.includes('camera-fixture-account');
    return !value || typeof value !== 'object'
      || Object.entries(value).every(([key, entry]) => !forbidden.has(key) && safe(entry));
  }
  assert(bodies.get('/api/cameras').some(camera => camera.id === fixtureId));
  for (const path of ['/api/cameras', detail, stream]) assert(safe(bodies.get(path)), 'Viewer nhận dữ liệu bị ẩn trong Network');
  console.log('DevTools Network viewer: danh sách, chi tiết, stream-info đều không có RTSP, username camera hoặc stream_path.');

  const revoked = Date.now();
  const updated = docker(['exec','-T','postgres','psql','-XAt','-v','ON_ERROR_STOP=1','-U','camera','-d','camera','-c',
    "UPDATE sessions SET revoked_at=now() WHERE revoked_at IS NULL AND user_id=(SELECT id FROM users WHERE username='l5-viewer')"]);
  assert.equal(updated, 'UPDATE 1');
  await until(() => unauthorizedAt, 'Network chưa nhận socket unauthorized', 12000);
  await until(() => read('location.hash === "#/login" && document.querySelector("[data-testid=login-notice]")?.textContent.includes("đã hết hạn")'),
    'Chưa báo hết phiên sau 20 giây', 20000);
  assert(!api401At || unauthorizedAt < api401At, 'UI nhận HTTP 401 trước tín hiệu socket');
  const redirected = Date.now() - revoked;
  assert(redirected <= 20000);
  await delay(1500);
  assert(await read('location.hash === "#/login" && !!document.querySelector("[data-testid=login-notice]")'));
  unobserve();
  console.log('Thu hồi phiên viewer: socket unauthorized sau ' + (unauthorizedAt - revoked) +
    ' ms, UI báo hết phiên sau ' + redirected + ' ms và giữ trang đăng nhập.');

  const attempts = await Promise.all(Array.from({ length: 9 }, () => fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'l5-nginx-check', password: secret }),
  })));
  const limited = attempts.find(item => item.status === 429 && item.headers.get('retry-after') === '6');
  assert(limited, 'Thiếu giới hạn 429 từ nginx');
  assert.equal((await limited.json()).code, 'RATE_LIMITED');
  console.log('nginx: đủ 3 header, burst trả 429 JSON và Retry-After: 6.');
} finally {
  try { await browser?.close(); } finally {
    try { docker(['down', '--volumes', '--rmi', 'local']); }
    finally { rmSync(override); rmdirSync(temp); }
  }
}
