import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export async function encryption({ test, docker, args, env, root, api, base, auth, credential }) {
  const cameras = [];
  const password = credential.password;
  const encoded = encodeURIComponent(password).toLowerCase();
  const source = 'rtsp://' + auth;
  const post = (url, body, expected = 200) => api(url, { method: 'POST', body, expected });
  const sql = query => docker('exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'camera', '-d', 'camera', '-c', query);
  function scan(label, data) {
    assert(!data.includes(password) && !data.toLowerCase().includes(encoded), `Tìm thấy canary ở ${label}`);
  }
  try {
    const ready = await test('D1 Ciphertext khác nhau, IV riêng', async () => {
      for (const i of [1, 2]) {
        cameras.push(await post('/cameras', { name: 'T8.7 D ' + i, rtsp_main_url: source, ...credential }, 201));
      }
      const rows = sql("SELECT password_encrypted FROM cameras WHERE name IN ('T8.7 D 1', 'T8.7 D 2') ORDER BY name");
      scan('password_encrypted', rows);
      const values = rows.split(/\r?\n/);
      assert(values.length === 2 && values.every(value => /^[\w-]+\.[\w-]+\.[\w-]+$/.test(value)), 'Cần 2 giá trị AES-GCM');
      assert(new Set(values).size === 2 && new Set(values.map(value => value.split('.')[0])).size === 2,
        'Ciphertext hoặc IV trùng');
      return '2 camera · 2 ciphertext · 2 IV · 0 canary rõ hoặc percent-encoded';
    });

    if (ready) {
      await test('D2 Quét response, log, pg_dump và bundle', async () => {
        const id = cameras[0].id;
        const responseTargets = [
          ['GET /cameras', '/api/cameras'],
          ['GET /cameras/:id', '/api/cameras/' + id],
          ['stream-info', '/api/cameras/' + id + '/stream-info'],
          ['test-connection OK', '/api/cameras/test-connection', { camera_id: id }, 200, 'OK'],
          ['test-connection lỗi', '/api/cameras/test-connection', { camera_id: id, password: password + '-wrong' }, 200, 'AUTH_FAILED'],
          ['PATCH /cameras/:id', '/api/cameras/' + id, { name: 'T8.7 D 1 đổi tên' }],
          ['error response', '/api/cameras', { name: 'T8.7 D invalid', rtsp_main_url: 'https://tester:' + encodeURIComponent(password) + '@fixture-auth/live' }, 400],
          ['GET /events', '/api/events'],
          ['Swagger JSON', `http://127.0.0.1:${env.TEST_BACKEND_PORT}/api/docs-json`],
        ];
        for (const [label, url, body, status = 200, code] of responseTargets) {
          const res = await fetch(url.startsWith('http') ? url : base + url, {
            method: body ? (label.startsWith('PATCH') ? 'PATCH' : 'POST') : 'GET',
            headers: body ? { 'content-type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(15000),
          });
          assert.equal(res.status, status, label);
          const raw = await res.text();
          scan(label, raw);
          if (code) assert(JSON.parse(raw).code === code, label + ' sai mã');
          if (label === 'Swagger JSON') assert(Object.keys(JSON.parse(raw).paths).length > 0, 'Swagger JSON không có endpoint');
        }
        for (const service of ['backend', 'frontend', 'postgres', 'mediamtx']) {
          scan('log ' + service, docker('logs', '--no-color', service));
        }
        const dump = docker('exec', '-T', 'postgres', 'pg_dump', '-U', 'camera', '-d', 'camera');
        assert(dump.includes('COPY public.cameras'), 'pg_dump thiếu dữ liệu camera');
        scan('pg_dump', dump);
        const bundle = docker('exec', '-T', 'frontend', 'sh', '-c', 'cat /usr/share/nginx/html/assets/*.js');
        assert(bundle.length > 1000, 'Không đọc được bundle JS');
        scan('bundle frontend', bundle);
        return '0 khớp · ' + [...responseTargets.map(([label]) => label), '4 log dịch vụ', 'pg_dump', 'bundle JS'].join(', ');
      });

      await test('D3 Backend từ chối khóa khác và khóa sai định dạng', async () => {
        const invalidKeys = [
          [randomBytes(32).toString('hex'), 'ENCRYPTION_KEY_MISMATCH'],
          ['not-a-valid-test-key', 'INVALID_ENCRYPTION_KEY'],
        ];
        for (const [key, message] of invalidKeys) {
          const result = spawnSync('docker', [...args, 'run', '--rm', '--no-deps', '-T',
            '-e', 'CAMERA_ENCRYPTION_KEY=' + key, 'backend'], { cwd: root, env, encoding: 'utf8', timeout: 25000 });
          const output = (result.stdout ?? '') + (result.stderr ?? '');
          assert(result.status === 1 && output.includes(message), 'Backend phải dừng với thông báo đúng');
          scan('log khởi động', output);
          assert(!output.includes(key) && !output.includes(env.CAMERA_ENCRYPTION_KEY), 'Log khởi động chứa giá trị khóa');
        }
        return '2/2 exit 1 · thông báo phân biệt hai lỗi · 0 giá trị nhạy cảm';
      });
    }

    await test('D4 Unit test mã hóa/giải mã hiện có', () => {
      const output = docker('exec', '-T', 'backend', 'node', '--test', 'test/connection.test.cjs');
      const match = /(?:#|ℹ) pass (\d+)/.exec(output);
      assert(match && Number(match[1]) > 0, 'Không tìm thấy số unit test đạt');
      return match[1] + ' unit test đạt';
    });
  } finally {
    for (const camera of cameras) await api('/cameras/' + camera.id, { method: 'DELETE', expected: 204 });
  }
}
