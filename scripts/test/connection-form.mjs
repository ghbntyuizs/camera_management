import assert from 'node:assert/strict';

export async function connectionForm({ test, docker, api, until, base, startBrowser, loginForm, auth, credential, checkRedaction, assertNoProbes }) {
  await test('C2 Mật khẩu qua form, PostgreSQL và MediaMTX', async () => {
    const name = 'test-c-form';
    const browser = await startBrowser(base, until, '#/manage');
    let stage = 'đăng nhập qua biểu mẫu';
    try {
      await loginForm(browser, until, 'operator');
      stage = 'mở form';
      const click = label => browser.read(`(() => {
        const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === ${JSON.stringify(label)});
        if (!button || button.disabled) return false;
        button.click();
        return true;
      })()`);
      await until(async () => {
        if (await browser.read("!!document.querySelector('dialog')").catch(() => false)) return true;
        return click('Thêm camera').catch(() => false);
      }, stage, 35000);
      stage = 'nhập thông tin';
      const fields = {
        'Tên camera': name, 'Tên đăng nhập RTSP': credential.username, 'Mật khẩu RTSP': credential.password,
        'URL luồng nét': 'rtsp://' + auth, 'URL luồng nhẹ': 'rtsp://' + auth,
      };
      assert(await browser.read(`(() => {
        for (const [label, value] of Object.entries(${JSON.stringify(fields)})) {
          const input = [...document.querySelectorAll('dialog label')]
            .find(item => item.firstChild.textContent.trim() === label)?.querySelector('input');
          if (!input) return false;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return true;
      })()`));
      let started = performance.now();
      stage = 'kiểm tra kết nối trong form';
      assert(await click('Kiểm tra kết nối'));
      await until(() => browser.read("document.querySelector('dialog .form-success')?.textContent.includes('OK')").catch(() => false), 'form báo OK', 15000);
      const formTime = Math.round(performance.now() - started);
      assert(formTime <= 15000);
      assertNoProbes();
      stage = 'lưu camera và kiểm tra DB';
      assert(await click('Lưu camera'));
      await until(() => browser.read("!document.querySelector('dialog')"), 'form đã lưu');
      const camera = (await api('/cameras')).find(item => item.name === name);
      assert(camera && /^[a-f0-9-]{36}$/.test(camera.id));
      try {
        const stored = docker('exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1',
          '-U', 'camera', '-d', 'camera', '-c',
          `SELECT (password_encrypted LIKE '%.%.%' AND position('@' IN rtsp_main_url) = 0)::text FROM cameras WHERE id = '${camera.id}'`);
        assert.equal(stored, 'true');
        started = performance.now();
        const saved = await api('/cameras/test-connection', { method: 'POST', body: { camera_id: camera.id } });
        const savedTime = Math.round(performance.now() - started);
        assert(savedTime <= 15000);
        checkRedaction(saved);
        assert.equal(saved.main.code, 'OK');
        assert.equal(saved.sub.code, 'OK');
        assertNoProbes();
        stage = 'xem camera đã lưu';
        await until(async () => (await api('/cameras/' + camera.id)).status === 'online', 'camera đã lưu chuyển online');
        await browser.navigate('#/');
        await until(() => browser.read(`[...document.querySelectorAll('.camera-card')].some(card =>
          card.textContent.includes(${JSON.stringify(name)}) &&
          card.querySelector('[data-playback="webrtc"] video')?.currentTime > 0)`).catch(() => false), 'camera có hình WebRTC', 30000);
        return `form ${formTime} ms · probe từ DB ${savedTime} ms · 2 luồng OK · WebRTC có hình`;
      } finally {
        await api('/cameras/' + camera.id, { method: 'DELETE', expected: 204 });
      }
    } catch (error) {
      throw new Error(`${stage} · ${error.message}`);
    } finally {
      await browser.close();
    }
  });
}
