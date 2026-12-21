const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { NotFoundException } = require('@nestjs/common');
const { registeredRoutes, testApp } = require('./permission-fixture.cjs');
const { SessionsService } = require('../dist/auth/sessions.service');
const { AuthService } = require('../dist/auth/auth.service');
const { CamerasService, present } = require('../dist/cameras/cameras.service');
const { CAMERA_REPOSITORY } = require('../dist/cameras/camera.repository');
const { EventsService } = require('../dist/events/events.service');
const { LocationsService } = require('../dist/locations/locations.service');
const { HealthService } = require('../dist/health/health.service');
const { PathSyncService } = require('../dist/streams/path-sync.service');

const matrix = new Map(Object.entries({
  'GET /health': 'public', 'POST /auth/login': 'public',
  'GET /auth/me': 'viewer', 'GET /auth/verify': 'viewer', 'POST /auth/logout': 'viewer',
  'POST /auth/change-password': 'viewer',
  'GET /cameras': 'viewer', 'GET /cameras/summary': 'viewer', 'GET /cameras/:id': 'viewer',
  'GET /cameras/:id/stream-info': 'viewer', 'POST /cameras': 'operator',
  'POST /cameras/test-connection': 'operator', 'PATCH /cameras/:id': 'operator',
  'PATCH /cameras/:id/enabled': 'operator', 'DELETE /cameras/:id': 'admin',
  'GET /targets': 'viewer', 'GET /events': 'viewer', 'POST /targets': 'operator',
  'PATCH /targets/:targetId': 'operator', 'DELETE /targets/:targetId': 'admin',
  'POST /targets/:targetId/checkpoints': 'operator', 'PATCH /targets/:targetId/checkpoints/:id': 'operator',
  'DELETE /targets/:targetId/checkpoints/:id': 'admin',
  'GET /api/docs': 'admin', 'GET /api/docs-json': 'admin', 'GET /api/docs-yaml': 'admin',
  'GET /api/docs/LICENSE': 'admin', 'GET /api/docs/index.html': 'admin',
  'GET /api/docs/swagger-ui-init.js': 'admin', 'GET /api/docs/docs/swagger-ui-init.js': 'admin',
}));
const roles = ['viewer', 'operator', 'admin'];
const allowedBeforeChange = new Set(['GET /auth/me', 'POST /auth/logout', 'POST /auth/change-password']);
const hidden = ['rtsp_main_url', 'rtsp_sub_url', 'username', 'stream_path'];
const id = '00000000-0000-4000-8000-000000000001';
const camera = {
  id, name: 'Camera thử', enabled: true, rtsp_main_url: 'rtsp://camera.example/main',
  rtsp_sub_url: 'rtsp://camera.example/sub', username: 'camera-user', stream_path: 'camera_fixture',
  password_encrypted: randomBytes(32).toString('hex'),
};

test('Ma trận khớp router, guard và phản hồi HTTP theo từng vai trò', async t => {
  const app = await testApp();
  const cookies = new Map(roles.map(role => [role, randomBytes(32).toString('base64url')]));
  cookies.set('forced', randomBytes(32).toString('base64url'));
  let promoted = false;
  app.get(SessionsService).find = async token => {
    const key = [...cookies].find(([, value]) => value === token)?.[0];
    if (!key) return undefined;
    const role = key === 'forced' ? 'admin' : key === 'viewer' && promoted ? 'operator' : key;
    return { id, expires_at: new Date(Date.now() + 60000), user: { id, role, must_change_password: key === 'forced' } };
  };
  Object.assign(app.get(CAMERA_REPOSITORY), {
    find: async () => [camera],
    findOne: async ({ where }) => where.id === id ? camera : null,
  });
  Object.assign(app.get(CamerasService), { remove: async () => {}, update: async () => { throw new NotFoundException(); } });
  Object.assign(app.get(AuthService), { logout: async () => {} });
  Object.assign(app.get(EventsService), { summary: async () => ({}), events: async () => ({}) });
  Object.assign(app.get(LocationsService), { list: async () => [], deleteTarget: async () => {}, changeCheckpoint: async () => {} });
  app.get(PathSyncService).streamInfo = () => ({ main: {}, sub: {} });
  app.get(HealthService).health = async () => ({ status: 'ok' });
  try {
    await app.listen(0, '127.0.0.1');
    assert.deepEqual([...registeredRoutes(app)].sort(), [...matrix].sort());
    const base = await app.getUrl();
    const request = (key, role, body = {}, target = id) => {
      const [method, route] = key.split(' ');
      const path = route.replace(/:\w+/g, target);
      return fetch(base + path, {
        method, redirect: 'manual',
        headers: { ...(role && { cookie: 'camera_session=' + cookies.get(role) }), 'content-type': 'application/json' },
        ...(method !== 'GET' && method !== 'DELETE' && { body: JSON.stringify(body) }),
      });
    };
    for (const [key, minimum] of matrix) {
      const noCookie = await request(key);
      if (minimum === 'public') {
        assert.notEqual(noCookie.status, 401, key);
        assert.notEqual(noCookie.status, 403, key);
        continue;
      }
      assert.equal(noCookie.status, 401, key);
      assert.equal((await noCookie.json()).code, 'UNAUTHENTICATED', key);
      const evidence = [];
      for (const role of roles) {
        const response = await request(key, role);
        if (roles.indexOf(role) < roles.indexOf(minimum)) {
          assert.equal(response.status, 403, key + ' ' + role);
          assert.equal((await response.json()).code, 'FORBIDDEN');
        } else {
          assert(![401, 403].includes(response.status), key + ' ' + role);
        }
        evidence.push(role + '=' + response.status);
      }
      const forced = await request(key, 'forced');
      if (!allowedBeforeChange.has(key)) {
        assert.equal(forced.status, 403, key);
        assert.equal((await forced.json()).code, 'PASSWORD_CHANGE_REQUIRED', key);
      } else assert(![401, 403].includes(forced.status), key);
      t.diagnostic(key + ' · không phiên=401 · ' + evidence.join(' · '));
    }
    for (const key of ['GET /API/DOCS', 'GET /api/docs-json/', 'GET /api/docs-yaml/']) {
      assert.equal((await request(key)).status, 401, key);
      assert.equal((await request(key, 'operator')).status, 403, key);
    }
    const update = 'PATCH /cameras/:id/enabled';
    const absent = '00000000-0000-4000-8000-000000000099';
    assert.equal((await request(update, undefined, { enabled: 'bad' }, absent)).status, 401);
    assert.equal((await request(update, 'viewer', { enabled: 'bad' }, absent)).status, 403);
    assert.equal((await request(update, 'operator', { enabled: 'bad' }, absent)).status, 400);
    assert.equal((await request(update, 'operator', { enabled: true }, absent)).status, 404);
    for (const role of roles) {
      for (const route of ['GET /cameras', 'GET /cameras/:id']) {
        const body = await (await request(route, role)).json();
        const value = Array.isArray(body) ? body[0] : body;
        for (const field of hidden) assert.equal(Object.hasOwn(value, field), role !== 'viewer', route + ' ' + role + ' ' + field);
        assert(!Object.keys(value).some(key => key.includes('password')));
      }
    }
    promoted = true;
    assert.notEqual((await request('POST /cameras', 'viewer')).status, 403);
  } finally { await app.close(); }
});

test('Trình bày camera theo vai trò, thông tin đăng nhập chỉ có dạng che', () => {
  assert(hidden.every(field => !Object.hasOwn(present(camera, 'viewer'), field)));
  for (const role of ['operator', 'admin']) {
    assert.match(present(camera, role).rtsp_main_url, /camera-user:\*{4}@/);
    assert(!Object.hasOwn(present(camera, role), 'password_encrypted'));
  }
});
