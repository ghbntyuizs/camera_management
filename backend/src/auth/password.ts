import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

const current = { N: 32768, r: 8, p: 1 };
const maxmem = 64 * 1024 * 1024;
const saltBytes = 16;
const keyBytes = 64;
const weakPasswords = new Set(`
123456 1234567 12345678 123456789 1234567890 12345678901 123456789012
1234567890123 12345678901234 1234567890123456 012345678901 098765432109
987654321098 111111111111 222222222222 333333333333 444444444444 555555555555
666666666666 777777777777 888888888888 999999999999 000000000000 123123123123
121212121212 112233445566 123412341234 123451234512345 123456123456
password password1 password123 password1234 password12345 password123!
passwordpassword passwordpassword123 password12345678 password@123 password@1234
password@123456 admin123 admin12345678 administrator administrator123
administrator1234 adminadminadmin adminpassword adminpassword123
qwerty qwerty123 qwerty123456 qwerty123456789 qwertyuiop12 qwertyuiop123
qwertyuiop1234 qwertyuiopasdf qwertyqwerty asdfghjkl123 asdfghjkl1234
asdfasdfasdf asdfghasdfgh qazwsxedcrfv 1q2w3e4r5t6y 1qaz2wsx3edc
1qaz2wsx3edc4rfv abc123 abc123abc123 abcdefghijkl abcdefghijklm
abcdefghijklmnopqrstuvwxyz abcdef123456 abcdefg12345 abcdefg123456
abcd1234abcd1234 iloveyou iloveyou1234 iloveyou12345 iloveyouiloveyou
letmein letmein12345 letmeinletmein welcomewelcome welcome12345 welcome123456
changeme changeme1234 changeme12345 changemechangeme secretsecret secret123456
monkeymonkey dragon123456 sunshine1234 trustnoone123 football1234
superman1234 princess1234 starwars1234 baseball1234 computer1234
correcthorsebatterystaple passw0rd1234 p@ssw0rd1234 vietnam123456
matkhau123456 matkhau12345678 123456@123456
`.trim().split(/\s+/u));

type Parameters = typeof current;

function format(params: Parameters, salt: Buffer, key: Buffer): string {
  return ['scrypt', params.N, params.r, params.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

function parse(stored: string) {
  const match = /^scrypt\$([1-9]\d{0,5})\$([1-9]\d?)\$([1-9]\d?)\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{86})$/u.exec(stored);
  if (!match || match[0] !== stored) return;
  const [, n, blockSize, parallel, saltText, keyText] = match;
  const N = Number(n), r = Number(blockSize), p = Number(parallel);
  // Giới hạn chi phí của cả các cấu hình cũ được đọc từ cơ sở dữ liệu.
  if (N < 2 || (N & (N - 1)) !== 0 || 128 * r * (N + p + 2) > maxmem || N * r * p > current.N * current.r * 2) return;
  const salt = Buffer.from(saltText, 'base64url');
  const key = Buffer.from(keyText, 'base64url');
  if (salt.toString('base64url') !== saltText || key.toString('base64url') !== keyText) return;
  return { params: { N, r, p }, salt, key };
}

function derive(password: string, salt: Buffer, params: Parameters): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyBytes, { ...params, maxmem }, (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(saltBytes);
  return format(current, salt, await derive(password, salt, current));
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed) return false;
  const actual = await derive(password, parsed.salt, parsed.params);
  return timingSafeEqual(actual, parsed.key);
}

export function needsRehash(stored: string): boolean {
  const params = parse(stored)?.params;
  return params?.N !== current.N || params.r !== current.r || params.p !== current.p;
}

export function checkPasswordPolicy(password: string, username: string): { code: 'WEAK_PASSWORD'; reason: string } | undefined {
  if ([...password].length < 12) return { code: 'WEAK_PASSWORD', reason: 'Mật khẩu phải có ít nhất 12 ký tự.' };
  const folded = password.toLowerCase();
  if (folded === username.toLowerCase()) return { code: 'WEAK_PASSWORD', reason: 'Mật khẩu không được trùng tên đăng nhập.' };
  if (weakPasswords.has(folded)) return { code: 'WEAK_PASSWORD', reason: 'Mật khẩu quá phổ biến. Hãy chọn mật khẩu khác.' };
}

const dummySalt = randomBytes(saltBytes);
export const DUMMY_HASH = format(current, dummySalt,
  scryptSync('camera-hub-fixed-dummy-input', dummySalt, keyBytes, { ...current, maxmem }));
