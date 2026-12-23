import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { isIP } from 'node:net';

export type RequestInfo = {
  headers: Record<string, string | undefined>;
  protocol: string;
  method: string;
  ip?: string;
};

export function clientIp(request: RequestInfo): string | null {
  return request.ip && isIP(request.ip) ? request.ip.replace(/^::ffff:(?=\d+\.)/i, '') : null;
}

export function allowedOrigin(origin: string | undefined, host: string | undefined, protocol: string, allowed: string): boolean {
  if (origin === undefined) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !['https:', 'http:'].includes(parsed.protocol)) return false;
    return (Boolean(host) && parsed.origin === new URL(protocol + '://' + host).origin)
      || allowed.split(',').some(item => item.trim() === origin);
  } catch {
    return false;
  }
}

@Injectable()
export class OriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const { method, headers, protocol } = context.switchToHttp().getRequest<RequestInfo>();
    if (!['POST', 'PATCH', 'DELETE'].includes(method)) return true;
    if (!allowedOrigin(headers.origin, headers.host, protocol, process.env.AUTH_ALLOWED_ORIGINS ?? '')) {
      throw new ForbiddenException();
    }
    if ((Number(headers['content-length']) > 0 || headers['transfer-encoding'])
      && !/^application\/json(?:\s*;|$)/i.test(headers['content-type'] ?? '')) {
      throw new BadRequestException({ code: 'JSON_REQUIRED', safeMessage: 'Nội dung yêu cầu phải có định dạng JSON.' });
    }
    return true;
  }
}

export function sessionToken(cookie: string | undefined): string | undefined {
  const values = cookie?.split(';').map(part => part.trim()).filter(part => part.startsWith('camera_session=')) ?? [];
  if (values.length !== 1) return;
  const raw = values[0].slice('camera_session='.length);
  return /^[A-Za-z0-9_-]{43}$/u.test(raw) ? raw : undefined;
}

export function sessionCookie(token: string, maxAge: number): string {
  const secure = process.env.AUTH_COOKIE_SECURE === 'true' ? '; Secure' : '';
  return 'camera_session=' + token + '; Max-Age=' + maxAge + '; Path=/; HttpOnly; SameSite=Strict' + secure;
}
