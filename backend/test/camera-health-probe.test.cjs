const assert = require('node:assert/strict');
const { test } = require('node:test');
const { probeCameraHealth } = require('../dist/health/camera-health-probe');
const { MediaMTX } = require('../dist/streams/mediamtx');
const { diagnosis } = require('../dist/diagnostics/rtsp-diagnostics');

const camera = { stream_path: 'camera_example', rtsp_main_url: 'rtsp://mediamtx:8554/cam1_main', brand: 'fake' };
const secrets = { source: (url, record) => {
  assert.equal(record, camera);
  assert.equal(url, camera.rtsp_main_url);
  return url;
} };

test('a ready sub stream marks the camera online without pulling the main stream', async () => {
  const row = { ...camera, rtsp_sub_url: camera.rtsp_main_url };
  const media = {
    async isManagedPathReady(path) {
      assert.equal(path, 'camera_example_sub');
      return true;
    },
    checkManagedPath() { assert.fail('The main stream should not be checked'); },
  };
  assert.deepEqual(await probeCameraHealth(row, media, secrets, 'direct'), { success: true, code: undefined });
});

function fixture(codes, ready = false) {
  const media = new MediaMTX();
  const calls = [];
  media.request = async path => {
    calls.push(path);
    const code = codes.shift();
    if (code instanceof Error) throw code;
    return new Response(JSON.stringify({ ready }), { status: code });
  };
  media.describe = () => assert.fail('Direct mode opened a MediaMTX RTSP connection');
  media.probe = () => assert.fail('Direct mode created a MediaMTX probe');
  return { media, calls };
}

test('ready and unconfigured paths skip direct RTSP', async () => {
  const unexpected = () => assert.fail('No direct request expected');
  const ready = fixture([200, 200], true);
  assert.deepEqual(await probeCameraHealth(camera, ready.media, secrets, 'direct', unexpected), { success: true, code: undefined });
  assert.equal(ready.calls.length, 2);
  const missing = fixture([404]);
  assert.deepEqual(await probeCameraHealth(camera, missing.media, secrets, 'direct', unexpected), { success: undefined, code: undefined });
  assert.equal(missing.calls.length, 1);
});

test('direct health uses the main source, an 8-second deadline and any video codec', async () => {
  for (const code of ['OK', 'UNSUPPORTED_CODEC', 'NO_VIDEO_TRACK', 'AUTH_FAILED', 'HOST_TIMEOUT']) {
    const { media, calls } = fixture([200, 404, 200]);
    const healthy = code === 'OK' || code === 'UNSUPPORTED_CODEC';
    const actual = await probeCameraHealth(camera, media, secrets, 'direct', (url, _, timeout) => {
      assert.equal(url, camera.rtsp_main_url);
      assert.equal(timeout, 8000);
      return diagnosis(code, { host: 'mediamtx', port: 8554 });
    });
    assert.deepEqual(actual, { success: healthy, code: healthy ? undefined : code });
    assert.equal(calls.length, healthy ? 2 : 3);
    assert(calls.every(path => /^(?:config\/)?paths\/get\//.test(path)));
  }
});

test('a vanished path is unknown and a MediaMTX API outage does not report the camera offline', async () => {
  const missing = fixture([200, 404, 404]);
  const failure = () => diagnosis('HOST_TIMEOUT', { host: 'mediamtx', port: 8554 });
  assert.deepEqual(await probeCameraHealth(camera, missing.media, secrets, 'direct', failure), { success: undefined, code: undefined });
  const outage = Error('unavailable');
  const { media } = fixture([200, outage]);
  await assert.rejects(probeCameraHealth(camera, media, secrets, 'direct', failure), error => error === outage);
});

test('legacy mode uses the MediaMTX DESCRIBE branch', async () => {
  const { media } = fixture([200, 404]);
  media.describe = async (path, timeout) => {
    assert.equal(path, 'camera_example_main');
    assert.equal(timeout, 8000);
    return { success: true };
  };
  assert.equal((await probeCameraHealth(camera, media, secrets, 'mediamtx', () => assert.fail('Direct request'))).success, true);
});
