import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { canaryPassword } from './auth.mjs';
import { startBrowser } from './browser.mjs';
import { resilience } from './resilience.mjs';

export async function browserGroup({ test, auth, docker, api, until, base, env, audit }) {
  const login = (browser, role, invalidPassword) => auth.loginForm(browser, until, role, { keyboard: true, invalidPassword });
  const open = (route, role) => startBrowser(base, until, route, {
    beforeNavigate: role ? browser => auth.browserContext(browser, role) : undefined,
  });
  const recoveryCookie = await auth.sessionCookie('viewer');
  await resilience({ docker, api, until, base, env,
    restartServices: ['backend', 'postgres'], sessionRecovery: async () => {
      assert.equal((await auth.request('/auth/verify', {
        headers: { cookie: recoveryCookie },
      })).status, 204);
    },
    test: (name, run) => test('G10 ' + name, run),
    startBrowser: () => open('#/', 'viewer'),
  });
  await test('G12 Đăng nhập, quyền giao diện và thu hồi', async () => {
    let browser;
    let stop;
    let stage = 'mở trang khi chưa có cookie';
    const fixture = await api('/cameras', { method: 'POST', expected: 201, body: {
      name: 'test-g-browser', enabled: false, rtsp_main_url: 'rtsp://example.invalid/live', username: 'test-g-source',
    } });
    const wrong = canaryPassword();
    audit.secret(wrong);
    const read = source => browser.read(source).catch(() => false);
    const selector = id => '[data-testid=' + id + ']';
    const exists = id => read(`!!document.querySelector(${JSON.stringify(selector(id))})`);
    const click = id => read(`document.querySelector(${JSON.stringify(selector(id))}).click(); true`);
    const readers = async () => {
      const response = await fetch('http://127.0.0.1:' + env.TEST_CONTROL_PORT + '/v3/paths/list?itemsPerPage=100');
      assert(response.ok);
      return (await response.json()).items.filter(item => item.name.startsWith('camera_'))
        .reduce((sum, item) => sum + item.readers.length, 0);
    };
    try {
      browser = await open('#/manage');
      await until(() => exists('login-username'), 'chưa hiện đăng nhập');
      assert.equal(await read('location.hash'), '#/login');
      stage = 'gửi mật khẩu sai';
      await login(browser, 'operator', wrong);
      await until(() => exists('login-error'), 'thiếu lỗi biểu mẫu');
      await until(() => read('document.activeElement.dataset.testid === "login-password" && document.activeElement.value === ""'),
        'mật khẩu phải bị xóa và nhận focus');
      stage = 'đăng nhập đúng sau lỗi';
      await login(browser, 'operator');
      await until(() => read('location.hash === "#/manage" && !!document.querySelector(".camera-table")'), 'không quay về route đã lưu');
      await browser.close();
      stage = 'giao diện các vai trò';
      await auth.provision('test-forced', 'viewer', { forced: true });
      browser = await open('#/manage', 'forced');
      await until(() => exists('change-password-submit'), 'thiếu form đổi mật khẩu bắt buộc');
      await browser.navigate('#/events');
      await until(() => read('location.hash === "#/doi-mat-khau"'), 'thoát được trang đổi mật khẩu bắt buộc');
      await browser.close();
      for (const role of ['admin', 'operator', 'viewer']) {
        browser = await open('#/manage', role);
        await until(() => read('!!document.querySelector(".camera-table")'), 'thiếu bảng camera ' + role);
        assert.equal(await read('!!document.querySelector(".danger-icon,[data-testid=camera-delete]")'), role === 'admin');
        if (role !== 'viewer') await browser.close();
      }
      await browser.call('Network.enable');
      stage = 'kiểm tra Network của viewer';
      const paths = new Map(), payloads = new Map();
      let meRequests = 0;
      stop = browser.observe((event, data) => {
        if (event === 'Network.requestWillBeSent' && data.request.url === base + '/api/auth/me') meRequests++;
        if (event === 'Network.responseReceived' && data.response.url.startsWith(base + '/api/cameras')) {
          paths.set(data.requestId, new URL(data.response.url).pathname);
        }
        if (event === 'Network.loadingFinished' && paths.has(data.requestId)) {
          const path = paths.get(data.requestId);
          void browser.call('Network.getResponseBody', { requestId: data.requestId }).then(({ body, base64Encoded }) => {
            const raw = base64Encoded ? Buffer.from(body, 'base64').toString() : body;
            audit.body(raw);
            payloads.set(path, raw);
          }).catch(() => {});
        }
      });
      const detail = '/api/cameras/' + fixture.id;
      const live = (await api('/cameras')).find(row => row.enabled);
      assert(live);
      const networkRoutes = ['/api/cameras', detail, '/api/cameras/' + live.id + '/stream-info'];
      await read(`Promise.all(${JSON.stringify(networkRoutes)}.map(p=>fetch(p).then(r=>r.text()))).then(()=>true)`);
      await until(() => networkRoutes.every(path => payloads.has(path)), 'thiếu phản hồi DevTools Network');
      for (const raw of payloads.values()) assert(!/rtsp:\/\/|"rtsp_[^"]*"|"username"|"stream_path"/.test(raw));
      assert(await read('!document.body.innerText.includes("rtsp://")'));
      await browser.navigate('#/');
      stage = 'đăng xuất và dọn reader';
      await until(async () => (await browser.moving()).total > 0 && await readers() > 0, 'lưới viewer chưa phát', 45000);
      await click('auth-user-menu');
      await until(() => exists('auth-logout'), 'thiếu nút đăng xuất');
      await click('auth-logout');
      await until(async () => await exists('login-username') && await readers() === 0, 'còn reader sau đăng xuất', 30000);
      stage = 'đăng nhập lại và thu hồi phiên';
      await login(browser, 'viewer');
      await until(() => exists('auth-user-menu'), 'chưa vào lại sau đăng xuất');
      const began = Date.now();
      auth.sql("UPDATE sessions SET revoked_at=now() WHERE revoked_at IS NULL AND user_id=(SELECT id FROM users WHERE username='test-viewer')");
      await until(async () => await exists('login-notice') && await read('location.hash === "#/login"'), 'UI chưa báo hết phiên', 20000);
      const elapsed = Date.now() - began;
      assert(elapsed <= 20000);
      const requestsAfterRedirect = meRequests;
      await sleep(16000);
      assert(await exists('login-notice'));
      assert.equal(meRequests, requestsAfterRedirect, 'Còn gọi /auth/me sau khi phiên đã hết');
      return '0 reader sau đăng xuất · viewer sạch RTSP · thu hồi về login ' + elapsed + ' ms';
    } catch (error) {
      throw new Error(stage + ' · ' + error.message);
    } finally {
      stop?.();
      try { await browser?.close(); } finally {
        await api('/cameras/' + fixture.id, { method: 'DELETE', expected: 204 });
      }
    }
  });
  for (const value of ['http://example.invalid', '//example.invalid', 'javascript:alert(1)']) {
    const label = value.startsWith('//') ? 'URL tương đối theo giao thức' : value.split(':')[0];
    await test('G12 Bỏ route quay lại ' + label, async () => {
      const browser = await open('#/manage');
      try {
        await until(() => browser.read("location.hash === '#/login'").catch(() => false), 'chưa tới form đăng nhập');
        const settled = `new Promise(resolve => {
          const check = () => {
            if (location.hash !== '#/login') return;
            window.removeEventListener('hashchange', check);
            resolve(true);
          };
          window.addEventListener('hashchange', check);
          location.hash = ${JSON.stringify('#/' + value)};
        })`;
        assert(await browser.read(settled));
        await login(browser, 'operator');
        await until(() => browser.read('location.hash === "#/"').catch(() => false), 'route nguy hiểm chưa bị bỏ');
        return 'Chromium về #/ tại cùng nguồn';
      } finally { await browser.close(); }
    });
  }
}
