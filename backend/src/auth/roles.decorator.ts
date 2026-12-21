import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PublicUser, SessionRequest } from './sessions.service';

export type Role = PublicUser['role'];
export const ROLE_LEVEL: Record<Role, number> = { viewer: 1, operator: 2, admin: 3 };
export const ROLE_KEY = 'auth:role';
export const PUBLIC_KEY = 'auth:public';
export const PASSWORD_CHANGE_KEY = 'auth:allow-password-change';
export const Roles = (role: Role) => SetMetadata(ROLE_KEY, role);
export const Public = () => SetMetadata(PUBLIC_KEY, true);
export const AllowPasswordChange = () => SetMetadata(PASSWORD_CHANGE_KEY, true);
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<SessionRequest>().user);
