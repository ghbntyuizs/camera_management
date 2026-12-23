import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function targetsUi({ test, api, until, base, startBrowser, browserContext }) {
  await test('Quản lý mục tiêu và checkpoint trên giao diện', async () => {
    const suffix = randomUUID().slice(0, 8);
    const targetName = 'test-target-' + suffix;
    const checkpointName = 'test-checkpoint-' + suffix;
    const renamedTarget = targetName + ' mới';
    const renamedCheckpoint = checkpointName + ' mới';
    const browser = await startBrowser(base, until, '#/targets', 'operator');

    function click(label, scope = 'body') {
      return browser.read(`(() => {
        const label = ${JSON.stringify(label)};
        const button = [...document.querySelectorAll(${JSON.stringify(scope + ' button')})]
          .find(item => (item.getAttribute('aria-label') ?? item.textContent.trim()) === label);
        if (!button || button.disabled) return false;
        button.click();
        return true;
      })()`);
    }

    const visible = name => browser.read(`[...document.querySelectorAll('.location-list strong')]
      .some(item => item.textContent === ${JSON.stringify(name)})`);
    const catalog = async name => (await api('/targets')).find(item => item.name === name);
    async function submit(action, name) {
      await until(() => click(action), action);
      if (name) {
        assert(await browser.read(`(() => {
          const input = document.querySelector('dialog input');
          if (!input) return false;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(name)});
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`));
      }
      const confirm = name ? 'Lưu' : 'Xác nhận xóa';
      await until(() => click(confirm, 'dialog'), confirm);
      await until(async () => {
        const dialog = await browser.read(`(() => {
          const dialog = document.querySelector('dialog');
          return dialog ? { error: dialog.querySelector('[role="alert"]')?.textContent } : null;
        })()`);
        if (dialog?.error) throw new Error(dialog.error);
        return dialog === null;
      }, action + ' hoàn tất');
    }

    try {
      await submit('Thêm mục tiêu', targetName);
      await until(() => visible(targetName), 'mục tiêu hiển thị');
      const { id: targetId } = await catalog(targetName);

      await submit('Thêm checkpoint', checkpointName);
      await until(() => visible(checkpointName), 'checkpoint hiển thị');
      const [{ id: checkpointId }] = (await catalog(targetName)).checkpoints;

      await submit('Sửa checkpoint ' + checkpointName, renamedCheckpoint);
      await until(() => visible(renamedCheckpoint), 'checkpoint hiện tên mới');
      await submit('Sửa mục tiêu ' + targetName, renamedTarget);
      await until(() => visible(renamedTarget), 'mục tiêu hiện tên mới');
      const updated = await catalog(renamedTarget);
      assert.equal(updated.id, targetId);
      assert.deepEqual(updated.checkpoints.map(({ id, name }) => ({ id, name })), [
        { id: checkpointId, name: renamedCheckpoint },
      ]);

      await browserContext(browser, 'admin');
      await browser.navigate('?test-session=admin#/targets');
      await until(() => browser.read(`(() => {
        const label = [...document.querySelectorAll('.location-select strong')]
          .find(item => item.textContent === ${JSON.stringify(renamedTarget)});
        if (!label) return false;
        label.closest('button').click();
        return true;
      })()`), 'chọn mục tiêu bằng phiên quản trị');
      await submit('Xóa checkpoint ' + renamedCheckpoint);
      await until(async () => !await visible(renamedCheckpoint), 'checkpoint biến mất');
      assert.equal((await catalog(renamedTarget)).checkpoints.length, 0);
      await submit('Xóa mục tiêu ' + renamedTarget);
      await until(async () => !await visible(renamedTarget), 'mục tiêu biến mất');
      assert.equal(await catalog(renamedTarget), undefined);
      return 'Đã thêm, đọc, đổi tên và xóa cả mục tiêu lẫn checkpoint qua Chromium';
    } finally {
      try {
        await browser.close();
      } finally {
        const target = await catalog(targetName) ?? await catalog(renamedTarget);
        if (target) {
          const url = '/targets/' + target.id;
          for (const checkpoint of target.checkpoints) {
            await api(url + '/checkpoints/' + checkpoint.id, { method: 'DELETE', expected: 204 });
          }
          await api(url, { method: 'DELETE', expected: 204 });
        }
      }
    }
  });
}
