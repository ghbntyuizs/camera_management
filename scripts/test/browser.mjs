import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export async function reservePorts(count) {
  const servers = [];
  const release = () => Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  try {
    for (let i = 0; i < count; i++) {
      const server = createServer();
      servers.push(server);
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    }
    return { numbers: servers.map(server => server.address().port), release };
  } catch (error) {
    await release();
    throw error;
  }
}

export async function startBrowser(base, until, route = '#/', { beforeNavigate } = {}) {
  const configured = process.env.CAMERA_TEST_BROWSER;
  const windows = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ];
  const executable = configured || (process.platform === 'win32' ? windows.find(existsSync) : 'chromium');
  if (!executable) throw new Error('Cần Chrome/Edge hoặc CAMERA_TEST_BROWSER trỏ tới trình duyệt Chromium');
  const profile = await mkdtemp(join(tmpdir(), 'camera-t87-chromium-'));
  const child = spawn(executable, [
    '--headless', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--autoplay-policy=no-user-gesture-required',
    '--disable-breakpad', '--disable-crash-reporter',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let spawnError = false;
  child.on('error', () => { spawnError = true; });
  let socket;
  async function close() {
    if (child.pid && child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
      await Promise.race([exited, sleep(4000)]);
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true, stdio: 'ignore', timeout: 5000,
        });
        else child.kill();
        await Promise.race([exited, sleep(4000)]);
      }
    }
    socket?.close();
    await rm(profile, { force: true, recursive: true, maxRetries: 8, retryDelay: 250 });
  }

  try {
    let port;
    await until(async () => {
      if (spawnError) throw new Error('Không mở được trình duyệt Chromium');
      try {
        port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim();
        return Boolean(port);
      } catch {
        return false;
      }
    }, 'Chrome DevTools', 12000);
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
    const page = tabs.find(tab => tab.type === 'page');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await until(() => socket.readyState === WebSocket.OPEN, 'DevTools WebSocket', 5000);
    let sequence = 0;
    const pending = new Map();
    const observers = new Set();
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      pending.get(msg.id)?.(msg);
      if (msg.method) for (const observer of observers) observer(msg.method, msg.params);
    };
    function call(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Chrome không phản hồi ${method}`));
        }, 10000);
        pending.set(id, msg => {
          clearTimeout(timeout);
          pending.delete(id);
          if (msg.error || msg.result.exceptionDetails) reject(new Error(`Chrome lỗi khi chạy ${method}`));
          else resolve(msg.result);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    const read = async expression => (await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    await call('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 2100, deviceScaleFactor: 1, mobile: false,
    });
    const navigate = route => call('Page.navigate', { url: base + '/' + route });
    await beforeNavigate?.({ call });
    await navigate(route);
    const sample = () => read(`Array.from(document.querySelectorAll('.camera-card'), card => {
      const video = card.querySelector('video');
      const mode = card.querySelector('[data-playback]')?.dataset.playback;
      return { mode, time: video?.videoWidth && video.readyState >= 2 ? video.currentTime : null };
    })`);
    return {
      close, read, navigate, call,
      observe(listener) {
        observers.add(listener);
        return () => observers.delete(listener);
      },
      screenshot: async () => Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
      async moving(interval = 350) {
        const before = await sample().catch(() => []);
        await sleep(interval);
        const after = await sample().catch(() => []);
        const playing = after.filter(({ mode, time }, index) =>
          ['webrtc', 'hls'].includes(mode) && time !== null
          && before[index]?.mode === mode && before[index]?.time !== null && time > before[index]?.time);
        return { total: playing.length, webrtc: playing.filter(video => video.mode === 'webrtc').length };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
