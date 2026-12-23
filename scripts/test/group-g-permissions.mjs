import assert from 'node:assert/strict';
import { checkRealtime } from './realtime-docker.mjs';
import permission from '../../backend/test/permission-data.cjs';

const { matrix, roles, allowedBeforeChange } = permission;
const absent = '00000000-0000-4000-8000-000000000099';
const source = 'rtsp://mediamtx:8554/cam1_main';
const json = { 'content-type': 'application/json' };

export async function checkPermissions({ test, docker, auth, base }) {
  const registered = docker('exec', '-T', 'backend', 'node', '-e', `
    const { registeredRoutes } = require('./test/permission-fixture.cjs');
    require('./dist/common/create-app').createApp().then(async app => {
      await app.init(); console.log(JSON.stringify([...registeredRoutes(app)])); await app.close();
    }).catch(() => process.exit(1))`);
  const live = new Map(JSON.parse(registered.split(/\r?\n/).at(-1)));
  const cameraIds = new Set(), targets = new Set();
  let serial = 0;
  const request = (method, route, role, body) => auth.request(route, {
    method, redirect: 'manual',
    headers: { ...json, ...(role && { cookie: role }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  async function send(role, method, path, expected, body) {
    const response = await request(method, path, await auth.sessionCookie(role), body);
    assert.equal(response.status, expected, method + ' ' + path + ' ' + role);
    return response;
  }
  async function fixture() {
    const camera = await (await send('operator', 'POST', '/cameras', 201, {
      name: 'test-g-camera-' + serial++, brand: 'fake', rtsp_main_url: source, rtsp_sub_url: source,
    })).json();
    cameraIds.add(camera.id);
    const target = await (await send('operator', 'POST', '/targets', 201, { name: 'test-g-target-' + serial++ })).json();
    targets.add(target.id);
    const checkpoint = await (await send('operator', 'POST', '/targets/' + target.id + '/checkpoints', 201, {
      name: 'test-g-point-' + serial++,
    })).json();
    return { camera, target, checkpoint };
  }
  const sideEffects = () => auth.sql(`SELECT json_build_array(
    (SELECT json_agg(to_jsonb(c)-'last_seen_at'-'status'-'last_status_change_at' ORDER BY id) FROM cameras c),
    (SELECT json_agg(t ORDER BY id) FROM camera_targets t),
    (SELECT json_agg(c ORDER BY id) FROM camera_checkpoints c))`);
  try {
    await test('G1 Router thực tế bắt buộc phiên', async () => {
      assert.deepEqual([...live].sort(), [...matrix].sort());
      let protectedCount = 0;
      for (const [key, minimum] of live) {
        const [method, route] = key.split(' ');
        const response = await request(method, route.replace(/:\w+/g, absent), undefined, method === 'POST' ? {} : undefined);
        if (minimum === 'public') {
          assert.equal(response.status, route === '/health' ? 200 : 400, key);
        } else {
          assert.equal(response.status, 401, key);
          assert.equal((await response.json()).code, 'UNAUTHENTICATED', key);
          protectedCount++;
        }
      }
      return protectedCount + ' route trả 401 · 2 route công khai';
    });
    await test('G2 Ma trận quyền trên dữ liệu thật', async () => {
      let fixtureData = await fixture();
      let assertions = 0;
      for (const [key, minimum] of matrix) {
        const [method, route] = key.split(' ');
        if (minimum === 'public') {
          for (const role of roles) {
            if (route === '/health') await send(role, method, route, 200);
            else assert.equal((await auth.loginAs(role)).status, 200);
          }
          console.log('G2 ' + key + ' · viewer=200 · operator=200 · admin=200');
          assertions += 3;
          continue;
        }
        const evidence = [];
        for (const role of roles) {
          const { camera, target, checkpoint } = fixtureData;
          const path = route.replace(':targetId', target.id).replace(':id', route.startsWith('/targets') ? checkpoint.id : camera.id);
          const name = 'test-g-write-' + serial++;
          const body = method === 'GET' || method === 'DELETE' ? undefined
            : route === '/cameras/test-connection' ? { brand: 'fake', rtsp_main_url: source }
            : route === '/cameras' ? { name, brand: 'fake', rtsp_main_url: source, enabled: false }
            : route.endsWith('/enabled') ? { enabled: true }
            : route.startsWith('/auth/') ? undefined : { name };
          const blocked = roles.indexOf(role) < roles.indexOf(minimum);
          const before = blocked ? sideEffects() : undefined;
          let response;
          if (!blocked && method === 'DELETE' && route === '/targets/:targetId') {
            await send('admin', 'DELETE', path + '/checkpoints/' + checkpoint.id, 204);
          }
          if (!blocked && route === '/auth/change-password') response = await auth.changePasswordAs(role);
          else response = await request(method, path, await auth.sessionCookie(role), body);
          if (blocked) {
            assert.equal(response.status, 403, key + ' ' + role);
            assert.equal((await response.json()).code, 'FORBIDDEN');
            assert(sideEffects() === before, key + ' thay đổi dữ liệu khi bị từ chối');
          } else {
            const expected = method === 'DELETE' || /auth\/(?:logout|verify|change-password)$/.test(route)
              ? 204 : method === 'POST' && !route.endsWith('/test-connection') ? 201 : route === '/api/docs/LICENSE' ? 404 : 200;
            assert.equal(response.status, expected, key + ' ' + role);
            if (route === '/auth/logout') await auth.loginAs(role);
            if (route === '/cameras/test-connection') assert.equal((await response.json()).code, 'OK');
            if (route.endsWith('/stream-info')) assert(!(await response.text()).includes('rtsp://'));
            if (role === 'viewer' && ['/cameras', '/cameras/:id'].includes(route) && method === 'GET') {
              const value = await response.json();
              assert((Array.isArray(value) ? value : [value]).every(row =>
                !Object.keys(row).some(field => /^rtsp_|^(username|stream_path)$/.test(field))));
            }
            if (method === 'POST' && (route === '/cameras' || route === '/targets')) {
              const row = await response.json();
              (route === '/cameras' ? cameraIds : targets).add(row.id);
            }
            if (method === 'DELETE') {
              if (route.startsWith('/cameras')) cameraIds.delete(camera.id);
              else if (route === '/targets/:targetId') targets.delete(target.id);
              fixtureData = await fixture();
            }
          }
          evidence.push(role + '=' + response.status);
          assertions++;
        }
        console.log('G2 ' + key + ' · ' + evidence.join(' · '));
      }
      await send('viewer', 'PATCH', '/cameras/' + absent + '/enabled', 403, { enabled: true });
      const old = await auth.sessionCookie('viewer');
      auth.setRole('test-viewer', 'operator');
      try {
        assert.equal((await request('PATCH', '/cameras/' + fixtureData.camera.id, old, { name: 'test-promoted' })).status, 200);
      } finally { auth.setRole('test-viewer', 'viewer'); }
      return assertions + ' tổ hợp route/vai trò · đổi vai trò có hiệu lực ngay';
    });
    await test('G6 Thu hồi phiên Socket.IO', async () => {
      const { camera } = await fixture();
      const cookies = new Map();
      for (const role of [...roles, 'forced']) cookies.set(role, await auth.sessionCookie(role));
      return checkRealtime({ base, cookies, sql: auth.sql, cameraPath: '/cameras/' + camera.id, group: true,
        expect: async (method, path, role, status, body) => {
          const response = await request(method, path, cookies.get(role), body);
          assert.equal(response.status, status);
          return response;
        } });
    });
    // G6 thu hồi các cookie hiện có. Các ca sau bắt đầu với hai phiên mới.
    await auth.loginAs('viewer');
    await auth.loginAs('operator');
    await test('G5 Phiên buộc đổi mật khẩu', async () => {
      const cookie = await auth.sessionCookie('forced');
      let denied = 0;
      for (const [key, minimum] of matrix) {
        if (minimum === 'public' || allowedBeforeChange.has(key)) continue;
        const [method, route] = key.split(' ');
        const response = await request(method, route.replace(/:\w+/g, absent), cookie);
        assert.equal(response.status, 403, key);
        assert.equal((await response.json()).code, 'PASSWORD_CHANGE_REQUIRED', key);
        denied++;
      }
      await send('forced', 'GET', '/auth/me', 200);
      await send('forced', 'POST', '/auth/logout', 204);
      await auth.loginAs('forced');
      assert.equal((await auth.changePasswordAs('forced')).status, 204);
      await send('forced', 'GET', '/cameras', 200);
      return denied + ' route bị chặn · 3 route cho phép · truy cập được sau đổi mật khẩu';
    });
  } finally {
    for (const id of cameraIds) await send('admin', 'DELETE', '/cameras/' + id, 204);
    for (const id of targets) {
      const response = await send('admin', 'GET', '/targets', 200);
      const target = (await response.json()).find(row => row.id === id);
      for (const point of target?.checkpoints ?? []) await send('admin', 'DELETE', '/targets/' + id + '/checkpoints/' + point.id, 204);
      await send('admin', 'DELETE', '/targets/' + id, 204);
    }
  }
}
