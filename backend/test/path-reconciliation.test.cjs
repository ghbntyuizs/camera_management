const assert = require('node:assert/strict');
const { test } = require('node:test');
const { planPathChanges } = require('../dist/streams/path-reconciliation');
const { PathSyncService } = require('../dist/streams/path-sync.service');
const { MediaMTX } = require('../dist/streams/mediamtx');
const { ConnectionSecrets } = require('../dist/cameras/connection');
const { database } = require('../dist/database');

const prefix = 'camera_' + 'a'.repeat(32);
const main = prefix + '_main';
const sub = prefix + '_sub';
const now = 1700000000000;
const config = {
  source: 'rtsp://mediamtx:8554/cam1_main',
  sourceOnDemand: true,
  sourceOnDemandStartTimeout: '10s',
  rtspTransport: 'tcp',
};

test('adds missing paths and patches only divergent config', () => {
  const desired = new Map([[main, config], [sub, config]]);
  const actual = [{ name: sub, ...config, rtspTransport: 'udp' }];
  assert.deepEqual(planPathChanges(desired, actual, now, false), [
    { action: 'add', name: main, config },
    { action: 'patch', name: sub, config },
  ]);
});

test('deletes orphaned cameras and old probes while preserving active probes and publishers', () => {
  const old = 'probe_' + (now - 61000) + '_' + 'b'.repeat(32);
  const recent = 'probe_' + (now - 1000) + '_' + 'b'.repeat(32);
  const legacy = 'probe_' + 'b'.repeat(32);
  const actual = [main, 'cam10_sub', old, recent, legacy].map(name => ({ name, ...config }));
  assert.deepEqual(planPathChanges(new Map(), actual, now, false), [main, old].map(name => ({ action: 'delete', name })));
  assert.deepEqual(planPathChanges(new Map(), actual, now, true), [main, old, legacy].map(name => ({ action: 'delete', name })));
});

test('treats redacted RTSP credentials as equal only when the visible settings match', () => {
  const desired = new Map([[main, { ...config, source: 'rtsp://operator:CANARY-pw-7f3a@mediamtx:8554/cam1_main' }]]);
  const redacted = { name: main, ...config, source: 'rtsp://<redacted>:<redacted>@mediamtx:8554/cam1_main' };
  assert.deepEqual(planPathChanges(desired, [redacted], now, false), []);
  const drift = { ...redacted, source: redacted.source.replace('cam1_main', 'cam2_main') };
  assert.equal(planPathChanges(desired, [drift], now, false)[0].action, 'patch');
});

test('reads one paginated snapshot and makes no individual reads or writes when in sync', async mockContext => {
  mockContext.mock.method(database, 'transaction', async operation => operation({
    query: async () => {},
    getRepository: () => ({ findBy: async () => [{
      stream_path: prefix,
      rtsp_main_url: config.source,
      rtsp_sub_url: null,
      username: null,
    }] }),
  }));
  const fetchMock = mockContext.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/v3/config/paths/list');
    assert.equal(options.method, 'GET');
    const name = url.searchParams.get('page') === '0' ? main : sub;
    return Response.json({ items: [{ name, ...config }], pageCount: 2 });
  });
  const oldKey = process.env.CAMERA_ENCRYPTION_KEY;
  process.env.CAMERA_ENCRYPTION_KEY = '01'.repeat(32);
  try {
    await new PathSyncService(new MediaMTX(), new ConnectionSecrets()).reconcile();
  } finally {
    if (oldKey === undefined) delete process.env.CAMERA_ENCRYPTION_KEY;
    else process.env.CAMERA_ENCRYPTION_KEY = oldKey;
  }
  assert.equal(fetchMock.mock.callCount(), 2);
});
