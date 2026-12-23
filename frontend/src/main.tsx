import {
  ArrowDownToLine, ArrowLeft, ChevronLeft, ChevronRight, Expand, Grid2X2,
  List, MapPin, Maximize, Minimize, Search, Video, VideoOff, History,
} from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import type { Camera } from './api';
import { CameraManagement } from './CameraManagement';
import { CameraLocationFilters } from './CameraLocationFilters';
import { LocationManagement } from './LocationManagement';
import { EventLog } from './EventLog';
import { lastSeenLabel, StatusLabel } from './CameraStatus';
import { useCameras } from './useCameras';
import { VideoPlayer } from './VideoPlayer';
import { AuthProvider, useAuth } from './AuthProvider';
import { AuthShell, ChangePasswordForm, LoginPage } from './AuthForms';
import { UserMenu } from './UserMenu';
import './style.css';

type Columns = 1 | 2 | 3 | 4;
const columnOptions = [1, 2, 3, 4] as const;

function savedColumns(): Columns {
  try {
    const saved = Number(localStorage.getItem('camera-grid-columns'));
    return columnOptions.find(value => value === saved) ?? 3;
  } catch {
    return 3;
  }
}

function cameraRoute(hash: string) {
  return /^#\/cameras\/([a-f\d-]+)$/i.exec(hash)?.[1];
}

function cameraLink(camera: Camera) {
  return '#/cameras/' + camera.id;
}

function locationLabel(camera: Camera) {
  return [camera.location_group, camera.checkpoint].filter(Boolean).join(' · ') || 'Chưa gắn vị trí';
}

function useVisibleDocument() {
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

function CameraUnavailable({ camera, now }: { camera: Camera; now: number }) {
  return <div className="camera-unavailable">
    <VideoOff size={24} aria-hidden="true" />
    <strong>{camera.enabled ? 'Mất kết nối' : 'Camera đã tắt'}</strong>
    {camera.enabled && <span>Lần cuối thấy: {lastSeenLabel(camera.last_seen_at, now)}</span>}
  </div>;
}

function CameraCard({ camera, visible, now }: { camera: Camera; visible: boolean; now: number }) {
  const [playing, setPlaying] = useState(false);
  const element = useRef<HTMLElement>(null);
  const [inViewport, setInViewport] = useState(false);
  useEffect(() => {
    if (!element.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      setInViewport(entry.isIntersecting && entry.intersectionRatio >= 0.15);
    }, { threshold: 0.15 });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);

  return (
    <article className="camera-card" ref={element} onDoubleClick={() => { if (camera.enabled) location.hash = cameraLink(camera); }}>
      {!camera.enabled ? <CameraUnavailable camera={camera} now={now} />
        : <VideoPlayer cameraId={camera.id} quality="sub" active={visible && inViewport} onPlaying={setPlaying} />}
      <div className="camera-caption">
        <div className="camera-caption-text">
          <h2>{camera.name}</h2>
          <StatusLabel camera={camera.enabled && playing ? { ...camera, status: 'online' } : camera} />
          <span><MapPin size={13} />{locationLabel(camera)}</span>
        </div>
        <span className={'quality-chip' + (!camera.has_sub_stream ? ' quality-main' : '')}>
          {camera.has_sub_stream ? 'Luồng nhẹ' : 'Luồng nét'}
        </span>
        {camera.enabled && <a className="icon-action" href={cameraLink(camera)} aria-label={`Mở ${camera.name}`} title="Xem camera">
          <Expand size={17} />
        </a>}
      </div>
    </article>
  );
}

function CameraDetail({ camera, cameras, visible, now }: { camera: Camera; cameras: Camera[]; visible: boolean; now: number }) {
  const [playing, setPlaying] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [fullscreenActive, setFullscreenActive] = useState(false);
  const index = cameras.indexOf(camera);
  const previous = cameras[index - 1];
  const next = cameras[index + 1];

  useEffect(() => {
    const updateFullscreen = () => setFullscreenActive(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    document.body.classList.add('overflow-hidden');
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.classList.remove('overflow-hidden');
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [expanded]);

  function snapshot() {
    const source = video.current;
    if (!source?.videoWidth || source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setMessage('Đợi camera có hình rồi chụp lại.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) return;
    try {
      context.drawImage(source, 0, 0);
      canvas.toBlob(blob => {
        if (!blob) {
          setMessage('Không thể lưu ảnh PNG.');
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `camera-${camera.id}-${Date.now()}.png`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMessage('Đã tạo ảnh PNG.');
      }, 'image/png');
    } catch {
      setMessage('Không thể chụp ảnh từ luồng này.');
    }
  }

  async function fullscreen() {
    if (!frame.current) return;
    if (expanded) {
      setExpanded(false);
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await frame.current.requestFullscreen();
    } catch {
      setExpanded(true);
    }
  }

  return (
    <>
      <a className="back-link" href="#/"><ArrowLeft size={17} /> Quay lại lưới</a>
      <div className="page-heading detail-heading">
        <div><h1>{camera.name}</h1><p><MapPin size={16} /> {locationLabel(camera)}</p><StatusLabel camera={playing ? { ...camera, status: 'online' } : camera} /></div>
        <div className="detail-actions">
          <button className="control" onClick={snapshot}><ArrowDownToLine size={17} /> Chụp ảnh</button>
          <button className="control action-primary" onClick={() => void fullscreen()}><Maximize size={17} /> Toàn màn hình</button>
        </div>
      </div>
      <div className={'detail-frame' + (expanded ? ' detail-expanded' : '')} ref={frame}>
        <VideoPlayer cameraId={camera.id} quality="main" active={visible} videoRef={video} onPlaying={setPlaying} />
        {(expanded || fullscreenActive) && <button className="control exit-fullscreen" onClick={() => void fullscreen()}>
          <Minimize size={16} /> Thoát toàn màn hình
        </button>}
      </div>
      <div className="detail-footer">
        <span className="quality-chip">Luồng nét</span>
        <p role="status">{message}</p>
        <nav aria-label="Chuyển camera" className="detail-actions">
          {previous ? <a className="control" href={cameraLink(previous)}><ChevronLeft size={17} /> Camera trước</a>
            : <button className="control" disabled><ChevronLeft size={17} /> Camera trước</button>}
          {next ? <a className="control" href={cameraLink(next)}>Camera sau <ChevronRight size={17} /></a>
            : <button className="control" disabled>Camera sau <ChevronRight size={17} /></button>}
        </nav>
      </div>
    </>
  );
}

function App() {
  const { user } = useAuth();
  const readOnly = user?.role === 'viewer';
  const canDelete = user?.role === 'admin';
  const { snapshot, error, toasts, reload } = useCameras();
  const cameras = snapshot?.cameras ?? [];
  const [now, setNow] = useState(Date.now);
  const [route, setRoute] = useState(() => location.hash);
  const [columns, setColumns] = useState(savedColumns);
  const [search, setSearch] = useState('');
  const [selectedTarget, setSelectedTarget] = useState('');
  const [selectedCheckpoint, setSelectedCheckpoint] = useState('');
  const visible = useVisibleDocument();
  useEffect(() => {
    const event = () => setRoute(location.hash);
    window.addEventListener('hashchange', event);
    return () => window.removeEventListener('hashchange', event);
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (readOnly && route === '#/targets') location.replace('#/');
  }, [readOnly, route]);

  function chooseColumns(value: Columns) {
    setColumns(value);
    try { localStorage.setItem('camera-grid-columns', String(value)); } catch { /* storage may be blocked */ }
  }

  const enabledCameras = cameras.filter(camera => camera.enabled);
  const management = route === '#/manage';
  const locations = !readOnly && route === '#/targets';
  const events = route === '#/events';
  const cameraId = cameraRoute(route);
  const targets = snapshot?.targets ?? [];
  const target = targets.find(item => item.id === selectedTarget);
  const targetCameras = target ? cameras.filter(camera => camera.location_group === target.name) : cameras;
  const checkpoints = target?.checkpoints ?? [];
  const checkpoint = checkpoints.find(item => item.id === selectedCheckpoint);
  const locatedCameras = checkpoint ? targetCameras.filter(camera => camera.checkpoint === checkpoint.name) : targetCameras;
  const locationFilters = <CameraLocationFilters targets={targets} checkpoints={checkpoints} target={target?.id ?? ''} checkpoint={checkpoint?.id ?? ''}
    onTarget={value => { setSelectedTarget(value); setSelectedCheckpoint(''); }} onCheckpoint={setSelectedCheckpoint} />;
  const query = search.trim().toLocaleLowerCase('vi');
  const filtered = locatedCameras.filter(camera => camera.name.toLocaleLowerCase('vi').includes(query));
  const selected = enabledCameras.find(camera => camera.id === cameraId);
  const visibleEnabled = filtered.filter(camera => camera.enabled);

  return (
    <>
      <header className="topbar">
        <div className="layout topbar-inner">
          <a className="brand" href="#/"><span><Video size={22} strokeWidth={2.25} /></span>Giám sát camera</a>
          <nav aria-label="Điều hướng chính" className="primary-nav">
            <a className="nav-link" href="#/" aria-current={!management && !events && !locations ? 'page' : undefined}><Grid2X2 size={16} /> Giám sát</a>
            <a className="nav-link" href="#/manage" aria-current={management ? 'page' : undefined}><List size={16} /> Danh sách</a>
            {!readOnly && <a className="nav-link" href="#/targets" aria-current={locations ? 'page' : undefined}><MapPin size={16} /> Mục tiêu</a>}
            <a className="nav-link" href="#/events" aria-current={events ? 'page' : undefined}><History size={16} /> Nhật ký sự kiện</a>
          </nav>
          <UserMenu />
        </div>
      </header>
      <main className="layout main">
        {error && <div className="sync-message" role="status">{error}
          <button className="control" onClick={reload}>Thử lại ngay</button></div>}
        {!snapshot ? <div className="empty-state" role="status">Đang tải camera…</div>
          : locations ? <LocationManagement targets={targets} onChange={reload} canDelete={canDelete} />
          : management ? <CameraManagement cameras={locatedCameras} catalog={targets}
            summary={snapshot.summary} onChange={reload} filters={locationFilters} readOnly={readOnly} canDelete={canDelete} />
          : events ? <EventLog cameras={cameras} revision={snapshot.revision} />
          : cameraId ? selected
            ? <CameraDetail key={selected.id} camera={selected}
              cameras={visibleEnabled.includes(selected) ? visibleEnabled : enabledCameras} visible={visible} now={now} />
            : <div className="empty-state"><p>Camera không có trong danh sách đang bật.</p><a className="control" href="#/">Quay lại lưới</a></div>
          : <>
            <div className="page-heading"><div>
              <h1>Giám sát trực tiếp</h1>
              <p>{visibleEnabled.length} camera đang bật <span aria-hidden="true">·</span> {target ? checkpoints.length + ' checkpoint' : targets.length + ' mục tiêu'}</p>
            </div></div>
            <div className="toolbar">
              <div className="filters">
                <label className="control search"><Search size={17} /><input type="search" aria-label="Tìm theo tên camera" placeholder="Tìm theo tên camera" value={search} onChange={event => setSearch(event.target.value)} /></label>
                {locationFilters}
              </div>
              <div className="column-control" role="group" aria-label="Số cột">
                <span><Grid2X2 size={16} /> Bố cục</span>
                <div className="segmented">{columnOptions.map(value => <button key={value} aria-label={`${value} cột`} aria-pressed={columns === value} onClick={() => chooseColumns(value)}>{value}</button>)}</div>
              </div>
            </div>
            {filtered.length > 0
              ? <section className="camera-grid" aria-label="Lưới camera" style={{ '--columns': columns } as CSSProperties}>
                {filtered.map(camera => <CameraCard key={camera.id} camera={camera} visible={visible} now={now} />)}
              </section>
              : <div className="empty-state">{cameras.length ? 'Không tìm thấy camera phù hợp.' : 'Chưa có camera.'}</div>}
          </>}
      </main>
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map(toast => <p key={toast.id}>{toast.message}</p>)}
      </div>
    </>
  );
}

function AuthenticatedApp() {
  const auth = useAuth();
  if (auth.phase === 'loading') return <main className="auth-page"><div className="auth-loading" role="status">
    {auth.unavailable ? <>Không kết nối được máy chủ. Vui lòng thử lại.
      <button className="auth-submit" onClick={auth.check}>Thử lại</button></> : 'Đang kiểm tra phiên đăng nhập…'}
  </div></main>;
  if (auth.phase === 'anonymous') return <LoginPage />;
  if (auth.user?.must_change_password) return <AuthShell title="Đổi mật khẩu" subtitle="Bạn cần đặt mật khẩu mới trước khi tiếp tục.">
    <ChangePasswordForm forced />
  </AuthShell>;
  return <App key={auth.user?.id} />;
}

createRoot(document.getElementById('root')!).render(<AuthProvider><AuthenticatedApp /></AuthProvider>);
