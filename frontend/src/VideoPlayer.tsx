import { LoaderCircle, VideoOff } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { getStreamInfo } from './api';
import { openWhep } from './whep';

type Playback = 'paused' | 'connecting' | 'webrtc' | 'hls' | 'retrying';
const labels: Record<Playback, string> = {
  paused: 'Tạm dừng',
  connecting: 'Đang kết nối',
  webrtc: 'Trực tiếp',
  hls: 'Trực tiếp',
  retrying: 'Đang kết nối lại',
};

const clockFormat = new Intl.DateTimeFormat('vi-VN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function VideoClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <time className="video-clock" dateTime={now.toISOString()} title="Giờ hệ thống của thiết bị đang xem">
    {clockFormat.format(now)}
  </time>;
}

interface Props {
  cameraId: string;
  quality: 'main' | 'sub';
  active: boolean;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onPlaying?: (playing: boolean) => void;
}

export function VideoPlayer({ cameraId, quality, active, videoRef, onPlaying }: Props) {
  const primaryRef = useRef<HTMLVideoElement>(null);
  const upgradeRef = useRef<HTMLVideoElement>(null);
  const [playback, setPlayback] = useState<Playback>('paused');

  useEffect(() => {
    const video = primaryRef.current;
    const upgradeVideo = upgradeRef.current;
    if (!active || !video) {
      setPlayback('paused');
      return;
    }
    const lifetime = new AbortController();
    let stopAttempt = () => {};
    let retryTimer: number | undefined;
    let retries = 0;

    function endAttempt() {
      const stop = stopAttempt;
      stopAttempt = () => {};
      stop();
    }

    function clearVideo(target = video!) {
      target.pause();
      target.srcObject = null;
      target.removeAttribute('src');
      target.load();
    }

    function play() {
      void video!.play().catch(() => {});
    }

    function watch(mode: 'webrtc' | 'hls', fail: () => void, target = video!, ready?: () => void) {
      let lastTime = 0;
      let lastProgress = performance.now();
      let started = false;
      const progress = () => {
        if (target.currentTime === lastTime || !target.videoWidth || target.readyState < 2) return;
        lastTime = target.currentTime;
        lastProgress = performance.now();
        if (!started) {
          started = true;
          retries = 0;
          setPlayback(mode);
          ready?.();
        }
      };
      target.addEventListener('timeupdate', progress);
      const watchdog = window.setInterval(() => {
        progress();
        const timeout = mode === 'hls' ? 16000 : started ? 9000 : 20000;
        if (performance.now() - lastProgress > timeout) fail();
      }, 500);
      return () => {
        window.clearInterval(watchdog);
        target.removeEventListener('timeupdate', progress);
      };
    }

    function retry() {
      if (lifetime.signal.aborted || retryTimer !== undefined) return;
      setPlayback('retrying');
      const delay = Math.min(1500 * 2 ** retries++, 12000);
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        void connect();
      }, delay);
      endAttempt();
    }

    async function connect() {
      if (lifetime.signal.aborted) return;
      setPlayback('connecting');
      if (videoRef) videoRef.current = video;
      try {
        const info = await getStreamInfo(cameraId, AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]));
        if (lifetime.signal.aborted) return;
        const stream = info[quality];

        async function fallback() {
          endAttempt();
          if (lifetime.signal.aborted) return;
          if (videoRef) videoRef.current = video;
          setPlayback('connecting');
          try {
            const { default: Hls } = await import('hls.js');
            if (lifetime.signal.aborted) return;
            let upgradeTimer: number | undefined;
            let cancelProbe = () => {};
            let probeFailures = 0;
            const scheduleUpgrade = () => {
              const delay = Math.min(5000 * 2 ** probeFailures, 30000) + Math.random() * 2000;
              upgradeTimer = window.setTimeout(probe, delay);
            };
            const stopWatch = watch('hls', retry, video!, scheduleUpgrade);
            let hls: InstanceType<typeof Hls> | undefined;
            const stopHls = () => {
              stopWatch();
              video!.removeEventListener('error', retry);
              hls?.destroy();
              clearVideo();
            };
            stopAttempt = () => {
              window.clearTimeout(upgradeTimer);
              cancelProbe();
              stopHls();
            };

            function probe() {
              if (lifetime.signal.aborted || !upgradeVideo) return;
              if (typeof window.RTCPeerConnection !== 'function') {
                scheduleUpgrade();
                return;
              }
              const candidate = upgradeVideo;
              let closeWhep: (() => void) | undefined;
              let stopWebRtcWatch = () => {};
              let promoted = false;
              let stopped = false;
              const timeout = window.setTimeout(failed, 12000);
              cancelProbe = () => {
                stopped = true;
                window.clearTimeout(timeout);
                window.clearInterval(frames);
                stopWebRtcWatch();
                candidate.removeEventListener('error', failed);
                closeWhep?.();
                candidate.style.opacity = '0';
                clearVideo(candidate);
              };
              function failed() {
                if (stopped) return;
                if (promoted) { void fallback(); return; }
                cancelProbe();
                probeFailures++;
                scheduleUpgrade();
              }
              const frames = window.setInterval(() => {
                if (candidate.readyState < 2 || !candidate.videoWidth || candidate.currentTime <= 0) return;
                promoted = true;
                window.clearTimeout(timeout);
                window.clearInterval(frames);
                candidate.style.opacity = '1';
                if (videoRef) videoRef.current = candidate;
                stopAttempt = cancelProbe;
                stopHls();
                setPlayback('webrtc');
                stopWebRtcWatch = watch('webrtc', failed, candidate);
              }, 100);
              candidate.addEventListener('error', failed);
              try {
                closeWhep = openWhep(stream.webrtc_url, remote => {
                  if (stopped) return;
                  if (candidate.srcObject !== remote) candidate.srcObject = remote;
                  void candidate.play().catch(() => {});
                }, failed);
              } catch {
                failed();
              }
            }
            video!.addEventListener('error', retry);
            if (Hls.isSupported()) {
              hls = new Hls({ lowLatencyMode: true, backBufferLength: 15 });
              hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) retry(); });
              hls.loadSource(stream.hls_url);
              hls.attachMedia(video!);
            } else if (video!.canPlayType('application/vnd.apple.mpegurl')) {
              video!.src = stream.hls_url;
            } else {
              retry();
              return;
            }
            play();
          } catch {
            retry();
          }
        }

        if (!window.RTCPeerConnection) {
          void fallback();
          return;
        }
        let switching = false;
        const switchToHls = () => {
          if (switching) return;
          switching = true;
          void fallback();
        };
        const stopWatch = watch('webrtc', switchToHls);
        let closeWhep: (() => void) | undefined;
        stopAttempt = () => {
          stopWatch();
          video!.removeEventListener('error', switchToHls);
          closeWhep?.();
          clearVideo();
        };
        video!.addEventListener('error', switchToHls);
        try {
          closeWhep = openWhep(stream.webrtc_url, remote => {
            if (video!.srcObject !== remote) video!.srcObject = remote;
            play();
          }, switchToHls);
        } catch {
          switchToHls();
        }
      } catch {
        if (!lifetime.signal.aborted) retry();
      }
    }

    void connect();
    return () => {
      lifetime.abort();
      window.clearTimeout(retryTimer);
      endAttempt();
      if (videoRef) videoRef.current = null;
    };
  }, [active, cameraId, quality, videoRef]);

  const current = active ? playback : 'paused';
  const playing = current === 'webrtc' || current === 'hls';
  useEffect(() => { onPlaying?.(playing); }, [onPlaying, playing]);

  return (
    <div className="video-surface" data-playback={current}>
      <video ref={primaryRef} autoPlay muted playsInline crossOrigin="anonymous" aria-label="Hình ảnh camera" />
      <video ref={upgradeRef} autoPlay muted playsInline aria-hidden="true" style={{ opacity: 0 }} />
      <div className="video-tags">
        <span className="stream-status"><i className={playing ? 'live-dot' : ''} />{labels[current]}</span>
        {current === 'hls' && <span className="delay-label">Trễ khoảng 3–10 giây</span>}
      </div>
      {playing && <VideoClock />}
      {!playing && <div className="video-placeholder" aria-hidden="true">
        {current === 'paused' ? <VideoOff size={24} /> : <LoaderCircle size={22} className="animate-spin" />}
      </div>}
    </div>
  );
}
