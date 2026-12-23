import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useAuth } from './AuthProvider';
import { ChangePasswordForm } from './AuthForms';
import { roles } from './auth-helpers';
import { ApiRequestError } from './api';
import { Modal } from './CameraManagement';

export function UserMenu() {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector('button')?.focus();
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(''), 6500);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  function close(focus = true) {
    setOpen(false);
    if (focus) trigger.current?.focus();
  }
  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll('button') ?? []);
    const active = items.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (active + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[index]?.focus();
  }
  async function logout() {
    close();
    try { await auth.logout(); }
    catch (error) { setFeedback(error instanceof ApiRequestError ? error.message : 'Không thể đăng xuất. Vui lòng thử lại.'); }
  }
  const user = auth.user;
  if (!user) return null;
  const name = user.display_name || user.username;
  function closeDialog() {
    setDialog(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  return <div ref={wrapper} className="auth-account">
    <button ref={trigger} className="control" data-testid="auth-user-menu" type="button" aria-label={name + ' · ' + roles[user.role]}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}
      onClick={() => setOpen(value => !value)}>
      <span aria-hidden="true" className="auth-avatar">{Array.from(name)[0]?.toLocaleUpperCase('vi')}</span>
      <span className="auth-account-label">{name}<small>{roles[user.role]}</small></span>
    </button>
    {open && <div ref={menu} id={menuId} className="auth-menu" role="menu" onKeyDown={keys}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== trigger.current) close(false); }}>
      <button className="control" type="button" tabIndex={-1} role="menuitem" data-testid="auth-change-password"
        onClick={() => { close(false); setDialog(true); }}>Đổi mật khẩu</button>
      <button className="control" type="button" tabIndex={-1} role="menuitem" data-testid="auth-logout"
        onClick={() => void logout()}>Đăng xuất</button>
    </div>}
    {dialog && <Modal title="Đổi mật khẩu" busy={busy} onClose={closeDialog}>
      <div className="auth-dialog"><ChangePasswordForm onCancel={closeDialog} setModalBusy={setBusy}
        onDone={() => { closeDialog(); setFeedback('Đã đổi mật khẩu.'); }} /></div>
    </Modal>}
    {feedback && <div className="toast-stack" role="status"><p>{feedback}</p></div>}
  </div>;
}
