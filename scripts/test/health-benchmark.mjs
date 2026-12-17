import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

export async function healthBenchmark({ test, docker, api, until, env, engine, signal }) {
  const control = 'http://127.0.0.1:' + env.TEST_CONTROL_PORT;
  const managed = async () => {
    const response = await fetch(control + '/v3/paths/list?itemsPerPage=100', {
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert(data.pageCount <= 1, 'Benchmark requires all paths in one response');
    return (data.items ?? []).filter(path => path.name.startsWith('camera_'));
  };
  docker('exec', '-T', 'backend', 'npm', 'run', 'seed');
  try {
    for (const mode of ['mediamtx', 'direct']) {
      await test('T9.1 10 phút không có người xem · ' + mode, async () => {
        env.HEALTH_PROBE_MODE = mode;
        docker('up', '-d', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '60', 'backend');
        await until(async () => {
          try { return (await api('/cameras/summary')).online === 10; } catch { return false; }
        }, '10 camera online trước phép đo', 60000);
        if (mode === 'direct') {
          await until(async () => (await managed()).every(path => !path.ready), 'path cũ đã nguội');
        }
        const id = docker('ps', '-q', 'mediamtx');
        const since = new Date().toISOString();
        const start = performance.now();
        const samples = [];
        const ready = new Set();
        let observations = 0;
        let lastObservation = start;
        let maxGap = 0;
        const watching = new AbortController();
        const observe = (async () => {
          while (!watching.signal.aborted) {
            const paths = await managed();
            const now = performance.now();
            maxGap = Math.max(maxGap, now - lastObservation);
            lastObservation = now;
            observations++;
            for (const path of paths) if (path.ready) ready.add(path.name);
            await sleep(700, undefined, { signal });
          }
        })();
        // Propagate sampling errors before measuring another CPU point.
        void observe.catch(() => {});
        try {
          for (let minute = 0; minute <= 10; minute++) {
            await sleep(Math.max(0, start + minute * 60000 - performance.now()), undefined, { signal });
            const line = await engine('stats', '--no-stream', '--format', '{{json .}}', id);
            const stats = JSON.parse(line);
            const [, value, unit] = /^([\d.]+)\s*(B|KiB|MiB|GiB)$/.exec(stats.MemUsage.split('/')[0].trim()) ?? [];
            const ram = Number(value) * ({ B: 1, KiB: 1024, MiB: 1048576, GiB: 1073741824 }[unit] ?? NaN) / 1e6;
            const cpu = Number.parseFloat(stats.CPUPerc);
            assert(Number.isFinite(cpu) && Number.isFinite(ram), 'Invalid Docker stats sample');
            samples.push({ cpu, ram });
            console.log(`T9.1 ${mode} phút ${minute}/10 · CPU ${cpu}% · RAM ${ram.toFixed(1)} MB · ${ready.size} path từng ready`);
          }
        } finally {
          watching.abort();
          await observe;
        }
        const log = await engine('logs', '--since', since, id);
        const closedWarnings = log.split(/\r?\n/).filter(line =>
          /\b(?:WAR|WRN|ERR)\b/i.test(line) && /camera_/i.test(line) && /stream is closed|source (?:is )?closed|error closing/i.test(line),
        ).length;
        const mean = field => samples.reduce((total, sample) => total + sample[field], 0) / samples.length;
        const peak = field => Math.max(...samples.map(sample => sample[field]));
        const evidence = { mode, durationSec: (performance.now() - start) / 1000, observations, maxGapMs: Math.round(maxGap),
          readyPaths: ready.size, closedWarnings, cpuMean: mean('cpu'), cpuPeak: peak('cpu'), ramMean: mean('ram'), ramPeak: peak('ram') };
        console.log(JSON.stringify(evidence));
        assert(evidence.durationSec >= 600 && observations >= 600, 'Thiếu thời gian hoặc lượt lấy mẫu');
        if (mode === 'direct') {
          assert.equal(ready.size, 0, 'Health check đã mở path camera');
          assert.equal(closedWarnings, 0, 'Có log cảnh báo đóng nguồn');
        } else {
          assert(ready.size > 0, 'Chế độ cũ phải cho thấy path được mở để đối chứng');
        }
        return 'đủ thời gian và mẫu';
      });
    }
  } finally {
    env.HEALTH_PROBE_MODE = 'direct';
  }
}
