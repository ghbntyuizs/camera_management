export enum CameraStatus {
  Unknown = 'unknown',
  Connecting = 'connecting',
  Online = 'online',
  Offline = 'offline',
}

export interface HealthState {
  status: CameraStatus;
  failures: number;
  failedSince?: number;
  retryStep: number;
  lastSeen?: number;
}

const retryDelays = [5000, 10000, 30000, 60000];

export function needsHealthCheck(enabled: boolean, dueAt: number, now: number): boolean {
  return enabled && dueAt <= now;
}

export function assessHealth(
  state: HealthState, success: boolean, checkedAt: number, startedAt: number,
  intervalMs: number, thresholdMs: number,
): { state: HealthState; nextDelay: number; event?: 'online' | 'offline' } {
  if (success) {
    return {
      state: { status: CameraStatus.Online, failures: 0, retryStep: 0, lastSeen: checkedAt },
      nextDelay: intervalMs,
      event: state.status === CameraStatus.Online ? undefined : 'online',
    };
  }
  const failedSince = state.failedSince ?? (state.status === CameraStatus.Online ? state.lastSeen : undefined) ?? startedAt;
  const failures = state.failures + 1;
  const elapsed = checkedAt - failedSince;
  if (state.status === CameraStatus.Offline || (failures >= 2 && elapsed >= thresholdMs)) {
    const step = state.status === CameraStatus.Offline ? state.retryStep : 0;
    return {
      state: { ...state, status: CameraStatus.Offline, failures, failedSince, retryStep: Math.min(step + 1, retryDelays.length - 1) },
      nextDelay: retryDelays[step],
      event: state.status === CameraStatus.Offline ? undefined : 'offline',
    };
  }
  return {
    state: { ...state, failures, failedSince },
    nextDelay: Math.min(intervalMs, 5000, Math.max(1000, thresholdMs - elapsed)),
  };
}
