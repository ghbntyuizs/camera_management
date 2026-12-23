const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { RequestMethod } = require('@nestjs/common');
const { MODULE_PATH, PATH_METADATA, VERSION_METADATA } = require('@nestjs/common/constants');
const { ApplicationConfig, MetadataScanner, ModulesContainer } = require('@nestjs/core');
const { PathsExplorer } = require('@nestjs/core/router/paths-explorer');
const { RoutePathFactory } = require('@nestjs/core/router/route-path-factory');
const { createApp } = require('../dist/common/create-app');
const { PUBLIC_KEY, ROLE_KEY } = require('../dist/auth/roles.decorator');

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
        const publicRoute = Reflect.getMetadata(PUBLIC_KEY, route.targetCallback) ?? Reflect.getMetadata(PUBLIC_KEY, controller);
        const role = Reflect.getMetadata(ROLE_KEY, route.targetCallback) ?? Reflect.getMetadata(ROLE_KEY, controller);
        for (const path of paths) {
          const key = RequestMethod[route.requestMethod] + ' ' + path;
          assert(!metadata.has(key), 'Route trùng: ' + key);
          metadata.set(key, publicRoute ? 'public' : role);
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
      if (!routes.has(key)) routes.set(key, /^GET \/api\/docs(?:[/-]|$)/u.test(key) ? 'admin' : undefined);
    }
  }
  return routes;
}


async function testApp() {
  process.env.CAMERA_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  process.env.SWAGGER_ENABLED = 'true';
  return createApp();
}
module.exports = { registeredRoutes, testApp };
