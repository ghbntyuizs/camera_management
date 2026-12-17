const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ConnectionSecrets } = require('../dist/cameras/connection');

const input = {
  rtsp_main_url: 'rtsp://camera.local:554/main',
  rtsp_sub_url: 'rtsp://camera.local:554/sub',
  username: 'cam@local',
  password: 'Mật khẩu: @/%#',
};

function createSecrets(key = '01'.repeat(32)) {
  const previous = process.env.CAMERA_ENCRYPTION_KEY;
  process.env.CAMERA_ENCRYPTION_KEY = key;
  try {
    return new ConnectionSecrets();
  } finally {
    if (previous === undefined) delete process.env.CAMERA_ENCRYPTION_KEY;
    else process.env.CAMERA_ENCRYPTION_KEY = previous;
  }
}

test('encrypts a password with a fresh nonce and restores URL-encoded credentials', () => {
  const secrets = createSecrets();
  const first = secrets.normalize(input);
  const second = secrets.normalize(input);
  assert.equal(first.rtsp_main_url, input.rtsp_main_url);
  assert.equal(first.rtsp_sub_url, input.rtsp_sub_url);
  assert.notEqual(first.password_encrypted, input.password);
  assert.notEqual(first.password_encrypted, second.password_encrypted);
  for (const connection of [first, second]) {
    const url = new URL(secrets.source(connection.rtsp_main_url, connection));
    assert.equal(decodeURIComponent(url.username), input.username);
    assert.equal(decodeURIComponent(url.password), input.password);
  }
});

test('keeps the encrypted password on an edit with an empty password and a masked URL', () => {
  const secrets = createSecrets();
  const saved = secrets.normalize(input);
  const edited = secrets.normalize({ rtsp_main_url: 'rtsp://cam%40local:****@camera.local:554/new', password: '' }, saved);
  assert.equal(edited.rtsp_main_url, 'rtsp://camera.local:554/new');
  assert.equal(edited.password_encrypted, saved.password_encrypted);
  assert.equal(decodeURIComponent(new URL(secrets.source(edited.rtsp_main_url, edited)).password), input.password);
});

test('rejects invalid keys, a different key, and tampered encrypted data', () => {
  assert.throws(() => createSecrets('too-short'), { code: 'INVALID_ENCRYPTION_KEY' });
  const secrets = createSecrets();
  const saved = secrets.normalize(input);
  assert.throws(() => createSecrets('02'.repeat(32)).verifyStoredPassword(saved.password_encrypted),
    { code: 'ENCRYPTION_KEY_MISMATCH' });
  const [iv, tag, encoded] = saved.password_encrypted.split('.');
  const bytes = Buffer.from(encoded, 'base64url');
  bytes[0] ^= 1;
  const tampered = { ...saved, password_encrypted: [iv, tag, bytes.toString('base64url')].join('.') };
  assert.throws(() => secrets.source(tampered.rtsp_main_url, tampered));
});
