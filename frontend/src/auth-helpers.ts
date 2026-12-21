export const roles = { admin: 'Quản trị viên', operator: 'Vận hành viên', viewer: 'Người xem' } as const;
export type Role = keyof typeof roles;

export function returnRoute(value: string): string {
  if (!value.startsWith('#/')) return '#/';
  let decoded: string;
  try { decoded = decodeURIComponent(value); } catch { return '#/'; }
  if (/http|\/\/|javascript:|[\\\u0000-\u0020\u007f]/iu.test(decoded) || /^#\/(?:login|doi-mat-khau)(?:[/?#]|$)/i.test(decoded)) return '#/';
  return value;
}

export function retrySeconds(value: string | null, now = Date.now()): number {
  if (value && /^\d+$/.test(value)) return Math.min(86400, Number(value));
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? Math.min(86400, Math.max(0, Math.ceil((date - now) / 1000))) : 60;
}

export function countdown(seconds: number) {
  const safe = Math.max(0, Math.ceil(seconds));
  return [Math.floor(safe / 60), safe % 60].map(value => String(value).padStart(2, '0')).join(':');
}

export function authMessage(code?: string, message?: string, status?: number) {
  if (code === 'INVALID_CREDENTIALS') return message || 'Sai tài khoản hoặc mật khẩu.';
  if (code === 'WEAK_PASSWORD') return message || 'Mật khẩu mới không hợp lệ.';
  if (code === 'WRONG_CURRENT_PASSWORD') return 'Mật khẩu hiện tại không đúng.';
  if (code === 'FORBIDDEN' || status === 403) return 'Yêu cầu không hợp lệ. Hãy tải lại trang và thử lại.';
  if (code === 'RATE_LIMITED' || status === 429) return 'Bạn đã thử quá nhiều lần.';
  if (!status || status >= 500) return 'Không kết nối được máy chủ. Vui lòng thử lại.';
  return message || 'Không thể hoàn tất yêu cầu.';
}
