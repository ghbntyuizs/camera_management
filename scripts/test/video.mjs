import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const observe = `(() => {
  if (window.MeasuredPeer) return;
  window.peers = [];
  window.NativePeer = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends NativePeer {
    constructor(...args) { super(...args); window.peers.push(this); }
  };
  window.MeasuredPeer = window.RTCPeerConnection;
  new MutationObserver(() => {
    for (const video of document.querySelectorAll('video')) {
      if (video.dataset.observed) continue;
      video.dataset.observed = '1';
      video.requestVideoFrameCallback(() => { video.dataset.firstFrame = performance.now(); });
    }
  }).observe(document, { childList: true, subtree: true });
})()`;

// The second line of the fixture contains the reference glyphs in the same font and video encoding.
const readClock = `(() => {
  const video = document.querySelector('video');
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 120;
  const ctx = canvas.getContext('2d');
  const sampledAt = Date.now();
  ctx.drawImage(video, 0, 0, 640, 120, 0, 0, 640, 120);
  const data = ctx.getImageData(0, 0, 640, 120).data;
  const white = (x, y) => data[(y * 640 + x) * 4] > 145;
  function glyphs(top, bottom) {
    const groups = [];
    let left;
    for (let x = 0; x < 640; x++) {
      const lit = Array.from({length: bottom - top}, (_, i) => top + i).some(y => white(x, y));
      if (lit) left ??= x;
      else if (left !== undefined) {
        const ys = [];
        for (let y = top; y < bottom; y++) {
          for (let col = left; col < x; col++) if (white(col, y)) { ys.push(y); break; }
        }
        const height = ys.at(-1) - ys[0] + 1;
        if (x - left >= 5 && height >= 14) {
          groups.push(Array.from({length: 120}, (_, index) =>
            Number(white(left + Math.floor((index % 10) * (x-left) / 10), ys[0] + Math.floor(Math.floor(index / 10) * height / 12)))));
        }
        left = undefined;
      }
    }
    return groups;
  }
  const template = glyphs(54, 91);
  const clock = glyphs(15, 52);
  if (template.length !== 10 || clock.length !== 14) return null;
  const text = clock.map(glyph => {
    const distances = template.map(reference => reference.reduce((error, pixel, index) => error + (pixel !== glyph[index]), 0));
    return String(distances.indexOf(Math.min(...distances)));
  }).join('');
  const epoch = Date.UTC(+text.slice(0,4), +text.slice(4,6)-1, +text.slice(6,8), +text.slice(8,10), +text.slice(10,12), +text.slice(12,14));
  const age = sampledAt - epoch;
  if (age < 0 || age > 18000) return null;
  return { clock: new Date(epoch).toISOString(), sampledAt: new Date(sampledAt).toISOString(), minMs: Math.max(0, age-1000), maxMs: age };
})()`;

export async function video({ test, docker, api, until, base, env, startBrowser, engine, measureLoad = true, loadOnly = false, readersOnly = false }) {
  let browser;
  let camera;
  let readerCamera;
  const control = 'http://127.0.0.1:' + env.TEST_CONTROL_PORT;
  async function path(name) {
    const r = await fetch(control + '/v3/paths/get/' + name, { signal: AbortSignal.timeout(3000) });
    if (r.status === 404) return { ready: false, readers: [] };
    assert.equal(r.status, 200);
    return r.json();
  }
  const live = async name => {
    const value = await path(name).catch(() => undefined);
    return Boolean(value?.ready && value.readers.length > 0);
  };
  const closed = async (name, publisher) => {
    const both = await Promise.all([path(name), path(publisher)]).catch(() => undefined);
    if (!both) return false;
    const [value, source] = both;
    return !value.ready && value.readers.length === 0 && source.readers.length === 0;
  };
  const state = selector => browser.read(`document.querySelector(${JSON.stringify(selector)})?.dataset.playback`).catch(() => null);
  const grid = () => browser.read("location.hash = '#/'");
  const seconds = value => (value / 1000).toFixed(2) + 's';
  const go = async route => {
    await browser.navigate(route);
    await until(() => browser.read('!!document.querySelector("main")').catch(() => false), 'trang camera mở');
  };
  async function beginPlayback(id, mode) {
    await go('#/manage');
    await until(() => browser.read("Boolean(document.querySelector('.camera-table'))").catch(() => false), 'danh sách camera');
    await browser.read(observe);
    await browser.read(`window.RTCPeerConnection = ${mode === 'hls' ? 'undefined' : 'window.MeasuredPeer'};
      window.playbackStart = performance.now();
      location.hash = '#/cameras/${id}'; true`);
  }
  const firstFrame = async () => Number(await browser.read(
    "Number(document.querySelector('video').dataset.firstFrame) - window.playbackStart"));
  async function requireGrid() {
    let playback;
    await until(async () => (playback = await browser.moving(1000)).total === 10, '10 ô luồng nhẹ đang phát', 120000);
    return playback;
  }
  try {
    if (!await test('E0 Seed và phát 10 camera', async () => {
      docker('exec', '-T', 'backend', 'npm', 'run', 'seed');
      const cameras = await api('/cameras', { role: 'operator' });
      camera = cameras.find(item => item.name === 'Camera giả 1');
      readerCamera = cameras.find(item => item.name === 'Camera giả 2');
      assert(camera && readerCamera && cameras.length === 10);
      browser = await startBrowser(base, until, measureLoad ? '#/' : '#/manage', measureLoad ? 'viewer' : 'operator');
      if (!measureLoad) return '10 camera seed · trình duyệt đã mở';
      const playback = await requireGrid();
      return `10/10 đang phát · ${playback.webrtc} WebRTC · ${10 - playback.webrtc} HLS`;
    })) return;

    if (measureLoad) await test('E1 Passthrough và tải MediaMTX trong 5 phút', async () => {
      for (const service of ['mediamtx', 'backend']) {
        assert(!/\bffmpeg(?:\.exe)?\b/i.test(docker('top', service)), 'Có tiến trình FFmpeg trong ' + service);
      }
      const probe = name => {
        const result = JSON.parse(docker('exec', '-T', 'fixture-publish', 'ffprobe', '-v', 'error', '-rtsp_transport', 'tcp',
          '-read_intervals', '%+5', '-select_streams', 'v:0', '-show_streams', '-show_packets',
          '-show_entries', 'stream=codec_name,width,height:packet=size,pts_time', '-of', 'json', 'rtsp://mediamtx:8554/' + name));
        const rate = Math.round(result.packets.reduce((bytes, packet) => bytes + Number(packet.size), 0) * 8 / 5000);
        assert(rate > 0);
        return { format: result.streams[0], rate };
      };
      const original = probe('cam1_main');
      const managed = probe(camera.stream_path + '_main');
      assert.deepEqual(managed.format, original.format);
      const difference = Math.abs(managed.rate / original.rate - 1);
      assert(difference <= 0.25, `Chênh bitrate ${(difference * 100).toFixed(1)}% vượt 25%`);
      const media = docker('ps', '-q', 'mediamtx');
      const samples = [];
      const artifact = await mkdtemp(join(tmpdir(), 'camera-t87-stats-'));
      const csv = join(artifact, 'mediamtx.csv');
      const start = performance.now();
      for (let interval = 0; interval <= 10; interval++) {
        await sleep(Math.max(0, start + interval * 30000 - performance.now()));
        let stats;
        await until(() => {
          try {
            stats = JSON.parse(engine('stats', '--no-stream', '--format', '{{json .}}', media));
            return true;
          } catch {
            return false;
          }
        }, 'Docker trả mẫu MediaMTX', 50000);
        const [, number, unit] = /^([\d.]+)\s*([a-z]+)$/i.exec(stats.MemUsage.split('/')[0].trim()) ?? [];
        const mb = Number(number) * ({ B: 1, KiB: 1024, MiB: 1048576, GiB: 1073741824 }[unit] ?? NaN) / 1e6;
        const cpu = Number.parseFloat(stats.CPUPerc);
        assert(Number.isFinite(mb) && Number.isFinite(cpu));
        let playback;
        await until(async () => (playback = await browser.moving(1000)).total === 10, '10 ô đang phát khi lấy mẫu', 25000);
        const point = { seconds: Math.round((performance.now() - start) / 1000), cpu, mb, webrtc: playback.webrtc };
        samples.push(point);
        await writeFile(csv, 'seconds,cpu_percent,memory_mb,webrtc,hls\n'
          + samples.map(sample => [sample.seconds, sample.cpu, sample.mb.toFixed(2), sample.webrtc, 10 - sample.webrtc].join(',')).join('\n') + '\n');
        console.log(`E1 mẫu ${interval + 1}/11 · ${point.seconds}s · MediaMTX CPU ${cpu}% · RAM ${mb.toFixed(1)} MB · ${point.webrtc}/10 WebRTC`);
      }
      const avg = key => samples.reduce((sum, item) => sum + item[key], 0) / samples.length;
      const peak = key => Math.max(...samples.map(item => item[key]));
      const target = peak('cpu') < 30 && peak('mb') < 200 ? 'trong mục tiêu' : 'vượt mục tiêu ở ít nhất một mẫu';
      return `${original.format.codec_name} ${original.format.width}×${original.format.height} · ${original.rate}/${managed.rate} kbps · CPU TB/đỉnh ${avg('cpu').toFixed(1)}/${peak('cpu').toFixed(1)}% · RAM TB/đỉnh ${avg('mb').toFixed(1)}/${peak('mb').toFixed(1)} MB · ${target} · ${artifact}`;
    });
    if (loadOnly) return;

    const detailSelector = '.detail-frame [data-playback]';
    let clock;
    if (!readersOnly) await test('E2 Khung hình đầu, WebRTC getStats và đồng hồ', async () => {
      const filter = "drawtext=text='%{localtime}':fontcolor=white:fontsize=24:box=1:boxcolor=black:x=20:y=20,"
        + "drawtext=text='0 1 2 3 4 5 6 7 8 9':fontcolor=white:fontsize=24:box=1:boxcolor=black:x=20:y=58";
      docker('exec', '-d', 'fixture-publish', 'ffmpeg', '-nostdin', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i',
        'color=c=navy:s=640x360:r=20', '-vf', filter, '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast',
        '-tune', 'zerolatency', '-g', '20', '-f', 'tee', '-map', '0:v',
        '[f=rtsp:rtsp_transport=tcp]rtsp://mediamtx:8554/cam11_main|[f=rtsp:rtsp_transport=tcp]rtsp://mediamtx:8554/cam11_sub');
      await until(async () => (await path('cam11_main')).ready && (await path('cam11_sub')).ready, 'publisher đồng hồ', 12000);
      clock = await api('/cameras', { method: 'POST', expected: 201, body: {
        name: 'test-e-clock', brand: 'fake', rtsp_main_url: 'rtsp://mediamtx:8554/cam11_main',
        rtsp_sub_url: 'rtsp://mediamtx:8554/cam11_sub',
      } });
      const artifacts = await mkdtemp(join(tmpdir(), 'camera-t87-clock-'));
      const measurements = {};
      for (const mode of ['webrtc', 'hls']) {
        await beginPlayback(clock.id, mode);
        await until(async () => await state(detailSelector) === mode && await firstFrame() > 0, `đồng hồ phát ${mode}`, 25000);
        const frame = await firstFrame();
        assert(frame > 0);
        await browser.read(`(() => {
          const overlay = document.createElement('div');
          overlay.style = 'position:fixed;top:8px;right:8px;background:#fff;color:#111;padding:10px;z-index:9999;font:24px monospace';
          document.body.append(overlay);
          const update = () => { overlay.textContent = 'System UTC ' + new Date().toISOString(); };
          update(); setInterval(update, 25);
        })()`);
        await writeFile(join(artifacts, mode + '.png'), await browser.screenshot());
        measurements[mode] = { firstFrameMs: Math.round(frame) };
        const visual = await browser.read(readClock).catch(() => null);
        if (visual) Object.assign(measurements[mode], { visual });
        if (mode === 'webrtc') {
          let stats;
          await until(async () => {
            stats = await browser.read(`(async () => {
            const reports = [...(await peers.at(-1).getStats()).values()];
            const inbound = reports.find(x => x.type === 'inbound-rtp' && x.kind === 'video');
            const transport = reports.find(x => x.type === 'transport' && x.selectedCandidatePairId);
            const pair = reports.find(x => x.id === transport?.selectedCandidatePairId);
            return { jitterBufferMs: 1000 * inbound?.jitterBufferDelay / inbound?.jitterBufferEmittedCount,
              rttMs: pair?.currentRoundTripTime * 1000 };
            })()`).catch(() => null);
            return stats && Number.isFinite(stats.jitterBufferMs) && Number.isFinite(stats.rttMs);
          }, 'getStats có jitterBuffer và RTT', 7000);
          Object.assign(measurements.webrtc, stats);
        }
      }
      await writeFile(join(artifacts, 'metrics.json'), JSON.stringify(measurements, null, 2));
      const visual = mode => {
        const value = measurements[mode].visual;
        return value ? `${value.minMs}–${value.maxMs}ms` : 'chưa đo tự động';
      };
      return `TTFF WebRTC ${measurements.webrtc.firstFrameMs}ms · HLS ${measurements.hls.firstFrameMs}ms · độ trễ hình WebRTC ${visual('webrtc')}, HLS ${visual('hls')} · jitterBuffer ${measurements.webrtc.jitterBufferMs.toFixed(1)}ms · RTT ${measurements.webrtc.rttMs.toFixed(1)}ms · ảnh ${artifacts}`;
    });

    if (clock) await api('/cameras/' + clock.id, { method: 'DELETE', expected: 204 });

    if (!readersOnly) await test('E3 Ép lỗi WebRTC và thử kết nối lại', async () => {
      await beginPlayback(camera.id, 'hls');
      await until(async () => await state(detailSelector) === 'hls' && await firstFrame() > 0, 'HLS có hình', 25000);
      const elapsed = await firstFrame();
      assert(elapsed > 0);
      assert(await browser.read("document.querySelector('.detail-frame').textContent.includes('Trễ khoảng 3–10 giây')"));
      const hlsTime = () => browser.read("document.querySelector('.detail-frame video').currentTime");
      const before = await hlsTime();
      await sleep(6500);
      assert.equal(await state(detailSelector), 'hls');
      assert(await hlsTime() > before, 'HLS phải tiếp tục phát khi WebRTC chưa khả dụng');
      await browser.read(`window.handoffInterrupted = false;
        window.handoffWatch = setInterval(() => {
          const surface = document.querySelector('.detail-frame .video-surface');
          const active = [...surface.querySelectorAll('video')].findLast(video => getComputedStyle(video).opacity !== '0');
          if (!['hls', 'webrtc'].includes(surface.dataset.playback) || !active.videoWidth || active.readyState < 2) {
            window.handoffInterrupted = true;
          }
        }, 50); true`);
      const restoredAt = performance.now();
      await browser.read('window.RTCPeerConnection = window.MeasuredPeer; true');
      await until(async () => await state(detailSelector) === 'webrtc', 'tự chuyển về WebRTC', 25000);
      const recovered = performance.now() - restoredAt;
      assert(await browser.read('clearInterval(window.handoffWatch); !window.handoffInterrupted'), 'Hình bị gián đoạn trong lúc chuyển');
      assert(await browser.read("!document.querySelector('.detail-frame .delay-label')"));
      await browser.read("Object.defineProperty(document,'hidden',{ configurable:true, value:true }); document.dispatchEvent(new Event('visibilitychange')); true");
      await until(async () => await state(detailSelector) === 'paused', 'tạm dừng khi ẩn tab');
      const start = performance.now();
      await browser.read("delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); true");
      let retried;
      await until(async () => ['webrtc', 'hls'].includes(retried = await state(detailSelector)), 'có hình khi kích hoạt lại', 25000);
      return `HLS có hình sau ${seconds(elapsed)} · tự về WebRTC sau ${seconds(recovered)}, không hụt hình ở mẫu 50 ms · kích hoạt lại ${retried} ${seconds(performance.now() - start)}`;
    });

    await test('E4 Dọn luồng nét và luồng nhẹ qua 10 vòng', async () => {
      // Keep the forced HLS session in E3 off the camera used for reader cleanup.
      const main = readerCamera.stream_path + '_main';
      const sub = readerCamera.stream_path + '_sub';
      const mainPublisher = 'cam2_main';
      const subPublisher = 'cam2_sub';
      await browser.close();
      browser = await startBrowser(base, until, '#/manage', 'operator');
      await until(() => closed(sub, subPublisher), 'luồng nhẹ đã đóng trước khi đo', 30000);
      await go('#/');
      await until(() => live(sub), 'luồng nhẹ đã mở');
      const times = [];
      const closeStart = performance.now();
      await browser.read("Object.defineProperty(document,'hidden',{ configurable:true, value:true }); document.dispatchEvent(new Event('visibilitychange')); true");
      await until(() => closed(sub, subPublisher), 'nguồn nhẹ ngắt khi ẩn tab mô phỏng', 10000);
      const hidden = performance.now() - closeStart;
      assert(hidden <= 10000);
      await browser.read("delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); true");
      const lightTimes = [];
      for (let cycle = 1; cycle <= 10; cycle++) {
        await until(() => live(sub), 'luồng nhẹ có reader');
        let start = performance.now();
        await browser.read(`location.hash = '#/cameras/${readerCamera.id}'`);
        await until(() => closed(sub, subPublisher), 'nguồn nhẹ ngắt khi rời lưới', 10000);
        const lightElapsed = performance.now() - start;
        assert(lightElapsed <= 10000);
        lightTimes.push(lightElapsed);
        await until(() => live(main), 'luồng nét có reader');
        if (cycle === 1) {
          assert(await browser.read(`(() => {
            const button = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Toàn màn hình');
            if (!button) return false; button.click(); return true;
          })()`));
          await until(() => browser.read("Boolean(document.fullscreenElement || document.querySelector('.detail-frame.detail-expanded'))"), 'toàn màn hình');
          await until(() => live(main), 'luồng nét ready và có reader khi toàn màn hình');
        }
        start = performance.now();
        await grid();
        await until(() => closed(main, mainPublisher), 'nguồn nét và reader ngắt khi quay lại lưới', 10000);
        const elapsed = performance.now() - start;
        assert(elapsed <= 10000);
        times.push(elapsed);
      }
      return `10 vòng · nét ngắt tối đa ${seconds(Math.max(...times))} · nhẹ ngắt tối đa ${seconds(Math.max(...lightTimes))}, khi ẩn ${seconds(hidden)} · 0 reader nét còn lại`;
    });
  } finally {
    await browser?.close();
  }
}
