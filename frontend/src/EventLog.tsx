import { useEffect, useState } from 'react';
import { ApiRequestError, eventLabels, getEvents, type Camera } from './api';

export function EventLog({ cameras, revision }: { cameras: Camera[]; revision: number }) {
  const [camera, setCamera] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Awaited<ReturnType<typeof getEvents>>>();
  const [error, setError] = useState<string>();
  const names = new Map(cameras.map(camera => [camera.id, camera.name]));
  const removed = [...new Set(data?.items.map(event => event.camera_id).filter(id => !names.has(id)))];
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 50)));

  useEffect(() => {
    const controller = new AbortController();
    void getEvents(camera, type, page, AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]))
      .then(result => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
        if (page > lastPage) setPage(lastPage);
        setData(result);
        setError(undefined);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof ApiRequestError && reason.status === 403
          ? reason.message : 'Chưa tải được nhật ký. Đang tự thử lại…');
      });
    return () => controller.abort();
  }, [camera, type, page, revision]);

  function filter(setValue: (value: string) => void, value: string) {
    setValue(value);
    setPage(1);
    setData(undefined);
  }

  return <>
    <div className="page-heading"><h1>Nhật ký sự kiện</h1></div>
    <div className="toolbar">
      <div className="filters">
        <label className="control">Camera
          <select value={camera} onChange={event => filter(setCamera, event.target.value)}>
            <option value="">Tất cả camera</option>
            {cameras.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            {[...new Set([...removed, ...(camera && !names.has(camera) ? [camera] : [])])].map(id =>
              <option key={id} value={id}>Camera đã xóa ({id.slice(0, 8)})</option>)}
          </select>
        </label>
        <label className="control">Loại sự kiện
          <select value={type} onChange={event => filter(setType, event.target.value)}>
            <option value="">Tất cả loại</option>
            {Object.entries(eventLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
    </div>
    {error && <p className="sync-message" role="status">{error}</p>}
    <div className="table-surface">
      <table className="camera-table">
        <thead><tr><th scope="col">Thời gian</th><th scope="col">Camera</th><th scope="col">Loại</th><th scope="col">Nội dung</th></tr></thead>
        <tbody>
          {data?.items.map(event => <tr key={event.id}>
            <td><time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString('vi-VN')}</time></td>
            <td>{names.get(event.camera_id) ?? `Camera đã xóa (${event.camera_id.slice(0, 8)})`}</td>
            <td>{eventLabels[event.type]}</td><td>{event.message}</td>
          </tr>)}
          {!data?.items.length && <tr><td colSpan={4}>{data ? 'Không có sự kiện phù hợp.' : 'Đang tải nhật ký…'}</td></tr>}
        </tbody>
      </table>
    </div>
    <nav className="event-pagination" aria-label="Phân trang nhật ký">
      <button className="control" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trang trước</button>
      <span>Trang {page} / {pages} · {data?.total ?? 0} sự kiện</span>
      <button className="control" type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Trang sau</button>
    </nav>
  </>;
}
