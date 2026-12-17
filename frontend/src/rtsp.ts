import type { Brand } from './api';

export const brandNames: Record<Brand, string> = {
  tapo: 'Tapo', hikvision: 'Hikvision', dahua: 'Dahua', imou: 'Imou', other: 'Khác', fake: 'Camera giả',
};

const realmonitor = ['/cam/realmonitor?channel=1&subtype=0', '/cam/realmonitor?channel=1&subtype=1'];
const paths: Partial<Record<Brand, string[]>> = {
  tapo: ['/stream1', '/stream2'],
  hikvision: ['/Streaming/Channels/101', '/Streaming/Channels/102'],
  dahua: realmonitor,
  imou: realmonitor,
};

export function hasRtspTemplate(brand: Brand): boolean {
  return Boolean(paths[brand]);
}

export function buildRtspUrls(brand: Brand, ip: string) {
  const suffixes = paths[brand];
  const value = ip.trim();
  if (!suffixes || !value || /[\s/@?#\\]/u.test(value)) return null;
  const host = value.includes(':') && !value.startsWith('[') ? '[' + value + ']' : value;
  try {
    const check = new URL('http://' + host);
    const ipv6 = /^\[[a-f\d:.]+\]$/i.test(host);
    if (!ipv6 && (!/^\d+\.\d+\.\d+\.\d+$/.test(host) || check.hostname !== host)) return null;
    const base = 'rtsp://' + check.hostname + ':554';
    return { main: base + suffixes[0], sub: base + suffixes[1] };
  } catch {
    return null;
  }
}

export function withoutCredentials(value: string | null) {
  if (!value) return '';
  const url = new URL(value);
  url.username = '';
  url.password = '';
  return url.href;
}
