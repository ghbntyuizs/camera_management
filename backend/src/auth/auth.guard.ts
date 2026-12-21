import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { sessionToken } from './auth-http';
import { PUBLIC_KEY } from './roles.decorator';
import { SessionsService, type SessionRequest } from './sessions.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionsService, private readonly reflector: Reflector) {}

  async authenticate(request: SessionRequest) {
    const token = sessionToken(request.headers.cookie);
    const session = token ? await this.sessions.find(token) : undefined;
    if (!session) throw new UnauthorizedException();
    const { id, username, role, must_change_password } = session.user;
    request.session = session;
    request.user = { id, username, role, must_change_password, sessionId: session.id };
    return request.user;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [context.getHandler(), context.getClass()])) return true;
    await this.authenticate(context.switchToHttp().getRequest<SessionRequest>());
    return true;
  }
}
