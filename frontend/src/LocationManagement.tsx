import { ChevronRight, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiRequestError, writeLocation, type Checkpoint, type Target } from './api';
import { Modal } from './CameraManagement';

type Editor = {
  kind: 'mục tiêu' | 'checkpoint';
  parent?: Target;
  entry?: Checkpoint;
  remove?: boolean;
};

export function LocationManagement({ targets, onChange, canDelete }: { targets: Target[]; onChange: () => void; canDelete: boolean }) {
  const [selectedId, setSelectedId] = useState('');
  const [editor, setEditor] = useState<Editor>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = selectedId ? targets.find(target => target.id === selectedId) : targets[0];

  function edit(next: Editor) {
    setEditor(next);
    setName(next.entry?.name ?? '');
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy || (editor.remove ? !canDelete : !name.trim())) return;
    const { parent, entry, remove, kind } = editor;
    const prefix = parent ? '/' + parent.id + '/checkpoints' : '';
    const path = prefix + (entry ? '/' + entry.id : '');
    setError('');
    setBusy(true);
    try {
      const result = await writeLocation(remove ? 'DELETE' : entry ? 'PATCH' : 'POST', path, remove ? undefined : name.trim());
      if (kind === 'mục tiêu' && result) setSelectedId(result.id);
      if (kind === 'mục tiêu' && remove && entry?.id === selected?.id) setSelectedId('');
      setEditor(undefined);
      onChange();
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : 'Không thể lưu thay đổi.');
    } finally {
      setBusy(false);
    }
  }

  function actions(kind: Editor['kind'], entry: Checkpoint, parent?: Target) {
    return <div className="row-actions">
      <button className="icon-action" title={`Sửa ${kind}`} aria-label={`Sửa ${kind} ${entry.name}`}
        onClick={() => edit({ kind, entry, parent })}><Pencil size={16} /></button>
      {canDelete && <button className="icon-action danger-icon" title={`Xóa ${kind}`} aria-label={`Xóa ${kind} ${entry.name}`}
        onClick={() => edit({ kind, entry, parent, remove: true })}><Trash2 size={16} /></button>}
    </div>;
  }

  return <>
    <div className="page-heading">
      <h1>Mục tiêu và checkpoint</h1>
      <button className="control action-primary" onClick={() => edit({ kind: 'mục tiêu' })}><Plus size={17} /> Thêm mục tiêu</button>
    </div>
    <div className="location-layout">
      <section className="table-surface location-panel" aria-labelledby="targets-heading">
        <div className="location-panel-heading"><h2 id="targets-heading">Mục tiêu</h2></div>
        <ul className="location-list">
          {targets.map(target => <li key={target.id} data-selected={target.id === selected?.id}>
            <button className="location-select" aria-pressed={target.id === selected?.id} onClick={() => setSelectedId(target.id)}>
              <MapPin size={17} aria-hidden="true" />
              <span><strong>{target.name}</strong><small>{target.checkpoints.length} checkpoint · {target.cameraCount} camera</small></span>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
            {actions('mục tiêu', target)}
          </li>)}
        </ul>
        {!targets.length && <p className="location-empty">Chưa có mục tiêu.</p>}
      </section>
      <section className="table-surface location-panel" aria-labelledby="checkpoints-heading">
        <div className="location-panel-heading">
          <div><h2 id="checkpoints-heading">Checkpoint</h2>{selected && <p>{selected.name}</p>}</div>
          {selected && <button className="control" onClick={() => edit({ kind: 'checkpoint', parent: selected })}><Plus size={17} /> Thêm checkpoint</button>}
        </div>
        <ul className="location-list">
          {selected?.checkpoints.map(checkpoint => <li key={checkpoint.id}>
            <div className="location-label"><strong>{checkpoint.name}</strong><small>{checkpoint.cameraCount} camera</small></div>
            {actions('checkpoint', checkpoint, selected)}
          </li>)}
        </ul>
        {!selected ? <p className="location-empty">{targets.length ? 'Chọn mục tiêu để xem checkpoint.' : 'Thêm mục tiêu để tạo checkpoint.'}</p>
          : !selected.checkpoints.length && <p className="location-empty">Mục tiêu này chưa có checkpoint.</p>}
      </section>
    </div>
    {editor && (!editor.remove || canDelete) && <Modal title={`${editor.remove ? 'Xóa' : editor.entry ? 'Sửa' : 'Thêm'} ${editor.kind}`}
      busy={busy} onClose={() => setEditor(undefined)}>
      <form onSubmit={event => void submit(event)}>
        {editor.remove ? (
          <p className="delete-description">Xóa <strong>{editor.entry?.name}</strong>?</p>
        ) : (
          <div className="form-fields stream-fields">
            <label>{`Tên ${editor.kind}`}<input autoFocus required maxLength={120} value={name} disabled={busy}
              onChange={event => setName(event.target.value)} /></label>
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="control" type="button" disabled={busy} onClick={() => setEditor(undefined)}>Hủy</button>
          <button className={`control ${editor.remove ? 'danger-button' : 'action-primary'}`} disabled={busy || (!editor.remove && !name.trim())}>
            {editor.remove ? 'Xác nhận xóa' : 'Lưu'}
          </button>
        </div>
      </form>
    </Modal>}
  </>;
}
