import assert from 'node:assert/strict';

export async function crud({ test, docker, api, until, fetchAs, auth, credential, checkRedaction }) {
  const source = 'rtsp://' + auth;
  const input = { name: 'test-b camera', brand: 'other', rtsp_main_url: source, rtsp_sub_url: source, ...credential };
  let camera;
  const cameraRoute = () => '/cameras/' + camera.id;
  const cameraPath = stream => camera.stream_path + '_' + stream;
  const request = (path, method, body, expected = 200) => api(path, { method, body, expected });
  const post = (body, expected = 201) => request('/cameras', 'POST', body, expected);
  const sql = query => docker('exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'camera', '-d', 'camera', '-c', query);
  const rowCount = () => Number(sql('SELECT count(*) FROM cameras'));
  const eventCount = () => Number(sql(`SELECT count(*) FROM camera_events WHERE camera_id = '${camera.id}'`));

  function media(script, ...args) {
    const code = `const base = process.env.MEDIAMTX_API_URL; const args = process.argv.slice(1);
      (async () => { ${script} })().catch(() => process.exit(1));`;
    return JSON.parse(docker('exec', '-T', 'backend', 'node', '-e', code, ...args));
  }
  function pathState(path) {
    return media(`const r = await fetch(base + '/v3/config/paths/get/' + args[0]);
      const config = r.ok ? await r.json() : undefined;
      console.log(JSON.stringify({ status: r.status, search: config && new URL(config.source).search }));`, path);
  }
  const trace = (method = 'GET', path = '/test/trace') => media(
    'const r = await fetch(base + args[0], { method: args[1] }); if (!r.ok) process.exit(1); console.log(JSON.stringify(await r.json()));',
    path, method);

  function listPaths() {
    return media(`const names = [];
      for (let page = 0, count = 1; page < count; page++) {
        const r = await fetch(base + '/v3/config/paths/list?itemsPerPage=10&page=' + page);
        if (!r.ok) process.exit(1);
        const data = await r.json();
        count = data.pageCount;
        names.push(...(data.items ?? []).map(item => item.name));
      }
      console.log(JSON.stringify(names.sort()));`);
  }

  function checkError(body, statusCode, code) {
    assert.equal(body.statusCode, statusCode);
    assert.equal(body.code, code);
    assert.match(body.message, /[àáảấếệỗụữđ]/iu);
    checkRedaction(body);
  }

  const pathsAre = (expected, item = camera) => {
    assert.equal(pathState(item.stream_path + '_main').status, expected);
    assert.equal(pathState(item.stream_path + '_sub').status, expected);
  };
  async function diagnoseSaved() {
    const result = await request('/cameras/test-connection', 'POST', { camera_id: camera.id });
    checkRedaction(result);
    assert.equal(result.main.code, 'OK');
    assert.equal(result.sub.code, 'OK');
  }

  try {
    await test('B1 Tạo camera và kiểm tra đầu vào', async () => {
      camera = await post(input);
      assert.match(camera.id, /^[a-f0-9-]{36}$/);
      assert.match(camera.stream_path, /^camera_[a-f0-9]{32}$/);
      pathsAre(200);
      checkError(await post(input, 409), 409, 'CAMERA_NAME_EXISTS');
      checkError(await post({}, 400), 400, 'INVALID_FIELDS');
      for (const [i, url] of ['http://fixture-auth:8554/live', 'rtsp://', 'not a URL'].entries()) {
        checkError(await post({ ...input, name: 'test-b invalid ' + i, rtsp_main_url: url }, 400),
          400, 'INVALID_RTSP_URL');
      }
      checkError(await post({ ...input, name: 'test-b unknown', unrecognized: true }, 400), 400, 'UNKNOWN_FIELD');
      return '201 · 2 path · trùng 409 · thiếu trường, 3 URL sai và 1 trường lạ trả 400 đúng mã';
    });

    if (camera) {
      await test('B2 Đổi tên, cập nhật URL và giữ mật khẩu', async () => {
        trace('DELETE');
        const renamed = await request(cameraRoute(), 'PATCH', { name: 'test-b camera đổi tên' });
        assert.equal(renamed.name, 'test-b camera đổi tên');
        assert.equal(trace().writes.filter(write => write.path.startsWith(camera.stream_path)).length, 0);
        const encrypted = sql(`SELECT md5(password_encrypted) FROM cameras WHERE id = '${camera.id}'`);
        assert(encrypted.length > 0, 'Fixture phải có mật khẩu mã hóa');
        const updated = await request(cameraRoute(), 'PATCH', { rtsp_main_url: source + '?variant=b2', password: '' });
        assert.equal(pathState(cameraPath('main')).search, '?variant=b2');
        assert.equal(pathState(cameraPath('sub')).search, '');
        await diagnoseSaved();
        assert(updated.rtsp_main_url.includes(':****@'));
        await request(cameraRoute(), 'PATCH', { rtsp_main_url: updated.rtsp_main_url, rtsp_sub_url: updated.rtsp_sub_url });
        assert(sql(`SELECT md5(password_encrypted) = '${encrypted}' FROM cameras WHERE id = '${camera.id}'`) === 't',
          'Mật khẩu mã hóa đã bị thay đổi');
        await diagnoseSaved();
        return 'đổi tên: 0 lần ghi MediaMTX · URL mới áp dụng · 2 lần kiểm tra Basic thành công';
      });

      await test('B3 Tắt/bật và chuyển trạng thái', async () => {
        const toggle = enabled => request(cameraRoute() + '/enabled', 'PATCH', { enabled });
        assert.equal((await toggle(false)).status, 'unknown');
        pathsAre(404);
        checkError(await api(cameraRoute() + '/stream-info', { expected: 409 }), 409, 'CAMERA_DISABLED');
        assert.equal((await toggle(true)).status, 'connecting');
        pathsAre(200);
        await until(async () => (await api(cameraRoute())).status === 'online', 'camera online sau khi bật');
        return 'unknown → connecting → online · 0 → 2 path';
      });

      await test('B4 Xóa, cascade và rollback giữa chừng', async () => {
        const before = rowCount();
        assert(eventCount() > 0);
        trace('DELETE');
        trace('POST', '/test/fail-delete/' + cameraPath('sub'));
        checkError(await request(cameraRoute(), 'DELETE', undefined, 503), 503, 'SERVICE_UNAVAILABLE');
        const { fault, writes } = trace();
        assert.deepEqual(fault, { main: 404, sub: 200 });
        assert(writes.some(write => write.path === cameraPath('main') && write.operation === 'add' && write.status === 200),
          'Rollback phải tự thêm lại path chính');
        assert.equal(rowCount(), before);
        assert.equal((await api(cameraRoute())).id, camera.id);
        assert.equal((await api('/events?cameraId=' + camera.id + '&type=deleted')).total, 0);
        pathsAre(200);
        await request(cameraRoute(), 'DELETE', undefined, 204);
        pathsAre(404);
        assert.equal(rowCount(), before - 1);
        checkError(await api(cameraRoute(), { expected: 404 }), 404, 'CAMERA_NOT_FOUND');
        assert.equal(eventCount(), 0);
        assert.equal((await api('/events?cameraId=' + camera.id + '&type=deleted')).total, 1);
        camera = undefined;
        return '503 ở path thứ hai · rollback phục hồi path chính · xóa thật 204, cascade và lưu 1 deleted';
      });
    }

    await test('B5 Tạo khi MediaMTX dừng', async () => {
      const before = rowCount();
      const paths = listPaths().filter(path => path.startsWith('camera_'));
      docker('stop', '-t', '3', 'mediamtx');
      try {
        checkError(await post({ ...input, name: 'test-b không được lưu' }, 503), 503, 'SERVICE_UNAVAILABLE');
        checkError(await api('/health', { expected: 503 }), 503, 'SERVICE_UNAVAILABLE');
        assert.equal(rowCount(), before);
      } finally {
        docker('start', 'mediamtx');
      }
      await until(() => {
        try {
          return JSON.stringify(listPaths().filter(path => path.startsWith('camera_'))) === JSON.stringify(paths);
        } catch {
          return false;
        }
      }, 'reconcile sau khi bật MediaMTX', 50000);
      return '503 · 0 dòng mới · không có path rác sau reconcile';
    });

    await test('B6 POST trùng tên và probe chạy song song', async () => {
      const before = listPaths();
      const rows = rowCount();
      const payload = { ...input, name: 'test-b concurrent' };
      const responses = await Promise.all(Array.from({ length: 5 }, () => fetchAs('operator', '/cameras', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      }).then(async response => ({ status: response.status, data: await response.json() }))));
      const winners = responses.filter(response => response.status === 201).map(response => response.data);
      try {
        assert.deepEqual(responses.map(response => response.status).sort(), [201, 409, 409, 409, 409]);
        for (const { status, data } of responses) {
          if (status === 409) checkError(data, status, 'CAMERA_NAME_EXISTS');
        }
        assert.equal(rowCount(), rows + 1);
        const added = ['_main', '_sub'].map(suffix => winners[0].stream_path + suffix);
        assert.deepEqual(listPaths(), [...before, ...added].sort());
        const results = await Promise.all(Array.from({ length: 5 }, () => request('/cameras/test-connection', 'POST', {
          rtsp_main_url: source, ...credential,
        })));
        for (const result of results) {
          checkRedaction(result);
          assert.equal(result.code, 'OK');
        }
        assert.deepEqual(listPaths(), [...before, ...added].sort());
        assert.equal(listPaths().filter(path => path.startsWith('probe_')).length, 0);
      } finally {
        for (const winner of winners) await request('/cameras/' + winner.id, 'DELETE', undefined, 204);
      }
      return '1×201, 4×409 · đúng 2 path mới · 5 probe OK · 0 probe_ còn lại';
    });
  } finally {
    if (camera) await request(cameraRoute(), 'DELETE', undefined, 204);
  }
}
