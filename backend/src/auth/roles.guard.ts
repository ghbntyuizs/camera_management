import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { passwordChangeRequired } from './auth.service';
import { PASSWORD_CHANGE_KEY, PUBLIC_KEY, ROLE_KEY, ROLE_LEVEL, type Role } from './roles.decorator';
import type { SessionRequest } from './sessions.service';

export function authorize(user: SessionRequest['user'], role: Role | undefined, permitPasswordChange = false) {
  if (!user || !role) throw new ForbiddenException();
  if (user.must_change_password && !permitPasswordChange) throw new ForbiddenException(passwordChangeRequired);
  if (!(ROLE_LEVEL[user.role] >= ROLE_LEVEL[role])) throw new ForbiddenException();
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    const role = this.reflector.getAllAndOverride<Role>(ROLE_KEY, targets);
    authorize(context.switchToHttp().getRequest<SessionRequest>().user, role,
      this.reflector.get<boolean>(PASSWORD_CHANGE_KEY, context.getHandler()));
    return true;
  }
}
