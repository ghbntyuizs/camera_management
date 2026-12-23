const assert = require('node:assert/strict');
const { test } = require('node:test');
const { analyzeSdp } = require('../dist/diagnostics/rtsp-sdp');
const { classifyNetworkError, classifyRtspStatus } = require('../dist/diagnostics/rtsp-diagnostics');
const { rtspAuthorization } = require('../dist/diagnostics/rtsp-auth');
const { allowedRtspHost, blockedAddress } = require('../dist/diagnostics/rtsp-host');

test('classifies DNS, timeouts, refusal, RTSP statuses and credentials', () => {
  for (const [input, expected] of Object.entries({
    ENOTFOUND: 'DNS_FAILED', EAI_AGAIN: 'DNS_FAILED', ETIMEDOUT: 'HOST_TIMEOUT',
    EHOSTUNREACH: 'HOST_TIMEOUT', ECONNREFUSED: 'CONNECTION_REFUSED', ECONNRESET: 'RTSP_ERROR',
  })) assert.equal(classifyNetworkError(input), expected);
  assert.equal(classifyRtspStatus(200, false), 'OK');
  assert.equal(classifyRtspStatus(401, false), 'AUTH_REQUIRED');
  assert.equal(classifyRtspStatus(401, true), 'AUTH_FAILED');
  assert.equal(classifyRtspStatus(404, true), 'PATH_NOT_FOUND');
  assert.equal(classifyRtspStatus(461, true), 'RTSP_ERROR');
});

test('reads video codec, framesize and presence of audio from SDP', () => {
  const sdp = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=framesize:96 1280-720\r\nm=audio 0 RTP/AVP 0';
  assert.deepEqual(analyzeSdp(sdp), { code: 'OK', codec: 'H264', width: 1280, height: 720, has_audio: true });
  assert.deepEqual(analyzeSdp(sdp.replace('H264', 'HEVC')),
    { code: 'UNSUPPORTED_CODEC', codec: 'H265', width: 1280, height: 720, has_audio: true });
  assert.deepEqual(analyzeSdp('m=audio 0 RTP/AVP 0'), { code: 'NO_VIDEO_TRACK', has_audio: true });
  assert.equal(analyzeSdp('m=video 0 RTP/AVP 96\na=rtpmap:96 CANARY-not-a-codec/90000').codec, 'OTHER');
});

test('supports Basic and Digest without placing the password in a Digest header', () => {
  const password = 'CANARY-pw-7f3a@/:#%';
  const uri = 'rtsp://camera.local/live';
  assert.equal(rtspAuthorization(['Basic realm="camera"'], 'tester', password, uri),
    'Basic ' + Buffer.from('tester:' + password).toString('base64'));
  const digest = rtspAuthorization(['Digest realm="camera", nonce="abcdef", algorithm=SHA-256, qop="auth,auth-int"'],
    'tester', password, uri);
  assert.match(digest, /response="[a-f0-9]{64}"/);
  assert.match(digest, /qop=auth,/);
  assert.ok(!digest.includes(password));
});

test('blocks loopback variants, link-local and internal services but allows camera LAN targets', () => {
  for (const ip of ['127.0.0.42', '0.0.0.0', '::1', '::ffff:127.0.0.1', '169.254.169.254']) {
    assert.equal(blockedAddress(ip), true);
  }
  for (const host of ['backend', 'postgres', 'Frontend.', 'localhost', 'mediamtx']) assert.equal(allowedRtspHost(host, 'other'), false);
  for (const ip of ['192.168.1.20', '10.0.0.20', '172.31.0.20']) assert.equal(allowedRtspHost(ip, 'other'), true);
  const original = process.env.RTSP_ALLOWED_INTERNAL_HOSTS;
  process.env.RTSP_ALLOWED_INTERNAL_HOSTS = 'mediamtx';
  try {
    assert.equal(allowedRtspHost('MediaMTX.', 'fake'), true);
    assert.equal(allowedRtspHost('postgres', 'fake'), false);
  } finally {
    if (original === undefined) delete process.env.RTSP_ALLOWED_INTERNAL_HOSTS;
    else process.env.RTSP_ALLOWED_INTERNAL_HOSTS = original;
  }
});
test('uses a fresh MediaMTX video probe after a validated direct connection is refused', async () => {
  const { confirmRtsp, diagnosis } = require('../dist/diagnostics/rtsp-diagnostics');
  const direct = diagnosis('CONNECTION_REFUSED', { host: 'camera.test', port: 8554 });
  const positive = await confirmRtsp(direct, true, async requireVideo => {
    assert.equal(requireVideo, true);
    return { success: true, video: { codec: 'H264' } };
  });
  assert.equal(positive.code, 'OK');
  assert.equal(positive.direct_code, 'CONNECTION_REFUSED');
  assert.equal(positive.verified_by, 'mediamtx');
  assert.equal(positive.detail.codec, 'H264');
  assert.equal(await confirmRtsp(direct, true, async () => ({ success: false })), direct);
  assert.equal(await confirmRtsp(direct, true, async () => ({ success: true })), direct);
});

test('requires a validated address and real video to resolve conflicting authentication results', async () => {
  const { confirmRtsp, diagnosis } = require('../dist/diagnostics/rtsp-diagnostics');
  const probe = async () => assert.fail('MediaMTX must not be contacted');
  const timeout = diagnosis('HOST_TIMEOUT', { host: 'camera.test', port: 8554 });
  const auth = diagnosis('AUTH_FAILED', timeout.detail);
  assert.equal(await confirmRtsp(timeout, false, probe), timeout);
  assert.equal(await confirmRtsp(auth, false, probe), auth);
  assert.equal(await confirmRtsp(auth, true, async () => ({ success: false })), auth);
  assert.equal(await confirmRtsp(auth, true, async () => ({ success: true })), auth);
  const verified = await confirmRtsp(auth, true, async requireVideo => {
    assert.equal(requireVideo, true);
    return { success: true, video: { codec: 'H264' } };
  });
  assert.equal(verified.code, 'OK');
  assert.equal(verified.direct_code, 'AUTH_FAILED');
});
