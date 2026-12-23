import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiRequestError, authApi, sessionExpiredEvent, type AuthUser } from './api';
import { returnRoute } from './auth-helpers';

type State = { phase: 'loading' | 'anonymous' | 'authenticated'; user?: AuthUser };
type Notice = 'expired' | 'logout';
type Auth = State & {
  notice?: Notice;
  unavailable: boolean;
  check: () => void;
  clearNotice: () => void;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
};
const Context = createContext<Auth | null>(null);
const loginRoute = '#/login';
const passwordRoute = '#/doi-mat-khau';
const replaceHash = (hash: string) => {
  if (location.hash !== hash) location.replace(hash);
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, renderState] = useState<State>({ phase: 'loading' });
  const active = useRef(state);
  const destination = useRef(returnRoute(location.hash));
  const [notice, setNotice] = useState<Notice>();
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);

  function setState(next: State) {
    active.current = next;
    renderState(next);
  }
  function anonymous(reason?: Notice) {
    if (location.hash !== loginRoute && location.hash !== passwordRoute) destination.current = returnRoute(location.hash);
    setState({ phase: 'anonymous' });
    setNotice(reason);
    replaceHash(loginRoute);
  }
  function authenticated(user: AuthUser, navigate: boolean) {
    setState({ phase: 'authenticated', user });
    if (user.must_change_password) replaceHash(passwordRoute);
    else if (navigate || location.hash === loginRoute || location.hash === passwordRoute) replaceHash(destination.current);
  }

  useEffect(() => {
    const controller = new AbortController();
    setUnavailable(false);
    void authApi.me(controller.signal).then(
      ({ user }) => { if (!controller.signal.aborted) authenticated(user, false); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiRequestError && error.status === 401) anonymous();
        else setUnavailable(true);
      },
    );
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (state.phase !== 'authenticated') return;
    const lifetime = new AbortController();
    let checking = false;
    const timer = window.setInterval(async () => {
      if (checking || lifetime.signal.aborted) return;
      checking = true;
      try {
        await authApi.me(AbortSignal.any([lifetime.signal, AbortSignal.timeout(4500)]));
      } catch {
        // request() xử lý 401. Lỗi mạng tạm thời sẽ được thử lại ở lượt sau.
      } finally {
        checking = false;
      }
    }, 15000);
    return () => { lifetime.abort(); window.clearInterval(timer); };
  }, [state.phase, state.user?.id]);

  useEffect(() => {
    function expired() {
      if (active.current.phase === 'authenticated') anonymous('expired');
    }
    function enforceRoute() {
      const current = active.current;
      const hash = location.hash;
      if (current.phase === 'anonymous' && hash !== loginRoute) {
        if (hash !== passwordRoute) destination.current = returnRoute(hash);
        replaceHash(loginRoute);
      } else if (current.user?.must_change_password && hash !== passwordRoute) {
        if (hash !== loginRoute) destination.current = returnRoute(hash);
        replaceHash(passwordRoute);
      } else if (current.user && !current.user.must_change_password && (hash === loginRoute || hash === passwordRoute)) {
        replaceHash('#/');
      }
    }
    window.addEventListener(sessionExpiredEvent, expired);
    window.addEventListener('hashchange', enforceRoute);
    return () => {
      window.removeEventListener(sessionExpiredEvent, expired);
      window.removeEventListener('hashchange', enforceRoute);
    };
  }, []);

  return <Context.Provider value={{
    ...state, notice, unavailable, check: () => setAttempt(value => value + 1), clearNotice: () => setNotice(undefined),
    async login(username, password) {
      const { user } = await authApi.login(username, password);
      setNotice(undefined);
      authenticated(user, true);
    },
    async logout() {
      try { await authApi.logout(); }
      catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 401) throw error;
      }
      anonymous('logout');
    },
    async changePassword(current, next) {
      const user = active.current.user;
      await authApi.changePassword(current, next);
      if (user && active.current.user === user && user.must_change_password) {
        authenticated({ ...user, must_change_password: false }, true);
      }
    },
  }}>{children}</Context.Provider>;
}

export function useAuth() {
  const auth = useContext(Context);
  if (!auth) throw new Error('Thiếu ngữ cảnh xác thực.');
  return auth;
}
