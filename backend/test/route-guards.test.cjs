const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ROLE_KEY } = require('../dist/auth/roles.decorator');
const { LocationsController } = require('../dist/locations/locations.controller');
const { registeredRoutes, testApp } = require('./permission-fixture.cjs');

test('Route thiếu vai trò được phát hiện và chỉ health, login công khai', async () => {
  const app = await testApp();
  try {
    await app.init();
    const routes = registeredRoutes(app);
    assert.deepEqual([...routes].filter(([, access]) => access === 'public').map(([key]) => key).sort(),
      ['GET /health', 'POST /auth/login']);
    assert([...routes.values()].every(Boolean));
    const handler = LocationsController.prototype.list;
    const saved = Reflect.getOwnMetadata(ROLE_KEY, handler);
    Reflect.deleteMetadata(ROLE_KEY, handler);
    try {
      assert.deepEqual([...registeredRoutes(app)].filter(([, access]) => !access).map(([key]) => key), ['GET /targets']);
    } finally { Reflect.defineMetadata(ROLE_KEY, saved, handler); }
  } finally { await app.close(); }
});
