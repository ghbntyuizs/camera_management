import { BlockList, isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { Brand } from '../cameras/camera.entity';

const blocked = new BlockList();
blocked.addSubnet('127.0.0.0', 8);
blocked.addSubnet('169.254.0.0', 16);
blocked.addAddress('0.0.0.0');
blocked.addAddress('::', 'ipv6');
blocked.addAddress('::1', 'ipv6');

export function blockedAddress(address: string) {
  const family = isIP(address);
  return family !== 0 && blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

export function allowedRtspHost(host: string, brand: Brand) {
  if (isIP(host)) return !blockedAddress(host);
  const name = domainToASCII(host).toLowerCase().replace(/\.$/, '');
  if (['backend', 'postgres', 'frontend', 'fake-cameras', 'localhost'].includes(name) || name.endsWith('.localhost')) return false;
  const allowedInternal = (process.env.RTSP_ALLOWED_INTERNAL_HOSTS ?? 'mediamtx')
    .split(',').map(value => value.trim().toLowerCase().replace(/\.$/, ''));
  if (name === 'mediamtx' || allowedInternal.includes(name)) {
    return brand === Brand.Fake && allowedInternal.includes(name);
  }
  return true;
}
