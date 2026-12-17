import { CanActivate, Injectable } from '@nestjs/common';

@Injectable()
export class DemoAccessGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}
