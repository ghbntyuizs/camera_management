export interface PathConfig {
  source: string;
  sourceOnDemand: boolean;
  sourceOnDemandStartTimeout: string;
  rtspTransport: string;
}

export type ConfiguredPath = PathConfig & { name: string };
export type PathChange =
  | { action: 'add' | 'patch'; name: string; config: PathConfig }
  | { action: 'delete'; name: string };

const managedPath = /^camera_[a-f\d]{32}_(main|sub)$/;
const legacyProbe = /^probe_[a-f\d]{32}$/;
const timedProbe = /^probe_(\d{13})_[a-f\d]{32}$/;
const probeMaxAgeMs = 60000;

// MediaMTX 1.22.1 masks RTSP userinfo in its configuration API.
function redactSource(source: string) {
  return source.replace(/^(rtsp:\/\/)[^/?#]*@/, '$1<redacted>:<redacted>@');
}

export function matchesPath(current: PathConfig, desired: PathConfig): boolean {
  return (current.source === desired.source || current.source === redactSource(desired.source))
    && current.sourceOnDemand === desired.sourceOnDemand
    && current.sourceOnDemandStartTimeout === desired.sourceOnDemandStartTimeout
    && current.rtspTransport === desired.rtspTransport;
}

export function planPathChanges(
  desired: ReadonlyMap<string, PathConfig>,
  actual: readonly ConfiguredPath[],
  now: number,
  clearLegacyProbes: boolean,
): PathChange[] {
  const changes: PathChange[] = [];
  const existing = new Map(actual.map(path => [path.name, path]));
  for (const [name, config] of desired) {
    const current = existing.get(name);
    if (!current) changes.push({ action: 'add', name, config });
    else if (!matchesPath(current, config)) changes.push({ action: 'patch', name, config });
  }
  for (const { name } of actual) {
    const probeTime = timedProbe.exec(name)?.[1];
    const staleProbe = probeTime !== undefined && now - Number(probeTime) >= probeMaxAgeMs;
    if ((managedPath.test(name) && !desired.has(name)) || staleProbe || (clearLegacyProbes && legacyProbe.test(name))) {
      changes.push({ action: 'delete', name });
    }
  }
  return changes;
}
