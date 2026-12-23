import { Injectable } from '@nestjs/common';

export const ipWindowMs = 10 * 60_000;
export const ipFailureLimit = 20;

export type LoginFailures = { count: number; lockedUntil: number };
const empty = { count: 0, lockedUntil: 0 };

export function retrySeconds(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export function recordFailure(previous: LoginFailures, now: number): LoginFailures {
  const count = Math.min(previous.count + 1, 2147483647);
  const minutes = count < 5 ? 0 : Math.min(15, 2 ** Math.min(count - 5, 4));
  return { count, lockedUntil: minutes ? now + minutes * 60_000 : 0 };
}

@Injectable()
export class LoginLimiter {
  private readonly unknown = new Map<string, LoginFailures & { expires: number }>();

  getUnknown(username: string, now: number): LoginFailures {
    const state = this.unknown.get(username);
    if (state && state.expires > now) return state;
    this.unknown.delete(username);
    return empty;
  }

  rememberUnknown(username: string, state: LoginFailures, now: number) {
    this.unknown.delete(username);
    this.unknown.set(username, { ...state, expires: now + 86400_000 });
    for (const [key, item] of this.unknown) {
      if (this.unknown.size <= 50000 && item.expires > now) break;
      this.unknown.delete(key);
    }
  }
}
