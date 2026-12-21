import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';

const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'camera-l5-'));
const baseline = process.argv[3];
await mkdir(output, { recursive: true });
const helper = await readFile(new URL('../../scripts/test/browser.mjs', import.meta.url), 'utf8');
const { startBrowser } = await import('data:text/javascript;base64,' +
  Buffer.from(helper.replace('close, read, navigate,', 'close, read, navigate, call,')).toString('base64'));
async function until(condition, label, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await condition()) return;
    await delay(50);
  }
  throw new Error(label);
}

const user = { id: 'fixture', username: 'test', display_name: 'Người thử', role: 'admin', must_change_password: false };
let session = false, mode = 'invalid', cameraCalls = 0, socketCalls = 0;
const cameras = [{ id: 'fixture', name: 'Camera thử', status: 'offline', enabled: true, brand: 'fake', location_group: null,
  checkpoint: null, has_sub_stream: true, sort_order: 1, last_seen_at: null }];
const json = (res, status, body, headers) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const server = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  if (pathname.startsWith('/socket.io/')) { socketCalls++; return json(res, 404, {}); }
  if (pathname === '/api/auth/login') {
    if (mode === 'sending') await delay(1200);
    if (mode === 'ok') { session = true; return json(res, 200, { user, expires_at: '2099-01-01' }); }
    if (mode === 'limited') return json(res, 429, { code: 'RATE_LIMITED' }, { 'Retry-After': '2' });
    return json(res, 401, { code: 'INVALID_CREDENTIALS', message: 'Sai tài khoản hoặc mật khẩu.' });
  }
  if (pathname === '/api/auth/logout') { session = false; res.writeHead(204); return res.end(); }
  if (pathname.startsWith('/api/')) {
    if (pathname.startsWith('/api/cameras')) cameraCalls++;
    if (!session && pathname.startsWith('/api/auth/')) {
      return json(res, 401, { code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập.' });
    }
    const payload = { '/api/auth/me': { user, expires_at: '2099-01-01' }, '/api/cameras': cameras,
      '/api/cameras/summary': { total: 1, offline: 1, online: 0, connecting: 0, unknown: 0, disabled: 0 },
      '/api/targets': [{ id: 'target', name: 'Mục tiêu thử', cameraCount: 0,
        checkpoints: [{ id: 'checkpoint', name: 'Checkpoint thử', cameraCount: 0 }] }],
      '/api/events': { items: [], total: 0, pageSize: 50 } };
    if (pathname === '/api/auth/change-password') { user.must_change_password = false; res.writeHead(204); return res.end(); }
    return json(res, 200, payload[pathname] ?? {});
  }
  try {
    const asset = pathname.startsWith('/assets/') ? pathname : '/index.html';
    const mime = { '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.woff': 'font/woff' };
    const data = baseline && searchParams.has('baseline') && asset === '/index.html'
      ? await readFile(join(baseline, 'index.html'))
      : await readFile(new URL('../dist' + asset, import.meta.url)).catch(error => {
        if (baseline && asset !== '/index.html') return readFile(join(baseline, asset.slice(1)));
        throw error;
      });
    res.writeHead(200, { 'Content-Type': mime[extname(asset)] ?? 'text/html' });
    res.end(data);
  } catch { res.end(); }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await startBrowser(base, until, '#/manage');
  const read = source => browser.read(source).catch(() => null);
  const exists = id => read(`!!document.querySelector('[data-testid="${id}"]')`);
  const click = id => read(`document.querySelector('[data-testid="${id}"]').click(); true`);
  const set = (id, value) => read(`(() => {
    const input = document.getElementById(${JSON.stringify(id)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true })); return true;
  })()`);
  const type = async () => { await set('login-username', 'fixture'); await set('login-password', 'CANARY-browser@/:#%'); };
  const shot = async name => { await read('document.fonts.ready.then(() => true)'); await writeFile(join(output, name + '.png'), await browser.screenshot()); };
  const press = async (key, windowsVirtualKeyCode, shift = false) => {
    await browser.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode,
      ...(key === 'Enter' ? { text: '\r' } : {}), modifiers: shift ? 8 : 0 });
    await browser.call('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode, modifiers: shift ? 8 : 0 });
  };
  await until(() => exists('login-username'), 'Không hiện đăng nhập');
  assert.equal(await read('location.hash'), '#/login');
  assert.equal(cameraCalls, 0);
  assert.equal(socketCalls, 0);
  await press('Tab', 9);
  assert(await read('document.activeElement.id === "login-password"'));
  await press('Tab', 9);
  assert(await read('document.activeElement.dataset.testid === "login-toggle-password"'));
  await press('Enter', 13);
  assert(await read('document.getElementById("login-password").type === "text" && document.activeElement.ariaPressed === "true"'));
  await press('Enter', 13);
  assert(await read('document.getElementById("login-password").type === "password" && document.activeElement.ariaPressed === "false"'));
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false });
  assert(await read('document.documentElement.scrollWidth === innerWidth'));
  for (const width of [1440, 768, 375]) {
    await browser.call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.navigate('?width=' + width + '#/manage');
    await until(() => exists('login-username'), 'Thiếu form');
    assert(await read('document.documentElement.scrollWidth === innerWidth && document.activeElement.id === "login-username"'));
    const metrics = await read(`(() => Object.fromEntries(['.auth-card','.auth-logo','.auth-input','.auth-submit','.auth-toggle'].map(selector => {
      const {width, height} = document.querySelector(selector).getBoundingClientRect(); return [selector,[width,height]];
    })))()`);
    assert.equal(metrics['.auth-card'][0], width === 375 ? 343 : 448);
    assert.deepEqual(metrics['.auth-logo'], [112,112]);
    assert.equal(metrics['.auth-input'][1], 48);
    assert.equal(metrics['.auth-submit'][1], 52);
    assert.deepEqual(metrics['.auth-toggle'], [44,44]);
    await shot(width + '-mac-dinh');
    mode = 'invalid';
    await type();
    assert(await read('document.querySelector("form").checkValidity()'));
    await read('document.getElementById("login-password").focus(); true');
    await press('Enter', 13);
    await until(() => exists('login-error'), 'Thiếu cảnh báo sai thông tin');
    await until(() => read('document.activeElement.id === "login-password" && document.activeElement.value === "" && document.querySelectorAll("[aria-invalid=true]").length === 2 && !!document.querySelector("[role=alert]")'), 'Chưa trả focus về ô mật khẩu');
    await shot(width + '-sai');
    mode = 'limited';
    await set('login-password', 'CANARY-browser@/:#%');
    await click('login-submit');
    await until(() => read('document.querySelector("[data-testid=login-submit]").textContent.includes("Thử lại sau")'), 'Thiếu bộ đếm');
    await shot(width + '-429');
    await until(() => read('!document.querySelector("[data-testid=login-submit]").disabled'), 'Nút chưa tự mở');
    mode = 'sending';
    await click('login-submit');
    await until(() => read('document.querySelector("[data-testid=login-submit]").textContent.includes("Đang đăng nhập")'), 'Thiếu trạng thái gửi');
    assert(await read('document.getElementById("login-username").disabled && document.getElementById("login-password").disabled'));
    await shot(width + '-dang-gui');
    await until(() => read('!document.querySelector("[data-testid=login-submit]").disabled'), 'Yêu cầu chưa xong');
  }
  mode = 'ok';
  await type();
  await click('login-submit');
  await until(() => read('location.hash === "#/manage" && !!document.querySelector(".camera-table")'), 'Chưa quay về Danh sách');
  for (const role of ['admin', 'operator']) {
    const deletable = role === 'admin';
    user.role = role;
    await browser.navigate('?role=' + role + '#/manage');
    await until(() => read('!!document.querySelector(".camera-table")'), 'Thiếu danh sách của ' + role);
    assert.equal(await read('!!document.querySelector(\'[title="Xóa camera"]\')'), deletable);
    assert(await read(`!!document.querySelector('.camera-toggle') &&
      !!document.querySelector('[title="Sửa camera"]') && !!document.querySelector('[title="Kiểm tra kết nối"]') &&
      [...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Thêm camera')`));
    await browser.navigate('#/targets');
    await until(() => read(`!!document.querySelector('[title="Sửa checkpoint"]')`), 'Thiếu thao tác mục tiêu của ' + role);
    for (const kind of ['mục tiêu', 'checkpoint']) {
      assert.equal(await read(`!!document.querySelector(${JSON.stringify('[title="Xóa ' + kind + '"]')})`), deletable);
    }
  }
  await browser.navigate('#/manage');
  await until(() => read('!!document.querySelector(".camera-table")'), 'Chưa quay lại danh sách');
  await read('document.querySelector("[data-testid=auth-user-menu]").focus(); true');
  await press('Enter', 13);
  await until(() => exists('auth-change-password'), 'Menu chưa mở');
  await press('ArrowDown', 40);
  assert(await read('document.activeElement.dataset.testid === "auth-logout"'));
  await press('Escape', 27);
  assert(await read('document.activeElement.dataset.testid === "auth-user-menu"'));
  await click('auth-user-menu');
  await click('auth-logout');
  await until(() => exists('login-notice'), 'Thiếu thông báo đăng xuất');
  assert(await read('document.querySelector("[data-testid=login-notice]").textContent === "Bạn đã đăng xuất."'));
  user.role = 'viewer';
  await type();
  await click('login-submit');
  await until(() => read('location.hash === "#/manage" && !!document.querySelector(".camera-table")'), 'Thiếu danh sách viewer');
  assert(await read('!document.querySelector(".camera-toggle") && !document.querySelector("a[href=\\"#/targets\\"]") && !document.querySelector("[title=\\"Kiểm tra kết nối\\"]")'));
  session = false;
  const expiry = Date.now();
  await until(() => read('location.hash === "#/login" && document.querySelector("[data-testid=login-notice]")?.textContent.includes("đã hết hạn")'), 'Phiên chưa chuyển về đăng nhập', 20000);
  console.log('Hết hạn mô phỏng: ' + (Date.now() - expiry) + ' ms');
  user.must_change_password = true;
  await type();
  await click('login-submit');
  await until(() => exists('change-password-current'), 'Thiếu màn bắt buộc đổi mật khẩu');
  assert.equal(await read('location.hash'), '#/doi-mat-khau');
  await shot('375-doi-mat-khau');
  await set('change-password-current', 'CANARY-old@/:#%');
  await set('change-password-new', 'CANARY-new@/:#%');
  await set('change-password-confirm', 'CANARY-different@/:#%');
  await click('change-password-submit');
  await until(() => exists('change-password-error'), 'Thiếu kiểm tra xác nhận mật khẩu');
  await set('change-password-confirm', 'CANARY-new@/:#%');
  await click('change-password-submit');
  await until(() => read('location.hash === "#/manage" && !!document.querySelector(".camera-table")'), 'Chưa quay lại sau đổi mật khẩu');
  if (baseline) {
    user.role = 'admin';
    await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const [name, hash, title] of [
      ['luoi', '#/', 'Giám sát trực tiếp'], ['danh-sach', '#/manage', 'Quản lý camera'], ['su-kien', '#/events', 'Nhật ký sự kiện'],
    ]) {
      const layouts = [];
      for (const version of ['baseline', 'l5']) {
        await browser.navigate('?' + version + '=1' + hash);
        await until(() => read(`document.querySelector("main h1")?.textContent === ${JSON.stringify(title)}`), 'Không mở được trang so sánh');
        await delay(250);
        const layout = await read(`(() => {
          const rect = document.querySelector('main h1').getBoundingClientRect();
          return [rect.x, rect.y, rect.width, rect.height];
        })()`);
        layouts.push(layout);
        await shot(name + '-' + version);
      }
      assert.deepEqual(layouts[0], layouts[1], 'Tiêu đề trang cũ bị đổi bố cục');
    }
    console.log('Đã chụp trước/sau cả 3 trang, hình học tiêu đề khớp.');
  }
  console.log('Chromium đạt: 3 viewport, 12 ảnh đăng nhập, điều hướng, bàn phím, viewer, hết phiên và đổi mật khẩu bắt buộc.');
  console.log(output);
} finally {
  try { await browser?.close(); } finally { server.closeAllConnections(); server.close(); }
}
