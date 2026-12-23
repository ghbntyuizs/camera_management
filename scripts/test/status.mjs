import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export async function statusTests({ test, docker, api, until, env, signal, publisherOnly }) {
  const interval = Number(env.HEALTH_CHECK_INTERVAL_SEC) * 1000;
  const threshold = Number(env.OFFLINE_THRESHOLD_SEC) * 1000;
  const control = 'http://127.0.0.1:' + env.TEST_CONTROL_PORT;
  const sql = statement => docker('exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'camera', '-d', 'camera', '-c', statement);
  const count = async (id, type) => (await api(`/events?cameraId=${id}&type=${type}`)).total;
  const status = async id => (await api('/cameras/' + id)).status;
  const setPublisher = command => docker(...(command === 'stop' ? ['stop', '-t', '0'] : ['start']), 'fixture-state');
  const remove = id => api('/cameras/' + id, { method: 'DELETE', expected: 204 });
  const create = (name, enabled = true) => api('/cameras', { method: 'POST', expected: 201, body: {
    name, enabled, brand: 'fake', rtsp_main_url: 'rtsp://mediamtx:8554/cam12_main',
  } });
  const ready = async () => {
    try {
      const response = await fetch(control + '/v3/paths/get/cam12_main', { signal: AbortSignal.timeout(2000) });
      return response.ok && (await response.json()).ready === true;
    } catch {
      return false;
    }
  };
  function trace(method) {
    const script = "fetch(process.env.MEDIAMTX_API_URL+'/test/trace',{method:process.argv[1]}).then(async r=>{if(!r.ok)process.exit(1);console.log(await r.text())}).catch(()=>process.exit(1))";
    return JSON.parse(docker('exec', '-T', 'backend', 'node', '-e', script, method));
  }
  async function seededOnline() {
    const cameras = (await api('/cameras')).filter(camera => camera.enabled);
    return cameras.length === 10 && cameras.every(camera => camera.status === 'online');
  }

  await test('F1 Mất tín hiệu, hồi phục và gián đoạn ngắn', async () => {
    docker('up', '-d', '--build', 'fixture-state');
    await until(ready, 'publisher FFmpeg cam12');
    const camera = await create('test-f publisher');
    try {
      await until(async () => await status(camera.id) === 'online', 'camera thử online');
      const beforeOffline = await count(camera.id, 'offline');
      const beforeOnline = await count(camera.id, 'online');
      const started = performance.now();
      setPublisher('stop');
      let offlineAfter;
      try {
        await until(async () => await status(camera.id) === 'offline', 'mất tín hiệu lâu chuyển offline', threshold + 35000);
        offlineAfter = Math.round(performance.now() - started);
        await sleep(5500, undefined, { signal });
        assert.equal(await count(camera.id, 'offline'), beforeOffline + 1);
      } finally {
        setPublisher('start');
      }
      const recovery = performance.now();
      await until(async () => await status(camera.id) === 'online', 'phát lại chuyển online', 40000);
      const onlineAfter = Math.round(performance.now() - recovery);
      assert.equal(await count(camera.id, 'online'), beforeOnline + 1);
      const offlineLog = docker('logs', '--no-color', 'backend').split(/\r?\n/)
        .filter(line => line.includes(`Camera ${camera.id} mất kết nối (`));
      assert.equal(offlineLog.length, 1, 'Một lần chuyển offline phải có đúng một dòng log');
      const code = / mất kết nối \(([A-Z_]+)\)\.\s*$/.exec(offlineLog[0].replace(/\u001b\[[0-9;]*m/g, ''))?.[1];
      assert(code && !offlineLog[0].includes('rtsp://'), 'Log offline cần mã lỗi và không chứa URL');

      docker('exec', '-T', 'fixture-state', 'bash', '-c',
        'kill -USR1 "$(cat /tmp/t87-state.pid)"');
      let blipMs;
      await until(() => {
        try {
          blipMs = Number(docker('exec', '-T', 'fixture-state', 'cat', '/tmp/t87-state-pulse'));
          return blipMs > 0;
        } catch {
          return false;
        }
      }, 'FFmpeg gửi lại khung hình sau khi ngắt ngắn', 20000);
      await until(ready, 'publisher trở lại');
      assert(blipMs >= 5000 && blipMs < threshold, `Gián đoạn ${blipMs} ms cần ngắn hơn ngưỡng ${threshold} ms`);
      await sleep(interval * 2, undefined, { signal });
      assert.equal(await status(camera.id), 'online');
      assert.equal(await count(camera.id, 'offline'), beforeOffline + 1);
      assert.equal(await count(camera.id, 'online'), beforeOnline + 1);
      return `offline ${offlineAfter} ms (${code}) · online ${onlineAfter} ms · 1 offline, 1 online · gián đoạn ${blipMs}/${threshold} ms thêm 0 event`;
    } finally {
      await remove(camera.id);
      setPublisher('stop');
    }
  });
  if (publisherOnly) return;

  const stable = await test('F2 Camera tắt và restart backend', async () => {
    docker('exec', '-T', 'backend', 'npm', 'run', 'seed');
    await until(seededOnline, '10 camera seed online', 60000);
    const disabled = await create('test-f disabled', false);
    try {
      const baseline = (await api('/events?type=offline')).total;
      trace('DELETE');
      const started = performance.now();
      docker('restart', '-t', '3', 'backend');
      await until(async () => {
        try { return (await api('/health')).status === 'ok'; } catch { return false; }
      }, 'backend sau restart', 40000);
      await until(seededOnline, '10 camera online lại', 60000);
      const recovery = Math.round(performance.now() - started);
      await sleep(interval * 2, undefined, { signal });
      const { reads } = trace('GET');
      assert.equal(reads[disabled.stream_path + '_main'] ?? 0, 0);
      assert(Object.values(reads).some(value => value > 0), 'Phải ghi nhận lượt health check camera đang bật');
      assert.equal(await status(disabled.id), 'unknown');
      assert.equal(await count(disabled.id, 'online'), 0);
      assert.equal(await count(disabled.id, 'offline'), 0);
      assert.equal((await api('/events?type=offline')).total, baseline);
      return `10 camera online sau ${recovery} ms · camera tắt 0 probe, 0 cảnh báo · 0 offline giả`;
    } finally {
      await remove(disabled.id);
    }
  });

  await test('F3 Đo số lần ghi DB trong 30 phút', async () => {
    if (!stable) await until(seededOnline, '10 camera ổn định để đo F3', 60000);
    const stats = () => JSON.parse(sql(`SELECT json_build_object(
      'events', (SELECT count(*) FROM camera_events),
      'updates', (SELECT n_tup_upd FROM pg_stat_user_tables WHERE relname = 'cameras'),
      'online', (SELECT count(*) FROM cameras WHERE enabled AND status = 'online'),
      'seenWrites', (SELECT count(*) FROM t87_seen_audit),
      'perCamera', (SELECT coalesce(max(writes), 0) FROM (SELECT count(*) AS writes FROM t87_seen_audit GROUP BY camera_id) counts)
    )`));
    sql(`CREATE TABLE t87_seen_audit(camera_id uuid NOT NULL);
      CREATE FUNCTION t87_count_seen() RETURNS trigger LANGUAGE plpgsql AS
      $$BEGIN INSERT INTO t87_seen_audit VALUES (NEW.id); RETURN NEW; END;$$;
      CREATE TRIGGER t87_count_seen AFTER UPDATE OF last_seen_at ON cameras FOR EACH ROW
      WHEN (OLD.last_seen_at IS DISTINCT FROM NEW.last_seen_at) EXECUTE FUNCTION t87_count_seen()`);
    try {
      await sleep(1500, undefined, { signal });
      const baseline = stats();
      assert.equal(baseline.online, 10);
      const start = performance.now();
      let sample;
      for (let minute = 1; minute <= 30; minute++) {
        await sleep(Math.max(0, start + minute * 60000 - performance.now()), undefined, { signal });
        sample = stats();
        assert.equal(sample.online, 10, `Phút ${minute} phải có 10 camera online`);
        assert.equal(sample.events, baseline.events, `Phút ${minute} có event mới`);
        const seen = sample.seenWrites - baseline.seenWrites;
        const updates = sample.updates - baseline.updates;
        assert(seen <= 10 * Math.ceil(minute / 5), `Phút ${minute} ghi last_seen_at quá thường xuyên`);
        console.log(`F3 phút ${minute}/30 · 10 online · +0 event · +${updates} UPDATE · ${seen} ghi last_seen_at`);
      }
      const updates = sample.updates - baseline.updates;
      const seen = sample.seenWrites - baseline.seenWrites;
      assert(updates <= 60, `${updates} UPDATE vượt 60 lần trong 30 phút`);
      assert(seen > 0 && seen <= 60 && sample.perCamera <= 6, 'Số lần lưu last seen phải từ 1 đến 6 mỗi camera');
      return `${(performance.now() - start).toFixed(0)} ms · +0 event · ${updates} UPDATE · ${seen} ghi last_seen_at · tối đa ${sample.perCamera}/camera`;
    } finally {
      sql('DROP TRIGGER t87_count_seen ON cameras; DROP FUNCTION t87_count_seen(); DROP TABLE t87_seen_audit');
    }
  });
}
