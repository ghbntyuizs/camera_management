import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { io } = createRequire(new URL('../../frontend/package.json', import.meta.url))('socket.io-client');

export async function checkRealtime({ base, cookies, expect, sql, cameraPath, group = false }) {
  const sockets = [];
  function open(cookie, { origin, reconnect = false, transport = 'websocket' } = {}) {
    const socket = io(base + '/realtime', {
      autoConnect: false, forceNew: true, reconnection: reconnect, reconnectionDelay: 250,
      randomizationFactor: 0, transports: [transport],
      extraHeaders: { ...(cookie && { Cookie: cookie }), ...(origin && { Origin: origin }) },
    });
    sockets.push(socket);
    return socket;
  }

  function receive(socket, event, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, received);
        reject(new Error('Không nhận được sự kiện ' + event));
      }, timeout);
      function received(data) { clearTimeout(timer); resolve(data); }
      socket.once(event, received);
    });
  }

  async function denied(cookie, options) {
    const socket = open(cookie, options);
    const error = receive(socket, 'connect_error');
    socket.connect();
    assert.equal((await error).message, 'unauthorized');
    assert.equal(socket.connected, false);
    socket.close();
  }

  try {
    await denied(undefined);
    await denied('camera_session=invalid');
    if (group) await denied(cookies.get('forced'));
    await denied(cookies.get('viewer'), { origin: 'https://foreign.invalid' });

    const viewer = open(cookies.get('viewer'), { reconnect: true, origin: base });
    const operator = open(cookies.get('operator'));
    const admin = open(cookies.get('admin'), { transport: 'polling' });
    await Promise.all([viewer, operator, admin].map(async socket => {
      const connected = receive(socket, 'connect');
      socket.connect();
      await connected;
    }));
    const changes = [viewer, operator, admin].map(socket => receive(socket, 'camera:updated'));
    const updated = await (await expect('PATCH', cameraPath, 'operator', 200, { name: 'test-camera-realtime' })).json();
    for (const payload of await Promise.all(changes)) assert.deepEqual(payload, { id: updated.id });

    const disconnected = receive(viewer, 'disconnect');
    const unauthorized = receive(viewer, 'connect_error');
    const start = Date.now();
    await expect('POST', '/auth/logout', 'viewer', 204);
    await disconnected;
    assert.equal((await unauthorized).message, 'unauthorized');
    const elapsed = Date.now() - start;
    await denied(cookies.get('viewer'));

    if (group) {
      async function timeDisconnect(socket, command) {
        const interrupted = receive(socket, 'disconnect', 15000);
        const began = Date.now();
        sql(command);
        await interrupted;
        const ms = Date.now() - began;
        assert(ms <= 15000);
        return ms;
      }
      const revoked = await timeDisconnect(operator,
        "UPDATE sessions SET revoked_at=now() WHERE user_id=(SELECT id FROM users WHERE username='test-operator')");
      let disabled;
      try {
        disabled = await timeDisconnect(admin, "UPDATE users SET is_active=false WHERE username='test-admin'");
        await denied(cookies.get('admin'));
      } finally { sql("UPDATE users SET is_active=true WHERE username='test-admin'"); }
      assert(elapsed <= 15000);
      return '3 vai trò nhận camera:updated · ngắt đăng xuất/thu hồi/vô hiệu hóa ' + [elapsed, revoked, disabled].join('/') + ' ms';
    }

    sql("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE user_id=(SELECT id FROM users WHERE username='test-operator')");
    await denied(cookies.get('operator'));
    sql("UPDATE users SET is_active=false WHERE username='test-admin'");
    await denied(cookies.get('admin'));

    sql("UPDATE users SET is_active=true, must_change_password=true WHERE username='test-admin'");
    await denied(cookies.get('admin'), { transport: 'polling' });
    sql("UPDATE users SET must_change_password=false WHERE username='test-admin'");
    sql("UPDATE sessions SET revoked_at=NULL WHERE user_id=(SELECT id FROM users WHERE username='test-viewer')");
    sql("UPDATE sessions SET expires_at=now()+interval '1 hour' WHERE user_id=(SELECT id FROM users WHERE username='test-operator')");

    console.log('PASS Docker L4 · 3 vai trò nhận đúng {id} · thiếu/sai cookie, Origin lạ, hết hạn, vô hiệu hóa và buộc đổi mật khẩu trả unauthorized.');
    console.log('PASS Docker L4 · thu hồi phiên đang mở: ngắt và nhận connect_error unauthorized sau ' + elapsed + ' ms · bắt tay lại bị từ chối.');
  } finally {
    for (const socket of sockets) socket.close();
  }
}
