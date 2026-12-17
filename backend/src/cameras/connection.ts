import { BadRequestException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import type { ConnectionInput } from './camera.dto';
import { Brand, type Camera } from './camera.entity';
import { allowedRtspHost } from '../diagnostics/rtsp-host';

type StoredConnection = Pick<Camera, 'rtsp_main_url' | 'rtsp_sub_url' | 'username' | 'password_encrypted'>;

function invalidConnection(code: string, safeMessage: string): BadRequestException {
  return new BadRequestException({ code, safeMessage });
}

function parseRtsp(value: string, brand: Brand): URL {
  let url: URL;
  try {
    if (!value.startsWith('rtsp://') || /[\s\\#]/u.test(value)) throw new Error();
    url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const domain = domainToASCII(host).replace(/\.$/, '');
    const validDomain = domain.length <= 253 && !/^[\d.]+$/.test(domain)
      && domain.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label));
    if ((!isIP(host) && !validDomain) || url.port === '0') throw new Error();
  } catch {
    throw invalidConnection('INVALID_RTSP_URL', 'Hãy dùng giao thức RTSP và kiểm tra địa chỉ máy chủ, cổng trong URL.');
  }
  if (!allowedRtspHost(url.hostname.replace(/^\[|\]$/g, ''), brand)) {
    throw invalidConnection('RTSP_HOST_BLOCKED', 'Địa chỉ RTSP này bị chặn. Hãy dùng IP hoặc tên máy chủ của camera.');
  }
  return url;
}

export class CameraEncryptionError extends Error {
  constructor(readonly code: 'INVALID_ENCRYPTION_KEY' | 'ENCRYPTION_KEY_MISMATCH', message: string) {
    super(message);
  }
}

export class ConnectionSecrets {
  private readonly key: Buffer;

  constructor() {
    const hex = process.env.CAMERA_ENCRYPTION_KEY ?? '';
    if (!/^[\da-f]{64}$/i.test(hex)) throw new CameraEncryptionError('INVALID_ENCRYPTION_KEY', 'CAMERA_ENCRYPTION_KEY phải có 64 ký tự thập lục phân.');
    this.key = Buffer.from(hex, 'hex');
  }

  private encrypt(password: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), ciphertext].map(value => value.toString('base64url')).join('.');
  }

  private decrypt(value: string): string {
    const [iv, tag, ciphertext] = value.split('.').map(part => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }

  verifyStoredPassword(value: string) {
    try {
      this.decrypt(value);
    } catch {
      throw new CameraEncryptionError('ENCRYPTION_KEY_MISMATCH', 'CAMERA_ENCRYPTION_KEY không giải mã được mật khẩu đã lưu. Hãy khôi phục khóa ban đầu.');
    }
  }

  normalize(input: Partial<ConnectionInput>, saved?: StoredConnection, brand = Brand.Other): StoredConnection {
    const main = input.rtsp_main_url ?? saved?.rtsp_main_url;
    if (!main) throw invalidConnection('MAIN_STREAM_REQUIRED', 'Hãy nhập URL luồng nét.');
    const sub = input.rtsp_sub_url === undefined ? saved?.rtsp_sub_url : input.rtsp_sub_url;
    const urls = [parseRtsp(main, brand), ...(sub ? [parseRtsp(sub, brand)] : [])];
    const embeddedUsers = new Set<string>();
    const embeddedPasswords = new Set<string>();
    try {
      for (const url of urls) {
        if (url.username) embeddedUsers.add(decodeURIComponent(url.username));
        if (url.password && !/^\*+$/.test(decodeURIComponent(url.password))) {
          embeddedPasswords.add(decodeURIComponent(url.password));
        }
        url.username = '';
        url.password = '';
      }
    } catch {
      throw invalidConnection('INVALID_RTSP_CREDENTIALS', 'Thông tin đăng nhập trong URL RTSP có mã hóa ký tự không hợp lệ. Hãy nhập tài khoản ở các ô riêng.');
    }
    if (embeddedUsers.size > 1 || embeddedPasswords.size > 1) {
      throw invalidConnection('RTSP_ACCOUNT_MISMATCH', 'Luồng nét và luồng nhẹ phải dùng chung tài khoản RTSP.');
    }
    const username = input.username !== undefined ? input.username : [...embeddedUsers][0] ?? saved?.username;
    const password = input.password || [...embeddedPasswords][0];
    if (username && username.length > 255) throw invalidConnection('RTSP_USERNAME_TOO_LONG', 'Tên đăng nhập RTSP dài quá 255 ký tự.');
    if (password && !username) throw invalidConnection('RTSP_USERNAME_REQUIRED', 'Hãy nhập tên đăng nhập RTSP khi đã nhập mật khẩu.');
    return {
      rtsp_main_url: urls[0].href,
      rtsp_sub_url: urls[1]?.href ?? null,
      username: username || null,
      password_encrypted: username ? (password ? this.encrypt(password) : saved?.password_encrypted ?? null) : null,
    };
  }

  source(url: string, connection: StoredConnection): string {
    const source = new URL(url);
    if (connection.username) {
      source.username = encodeURIComponent(connection.username);
      if (connection.password_encrypted) source.password = encodeURIComponent(this.decrypt(connection.password_encrypted));
    }
    return source.href;
  }
}
