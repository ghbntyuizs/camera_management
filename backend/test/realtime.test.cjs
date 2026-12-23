const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { RealtimeGateway } = require('../dist/realtime/realtime.gateway');

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test('Socket chia sẻ phiên HTTP và chỉ gửi trạng thái tới phiên còn hiệu lực', async () => {
  const validToken = randomBytes(32).toString('base64url');
  const forcedToken = randomBytes(32).toString('base64url');
  let active = true;
  let databaseAvailable = true;
  let authorize;
  const namespace = { sockets: new Map(), use(middleware) { authorize = middleware; } };
  const gateway = new RealtimeGateway({
    async find(token) {
      if (!databaseAvailable) throw new Error('Cơ sở dữ liệu đang tạm dừng.');
      if (token === forcedToken) return { id: 'forced', user: { must_change_password: true } };
      if (token === validToken && active) return { id: 'valid', user: { must_change_password: false } };
    },
    async activeRealtimeIds(ids) {
      assert.deepEqual(ids, ['valid']);
      return new Set(active ? ids : []);
    },
  });
  gateway.namespace = namespace;
  gateway.afterInit(namespace);
  function client(token, origin) {
    const socket = {
      connected: true,
      handshake: { headers: { host: '127.0.0.1:5173', origin, cookie: token && 'camera_session=' + token } },
      messages: [],
      emit(...data) { this.messages.push(data); },
      conn: { close() { socket.connected = false; } },
    };
    return socket;
  }
  const check = socket => new Promise(resolve => authorize(socket, resolve));
  try {
    assert.equal((await check(client())).message, 'unauthorized');
    assert.equal((await check(client(forcedToken))).message, 'unauthorized');
    assert.equal((await check(client(validToken, 'https://other.invalid'))).message, 'unauthorized');
    const socket = client(validToken, 'http://127.0.0.1:5173');
    databaseAvailable = false;
    assert.equal((await check(socket)).message, 'unavailable');
    databaseAvailable = true;
    assert.equal(await check(socket), undefined);
    namespace.sockets.set('socket', socket);
    const status = { id: 'camera', status: 'online', last_seen_at: null };
    gateway.status({ ...status, rtsp_main_url: 'fixture-private' });
    await nextTurn();
    assert.deepEqual(socket.messages, [['camera:status', status]]);
    active = false;
    gateway.status({ ...status, status: 'offline' });
    await nextTurn();
    assert.equal(socket.connected, false);
    assert.equal(socket.messages.length, 1);
    assert.equal((await check(client(validToken))).message, 'unauthorized');
  } finally { gateway.onModuleDestroy(); }
});
