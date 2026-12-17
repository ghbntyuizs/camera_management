import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

export async function apiContract({ base, docker, destination }) {
  const samples = {};
  const variables = new Map();
  const volatile = new Set(['created_at', 'updated_at', 'last_seen_at', 'last_status_change_at', 'latency_ms']);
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
  async function sample(method, route, path, expected, input, identify) {
    const response = await fetch(base + '/api' + path, {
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
  const { id: target } = await sample('POST', '/targets', '/targets', 201, { name: 'Mục tiêu đối chiếu' },
    body => variables.set(body.id, '<target>'));
  const targetPath = '/targets/' + target;
  const { id: checkpoint } = await sample('POST', '/targets/:targetId/checkpoints', targetPath + '/checkpoints', 201,
    { name: 'Cổng đối chiếu' }, body => variables.set(body.id, '<checkpoint>'));
  const pointPath = targetPath + '/checkpoints/' + checkpoint;
  await sample('GET', '/targets', '/targets', 200);
  await sample('PATCH', '/targets/:targetId', targetPath, 200, { name: 'Mục tiêu đã đổi' });
  await sample('PATCH', '/targets/:targetId/checkpoints/:id', pointPath, 200, { name: 'Cổng đã đổi' });
  await sample('DELETE', '/targets/:targetId/checkpoints/:id', pointPath, 204);
  await sample('DELETE', '/targets/:targetId', targetPath, 204);

  const source = 'rtsp://fixture-h265:8554/live';
  const camera = await sample('POST', '/cameras', '/cameras', 201, {
    name: 'Camera đối chiếu', rtsp_main_url: source, enabled: false,
  }, body => {
    variables.set(body.id, '<camera>');
    variables.set(body.stream_path, '<stream>');
  });
  const cameraPath = '/cameras/' + camera.id;
  await sample('GET', '/cameras', '/cameras', 200);
  await sample('GET', '/cameras/:id', cameraPath, 200);
  await sample('GET', '/cameras/summary', '/cameras/summary', 200);
  await sample('PATCH', '/cameras/:id', cameraPath, 200, { name: 'Camera đã đổi' });
  await sample('POST', '/cameras/test-connection', '/cameras/test-connection', 200, { rtsp_main_url: source });
  await sample('PATCH', '/cameras/:id/enabled', cameraPath + '/enabled', 200, { enabled: true });
  await sample('GET', '/cameras/:id/stream-info', cameraPath + '/stream-info', 200);
  await sample('DELETE', '/cameras/:id', cameraPath, 204);
  await sample('GET', '/events', '/events?cameraId=' + camera.id + '&type=deleted', 200,
    undefined, body => body.items.forEach(item => variables.set(item.id, '<event>')));
  await sample('GET', '/health', '/health', 200);
  await sample('GET', '/cameras/:id [404]', cameraPath, 404);
  await sample('POST', '/cameras [400]', '/cameras', 400, {});

  const specText = docker('exec', '-T', 'backend', 'node', '-e',
    "fetch('http://127.0.0.1:3000/api/docs-json').then(async r=>{if(!r.ok) process.exit(1); console.log(await r.text())})");
  const spec = JSON.parse(specText);
  const routes = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map(method => method.toUpperCase() + ' ' + path.replace(/\{(\w+)\}/g, ':$1'))).sort();
  assert.deepEqual(routes, Object.keys(samples).filter(key => !key.includes(' [')).sort());
  writeFileSync(destination, JSON.stringify({ routes, samples: normalize(samples), schemas: spec.components.schemas }, null, 2) + '\n');
  return routes.length + ' route · ' + Object.keys(samples).length + ' phản hồi · lược đồ Swagger';
}
