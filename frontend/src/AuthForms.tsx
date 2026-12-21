/// <reference types="vite/client" />
import '@fontsource/be-vietnam-pro/latin-400.css';
import '@fontsource/be-vietnam-pro/vietnamese-400.css';
import '@fontsource/be-vietnam-pro/latin-500.css';
import '@fontsource/be-vietnam-pro/vietnamese-500.css';
import '@fontsource/be-vietnam-pro/latin-600.css';
import '@fontsource/be-vietnam-pro/vietnamese-600.css';
import '@fontsource/be-vietnam-pro/latin-700.css';
import '@fontsource/be-vietnam-pro/vietnamese-700.css';
import { AlertCircle, Eye, EyeOff, Info, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { ApiRequestError } from './api';
import { authMessage, countdown } from './auth-helpers';
import { useAuth } from './AuthProvider';
import './auth.css';

const brandLogo = import.meta.glob('./assets/*.png', { eager: true, import: 'default', query: '?url' })['./assets/logo-quang-trung.png'];

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const [broken, setBroken] = useState(false);
  return <main className="auth-page">
    <section className="auth-card" aria-labelledby="auth-title">
      <header className="auth-heading">
        <div className="auth-logo" aria-hidden={typeof brandLogo !== 'string' || broken ? true : undefined}>
          {typeof brandLogo === 'string' && !broken
            ? <img src={brandLogo} alt="Logo Quang Trung Security" onError={() => setBroken(true)} /> : 'Logo'}
        </div>
        <h1 id="auth-title">{title}</h1><p>{subtitle}</p>
      </header>
      {children}
    </section>
  </main>;
}

export function AuthAlert({ children, testId, notice = false, live = true }: {
  children: ReactNode; testId: string; notice?: boolean; live?: boolean;
}) {
  const Icon = notice ? Info : AlertCircle;
  return <div className={notice ? 'auth-notice' : 'auth-error'} role={live ? notice ? 'status' : 'alert' : undefined} data-testid={testId}>
    <Icon size={20} aria-hidden="true" /><span>{children}</span>
  </div>;
}

type FieldProps = {
  id: string; label: string; value: string; onChange(value: string): void; autoComplete: string;
  placeholder?: string; password?: boolean; toggleId?: string; invalid?: boolean; disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>; describedBy?: string; hint?: string;
};
function Field(props: FieldProps) {
  const [shown, setShown] = useState(false);
  const { id, label, password, disabled, invalid } = props;
  useEffect(() => { if (!props.value) setShown(false); }, [props.value]);
  return <div className="auth-field">
    <label htmlFor={id}>{label} <span className="auth-required" aria-hidden="true">*</span></label>
    <div className="auth-input-wrap">
      <input id={id} data-testid={id} className={password ? 'auth-input auth-input-password' : 'auth-input'}
        ref={props.inputRef} type={password && !shown ? 'password' : 'text'} value={props.value}
        onChange={event => props.onChange(event.target.value)} autoComplete={props.autoComplete} placeholder={props.placeholder}
        aria-invalid={invalid || undefined} aria-describedby={props.describedBy} disabled={disabled} required />
      {password && <button className="auth-toggle" type="button" data-testid={props.toggleId}
        aria-label={shown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={shown} disabled={disabled} onClick={() => setShown(value => !value)}>
        {shown ? <EyeOff size={22} aria-hidden="true" /> : <Eye size={22} aria-hidden="true" />}
      </button>}
    </div>
    {props.hint && <small className="auth-hint" id={props.describedBy}>{props.hint}</small>}
  </div>;
}

function messageFor(error: unknown) {
  return error instanceof ApiRequestError ? authMessage(error.code, error.message, error.status) : authMessage();
}

export function LoginPage() {
  const auth = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [announcement, setAnnouncement] = useState(0);

  useEffect(() => { usernameInput.current?.focus(); }, []);
  useEffect(() => { if (invalid && !busy) passwordInput.current?.focus(); }, [invalid, busy]);
  useEffect(() => {
    if (!deadline) return;
    function tick() {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      setAnnouncement(value => value - remaining >= 15 ? remaining : value);
      if (!remaining) setDeadline(0);
    }
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const limited = deadline > 0;
  const time = countdown(seconds);
  const announced = countdown(announcement);
  const notice = auth.notice === 'logout' ? 'Bạn đã đăng xuất.'
    : auth.notice === 'expired' ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : '';

  function clear() {
    setError('');
    setInvalid(false);
    auth.clearNotice();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || limited) return;
    clear();
    sending.current = true;
    setBusy(true);
    try {
      await auth.login(username, password);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === 'INVALID_CREDENTIALS') {
        setInvalid(true);
        setPassword('');
      }
      if (error instanceof ApiRequestError && (error.code === 'RATE_LIMITED' || error.status === 429)) {
        const wait = Math.max(1, error.retryAfter);
        setSeconds(wait);
        setAnnouncement(wait);
        setDeadline(Date.now() + wait * 1000);
      } else setError(messageFor(error));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <AuthShell title="Quang Trung Security" subtitle="Hệ thống giám sát">
    <form className="auth-form" onSubmit={event => void submit(event)}>
      <Field id="login-username" label="Tên tài khoản" placeholder="Nhập tên tài khoản" inputRef={usernameInput}
        autoComplete="username" value={username} disabled={busy} invalid={invalid} describedBy={invalid ? 'auth-login-error' : undefined}
        onChange={value => { setUsername(value); clear(); }} />
      <Field id="login-password" label="Mật khẩu" placeholder="Nhập mật khẩu" inputRef={passwordInput}
        autoComplete="current-password" value={password} password toggleId="login-toggle-password" disabled={busy} invalid={invalid}
        describedBy={invalid ? 'auth-login-error' : undefined} onChange={value => { setPassword(value); clear(); }} />
      {limited ? <>
        <AuthAlert testId="login-error" live={false}><span aria-hidden="true">Bạn đã thử quá nhiều lần. Hãy thử lại sau {time}.</span></AuthAlert>
        <span className="auth-sr" role="status">Bạn đã thử quá nhiều lần. Hãy thử lại sau {announced}.</span>
      </> : error ? <div id="auth-login-error"><AuthAlert testId="login-error">{error}</AuthAlert></div>
        : notice ? <AuthAlert testId="login-notice" notice>{notice}</AuthAlert> : null}
      <button className="auth-submit" type="submit" data-testid="login-submit" disabled={busy || limited}>
        {busy && <LoaderCircle size={19} className="auth-spinner" aria-hidden="true" />}
        {limited ? <span aria-hidden="true">Thử lại sau {time}</span> : busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
        {limited && <span className="auth-sr">Chờ để đăng nhập lại</span>}
      </button>
    </form>
    <p className="auth-footer">Quên mật khẩu? Hãy liên hệ quản trị viên.</p>
  </AuthShell>;
}

export function ChangePasswordForm({ forced, onDone, onCancel, setModalBusy }: {
  forced?: boolean; onDone?: () => void; onCancel?: () => void; setModalBusy?: (value: boolean) => void;
}) {
  const auth = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const start = useRef<HTMLInputElement>(null);
  useEffect(() => { start.current?.focus(); }, []);

  async function run(operation: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setModalBusy?.(true);
    setError('');
    try { await operation(); } catch (error) { setError(messageFor(error)); }
    finally { sending.current = false; setBusy(false); setModalBusy?.(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    if (next !== confirm) { setError('Hai mật khẩu mới chưa khớp.'); return; }
    void run(async () => {
      await auth.changePassword(current, next);
      onDone?.();
    });
  }
  return <form className="auth-form" onSubmit={submit}>
    <Field id="change-password-current" label="Mật khẩu hiện tại" inputRef={start} password autoComplete="current-password"
      value={current} disabled={busy} onChange={value => { setCurrent(value); setError(''); }} />
    <Field id="change-password-new" label="Mật khẩu mới" password autoComplete="new-password"
      value={next} disabled={busy} onChange={value => { setNext(value); setError(''); }}
      describedBy="auth-password-hint" hint="Tối thiểu 12 ký tự, không trùng tên tài khoản." />
    <Field id="change-password-confirm" label="Nhập lại mật khẩu mới" password autoComplete="new-password"
      value={confirm} disabled={busy} onChange={value => { setConfirm(value); setError(''); }} />
    {error && <AuthAlert testId="change-password-error">{error}</AuthAlert>}
    <div className="auth-password-actions">
      {onCancel && <button className="control" type="button" disabled={busy} onClick={onCancel}>Hủy</button>}
      <button className={forced ? 'auth-submit' : 'control action-primary'} type="submit" data-testid="change-password-submit" disabled={busy}>
        {busy ? 'Đang xử lý…' : 'Đổi mật khẩu'}
      </button>
    </div>
    {forced && <button className="auth-text-button" type="button" data-testid="auth-logout" disabled={busy}
      onClick={() => void run(auth.logout)}>Đăng xuất</button>}
  </form>;
}
