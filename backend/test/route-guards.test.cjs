const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { RequestMethod } = require('@nestjs/common');
const { GUARDS_METADATA, MODULE_PATH, PATH_METADATA, VERSION_METADATA } = require('@nestjs/common/constants');
const { ApplicationConfig, MetadataScanner, ModulesContainer } = require('@nestjs/core');
const { PathsExplorer } = require('@nestjs/core/router/paths-explorer');
const { RoutePathFactory } = require('@nestjs/core/router/route-path-factory');
const { createApp } = require('../dist/common/create-app');
const { LocationsController } = require('../dist/locations/locations.controller');

function publicRoute(method, path) {
  if (method === 'POST' && path === '/auth/login') return true;
  // Swagger đăng ký trực tiếp giao diện, tài nguyên và hai bản đặc tả cạnh /api/docs.
  return method === 'GET' && (
    path === '/health' ||
    /^\/api\/docs(?:-json|-yaml|\/(?:index\.html|LICENSE|(?:docs\/)?swagger-ui-init\.js))?$/u.test(path)
  );
}

function registeredRoutes(app) {
  const config = app.get(ApplicationConfig);
  const modules = app.get(ModulesContainer);
  const explorer = new PathsExplorer(new MetadataScanner());
  const factory = new RoutePathFactory(config);
  const metadata = new Map();

  for (const module of modules.values()) {
    for (const { metatype: controller, instance } of module.controllers.values()) {
      for (const route of explorer.scanForPaths(instance)) {
        const paths = factory.create({
          modulePath: Reflect.getMetadata(MODULE_PATH + modules.applicationId, module.metatype)
            ?? Reflect.getMetadata(MODULE_PATH, module.metatype),
          ctrlPath: Reflect.getMetadata(PATH_METADATA, controller),
          methodPath: route.path,
          controllerVersion: Reflect.getMetadata(VERSION_METADATA, controller),
          methodVersion: route.version,
          globalPrefix: config.getGlobalPrefix(),
          versioningOptions: config.getVersioning(),
        }, route.requestMethod);
        const guards = [
          ...(Reflect.getMetadata(GUARDS_METADATA, controller) ?? []),
          ...(Reflect.getMetadata(GUARDS_METADATA, route.targetCallback) ?? []),
        ];
        const guarded = guards.some(guard => typeof (guard?.prototype ?? guard)?.canActivate === 'function');
        for (const path of paths) {
          const key = RequestMethod[route.requestMethod] + ' ' + path;
          // Nếu hai handler trùng đường dẫn, cả hai đều phải có guard.
          metadata.set(key, (metadata.get(key) ?? true) && guarded);
        }
      }
    }
  }

  const routes = new Map(metadata);
  assert(app.getHttpAdapter().getInstance().router.stack.length, 'Không đọc được router HTTP');
  for (const { route } of app.getHttpAdapter().getInstance().router.stack) {
    if (!route) continue;
    const path = route.path.replace(/\/$/u, '') || '/';
    for (const method of Object.keys(route.methods)) {
      const key = method.toUpperCase() + ' ' + path;
      if (!routes.has(key)) routes.set(key, false);
    }
  }
  return routes;
}

function missingGuards(routes) {
  return [...routes].filter(([route, guarded]) => {
    const [method, path] = route.split(' ');
    return !guarded && !publicRoute(method, path);
  }).map(([route]) => route);
}

test('Mọi route HTTP của ứng dụng có guard, trừ route công khai', async t => {
  const key = process.env.CAMERA_ENCRYPTION_KEY;
  const swagger = process.env.SWAGGER_ENABLED;
  // Chỉ khởi tạo bộ định tuyến. Không mở cổng hoặc kết nối cơ sở dữ liệu.
  process.env.CAMERA_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  process.env.SWAGGER_ENABLED = 'true';
  let app;
  try {
    app = await createApp();
    await app.init();
    const routes = registeredRoutes(app);
    assert(routes.has('GET /health') && routes.has('GET /api/docs'), 'Thiếu route công khai trong bộ kiểm kê');
    const targets = [...routes.keys()].filter(route => / \/targets(?:\/|$)/u.test(route));
    assert(targets.length > 0, 'Bộ kiểm kê bỏ sót route mục tiêu');
    assert.deepEqual(missingGuards(routes), []);
    t.diagnostic([...routes.keys()].sort().join(', '));

    const guards = Reflect.getOwnMetadata(GUARDS_METADATA, LocationsController);
    Reflect.deleteMetadata(GUARDS_METADATA, LocationsController);
    try {
      assert.deepEqual(missingGuards(registeredRoutes(app)).sort(), targets.sort());
    } finally {
      Reflect.defineMetadata(GUARDS_METADATA, guards, LocationsController);
    }
  } finally {
    if (key === undefined) delete process.env.CAMERA_ENCRYPTION_KEY;
    else process.env.CAMERA_ENCRYPTION_KEY = key;
    if (swagger === undefined) delete process.env.SWAGGER_ENABLED;
    else process.env.SWAGGER_ENABLED = swagger;
    await app?.close();
  }
});
