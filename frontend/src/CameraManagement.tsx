import { FlaskConical, Pencil, Plus, Trash2, Video, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiRequestError, checkCamera, deleteCamera, saveCamera, toggleCamera, type Brand, type Camera, type CameraSummary, type ConnectionResult, type Target } from './api';
import { StatusLabel } from './CameraStatus';
import { brandNames, buildRtspUrls, hasRtspTemplate, withoutCredentials } from './rtsp';

const missingSub = 'Lưới sẽ dùng luồng nét, tốn băng thông';

function errorMessage(error: unknown) {
  return error instanceof ApiRequestError ? error.message : 'Không thể hoàn tất thao tác.';
}

function connectionMessage(result: ConnectionResult) {
  const outcome = (item: ConnectionResult) => <>
    {item.code && <code>{item.code} · </code>}{item.reason}
    {item.direct_code && <> Kiểm tra trực tiếp: <code>{item.direct_code}</code>.</>}
  </>;
  if (result.main && result.sub) {
    return <>Luồng nét: {outcome(result.main)}<br />Luồng nhẹ: {outcome(result.sub)}</>;
  }
  return outcome(result);
}

export function Modal({ title, children, onClose, busy }: { title: string; children: ReactNode; onClose: () => void; busy: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="camera-dialog" aria-labelledby="dialog-title" onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <div className="dialog-header"><h2 id="dialog-title">{title}</h2>
      <button type="button" className="icon-action" aria-label="Đóng" disabled={busy} onClick={onClose}><X size={17} /></button>
    </div>
    {children}
  </dialog>;
}

function CameraForm({ camera, catalog, onClose, onSaved }: {
  camera?: Camera; catalog: Target[]; onClose: () => void; onSaved: (camera: Camera) => void;
}) {
  const originalMain = withoutCredentials(camera?.rtsp_main_url ?? null);
  const originalSub = withoutCredentials(camera?.rtsp_sub_url ?? null);
  const initialHost = originalMain ? new URL(originalMain).hostname : '';
  const initialTemplate = camera && buildRtspUrls(camera.brand, initialHost);
  const [name, setName] = useState(camera?.name ?? '');
  const [group, setGroup] = useState(camera?.location_group ?? '');
  const [checkpoint, setCheckpoint] = useState(camera?.checkpoint ?? '');
  const checkpoints = catalog.find(item => item.name === group)?.checkpoints ?? [];
  const [brand, setBrand] = useState<Brand>(camera?.brand ?? 'other');
  const [ip, setIp] = useState(initialHost);
  const [manual, setManual] = useState(!initialTemplate || initialTemplate.main !== originalMain
    || (Boolean(originalSub) && initialTemplate.sub !== originalSub));
  const [main, setMain] = useState(originalMain);
  const [sub, setSub] = useState(originalSub);
  const [hasSub, setHasSub] = useState(!camera || Boolean(originalSub));
  const [username, setUsername] = useState(camera?.username ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [result, setResult] = useState<ConnectionResult>();
  const template = buildRtspUrls(brand, ip);
  const suggested = hasRtspTemplate(brand) && !manual;
  const mainUrl = suggested ? template?.main ?? '' : main.trim();
  const subUrl = suggested ? (hasSub ? template?.sub ?? '' : '') : sub.trim();

  function changeBrand(value: Brand) {
    setBrand(value);
    setManual(!hasRtspTemplate(value));
    if (value === 'fake' && !main) {
      setMain('rtsp://mediamtx:8554/cam1_main');
      setSub('rtsp://mediamtx:8554/cam1_sub');
    }
  }

  function changeMode() {
    if (suggested) {
      setMain(mainUrl);
      setSub(subUrl);
    }
    setManual(value => !value);
  }

  async function submit(action: 'test' | 'save', event?: FormEvent<HTMLFormElement>, stream?: 'sub') {
    event?.preventDefault();
    if (busy) return;
    if (suggested && !template) {
      setResult({ success: false, reason: 'Nhập địa chỉ IPv4 hoặc IPv6 hợp lệ.' });
      return;
    }
    if (!mainUrl && stream !== 'sub') {
      setResult({ success: false, reason: 'Nhập URL RTSP của luồng nét.' });
      return;
    }
    const connection = { rtsp_main_url: mainUrl, rtsp_sub_url: subUrl || null,
      username: username.trim() || (mainUrl.includes('@') || subUrl.includes('@') ? undefined : null), password };
    setBusy(action);
    setResult(undefined);
    try {
      if (action === 'test') setResult(await checkCamera({ ...connection, brand, stream, camera_id: camera?.id }));
      else onSaved(await saveCamera({
        ...connection, name: name.trim(), location_group: group.trim() || null,
        checkpoint: group.trim() ? checkpoint.trim() || null : null, brand,
      }, camera?.id));
    } catch (error) {
      setResult({ success: false, reason: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  return <Modal title={camera ? 'Sửa camera' : 'Thêm camera'} onClose={onClose} busy={Boolean(busy)}>
    <form className="camera-form" onSubmit={event => void submit('save', event)} onChange={() => setResult(undefined)}>
      <fieldset disabled={Boolean(busy)}>
        <div className="form-fields">
          <label>Tên camera<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
          <label>Mục tiêu<select value={group} onChange={event => { setGroup(event.target.value); setCheckpoint(''); }}>
            <option value="">Chưa gắn mục tiêu</option>
            {catalog.map(item => <option key={item.id}>{item.name}</option>)}
          </select></label>
          <label>Checkpoint<select disabled={!group} value={checkpoint} onChange={event => setCheckpoint(event.target.value)}>
            <option value="">Chưa gắn checkpoint</option>
            {checkpoints.map(item => <option key={item.id}>{item.name}</option>)}
          </select></label>
          <label>Hãng<select value={brand} onChange={event => changeBrand(event.target.value as Brand)}>
            {Object.entries(brandNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {suggested && <label>Địa chỉ IP<input required placeholder="192.168.1.20" value={ip} onChange={event => setIp(event.target.value)} /></label>}
          <label>Tên đăng nhập RTSP<input autoComplete="off" maxLength={255} value={username} onChange={event => setUsername(event.target.value)} /></label>
          <label>Mật khẩu RTSP<input type="password" autoComplete="new-password" maxLength={1024}
            placeholder={camera ? 'Để trống để giữ mật khẩu cũ' : undefined} value={password} onChange={event => setPassword(event.target.value)} /></label>
        </div>
        {hasRtspTemplate(brand) && <button type="button" className="form-mode" onClick={changeMode}>
          {suggested ? 'Nhập URL thủ công' : 'Dùng mẫu theo hãng'}
        </button>}
        {suggested && <label className="sub-check">
          <input type="checkbox" checked={hasSub} onChange={event => setHasSub(event.target.checked)} /> Có luồng nhẹ
        </label>}
        <div className="form-fields stream-fields">
          <label>URL luồng nét<input readOnly={suggested} required={!suggested} value={mainUrl} onChange={event => setMain(event.target.value)} /></label>
          <label>URL luồng nhẹ<input readOnly={suggested} placeholder="Không bắt buộc" value={subUrl} onChange={event => setSub(event.target.value)} /></label>
        </div>
        {!(suggested ? hasSub : subUrl) && <p className="form-warning">{missingSub}</p>}
      </fieldset>
      {result && <p role="status" className={result.success ? 'form-success' : 'form-error'}>{connectionMessage(result)}</p>}
      <div className="dialog-actions">
        <button type="button" className="control" disabled={Boolean(busy)} onClick={() => void submit('test')}>
          <FlaskConical size={16} /> {busy === 'test' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}
        </button>
        {subUrl && <button type="button" className="control" disabled={Boolean(busy)}
          onClick={() => void submit('test', undefined, 'sub')}>Kiểm tra riêng luồng nhẹ</button>}
        <button type="submit" className="control action-primary" disabled={Boolean(busy)}>{busy === 'save' ? 'Đang lưu…' : 'Lưu camera'}</button>
      </div>
    </form>
  </Modal>;
}

export function CameraManagement({ cameras, catalog, summary, onChange, filters, readOnly = false, canDelete }: {
  cameras: Camera[]; catalog: Target[]; summary: CameraSummary; onChange: () => void; filters: ReactNode; readOnly?: boolean; canDelete: boolean;
}) {
  const [editor, setEditor] = useState<{ camera?: Camera }>();
  const [pendingDelete, setPendingDelete] = useState<Camera>();
  const [busyId, setBusyId] = useState<string>();
  const [feedback, setFeedback] = useState<ConnectionResult>();

  async function action(camera: Camera, kind: 'toggle' | 'delete' | 'test') {
    if (busyId || (kind === 'delete' && !canDelete)) return;
    setBusyId(camera.id);
    setFeedback(undefined);
    try {
      if (kind === 'toggle') {
        await toggleCamera(camera.id, !camera.enabled);
        onChange();
      }
      if (kind === 'test') {
        const result = await checkCamera({ camera_id: camera.id });
        setFeedback({ ...result, reason: camera.name + ' · ' + result.reason });
      }
      if (kind === 'delete') {
        await deleteCamera(camera.id);
        onChange();
        setPendingDelete(undefined);
        setFeedback({ success: true, reason: 'Đã xóa ' + camera.name + '.' });
      }
    } catch (error) {
      setFeedback({ success: false, reason: errorMessage(error) });
    } finally {
      setBusyId(undefined);
    }
  }

  return <>
    <div className="page-heading">
      <div><h1>{readOnly ? 'Danh sách camera' : 'Quản lý camera'}</h1></div>
      {!readOnly && <button className="control action-primary" disabled={Boolean(busyId)} onClick={() => { setFeedback(undefined); setEditor({}); }}><Plus size={18} /> Thêm camera</button>}
    </div>
    <dl className="camera-summary">
      <div><dt>Tổng số camera</dt><dd>{summary.total}</dd></div>
      <div><dt>Đang trực tuyến</dt><dd className="enabled-count">{summary.online}</dd></div>
      <div><dt>Mất kết nối</dt><dd>{summary.offline}</dd></div>
      <div><dt>Đang kết nối</dt><dd>{summary.connecting}</dd></div>
      {summary.unknown > 0 && <div><dt>Chưa xác định</dt><dd>{summary.unknown}</dd></div>}
      <div><dt>Đã tắt</dt><dd>{summary.disabled}</dd></div>
    </dl>
    {feedback && !pendingDelete && <p role="status" className={feedback.success ? 'form-success management-feedback' : 'form-error management-feedback'}>{connectionMessage(feedback)}</p>}
    <div className="toolbar"><div className="filters">{filters}</div></div>
    <div className="table-surface">
      <table className="camera-table">
        <thead><tr><th scope="col">Tên camera</th><th scope="col">Mục tiêu</th><th scope="col">Checkpoint</th><th scope="col">Hãng</th><th scope="col">Trạng thái</th>{!readOnly && <th scope="col">Bật / tắt</th>}<th scope="col">{readOnly ? 'Xem' : 'Thao tác'}</th></tr></thead>
        <tbody>
          {cameras.map(camera => <tr key={camera.id}>
            <th scope="row">{camera.name}{!readOnly && !camera.has_sub_stream && <small>{missingSub}</small>}</th>
            <td>{camera.location_group || '—'}</td><td>{camera.checkpoint || '—'}</td><td>{brandNames[camera.brand]}</td>
            <td><StatusLabel camera={camera} /></td>
            {!readOnly && <td><button className="camera-toggle" role="switch" aria-checked={camera.enabled} aria-label={`Bật hoặc tắt ${camera.name}`}
              disabled={Boolean(busyId)} onClick={() => void action(camera, 'toggle')}><i aria-hidden="true" />{camera.enabled ? 'Đang bật' : 'Đã tắt'}</button></td>}
            <td><div className="row-actions">
              {camera.enabled
                ? <a className="icon-action" title="Xem camera" aria-label={`Xem ${camera.name}`} href={'#/cameras/' + camera.id}><Video size={16} /></a>
                : <button className="icon-action" title="Bật camera để xem" aria-label={`Xem ${camera.name}`} disabled><Video size={16} /></button>}
              {!readOnly && <><button className="icon-action" title="Sửa camera" aria-label={`Sửa ${camera.name}`} disabled={Boolean(busyId)} onClick={() => setEditor({ camera })}><Pencil size={15} /></button>
              <button className="icon-action" title="Kiểm tra kết nối" aria-label={`Kiểm tra kết nối ${camera.name}`} disabled={Boolean(busyId)} onClick={() => void action(camera, 'test')}><FlaskConical size={16} /></button>
              {canDelete && <button className="icon-action danger-icon" title="Xóa camera" aria-label={`Xóa ${camera.name}`} disabled={Boolean(busyId)} onClick={() => { setFeedback(undefined); setPendingDelete(camera); }}><Trash2 size={16} /></button>}</>}
            </div></td>
          </tr>)}
          {!cameras.length && <tr><td colSpan={readOnly ? 6 : 7}>Không có camera phù hợp.</td></tr>}
        </tbody>
      </table>
    </div>
    {!readOnly && editor && <CameraForm camera={editor.camera} catalog={catalog} onClose={() => setEditor(undefined)} onSaved={camera => {
      onChange();
      setEditor(undefined);
      setFeedback({ success: true, reason: 'Đã lưu ' + camera.name + '.' });
    }} />}
    {canDelete && pendingDelete && <Modal title="Xóa camera" busy={Boolean(busyId)} onClose={() => setPendingDelete(undefined)}>
      <p className="delete-description">Xóa <strong>{pendingDelete.name}</strong> khỏi danh sách camera?</p>
      {feedback && <p role="alert" className="form-error">{feedback.reason}</p>}
      <div className="dialog-actions">
        <button className="control" disabled={Boolean(busyId)} onClick={() => setPendingDelete(undefined)}>Hủy</button>
        <button className="control danger-button" disabled={Boolean(busyId)} onClick={() => void action(pendingDelete, 'delete')}>
          {busyId ? 'Đang xóa…' : 'Xác nhận xóa'}
        </button>
      </div>
    </Modal>}
  </>;
}
