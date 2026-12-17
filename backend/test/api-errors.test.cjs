require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Controller, Get, HttpException, Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ApiErrorFilter, validationException } = require('../dist/common/api-error.filter');

test('Lỗi đầu vào dùng nhãn tiếng Việt và giữ tên trường chưa có nhãn', () => {
  const error = validationException([
    { property: 'name' }, { property: 'rtsp_main_url' }, { property: 'locale' },
  ]);
  assert.equal(error.getStatus(), 400);
  const { code, safeMessage } = error.getResponse();
  assert.equal(code, 'INVALID_FIELDS');
  for (const label of ['tên camera', 'URL luồng nét', 'locale']) assert(safeMessage.includes(label));
});

test('Phản hồi HTTP dùng mã ổn định và che lỗi nội bộ', async () => {
  class FaultController {
    internal() { throw new Error('CANARY-private-error'); }
    external() { throw new HttpException('CANARY-untrusted-error', 503); }
  }
  Controller()(FaultController);
  for (const method of ['internal', 'external']) {
    Get(method)(FaultController.prototype, method, Object.getOwnPropertyDescriptor(FaultController.prototype, method));
  }
  class TestModule {}
  Module({ controllers: [FaultController] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  app.useGlobalFilters(new ApiErrorFilter());
  try {
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    for (const [route, statusCode, code] of [
      ['internal', 500, 'INTERNAL_ERROR'], ['external', 503, 'SERVICE_UNAVAILABLE'],
      ['missing', 404, 'NOT_FOUND'],
    ]) {
      const response = await fetch(base + '/' + route);
      assert.equal(response.status, statusCode);
      const body = await response.json();
      assert.equal(body.statusCode, statusCode);
      assert.equal(body.code, code);
      assert.match(body.message, /[àáảấếệỗụữđ]/iu);
      assert.doesNotMatch(body.message, /CANARY/);
    }
  } finally {
    await app.close();
  }
});
