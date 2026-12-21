import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { reservePorts } from './browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const project = 'camera-l3-' + randomBytes(5).toString('hex');
const args = ['compose', '-p', project, '-f', 'docker-compose.yml', '-f', 'docker-compose.test.yml'];
const roles = ['viewer', 'operator', 'admin'];
const password = 'CANARY-' + randomBytes(18).toString('hex') + '@/:#%';
const env = { ...process.env, POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  CAMERA_ENCRYPTION_KEY: randomBytes(32).toString('hex'), SWAGGER_ENABLED: 'true' };
const ports = await reservePorts(7);
for (const [index, name] of ['WEBRTC','HLS','ICE','BACKEND','FRONTEND','RTSP','CONTROL'].entries()) {
  env['TEST_' + name + '_PORT'] = String(ports.numbers[index]);
}
await ports.release();
function docker(command, input) {
  try {
    return execFileSync('docker', [...args, ...command], {
      cwd: root, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 180000,
    }).trim();
  } catch (error) {
    const detail = String(error.stderr ?? '').trim().split(/\r?\n/).at(-1) ?? '';
    const safe = [password, env.POSTGRES_PASSWORD, env.CAMERA_ENCRYPTION_KEY]
      .reduce((line, value) => line.replaceAll(value, '<ẩn>'), detail);
    throw new Error('Docker ' + command[0] + ' thất bại · ' + safe);
  }
}
const base = 'http://127.0.0.1:' + env.TEST_BACKEND_PORT;
const cookies = new Map();
async function call(method, path, role, body) {
  return fetch(base + path, {
    method, headers: { ...(role && { cookie: cookies.get(role) }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
}
async function expect(method, path, role, status, body, code) {
  const response = await call(method, path, role, body);
  assert.equal(response.status, status, method + ' ' + path + ' ' + role);
  if (code) assert.equal((await response.clone().json()).code, code);
  return response;
}

try {
  docker(['up', '-d', 'postgres']);
  for (let attempt = 0; ; attempt++) {
    try {
      docker(['exec', '-T', 'postgres', 'pg_isready', '-h', '127.0.0.1', '-U', 'camera', '-d', 'camera']);
      break;
    } catch (error) {
      if (attempt === 20) throw error;
      await sleep(500);
    }
  }
  docker(['up', '-d', '--build', '--wait', '--wait-timeout', '90', 'backend']);
  for (const role of roles) {
    docker(['exec', '-T', 'backend', 'npm', 'run', 'user:create', '--', '--username', 'l3-' + role, '--role', role], password + '\n');
    const response = await expect('POST', '/auth/login', undefined, 200, { username: 'l3-' + role, password });
    cookies.set(role, response.headers.get('set-cookie').split(';', 1)[0]);
  }

  const camera = await (await expect('POST', '/cameras', 'operator', 201, {
    name: 'Camera thử L3', enabled: false, rtsp_main_url: 'rtsp://camera.example/main',
    rtsp_sub_url: 'rtsp://camera.example/sub', username: 'camera-fixture', password,
  })).json();
  const target = await (await expect('POST', '/targets', 'operator', 201, { name: 'Mục tiêu thử L3' })).json();
  const targetPath = '/targets/' + target.id;
  const checkpoint = await (await expect('POST', targetPath + '/checkpoints', 'operator', 201, { name: 'Điểm thử L3' })).json();
  const pointPath = targetPath + '/checkpoints/' + checkpoint.id;
  const cameraPath = '/cameras/' + camera.id;
  const absent = '/cameras/00000000-0000-4000-8000-000000000099';
  const routes = [
    ['GET','/auth/me'], ['GET','/auth/verify'], ['POST','/auth/logout'], ['POST','/auth/change-password'],
    ['GET','/cameras'], ['GET','/cameras/summary'], ['GET',cameraPath], ['GET',cameraPath + '/stream-info'],
    ['POST','/cameras'], ['POST','/cameras/test-connection'], ['PATCH',cameraPath], ['PATCH',cameraPath + '/enabled'], ['DELETE',cameraPath],
    ['GET','/targets'], ['GET','/events'], ['POST','/targets'], ['PATCH',targetPath], ['DELETE',targetPath],
    ['POST',targetPath + '/checkpoints'], ['PATCH',pointPath], ['DELETE',pointPath],
    ...['','-json','-yaml','/LICENSE','/index.html','/swagger-ui-init.js','/docs/swagger-ui-init.js'].map(suffix => ['GET','/api/docs' + suffix]),
  ];
  for (const [method, path] of routes) await expect(method, path, undefined, 401, undefined, 'UNAUTHENTICATED');
  await expect('GET','/health',undefined,200);
  for (const [method,path] of routes.slice(8,21).filter(([method]) => method !== 'GET')) {
    await expect(method,path,'viewer',403, method === 'DELETE' ? undefined : {},'FORBIDDEN');
  }
  const hidden = ['rtsp_main_url','rtsp_sub_url','username','stream_path'];
  for (const role of roles) {
    for (const route of ['/cameras', cameraPath]) {
      const data = await (await expect('GET',route,role,200)).json();
      const row = Array.isArray(data) ? data.find(item => item.id === camera.id) : data;
      assert(hidden.every(field => Object.hasOwn(row,field) === (role !== 'viewer')));
      assert(!Object.keys(row).some(key => key.includes('password')));
      if (role !== 'viewer') assert(row.rtsp_main_url.includes(':****@'));
    }
    await expect('GET',cameraPath + '/stream-info',role,409,undefined,'CAMERA_DISABLED');
    await expect('GET','/targets',role,200);
    await expect('GET','/events',role,200);
    await expect('GET','/api/docs-json',role,role === 'admin' ? 200 : 403);
  }
  for (const path of [cameraPath, pointPath, targetPath]) await expect('DELETE',path,'operator',403,undefined,'FORBIDDEN');
  await expect('PATCH',absent + '/enabled','viewer',403,{ enabled: 'bad' },'FORBIDDEN');
  await expect('PATCH',absent + '/enabled','operator',400,{ enabled: 'bad' },'INVALID_FIELDS');
  await expect('PATCH',absent + '/enabled','operator',404,{ enabled: true },'CAMERA_NOT_FOUND');
  const sql = text => docker(['exec','-T','postgres','psql','-XAt','-U','camera','-d','camera','-v','ON_ERROR_STOP=1','-c',text]);
  if (process.argv.includes('--realtime')) {
    const { checkRealtime } = await import('./realtime-docker.mjs');
    await checkRealtime({ base, cookies, expect, sql, cameraPath });
  }
  sql("UPDATE users SET role='operator' WHERE username='l3-viewer'");
  await expect('PATCH',cameraPath,'viewer',200,{ name: 'Đổi tên bằng phiên cũ' });
  sql("UPDATE users SET must_change_password=true WHERE username='l3-viewer'");
  await expect('GET','/auth/me','viewer',200);
  await expect('GET','/auth/verify','viewer',403,undefined,'PASSWORD_CHANGE_REQUIRED');
  for (const path of [cameraPath, pointPath, targetPath]) await expect('DELETE',path,'admin',204);
  console.log('PASS Docker L3 · ' + routes.length + ' route thiếu phiên trả 401 · viewer rút gọn · operator xóa 3×403 · admin xóa 3×204 · vai trò đổi ngay trên phiên cũ.');
} finally {
  docker(['down', '--volumes', '--rmi', 'local']);
}
