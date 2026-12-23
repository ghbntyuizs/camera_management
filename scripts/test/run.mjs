import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { testAuth } from './auth.mjs';
import { startBrowser as openBrowser, reservePorts } from './browser.mjs';
import { resilience } from './resilience.mjs';
import { crud } from './crud.mjs';
import { connectionForm } from './connection-form.mjs';
import { targetsUi } from './targets-ui.mjs';
import { apiContract } from './api-contract.mjs';
import { authData } from './auth-data.mjs';
import { authApi } from './auth-api.mjs';
import { encryption } from './encryption.mjs';
import { video } from './video.mjs';
import { statusTests } from './status.mjs';
import { healthBenchmark } from './health-benchmark.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const project = 'camera-t87-' + randomBytes(5).toString('hex');
const publisherOnly = process.argv.includes('--group-f') && process.argv.includes('--status-publisher-only');
const services = publisherOnly ? ['frontend', 'fixture-publish'] : ['frontend', 'fake-cameras', 'fixture-publish'];
const onlyGroupA = process.argv.includes('--group-a');
const restartServices = onlyGroupA ? process.argv.filter(arg => arg.startsWith('--restart-service='))
  .map(arg => arg.slice('--restart-service='.length))
  .map(name => name === 'all' ? 'toàn bộ' : name) : [];
const onlyGroupB = process.argv.includes('--group-b');
const onlyGroupC = process.argv.includes('--group-c');
const onlyGroupD = process.argv.includes('--group-d');
const onlyGroupE = process.argv.includes('--group-e');
const onlyGroupG = process.argv.includes('--group-g');
const onlyGroupF = process.argv.includes('--group-f');
const onlyTargetsUi = process.argv.includes('--targets-ui');
const onlyAuthData = process.argv.includes('--auth-data');
const onlyAuthApi = process.argv.includes('--auth-api');
const contract = process.argv.find(arg => arg.startsWith('--contract='))?.slice('--contract='.length);
const measureHealth = process.argv.includes('--health-benchmark');
const allGroups = !onlyGroupA && !onlyGroupB && !onlyGroupC && !onlyGroupD && !onlyGroupE && !onlyGroupF && !onlyGroupG && !onlyTargetsUi && !onlyAuthData && !onlyAuthApi && !contract;
const env = {
  ...process.env,
  CAMERA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  RECONCILE_INTERVAL_SEC: '20',
  HEALTH_CHECK_INTERVAL_SEC: '4',
  HEALTH_PROBE_MODE: 'direct',
  OFFLINE_THRESHOLD_SEC: '12',
  HEALTH_CONCURRENCY: '3',
  EVENTS_RETENTION_DAYS: '90',
  AUTH_COOKIE_SECURE: onlyGroupG ? 'true' : 'false',
  SWAGGER_ENABLED: onlyAuthData ? 'false' : 'true',
};
const args = ['compose', '-p', project, '-f', 'docker-compose.yml', '-f', 'docker-compose.test.yml'];
const cancelled = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => cancelled.abort());

const canary = 'CANARY-pw-7f3a@/:#%';
const credential = { username: 'tester', password: canary };
const auth = 'fixture-auth:8554/live';
let base;
let testSession;
let testGroup = 0;
const WebSocket = createRequire(new URL('../../backend/package.json', import.meta.url))('ws');

async function startBrowser(base, until, route = '#/', role = 'viewer') {
  return openBrowser(base, until, route, {
    beforeNavigate: browser => testSession.browserContext(browser, role),
  });
}
let failures = 0;
let passed = 0;

function docker(...command) {
  try {
    return execFileSync('docker', [...args, ...command], {
      cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 360000, maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch (error) {
    throw new Error(`docker compose ${command[0]} thất bại (${error.code ?? error.status ?? 'không rõ mã'})`);
  }
}

async function test(name, run, vietnamese = false) {
  if (cancelled.signal.aborted) throw new Error('Đã hủy bộ test');
  const start = performance.now();
  try {
    const metrics = await run();
    passed++;
    console.log(`${vietnamese ? 'ĐẠT' : 'PASS'} ${name} · ${Math.round(performance.now() - start)} ms · ${metrics}`);
    return true;
  } catch (error) {
    failures++;
    console.error(`${vietnamese ? 'KHÔNG ĐẠT' : 'FAIL'} ${name} · ${Math.round(performance.now() - start)} ms · ${error.message}`);
    return false;
  }
}

async function until(check, label, timeout = 20000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    cancelled.signal.throwIfAborted();
    if (await check()) return;
    await sleep(250, undefined, { signal: cancelled.signal });
  }
  throw new Error(`Quá hạn ${timeout} ms · ${label}`);
}

async function api(path, { method = 'GET', body, expected = 200, role = method === 'DELETE' ? 'admin' : method === 'GET' ? 'viewer' : 'operator' } = {}) {
  const send = path === '/health' ? testSession.request : testSession.fetchAs.bind(null, role);
  const res = await send(path, {
    method, headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.any([cancelled.signal, AbortSignal.timeout(18000)]),
  });
  assert.equal(res.status, expected, `${method} ${path} trả HTTP ${res.status}, cần ${expected}`);
  return expected === 204 ? undefined : res.json();
}

function checkRedaction(data) {
  const json = JSON.stringify(data);
  for (const value of ['CANARY-pw-7f3a', 'tester', 'rtsp://', encodeURIComponent(canary)]) {
    assert(!json.includes(value), 'Response chẩn đoán chứa dữ liệu nhạy cảm');
  }
}

async function diagnose(address, input = {}) {
  const data = await api('/cameras/test-connection', {
    method: 'POST', body: { rtsp_main_url: 'rtsp://' + address, ...input },
  });
  checkRedaction(data);
  return data;
}

async function diagnostics() {
  const cases = [
    ['DNS_FAILED', 'missing-camera.invalid/live'],
    ['HOST_TIMEOUT', 'fixture-responses:8554/timeout'],
    ['CONNECTION_REFUSED', 'fixture-responses:8555/live'],
    ['AUTH_REQUIRED', auth],
    ['AUTH_FAILED', auth, { ...credential, password: 'CANARY-pw-7f3a-wrong@/:#%' }],
    ['PATH_NOT_FOUND', 'fixture-responses:8554/missing'],
    ['UNSUPPORTED_CODEC', 'fixture-h265:8554/live', {}, { codec: 'H265' }],
    ['NO_VIDEO_TRACK', 'fixture-responses:8554/audio'],
    ['RTSP_ERROR', 'fixture-responses:8554/other', {}, { rtsp_status: 461 }],
    ['MEDIAMTX_FAILED', 'fixture-responses:8554/probe-fails', {}, { width: 640, height: 360, has_audio: false }],
    ['OK Basic', auth, credential, { codec: 'H264', has_audio: false }],
    ['OK Digest', 'fixture-digest:8554/live', { ...credential, password: 'CANARY-pw-7f3a@#' }, { codec: 'H264' }],
  ];
  const reason = {
    DNS_FAILED: /phân giải.*Kiểm tra/u, HOST_TIMEOUT: /không phản hồi.*Kiểm tra/u,
    CONNECTION_REFUSED: /từ chối.*Kiểm tra/u, AUTH_REQUIRED: /xác thực.*Nhập/u,
    AUTH_FAILED: /từ chối xác thực.*Kiểm tra/u, PATH_NOT_FOUND: /Không tìm thấy.*Kiểm tra/u,
    UNSUPPORTED_CODEC: /không phát được.*Chọn/u, OK: /Kết nối.*thành công/u,
    NO_VIDEO_TRACK: /thiếu.*Kiểm tra/u, RTSP_ERROR: /mã RTSP.*Kiểm tra/u,
    MEDIAMTX_FAILED: /không kéo được.*Kiểm tra/u,
  };
  const times = [];
  for (const [name, address, input, detail] of cases) {
    await test('C1 ' + name, async () => {
      const start = performance.now();
      const data = await diagnose(address, input);
      times.push(Math.round(performance.now() - start));
      assertNoProbes();
      const code = name.split(' ')[0];
      assert.equal(data.code, code, `Cần ${code}, nhận ${data.code}`);
      assert.equal(data.success, code === 'OK');
      assert(reason[code].test(data.reason), 'Reason tiếng Việt không nêu đúng tình huống');
      assert.equal(typeof data.detail.port, 'number');
      assert.equal(typeof data.detail.host, 'string');
      for (const [key, value] of Object.entries(detail ?? {})) assert.equal(data.detail[key], value, key);
      if (code === 'HOST_TIMEOUT') assert(data.detail.latency_ms >= 4700 && data.detail.latency_ms <= 6500, 'Timeout nằm ngoài khoảng 4,7–6,5 giây');
      return [data.code, data.detail.codec, data.detail.rtsp_status, `RTSP ${data.detail.latency_ms} ms`].filter(Boolean).join(' · ');
    });
  }
  await test('Luồng nhẹ độc lập', async () => {
    const start = performance.now();
    const data = await api('/cameras/test-connection', { method: 'POST', body: {
      ...credential, rtsp_sub_url: 'rtsp://' + auth, stream: 'sub',
    } });
    times.push(Math.round(performance.now() - start));
    assertNoProbes();
    checkRedaction(data);
    assert.equal(data.code, 'OK');
    return data.detail.codec;
  });
  await test('C3 Deadline, gồm fixture MediaMTX phản hồi chậm', async () => {
    docker('exec', '-T', 'backend', 'node', '-e',
      "fetch(process.env.MEDIAMTX_API_URL+'/test/delay-probe',{method:'POST'}).then(r=>{if(!r.ok)process.exit(1)})");
    const start = performance.now();
    const result = await diagnose('fixture-responses:8554/probe-slow');
    const elapsed = Math.round(performance.now() - start);
    assert.equal(result.code, 'MEDIAMTX_FAILED');
    assert(elapsed >= 8500, 'Fixture chưa chạy đủ các bước chậm');
    assertNoProbes();
    const max = Math.max(elapsed, ...times);
    assert(max <= 15000 && times.length === cases.length + 1, `Tối đa ${max} ms, ${times.length + 1} request đo được`);
    return `${times.length + 1} request · tối đa ${max} ms · 0 probe_ sau mỗi request`;
  });
  await test('C Kiểm tra dự phòng qua MediaMTX bằng thông tin vừa nhập', () => {
    const script = `
      const assert = require('node:assert/strict');
      const { confirmRtsp, diagnosis } = require('./dist/diagnostics/rtsp-diagnostics');
      const { MediaMTX } = require('./dist/streams/mediamtx');
      const media = new MediaMTX();
      const direct = diagnosis('CONNECTION_REFUSED', { host: 'fixture-auth', port: 8554 });
      (async () => {
        const verify = password => {
          const url = new URL('rtsp://fixture-auth:8554/live');
          url.username = 'tester';
          url.password = encodeURIComponent(password);
          return confirmRtsp(direct, true, requireVideo => media.probe(url.href, AbortSignal.timeout(11500), requireVideo));
        };
        const [valid, invalid] = await Promise.all([verify(${JSON.stringify(canary)}), verify('invalid-fixture-password')]);
        assert(valid.success && valid.verified_by === 'mediamtx' && valid.detail.codec === 'H264');
        assert(!invalid.success && invalid.code === 'CONNECTION_REFUSED');
      })().catch(()=>process.exit(1))`;
    docker('exec', '-T', 'backend', 'node', '-e', script);
    assertNoProbes();
    return 'mô phỏng backend bị từ chối · thông tin đúng nhận H.264 · mật khẩu sai vẫn thất bại · 0 path tạm';
  });
}

function assertNoProbes() {
  const inspect = `(async () => {
    let count = 0;
    for (let page = 0, pages = 1; page < pages; page++) {
      const r = await fetch(process.env.MEDIAMTX_API_URL + '/v3/config/paths/list?itemsPerPage=10&page=' + page);
      if (!r.ok) process.exit(1);
      const data = await r.json();
      pages = data.pageCount;
      count += data.items.filter(x => x.name.startsWith('probe_')).length;
    }
    console.log(count);
  })().catch(()=>process.exit(1))`;
  assert.equal(docker('exec', '-T', 'backend', 'node', '-e', inspect), '0', 'MediaMTX còn path probe_');
}

async function realtime() {
  const url = new URL('/socket.io/?EIO=4&transport=websocket', base);
  url.protocol = 'ws:';
  const socket = new WebSocket(url, { headers: { Cookie: await testSession.sessionCookie('viewer') } });
  const events = [];
  let connected = false;
  socket.onmessage = ({ data }) => {
    if (data.startsWith('0')) socket.send('40/realtime,');
    else if (data === '2') socket.send('3');
    else if (data.startsWith('40/realtime,')) connected = true;
    else if (data.startsWith('42/realtime,')) events.push(JSON.parse(data.slice('42/realtime,'.length)));
  };
  return {
    socket, connected: () => connected && socket.readyState === WebSocket.OPEN,
    received: (name, id, status) => events.some(([event, payload]) =>
      event === name && payload.id === id && (status === undefined || payload.status === status)),
  };
}

function managedPath(path) {
  assert(/^camera_[a-f0-9]{32}_main$/.test(path));
  const script = `fetch(process.env.MEDIAMTX_API_URL + '/v3/config/paths/get/${path}').then(r=>console.log(r.status)).catch(()=>console.log(0))`;
  return Number(docker('exec', '-T', 'backend', 'node', '-e', script));
}

async function lifecycle() {
  const stream = await realtime();
  let camera;
  const status = async () => (await api('/cameras/' + camera.id)).status;
  const count = async type => (await api(`/events?cameraId=${camera.id}&type=${type}`)).total;
  try {
    if (!await test('Thêm camera và Socket.IO qua nginx', async () => {
      await until(stream.connected, 'kết nối namespace /realtime', 5000);
      camera = await api('/cameras', { method: 'POST', expected: 201, body: {
        name: 'test-a-fixture', brand: 'other', rtsp_main_url: 'rtsp://' + auth, ...credential,
      } });
      await until(async () => await status() === 'online' && stream.received('camera:status', camera.id, 'online'), 'camera online');
      assert(stream.received('camera:added', camera.id));
      assert.equal((await api('/cameras/summary')).online, 1);
      return '1 camera online · camera:added và camera:status';
    })) return;

    await test('Đồng bộ lại sau khi restart MediaMTX', async () => {
      const path = camera.stream_path + '_main';
      assert.equal(managedPath(path), 200);
      const started = Date.now();
      const before = await count('sync_repaired');
      docker('restart', 'mediamtx');
      await until(async () => managedPath(path) === 200 && await count('sync_repaired') === before + 1,
        'khôi phục path và ghi sync_repaired', (2 * Number(env.RECONCILE_INTERVAL_SEC) + 10) * 1000);
      return `${Date.now() - started} ms · 1 path · 1 sự kiện`;
    });

    await test('Camera offline rồi online, không trùng sự kiện', async () => {
      const offline = await count('offline');
      const online = await count('online');
      const started = Date.now();
      docker('stop', 'fixture-publish');
      let stoppedAfter;
      try {
        await until(async () => await status() === 'offline' && stream.received('camera:status', camera.id, 'offline'), 'camera offline', 45000);
        stoppedAfter = Date.now() - started;
        await sleep(3000, undefined, { signal: cancelled.signal });
        assert.equal(await count('offline'), offline + 1);
      } finally {
        docker('start', 'fixture-publish');
      }
      const restarted = Date.now();
      await until(async () => await status() === 'online', 'camera online lại', 40000);
      assert.equal(await count('online'), online + 1);
      return `offline ${stoppedAfter} ms · phục hồi ${Date.now() - restarted} ms · 1 sự kiện mỗi lần chuyển`;
    });

    await test('Sửa, tắt và xóa camera', async () => {
      await api('/cameras/' + camera.id, { method: 'PATCH', body: { name: 'test-a-fixture đổi tên' } });
      await until(() => stream.received('camera:updated', camera.id), 'camera:updated', 5000);
      await api('/cameras/' + camera.id + '/enabled', { method: 'PATCH', body: { enabled: false } });
      assert.equal(await status(), 'unknown');
      assert.equal((await api('/cameras/summary')).disabled, 1);
      await api('/cameras/' + camera.id, { method: 'DELETE', expected: 204 });
      await until(() => stream.received('camera:deleted', camera.id), 'camera:deleted', 5000);
      assert.equal(await count('deleted'), 1);
      assert.equal(managedPath(camera.stream_path + '_main'), 404);
      return '1 camera đã xóa · path HTTP 404 · sự kiện deleted còn truy vấn được';
    });
  } finally {
    stream.socket.close();
  }
}

try {
  const ready = await test('Khởi động Docker cô lập', async () => {
    const ports = await reservePorts(7);
    [env.TEST_WEBRTC_PORT, env.TEST_HLS_PORT, env.TEST_ICE_PORT, env.TEST_BACKEND_PORT, env.TEST_FRONTEND_PORT,
      env.TEST_RTSP_PORT, env.TEST_CONTROL_PORT] = ports.numbers;
    await ports.release();
    docker('up', '-d', 'postgres');
    await until(() => {
      try {
        docker('exec', '-T', 'postgres', 'pg_isready', '-h', '127.0.0.1', '-U', 'camera', '-d', 'camera');
        return true;
      } catch {
        return false;
      }
    }, 'PostgreSQL nhận kết nối TCP', 120000);
    if (onlyAuthApi && !onlyAuthData && !onlyGroupA && !onlyGroupB && !onlyGroupC && !onlyGroupD && !onlyGroupE &&
        !onlyGroupF && !onlyTargetsUi && !measureHealth && !contract) {
      docker('up', '-d', '--build', '--wait', '--wait-timeout', '120', 'backend');
      return `${project} · API xác thực trực tiếp trên loopback`;
    }
    docker('up', '-d', '--build', '--wait', '--wait-timeout', '120', ...services);
    const address = docker('port', 'frontend', '80');
    assert.match(address, /^127\.0\.0\.1:\d+$/);
    base = 'http://' + address;
    testSession = testAuth({ args, env, root, ip: () => '198.51.100.' + (100 + testGroup) });
    if (onlyAuthData) return `${project} · cổng ${address.split(':').pop()} · PostgreSQL sẵn sàng`;
    testSession.setupTestUsers();
    if (onlyGroupG) return `${project} · cổng ${address.split(':').pop()} · xác thực qua loopback`;
    await until(async () => {
      try {
        return (await diagnose(auth, credential)).code === 'OK'
          && (await diagnose('fixture-h265:8554/live')).code === 'UNSUPPORTED_CODEC';
      } catch (error) {
        if (error instanceof assert.AssertionError) throw error;
        return false;
      }
    }, 'publisher H.264 và H.265', 30000);
    return `${project} · cổng ${address.split(':').pop()} · 2 codec sẵn sàng`;
  });
  if (ready) {
    if (onlyGroupG) {
      const { groupG } = await import('./group-g.mjs');
      testGroup = 7;
      const report = (name, run) => test(name, run, true);
      await groupG({ test: report, docker, args, env, root, auth: testSession, api, until, base });
    }
    if (onlyAuthApi) await authApi({ test, docker, args, env, root });
    if (onlyAuthData) {
      await authData({ test, docker, api, args, env, root, until });
      if (onlyGroupA || onlyGroupB || onlyGroupC || onlyGroupD || onlyGroupE || onlyGroupF ||
          onlyTargetsUi || measureHealth || contract) testSession.setupTestUsers();
    }
    if (contract) await test('Đối chiếu route và phản hồi API', () => apiContract({ auth: testSession, destination: contract }));
    if (measureHealth) await healthBenchmark({
      test, docker, api, until, env, signal: cancelled.signal,
      engine: async (...command) => {
        const { stdout, stderr } = await promisify(execFile)('docker', command, { cwd: root, env, timeout: 25000, maxBuffer: 32 * 1024 * 1024 });
        return stdout + stderr;
      },
    });
    if (allGroups || onlyGroupC) {
      testGroup = 3;
      await diagnostics();
      await connectionForm({ test, docker, api, until, base, startBrowser: openBrowser, loginForm: testSession.loginForm, auth, credential, checkRedaction, assertNoProbes });
    }
    if (allGroups || onlyGroupA) {
      testGroup = 1;
      if (!restartServices.length && !measureHealth) await lifecycle();
      await resilience({ test, docker, api, until, base, env, startBrowser, restartServices });
    }
    if (allGroups || onlyGroupB) {
      testGroup = 2;
      await crud({ test, docker, api, until, fetchAs: testSession.fetchAs, auth, credential, checkRedaction });
    }
    if (allGroups || onlyTargetsUi) await targetsUi({ test, api, until, base, startBrowser, browserContext: testSession.browserContext });
    if (allGroups || onlyGroupD) {
      testGroup = 4;
      await encryption({ test, docker, args, env, root, api, fetchAs: testSession.fetchAs, auth, credential });
    }
    if (allGroups || onlyGroupE) {
      testGroup = 5;
      await video({
        test, docker, api, until, base, env, startBrowser,
        measureLoad: !process.argv.includes('--skip-video-load') && !process.argv.includes('--video-readers-only'),
        loadOnly: process.argv.includes('--video-load-only'), readersOnly: process.argv.includes('--video-readers-only'),
        engine: (...command) => execFileSync('docker', command, { cwd: root, env, encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'], timeout: 25000 }).trim(),
      });
    }
    if (allGroups || onlyGroupF) {
      testGroup = 6;
      await statusTests({
        test, docker, api, until, env, signal: cancelled.signal,
        publisherOnly,
      });
    }
  }
} catch (error) {
  failures++;
  console.error('FAIL bộ chạy · ' + error.message);
} finally {
  try {
    testSession?.cleanupTestUsers();
    if (onlyGroupG && testSession) {
      assert.equal(testSession.sql("SELECT count(*) FROM users WHERE username LIKE 'test-%'"), '0');
      assert.equal(testSession.sql(`SELECT (SELECT count(*) FROM cameras WHERE name LIKE 'test-%')
        + (SELECT count(*) FROM camera_targets WHERE name LIKE 'test-%')
        + (SELECT count(*) FROM camera_checkpoints WHERE name LIKE 'test-%')`), '0');
      console.log('ĐẠT dọn dữ liệu · 0 tài khoản, camera, mục tiêu hoặc checkpoint test-%');
    }
  } catch (error) {
    failures++;
    console.error('FAIL dọn tài khoản thử · ' + error.message);
  }
  try {
    docker('down', '--volumes', '--rmi', 'local');
    console.log(`PASS dọn tài nguyên · ${project}`);
    passed++;
  } catch (error) {
    failures++;
    console.error(`FAIL dọn tài nguyên · ${project} · ${error.message}`);
  }
  console.log(`Kết quả: ${passed} PASS, ${failures} FAIL`);
  process.exitCode = failures || cancelled.signal.aborted ? 1 : 0;
}
