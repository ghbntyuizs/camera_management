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
}

export function VideoPlayer({ cameraId, quality, active, videoRef }: Props) {
  const ownRef = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? ownRef;
  const [playback, setPlayback] = useState<Playback>('paused');

  useEffect(() => {
    const video = ref.current;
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

    function clearVideo() {
      video!.pause();
      video!.srcObject = null;
      video!.removeAttribute('src');
      video!.load();
    }

    function play() {
      void video!.play().catch(() => {});
    }

    function watch(mode: 'webrtc' | 'hls', fail: () => void) {
      let lastTime = 0;
      let lastProgress = performance.now();
      let started = false;
      const progress = () => {
        if (video!.currentTime === lastTime) return;
        lastTime = video!.currentTime;
        lastProgress = performance.now();
        if (!started) {
          started = true;
          retries = 0;
          setPlayback(mode);
        }
      };
      video!.addEventListener('timeupdate', progress);
      const watchdog = window.setInterval(() => {
        progress();
        const timeout = mode === 'hls' ? 16000 : started ? 9000 : 20000;
        if (performance.now() - lastProgress > timeout) fail();
      }, 500);
      return () => {
        window.clearInterval(watchdog);
        video!.removeEventListener('timeupdate', progress);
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
      try {
        const info = await getStreamInfo(cameraId, AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]));
        if (lifetime.signal.aborted) return;
        const stream = info[quality];

        async function fallback() {
          endAttempt();
          if (lifetime.signal.aborted) return;
          setPlayback('connecting');
          try {
            const { default: Hls } = await import('hls.js');
            if (lifetime.signal.aborted) return;
            const stopWatch = watch('hls', retry);
            let hls: InstanceType<typeof Hls> | undefined;
            stopAttempt = () => {
              stopWatch();
              video!.removeEventListener('error', retry);
              hls?.destroy();
              clearVideo();
            };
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
    };
  }, [active, cameraId, quality, ref]);

  const current = active ? playback : 'paused';
  const playing = current === 'webrtc' || current === 'hls';

  return (
    <div className="video-surface" data-playback={current}>
      <video ref={ref} autoPlay muted playsInline crossOrigin="anonymous" aria-label="Hình ảnh camera" />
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
