import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

export async function apiContract({ auth, destination }) {
  const samples = {};
  const variables = new Map();
  const volatile = new Set(['created_at', 'updated_at', 'last_seen_at', 'last_status_change_at', 'latency_ms', 'expires_at']);
  function normalize(value) {
    if (typeof value === 'string') {
      for (const [actual, label] of variables) value = value.replaceAll(actual, label);
      return value.replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://127.0.0.1:<port>');
    }
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [
        key, volatile.has(key) && item !== null ? '<' + typeof item + '>' : normalize(item),
      ]));
    }
    return value;
  }
  async function sample(method, route, path, expected, input, identify, action) {
    const response = action ? await action() : await auth.fetchAs('admin', path, {
      method, signal: AbortSignal.timeout(18000),
      headers: input ? { 'content-type': 'application/json' } : undefined,
      body: input ? JSON.stringify(input) : undefined,
    });
    assert.equal(response.status, expected, method + ' ' + route);
    const body = expected === 204 ? null : await response.json();
    identify?.(body);
    samples[method + ' ' + route] = { status: response.status, body: normalize(body) };
    return body;
  }
  const login = await sample('POST', '/auth/login', '/auth/login', 200, undefined,
    body => variables.set(body.user.id, '<admin>'), () => auth.loginAs('admin'));
  assert.equal(login.user.role, 'admin');
  await sample('GET', '/auth/me', '/auth/me', 200);
  await sample('GET', '/auth/verify', '/auth/verify', 204);
  await sample('POST', '/auth/change-password', '/auth/change-password', 204, undefined,
    undefined, () => auth.changePasswordAs('admin'));

  const { id: target } = await sample('POST', '/targets', '/targets', 201, { name: 'test-contract-target' },
    body => variables.set(body.id, '<target>'));
  const targetPath = '/targets/' + target;
  const { id: checkpoint } = await sample('POST', '/targets/:targetId/checkpoints', targetPath + '/checkpoints', 201,
    { name: 'test-contract-checkpoint' }, body => variables.set(body.id, '<checkpoint>'));
  const pointPath = targetPath + '/checkpoints/' + checkpoint;
  await sample('GET', '/targets', '/targets', 200);
  await sample('PATCH', '/targets/:targetId', targetPath, 200, { name: 'test-contract-target-updated' });
  await sample('PATCH', '/targets/:targetId/checkpoints/:id', pointPath, 200, { name: 'test-contract-checkpoint-updated' });
  await sample('DELETE', '/targets/:targetId/checkpoints/:id', pointPath, 204);
  await sample('DELETE', '/targets/:targetId', targetPath, 204);

  const source = 'rtsp://fixture-h265:8554/live';
  const camera = await sample('POST', '/cameras', '/cameras', 201, {
    name: 'test-contract-camera', rtsp_main_url: source, enabled: false,
  }, body => {
    variables.set(body.id, '<camera>');
    variables.set(body.stream_path, '<stream>');
  });
  const cameraPath = '/cameras/' + camera.id;
  const adminList = await sample('GET', '/cameras', '/cameras', 200);
  const adminDetail = await sample('GET', '/cameras/:id', cameraPath, 200);
  const viewerSamples = {};
  const hidden = ['rtsp_main_url', 'rtsp_sub_url', 'username', 'stream_path'];
  for (const [label, path, admin] of [
    ['GET /cameras', '/cameras', adminList.find(item => item.id === camera.id)],
    ['GET /cameras/:id', cameraPath, adminDetail],
  ]) {
    const response = await auth.fetchAs('viewer', path);
    assert.equal(response.status, 200, label + ' cho người xem');
    const body = await response.json();
    const entry = Array.isArray(body) ? body.find(item => item.id === camera.id) : body;
    assert(entry);
    for (const key of hidden) {
      assert(Object.hasOwn(admin, key), label + ' thiếu trường trong bản quản trị: ' + key);
      assert(!Object.hasOwn(entry, key), label + ' lộ trường cho người xem: ' + key);
    }
    assert.deepEqual(Object.keys(entry).sort(), Object.keys(admin).filter(key => !hidden.includes(key)).sort());
    viewerSamples[label] = { status: response.status, body: normalize(body) };
  }
  await sample('GET', '/cameras/summary', '/cameras/summary', 200);
  await sample('PATCH', '/cameras/:id', cameraPath, 200, { name: 'test-contract-camera-updated' });
  await sample('POST', '/cameras/test-connection', '/cameras/test-connection', 200, { rtsp_main_url: source });
  await sample('PATCH', '/cameras/:id/enabled', cameraPath + '/enabled', 200, { enabled: true });
  await sample('GET', '/cameras/:id/stream-info', cameraPath + '/stream-info', 200);
  await sample('DELETE', '/cameras/:id', cameraPath, 204);
  await sample('GET', '/events', '/events?cameraId=' + camera.id + '&type=deleted', 200,
    undefined, body => body.items.forEach(item => variables.set(item.id, '<event>')));
  await sample('GET', '/health', '/health', 200);
  await sample('GET', '/cameras/:id [404]', cameraPath, 404);
  await sample('POST', '/cameras [400]', '/cameras', 400, {});

  const docs = await auth.fetchAs('admin', '/api/docs-json');
  assert.equal(docs.status, 200, 'Swagger JSON cần phiên quản trị');
  const spec = await docs.json();
  await sample('POST', '/auth/logout', '/auth/logout', 204);
  const routes = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map(method => method.toUpperCase() + ' ' + path.replace(/\{(\w+)\}/g, ':$1'))).sort();
  assert.deepEqual(routes, Object.keys(samples).filter(key => !key.includes(' [')).sort());
  writeFileSync(destination, JSON.stringify({ routes, samples: normalize(samples), viewerSamples, schemas: spec.components.schemas }, null, 2) + '\n');
  return routes.length + ' route · ' + Object.keys(samples).length + ' phản hồi quản trị · 2 phản hồi người xem · lược đồ Swagger';
}
