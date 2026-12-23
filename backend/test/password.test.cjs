const assert = require('node:assert/strict');
const { randomBytes, scryptSync } = require('node:crypto');
const { test } = require('node:test');
const { checkPasswordPolicy, DUMMY_HASH, hashPassword, needsRehash, verifyPassword } = require('../dist/auth/password');

const password = 'CANARY-' + randomBytes(10).toString('hex') + '@/:#%';

test('Băm scrypt có đúng định dạng, tham số và salt riêng', async () => {
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  const [, algorithm, N, r, p, salt, key] = /^(scrypt)\$(\d+)\$(\d+)\$(\d+)\$([\w-]+)\$([\w-]+)$/.exec(first);
  assert.deepEqual([algorithm, N, r, p], ['scrypt', '32768', '8', '1']);
  assert.equal(Buffer.from(salt, 'base64url').length, 16);
  assert.equal(Buffer.from(key, 'base64url').length, 64);
  assert.notEqual(first.split('$')[4], second.split('$')[4]);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(password, second), true);
  assert.equal(await verifyPassword(password + 'x', first), false);
  assert.equal(needsRehash(first), false);
  assert.equal(needsRehash(DUMMY_HASH), false);
  assert.equal(await verifyPassword(password, DUMMY_HASH), false);
});

test('Xác minh theo tham số đã lưu và nhận biết khi cần băm lại', async () => {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 64, { N: 16384, r: 4, p: 2 });
  const old = ['scrypt', 16384, 4, 2, salt.toString('base64url'), key.toString('base64url')].join('$');
  assert.equal(await verifyPassword(password, old), true);
  assert.equal(needsRehash(old), true);
  for (const malformed of [old + '\n', old.replace('$16384$', '$30000$'), old.replace('$4$2$', '$99$99$'), 'scrypt$32768']) {
    assert.equal(await verifyPassword(password, malformed), false);
    assert.equal(needsRehash(malformed), true);
  }
});

test('Chính sách chặn mật khẩu ngắn, trùng tên hoặc phổ biến', () => {
  for (const [candidate, username] of [['ngắn', 'tester'], ['CASE-FOLD-LOGIN', 'Case-Fold-Login'], ['PASSWORD12345', 'tester']]) {
    const result = checkPasswordPolicy(candidate, username);
    assert.equal(result.code, 'WEAK_PASSWORD');
    assert.match(result.reason, /[ậẩảạốọ]/iu);
  }
  assert.equal(checkPasswordPolicy('hoatoctruonggio', 'tester'), undefined);
  assert.equal(checkPasswordPolicy(password, 'tester'), undefined);
});
