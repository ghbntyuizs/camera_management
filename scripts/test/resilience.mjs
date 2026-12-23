import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const core = ['postgres', 'backend', 'frontend', 'mediamtx', 'fake-cameras'];
const seconds = ms => (ms / 1000).toFixed(1) + 's';
const now = () => performance.now();

export async function resilience({ test, docker, api, until, base, env, startBrowser, restartServices, sessionRecovery }) {
  if (restartServices.some(service => ![...core, 'toàn bộ'].includes(service))) throw new Error('Dịch vụ restart không hợp lệ');
  const targeted = restartServices.length > 0;
  let browser;
  let marker;
  let schemaBefore;
  let migrationsBefore;
  let databaseBefore;
  let lifecycleBefore;
  let expectedPaths;

  const database = sql => docker('exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'camera', '-d', 'camera', '-c', sql);
  const schema = () => {
    const dump = docker('exec', '-T', 'postgres', 'pg_dump', '--schema-only', '--no-owner', '--no-privileges',
      '-U', 'camera', '-d', 'camera');
    const canonical = dump.split(/\r?\n/).filter(line => !/^\\(?:un)?restrict\s/.test(line)).join('\n');
    return createHash('sha256').update(canonical).digest('hex');
  };
  const cameraRows = () => database('SELECT id, name, enabled, stream_path FROM cameras ORDER BY id');
  const lifecycleEvents = () => database("SELECT type, count(*) FROM camera_events WHERE type IN ('added', 'deleted') GROUP BY type ORDER BY type");
  const migrations = () => database('SELECT name FROM migrations ORDER BY id');
  function pathNames() {
    const script = `(async () => {
      const paths = [];
      for (let page = 0, pageCount = 1; page < pageCount; page++) {
        const r = await fetch(process.env.MEDIAMTX_API_URL + '/v3/config/paths/list?itemsPerPage=10&page=' + page);
        if (!r.ok) process.exit(1);
        const result = await r.json();
        pageCount = result.pageCount;
        paths.push(...(result.items ?? []).map(item => item.name));
      }
      console.log(JSON.stringify(paths));
    })().catch(() => process.exit(1))`;
    return JSON.parse(docker('exec', '-T', 'backend', 'node', '-e', script));
  }
  function verifyPaths() {
    const paths = pathNames();
    assert.deepEqual(paths.filter(path => path.startsWith('camera_')).sort(), expectedPaths);
    assert.equal(paths.filter(path => path.startsWith('probe_')).length, 0, 'Còn path probe_');
  }
  async function publishersReady() {
    try {
      const response = await fetch(`http://127.0.0.1:${env.TEST_CONTROL_PORT}/v3/paths/list?itemsPerPage=100`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return false;
      const { items } = await response.json();
      return items.filter(({ name, ready }) => ready && /^cam(?:[1-9]|10)_(main|sub)$/.test(name)).length === 20;
    } catch {
      return false;
    }
  }
  function backendProcess() {
    return docker('ps', '-q', 'backend') + ':' + docker('exec', '-T', 'backend', 'node', '-e',
      "console.log(require('node:fs').readFileSync('/proc/1/stat','utf8').split(' ')[21])");
  }
  async function health(url = base + '/api/health') {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3500) });
      await response.body?.cancel();
      return response.status;
    } catch {
      return 'không có HTTP';
    }
  }
  async function waitForPlayback(started, limit, check = async () => true) {
    let playback;
    if (sessionRecovery) await browser.read(`window.__gLoginSeen ??= false; window.__gAuthWatch ??= new MutationObserver(() => {
      if (location.hash === '#/login' || document.querySelector('[data-testid=login-username]')) window.__gLoginSeen = true;
    }); window.__gAuthWatch.observe(document.documentElement, { subtree:true, childList:true }); true`);
    const remaining = limit - (now() - started);
    assert(remaining > 0, 'Đã hết thời gian trước khi kiểm tra UI');
    await until(async () => {
      if (await health() !== 200 || !await check()) return false;
      playback = await browser.moving();
      return playback.total === 10;
    }, 'API HTTP 200 và 10/10 ô lưới phát hình', remaining);
    assert(now() - started <= limit, 'Hệ thống hồi phục quá hạn');
    assert.equal(await browser.read('window.__cameraT87Page'), marker, 'Trang bị tải lại');
    if (sessionRecovery) {
      assert(await browser.read("!window.__gLoginSeen && location.hash === '#/'"), 'UI chuyển về đăng nhập');
      await sessionRecovery();
    }
    return playback;
  }

  try {
    if (!await test('A0 Seed 10 camera và mở lưới Chrome', async () => {
      docker('exec', '-T', 'backend', 'npm', 'run', 'seed');
      const cameras = await api('/cameras', { role: 'operator' });
      assert.equal(cameras.length, 10);
      assert(cameras.every(camera => camera.enabled && camera.has_sub_stream));
      expectedPaths = cameras.flatMap(({ stream_path }) => [stream_path + '_main', stream_path + '_sub']).sort();
      verifyPaths();
      schemaBefore = schema();
      migrationsBefore = migrations();
      databaseBefore = cameraRows();
      lifecycleBefore = lifecycleEvents();
      await until(async () => (await api('/cameras/summary')).online === 10, '10 camera seed đã online', 60000);
      const openGrid = async () => {
        browser = await startBrowser(base, until);
        await until(() => browser.read("!!document.querySelector('.camera-grid')").catch(() => false), 'lưới đã mở', 35000);
        marker = await browser.read('window.__cameraT87Page = Math.random()');
        return waitForPlayback(now(), 60000);
      };
      let playback = await openGrid();
      if (playback.webrtc !== 10) {
        // Retry a cold start before timing restarts if the browser fell back to HLS.
        await browser.close();
        playback = await openGrid();
      }
      assert.equal(playback.webrtc, 10, 'Lưới ban đầu cần 10/10 luồng WebRTC');
      return '10 camera · 20 path · 10/10 WebRTC';
    })) return;

    if (!targeted) await test('A1 Restart MediaMTX, khôi phục toàn bộ path và hình', async () => {
      const before = backendProcess();
      const eventsBefore = (await api('/events?type=sync_repaired')).total;
      const started = now();
      docker('restart', '-t', '3', 'mediamtx');
      let pathsAt;
      const limit = (2 * Number(env.RECONCILE_INTERVAL_SEC) + 10) * 1000;
      const playback = await waitForPlayback(started, limit, async () => {
        try { verifyPaths(); } catch { return false; }
        pathsAt ??= now() - started;
        return true;
      });
      const playbackAt = now() - started;
      assert.equal(backendProcess(), before, 'Backend đã restart');
      const addedEvents = (await api('/events?type=sync_repaired')).total - eventsBefore;
      assert.equal(addedEvents, 10);
      return `20 path sau ${seconds(pathsAt)} · lưới ${seconds(playbackAt)} (giới hạn ${seconds(limit)}) · ${playback.webrtc}/10 WebRTC · ${addedEvents} sync_repaired`;
    });

    for (const service of (targeted ? restartServices : [...core, 'toàn bộ'])) {
      await test(`A2 Restart ${service}`, async () => {
        const all = service === 'toàn bộ';
        const backendUrl = 'http://' + docker('port', 'backend', '3000') + '/health';
        const started = now();
        docker('stop', '-t', '3', ...(all ? [] : [service]));
        const stoppedAt = now();
        let during;
        let direct;
        const expected = all || service === 'frontend' ? 'không có HTTP'
          : service === 'postgres' || service === 'mediamtx' ? 503 : service === 'backend' ? 502 : 200;
        const directExpected = all || service === 'backend' ? 'không có HTTP'
          : service === 'postgres' || service === 'mediamtx' ? 503 : 200;
        let checkedAt;
        try {
          await until(async () => {
            [during, direct] = await Promise.all([health(), health(backendUrl)]);
            return during === expected && direct === directExpected;
          }, `mong /health trực tiếp ${directExpected}, qua nginx ${expected}`, 7000);
          checkedAt = now();
        } catch (error) {
          throw new Error(`${error.message} · thực tế trực tiếp ${direct}, nginx ${during}`);
        } finally {
          if (all) docker('restart', '-t', '3');
          else docker('start', service);
        }
        const needPublishers = all || service === 'mediamtx' || service === 'fake-cameras';
        const resumedAt = now();
        let playback;
        try {
          playback = await waitForPlayback(started, 60000, () => !needPublishers || publishersReady());
        } catch (error) {
          const login = sessionRecovery && await browser.read("location.hash === '#/login' || window.__gLoginSeen").catch(() => false);
          throw new Error(`${error.message} · dừng ${seconds(stoppedAt - started)} · đo lúc tắt ${seconds(checkedAt - stoppedAt)} · bật ${seconds(resumedAt - checkedAt)}${login ? ' · UI về đăng nhập' : ''}`);
        }
        return `/health lúc tắt: trực tiếp ${direct}, nginx ${during} → 200 · lưới 10/10 sau ${seconds(now() - started)} · ${playback.webrtc}/10 WebRTC · cùng trang`;
      });
    }
    if (targeted) return;

    await test('A3 Năm lần restart backend, force-recreate và seed hai lần', async () => {
      const history = [];
      function invariant() {
        verifyPaths();
        assert.equal(cameraRows(), databaseBefore, 'Dữ liệu cameras thay đổi');
        assert.equal(lifecycleEvents(), lifecycleBefore, 'Phát sinh sự kiện added/deleted');
      }
      invariant();
      for (let attempt = 1; attempt <= 5; attempt++) {
        const started = now();
        if (attempt === 5) docker('up', '-d', '--no-deps', '--force-recreate', 'backend');
        else docker('restart', '-t', '3', 'backend');
        await until(async () => await health() === 200, 'backend trả HTTP 200 sau restart', 30000);
        invariant();
        history.push(seconds(now() - started));
      }
      for (let attempt = 1; attempt <= 2; attempt++) {
        docker('exec', '-T', 'backend', 'npm', 'run', 'seed');
        invariant();
      }
      return `5 lượt (${history.join(', ')}) · 2 lần seed · 10 dòng · 20 path · 0 path thừa · 0 added/deleted mới`;
    });

    await test('A4 Migration chạy lại và restart giữ nguyên schema', async () => {
      const history = migrationsBefore;
      assert.equal(migrations(), history, 'Lịch sử migration đổi sau các restart trước');
      assert.equal(schema(), schemaBefore, 'Schema đổi sau các lần restart trước');
      for (let i = 0; i < 2; i++) {
        docker('exec', '-T', 'backend', 'npm', 'run', 'migration:run');
        assert.equal(schema(), schemaBefore, 'Migration chạy lại làm đổi schema');
        docker('restart', '-t', '3', 'backend');
        await until(async () => await health() === 200, 'backend sau migration', 30000);
        assert.equal(schema(), schemaBefore, 'Schema đổi sau restart');
        assert.equal(migrations(), history, 'Lịch sử migration thay đổi');
      }
      return `2 migration:run · 2 restart · ${history.split('\n').length} migration · SHA-256 ${schemaBefore.slice(0, 12)} giữ nguyên`;
    });
  } finally {
    await browser?.close();
  }
}
